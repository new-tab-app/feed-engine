/**
 * @file images.mjs
 * @description A picture for each story, chosen by its tags from the sources in
 * image-sources.json (edit that file to add, reorder or switch off sources;
 * entries marked "enabled": false are a catalogue of places still to wire up).
 *
 * The engine can use: nasa (the article's own NASA picture), nasa-library,
 * commons, openverse, pexels (with PEXELS_API_KEY) and ai (Pollinations, with
 * POLLINATIONS_TOKEN; without one it adds a watermark).
 *
 * A source is tried when its "goodFor" topics or styles match the story's
 * topic or style tag (or when it lists none). Abstract, futuristic, data and
 * playful stories go to the AI illustration first; the rest try the photo
 * libraries first. Library searches use the story's visual tag, and a photo is
 * only taken when its own title, description or tags name what the story
 * should show and it isn't a cartoon, logo, screenshot or the like
 * (fitsStory); otherwise the next source is tried. When nothing fits, the
 * story keeps its drawn cover.
 *
 * Every picture is served from the site: library photos are downloaded once
 * and saved (images/<id>.<ext>, saveCopy) with their credit line, because
 * Wikimedia rate-limits pictures linked from other sites; AI pictures are
 * saved the same way (images/<id>.jpg) and credited as AI-made.
 */
import { createHash } from "node:crypto"
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

import { PICTURE_CHECK_VERSION } from "./picture-check.mjs"

/** The editable list of picture sources */
export const IMAGE_SOURCES = JSON.parse(
  readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), "image-sources.json"),
    "utf8"
  )
)
/** Sources the engine has code for */
const ADAPTED = new Set([
  "nasa",
  "nasa-library",
  "commons",
  "openverse",
  "pexels",
  "ai"
])
export const DEFAULT_IMAGE_SOURCES = IMAGE_SOURCES.filter(
  (s) => s.enabled && ADAPTED.has(s.id)
).map((s) => s.id)
/** Styles an illustration suits better than a photo */
const AI_FIRST = new Set(["abstract", "futuristic", "data", "playful"])
/** How each style tag is drawn */
const STYLE_WORDS = {
  futuristic: "sleek futuristic forms, glowing accents, deep blues and violets",
  scientific: "precise scientific illustration, clean lines, cool tones",
  natural: "organic shapes, natural greens and earth tones",
  industrial: "machines and structures, steel greys with orange accents",
  urban: "city architecture, crisp geometry, warm evening light",
  cultural: "rich textures, warm heritage colours",
  abstract: "abstract geometric composition, bold overlapping shapes",
  human: "warm everyday objects and spaces, friendly colours",
  playful: "playful rounded shapes, bright cheerful colours",
  data: "charts, grids and flowing lines, teal and indigo"
}

/** The sources to try for this story, in order */
export function sourcesFor(story, allowed = DEFAULT_IMAGE_SOURCES) {
  const style = story.tags?.style
  const topic = story.topics?.[0]
  const fits = (s) => {
    const { topics = [], styles = [] } = s.goodFor ?? {}
    if (!topics.length && !styles.length) return true
    if (topic && topics.includes(topic)) return true
    if (styles.length && !style) return true
    return Boolean(style && styles.includes(style))
  }
  const list = IMAGE_SOURCES.filter(
    (s) => allowed.includes(s.id) && ADAPTED.has(s.id) && fits(s)
  ).map((s) => s.id)
  if (style && AI_FIRST.has(style) && list.includes("ai")) {
    return ["ai", ...list.filter((id) => id !== "ai")]
  }
  return list
}

/** Licences that allow reuse with a credit (no "non-commercial", no "no derivatives") */
const FREE_LICENCE =
  /^(cc0|cc[- ]by(-sa)?( \d(\.\d)?)?|public domain|pd\b|pdm|attribution)/i
const MAX_AI_BYTES = 600_000
/** Library photos saved on the site: 1200 px wide copies are well under this */
const MAX_PHOTO_BYTES = 1_500_000
const PHOTO_EXT = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp"
}
/** Sources whose photos are saved on the site rather than linked */
export const PHOTO_SOURCES = new Set([
  "commons",
  "openverse",
  "nasa-library",
  "pexels"
])

// ---------------------------------------------------------------------------
// Does a library photo fit the story?
// ---------------------------------------------------------------------------

const STOP_WORDS = new Set(
  "the a an and or of in on at to for with from by into over under near its their this that these those".split(
    " "
  )
)

