/**
 * @file images.mjs
 * @description A picture for each story, from free sources, tried in order:
 *
 *   nasa       NASA's own picture on the article (public domain)
 *   commons    Wikimedia Commons search (free licences only, no key)
 *   openverse  Openverse search (Creative Commons, no key; often throttled)
 *   pexels     Pexels search (free licence; only with a PEXELS_API_KEY secret)
 *   ai         an AI illustration from Pollinations (needs a POLLINATIONS_API_KEY secret, passed in as POLLINATIONS_TOKEN:
 *              without one it adds a watermark)
 *
 * When none fits, the story keeps its drawn cover. Library pictures are linked
 * from their own CDN with a credit line naming the author and licence. AI
 * pictures are saved into the site (images/<id>.jpg) and credited as AI-made.
 *
 * The search words come from the model's `imageQuery` (a concrete thing to
 * show). A story without one has nothing photographable, so it skips the
 * photo libraries.
 */
import { mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"

export const DEFAULT_IMAGE_SOURCES = [
  "nasa",
  "commons",
  "openverse",
  "pexels",
  "ai"
]

/** Licences that allow reuse with a credit (no "non-commercial", no "no derivatives") */
const FREE_LICENCE =
  /^(cc0|cc[- ]by(-sa)?( \d(\.\d)?)?|public domain|pd\b|pdm|attribution)/i
const MAX_AI_BYTES = 600_000
/** Pollinations' free tier allows one picture every 45 seconds */
const AI_GAP_MS = 46_000
let lastAi = 0

/** HTML from Commons metadata, as plain text */
function plain(html) {
  return String(html ?? "")
    .replace(/<[^>]*>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim()
}

const short = (text, max) =>
  text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text

async function getJson(fetchImpl, url, headers = {}) {
  const res = await fetchImpl(url, {
    headers,
    signal: AbortSignal.timeout(20_000)
  })
  if (!res.ok) throw new Error(`${new URL(url).host} returned ${res.status}`)
  return res.json()
}

/** Wikimedia Commons: landscape bitmaps under a free licence */
export async function fromCommons(query, { fetchImpl, userAgent }) {
  const params = new URLSearchParams({
    action: "query",
    format: "json",
    generator: "search",
    gsrnamespace: "6",
    gsrsearch: `${query} filetype:bitmap`,
    gsrlimit: "8",
    prop: "imageinfo",
    iiprop: "url|size|extmetadata",
    iiurlwidth: "1200",
    origin: "*"
  })
  const data = await getJson(
    fetchImpl,
    `https://commons.wikimedia.org/w/api.php?${params}`,
    { "user-agent": userAgent }
  )
  const pages = Object.values(data?.query?.pages ?? {}).sort(
    (a, b) => (a.index ?? 0) - (b.index ?? 0)
  )
  for (const page of pages) {
    const info = page.imageinfo?.[0]
    const meta = info?.extmetadata ?? {}
    const licence = plain(meta.LicenseShortName?.value)
    if (
      !info?.thumburl ||
      !FREE_LICENCE.test(licence) ||
      /\b(nc|nd)\b/i.test(licence)
    )
      continue
    if (info.width < 800 || info.width < info.height * 1.2) continue
    const artist = short(plain(meta.Artist?.value) || "Unknown author", 60)
    return {
      image: info.thumburl,
      imageAlt: short(
        plain(meta.ImageDescription?.value) ||
          page.title.replace(/^File:|\.\w+$/g, ""),
        200
      ),
      imageCredit: `Photo: ${artist} / Wikimedia Commons, ${licence}`
    }
  }
  return null
}

/** Openverse: wide, large Creative Commons images that allow commercial use */
export async function fromOpenverse(query, { fetchImpl, userAgent }) {
  const params = new URLSearchParams({
    q: query,
    license_type: "commercial,modification",
    aspect_ratio: "wide",
    size: "large",
    mature: "false",
    page_size: "5"
  })
  const data = await getJson(
    fetchImpl,
    `https://api.openverse.org/v1/images/?${params}`,
    { "user-agent": userAgent }
  )
  const hit = (data?.results ?? []).find((r) => r.url && r.license)
  if (!hit) return null
  const licence =
    `${hit.license === "cc0" || hit.license === "pdm" ? hit.license.toUpperCase() : `CC ${hit.license.toUpperCase()}`} ${hit.license_version ?? ""}`.trim()
  return {
    image: hit.url,
    imageAlt: short(hit.title || query, 200),
    imageCredit: `Photo: ${short(hit.creator || "Unknown author", 60)} / ${hit.source}, ${licence}`
  }
}

/** Pexels: free licence, credit asked for; needs a free key */
export async function fromPexels(query, { fetchImpl, env }) {
  if (!env.PEXELS_API_KEY) return null
  const params = new URLSearchParams({
    query,
    orientation: "landscape",
    per_page: "3"
  })
  const data = await getJson(
    fetchImpl,
    `https://api.pexels.com/v1/search?${params}`,
    { authorization: env.PEXELS_API_KEY }
  )
  const hit = data?.photos?.[0]
  if (!hit?.src?.large2x) return null
  return {
    image: hit.src.large2x,
    imageAlt: short(hit.alt || query, 200),
    imageCredit: `Photo: ${short(hit.photographer || "Pexels", 60)} / Pexels`
  }
}

/**
 * The words an illustration is drawn from. Image models draw what a prompt
 * names, even after "no", so it only says what to show: the model's concrete
 * imageQuery, or the cover word and topic. Never the title or summary, which
 * can name people or brands.
 */
export function aiPrompt(story) {
  const subject =
    story.imageQuery ||
    [story.cover?.word, story.topics?.[0]].filter(Boolean).join(", ") ||
    "technology and science"
  return `Minimal flat vector illustration of ${String(subject).toLowerCase()}, as an empty scene of objects and shapes, wide composition, calm pastel palette, soft light, plenty of empty space, magazine cover art`
}

/** Pollinations: draws an illustration and saves it into the site */
export async function fromAi(
  story,
  { fetchImpl, id, repoDir, siteUrl, env, aiGapMs = AI_GAP_MS }
) {
  // without a token Pollinations stamps its logo on the picture
  if (!repoDir || !env.POLLINATIONS_TOKEN) return null
  const wait = env.POLLINATIONS_TOKEN ? 0 : lastAi + aiGapMs - Date.now()
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait))
  lastAi = Date.now()
  const params = new URLSearchParams({
    width: "1200",
    height: "630",
    nologo: "true",
    model: "flux",
    seed: String(
      // Pollinations refuses seeds past 2^31 - 1
      [...id].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) % 2147483647, 7)
    )
  })
  const res = await fetchImpl(
    `https://gen.pollinations.ai/image/${encodeURIComponent(aiPrompt(story))}?${params}`,
    {
      headers: env.POLLINATIONS_TOKEN
        ? { authorization: `Bearer ${env.POLLINATIONS_TOKEN}` }
        : {},
      signal: AbortSignal.timeout(90_000)
    }
  )
  if (!res.ok) throw new Error(`Pollinations returned ${res.status}`)
  if (!/^image\/(jpeg|png|webp)/.test(res.headers.get("content-type") ?? "")) {
    throw new Error("Pollinations sent something that isn't a picture")
  }
  const bytes = Buffer.from(await res.arrayBuffer())
  if (bytes.length > MAX_AI_BYTES || bytes.length < 2_000) {
    throw new Error(`AI picture of ${bytes.length} bytes`)
  }
  mkdirSync(join(repoDir, "images"), { recursive: true })
  writeFileSync(join(repoDir, "images", `${id}.jpg`), bytes)
  return {
    image: `${siteUrl}/images/${id}.jpg`,
    imageAlt: short(`Illustration: ${story.imageQuery || story.title}`, 200),
    imageCredit: "AI-generated illustration"
  }
}