/** Pictures that are rarely right for a news card, whatever their title says */
export const UNFIT_PICTURE =
  /\b(anime|manga|cartoons?|comics?|clip ?art|logos?|icons?|emblems?|coat of arms|flags? of|screenshots?|screen ?shots?|diagrams?|charts?|graphs?|maps? of|infographics?|memes?|mascots?|stamps?|signatures?|posters?|banners?|wordmarks?|editing wikipedia|wikipedia|wikimedia|portrait of|headshot)\b/i

const words = (text) =>
  String(text ?? "")
    .toLowerCase()
    .replace(/[_-]+/g, " ")
    .match(/[a-z][a-z0-9]{2,}/g) ?? []

const stem = (word) => word.replace(/(ies|es|s)$/, "")

/**
 * True when a photo's own words (title, description, tags) name at least half
 * of what the story's picture should show (at least one word), and it isn't a
 * cartoon, logo, screenshot or the like.
 */
export function fitsStory(query, text) {
  if (UNFIT_PICTURE.test(String(text ?? "").replace(/[_-]+/g, " "))) {
    return false
  }
  const wanted = [...new Set(words(query).filter((w) => !STOP_WORDS.has(w)))]
  if (!wanted.length) return true
  const have = new Set(words(text).map(stem))
  const hits = wanted.filter((w) => have.has(stem(w))).length
  return hits >= Math.max(1, Math.ceil(wanted.length / 2))
}

/**
 * Downloads a library photo once and saves it into the site, so readers'
 * browsers never ask the library for it (Wikimedia rate-limits linked
 * pictures). Returns the site address, with a short version so a new picture
 * under the same name isn't served from a stale cache.
 */
export async function saveCopy(
  url,
  { fetchImpl = fetch, id, repoDir, siteUrl, userAgent = "NewTabFeedBot/1.0" }
) {
  const res = await fetchImpl(url, {
    headers: { "user-agent": userAgent },
    signal: AbortSignal.timeout(30_000)
  })
  if (!res.ok) throw new Error(`${new URL(url).host} returned ${res.status}`)
  const type = (res.headers.get("content-type") ?? "").split(";")[0].trim()
  const ext = PHOTO_EXT[type]
  if (!ext) throw new Error(`not a picture (${type || "no type"})`)
  const bytes = Buffer.from(await res.arrayBuffer())
  if (bytes.length > MAX_PHOTO_BYTES || bytes.length < 2_000) {
    throw new Error(`photo of ${bytes.length} bytes`)
  }
  const dir = join(repoDir, "images")
  mkdirSync(dir, { recursive: true })
  for (const other of Object.values(PHOTO_EXT)) {
    if (other !== ext) rmSync(join(dir, `${id}.${other}`), { force: true })
  }
  writeFileSync(join(dir, `${id}.${ext}`), bytes)
  const version = createHash("sha1").update(bytes).digest("hex").slice(0, 8)
  return `${siteUrl}/images/${id}.${ext}?v=${version}`
}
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
export async function fromCommons(
  query,
  { fetchImpl, userAgent, avoid = new Set() }
) {
  // more results to choose from, since the ones that don't fit are skipped
  const params = new URLSearchParams({
    action: "query",
    format: "json",
    generator: "search",
    gsrnamespace: "6",
    gsrsearch: `${query} filetype:bitmap`,
    gsrlimit: "15",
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
      avoid.has(info.thumburl) ||
      !FREE_LICENCE.test(licence) ||
      /\b(nc|nd)\b/i.test(licence)
    )
      continue
    if (info.width < 800 || info.width < info.height * 1.2) continue
    const own = [
      page.title.replace(/^File:|\.\w+$/g, ""),
      plain(meta.ImageDescription?.value),
      plain(meta.ObjectName?.value),
      plain(meta.Categories?.value).replace(/\|/g, " ")
    ].join(" ")
    if (!fitsStory(query, own)) continue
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
export async function fromOpenverse(
  query,
  { fetchImpl, userAgent, avoid = new Set() }
) {
  const params = new URLSearchParams({
    q: query,
    license_type: "commercial,modification",
    aspect_ratio: "wide",
    size: "large",
    mature: "false",
    page_size: "10"
  })
  const data = await getJson(
    fetchImpl,
    `https://api.openverse.org/v1/images/?${params}`,
    { "user-agent": userAgent }
  )
  const hit = (data?.results ?? []).find(
    (r) =>
      r.url &&
      r.license &&
      !avoid.has(r.url) &&
      fitsStory(
        query,
        `${r.title ?? ""} ${(r.tags ?? []).map((t) => t.name).join(" ")}`
      )
  )
  if (!hit) return null
  const licence =
    `${hit.license === "cc0" || hit.license === "pdm" ? hit.license.toUpperCase() : `CC ${hit.license.toUpperCase()}`} ${hit.license_version ?? ""}`.trim()
  return {
    image: hit.url,
    imageAlt: short(hit.title || query, 200),
    imageCredit: `Photo: ${short(hit.creator || "Unknown author", 60)} / ${hit.source}, ${licence}`
  }
}

/** NASA's image library: mostly public domain; picks a large rendition */
export async function fromNasaLibrary(
  query,
  { fetchImpl, userAgent, avoid = new Set() }
) {
  const params = new URLSearchParams({
    q: query,
    media_type: "image",
    page_size: "10"
  })
  const data = await getJson(
    fetchImpl,
    `https://images-api.nasa.gov/search?${params}`,
    { "user-agent": userAgent }
  )
  for (const item of data?.collection?.items ?? []) {
    const info = item.data?.[0]
    const links = (item.links ?? []).map((l) => l.href)
    const href =
      links.find((h) => /~large\.jpe?g$/i.test(h)) ??
      links.find((h) => /~medium\.jpe?g$/i.test(h)) ??
      links.find((h) => /~small\.jpe?g$/i.test(h))
    if (!info || !href || avoid.has(href)) continue
    if (!fitsStory(query, `${info.title} ${plain(info.description)}`)) continue
    const credit = info.secondary_creator || info.center || "NASA"
    return {
      image: href,
      imageAlt: short(plain(info.description_508 || info.title), 200),
      imageCredit: `Image: ${short(credit, 60)} / NASA Image Library`
    }
  }
  return null
}

/** Pexels: free licence, credit asked for; needs a free key */
export async function fromPexels(query, { fetchImpl, env, avoid = new Set() }) {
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
  // Pexels' own search is curated; its alt text is checked when there is one
  const hit = data?.photos?.find(
    (p) => !avoid.has(p.src?.large2x) && (!p.alt || fitsStory(query, p.alt))
  )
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
  const tags = story.tags ?? {}
  const subject =
    tags.visual ||
    story.imageQuery ||
    tags.field ||
    [story.cover?.word, story.topics?.[0]].filter(Boolean).join(", ") ||
    "technology and science"
  const look = STYLE_WORDS[tags.style] ?? "vivid contrasting colours"
  return `Bold flat vector illustration of ${String(subject).toLowerCase()}, one clear central subject, simple geometric shapes, ${look}, wide editorial magazine illustration`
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
    imageAlt: short(
      `Illustration: ${story.tags?.visual || story.imageQuery || story.tags?.field || story.title}`,
      200
    ),
    imageCredit: "AI-generated illustration",
    // not online until the site is pushed: the picture check reads it here
    localFile: join(repoDir, "images", `${id}.jpg`)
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
    sources: allowed = DEFAULT_IMAGE_SOURCES,
    budget = { ai: 0 },
    fetchImpl = fetch,
    env = process.env,
    repoDir,
    siteUrl,
    userAgent = "NewTabFeedBot/1.0",
    aiGapMs,
    /** pictures other stories already use */
    avoid = new Set(),
    /** the quality bar (picture-check.mjs): `(found, story) => { ok, why, checked }` */
    check,
    log = () => {}
  }
) {
  const query = String(story.tags?.visual ?? story.imageQuery ?? "").trim()
  const ctx = {
    fetchImpl,
    env,
    userAgent,
    id,
    repoDir,
    siteUrl,
    aiGapMs,
    avoid
  }
  for (const source of sourcesFor(story, allowed)) {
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
          "nasa-library": fromNasaLibrary,
          openverse: fromOpenverse,
          pexels: fromPexels
        }[source]
        found = finder ? await finder(query, ctx) : null
      }
      let pictureCheck
      if (found && check) {
        const verdict = await check(found, story)
        pictureCheck = {
          v: PICTURE_CHECK_VERSION,
          checked: verdict.checked,
          ...(verdict.why ? { why: verdict.why } : {})
        }
        if (!verdict.ok) {
          log(`  picture from ${source} turned down: ${verdict.why}`)
          avoid.add(found.imageOrigin ?? found.image)
          if (found.localFile) rmSync(found.localFile, { force: true })
          continue
        }
      }
      if (found && PHOTO_SOURCES.has(source) && repoDir) {
        // keep the library's address to spot the same photo on two stories
        const origin = found.image
        found = {
          ...found,
          image: await saveCopy(origin, ctx),
          imageOrigin: origin
        }
      }
      if (found) {
        avoid.add(found.imageOrigin ?? found.image)
        const { localFile: _file, ...picture } = found
        return {
          ...picture,
          imageSource: source,
          ...(pictureCheck ? { pictureCheck } : {})
        }
      }
    } catch (error) {
      log(`  picture from ${source} failed: ${error.message}`)
    }
  }
  return null
}