/**
 * Finds a picture for one story. `budget.ai` counts down the AI pictures left
 * this run. Never throws: a failing source is logged and the next one tried.
 */
export async function findImage(
  story,
  candidate,
  page,
  {
    id,
    sources = DEFAULT_IMAGE_SOURCES,
    budget = { ai: 0 },
    fetchImpl = fetch,
    env = process.env,
    repoDir,
    siteUrl,
    userAgent = "NewTabFeedBot/1.0",
    aiGapMs,
    log = () => {}
  }
) {
  const query = String(story.imageQuery ?? "").trim()
  const ctx = { fetchImpl, env, userAgent, id, repoDir, siteUrl, aiGapMs }
  for (const source of sources) {
    try {
      let found = null
      if (source === "nasa") {
        if (candidate.sourceId === "nasa" && page?.image && page?.imageAlt) {
          found = {
            image: page.image,
            imageAlt: page.imageAlt,
            imageCredit: "NASA"
          }
        }
      } else if (source === "ai") {
        if (budget.ai > 0) {
          budget.ai--
          found = await fromAi(story, ctx)
        }
      } else if (query) {
        const finder = {
          commons: fromCommons,
          openverse: fromOpenverse,
          pexels: fromPexels
        }[source]
        found = finder ? await finder(query, ctx) : null
      }
      if (found) return { ...found, imageSource: source }
    } catch (error) {
      log(`  picture from ${source} failed: ${error.message}`)
    }
  }
  return null
}
