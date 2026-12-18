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
  "pixabay",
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
  "pexels",
  "pixabay"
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

/** Pixabay: free licence, photos must be downloaded (saveCopy does); needs a free key */
export async function fromPixabay(
  query,
  { fetchImpl, env, avoid = new Set() }
) {
  if (!env.PIXABAY_API_KEY) return null
  const params = new URLSearchParams({
    key: env.PIXABAY_API_KEY,
    q: query.slice(0, 100),
    image_type: "photo",
    orientation: "horizontal",
    safesearch: "true",
    min_width: "1200",
    per_page: "10"
  })
  const data = await getJson(fetchImpl, `https://pixabay.com/api/?${params}`)
  const hit = (data?.hits ?? []).find(
    (h) =>
      h.largeImageURL && !avoid.has(h.largeImageURL) && fitsStory(query, h.tags)
  )
  if (!hit) return null
  return {
    image: hit.largeImageURL,
    imageAlt: short(hit.tags || query, 200),
    imageCredit: `Photo: ${short(hit.user || "Pixabay", 60)} / Pixabay`
  }
}

/**
 * The searches a story's picture is looked for with, most specific first:
 * its visual tag, then its main subject (the last two words before "in",
 * "on", "showing"…: "rocket thruster component in a cleanroom" → "thruster
 * component"), then the story's field tag. A picture found with a wider
 * search is kept only once the picture check has looked at it.
 * Wider searches find more photos; the picture check still asks whether each
 * shows the story's subject.
 */
export function searchQueries(story) {
  const visual = String(story.tags?.visual ?? story.imageQuery ?? "").trim()
  // the subject phrase: up to the first "in", "on", "with", "showing"…
  const all = visual
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
  const cut = all.findIndex(
    (w, i) => STOP_WORDS.has(w) || (i > 0 && /ing$/.test(w))
  )
  const head = (cut === -1 ? all : all.slice(0, cut)).filter(
    (w) => !STOP_WORDS.has(w) && w.length > 2
  )
  const field = words(story.tags?.field ?? "").filter((w) => !STOP_WORDS.has(w))
  const queries = [
    visual,
    head.length > 2 ? head.slice(-2).join(" ") : head.join(" "),
    field.join(" ")
  ]
  return [...new Set(queries.map((q) => q.trim()).filter(Boolean))]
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

/** A drawing service turned the request down for lack of credit or quota */
class OutOfCredit extends Error {}

/** Pollinations (with a token: no watermark). Resolves with JPEG/PNG/WebP bytes */
async function drawWithPollinations(prompt, id, { fetchImpl, env }) {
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
    `https://gen.pollinations.ai/image/${encodeURIComponent(prompt)}?${params}`,
    {
      headers: { authorization: `Bearer ${env.POLLINATIONS_TOKEN}` },
      signal: AbortSignal.timeout(90_000)
    }
  )
  if (res.status === 402 || res.status === 429) {
    throw new OutOfCredit(`Pollinations returned ${res.status}`)
  }
  if (!res.ok) throw new Error(`Pollinations returned ${res.status}`)
  if (!/^image\/(jpeg|png|webp)/.test(res.headers.get("content-type") ?? "")) {
    throw new Error("Pollinations sent something that isn't a picture")
  }
  return Buffer.from(await res.arrayBuffer())
}

/**
 * Cloudflare Workers AI (FLUX.1 schnell), inside its free daily allowance:
 * needs CLOUDFLARE_ACCOUNT_ID and an API token allowed to use Workers AI.
 * Draws a square picture; covers crop it.
 */
async function drawWithCloudflare(prompt, id, { fetchImpl, env }) {
  const res = await fetchImpl(
    `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(env.CLOUDFLARE_ACCOUNT_ID)}/ai/run/@cf/black-forest-labs/flux-1-schnell`,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${env.CLOUDFLARE_API_TOKEN}`,
        "content-type": "application/json"
      },
      body: JSON.stringify({
        prompt,
        steps: 4,
        seed: [...id].reduce(
          (h, ch) => (h * 31 + ch.charCodeAt(0)) % 2147483647,
          7
        )
      }),
      signal: AbortSignal.timeout(90_000)
    }
  )
  if (res.status === 429) throw new OutOfCredit("Cloudflare returned 429")
  if (!res.ok) throw new Error(`Cloudflare returned ${res.status}`)
  const data = await res.json()
  const image = data?.result?.image
  if (!image) throw new Error("Cloudflare sent no picture")
  return Buffer.from(image, "base64")
}

/** The drawing services, tried in order */
const DRAWERS = [
  {
    name: "pollinations",
    ready: (env) => Boolean(env.POLLINATIONS_TOKEN),
    draw: drawWithPollinations
  },
  {
    name: "cloudflare",
    ready: (env) =>
      Boolean(env.CLOUDFLARE_ACCOUNT_ID && env.CLOUDFLARE_API_TOKEN),
    draw: drawWithCloudflare
  }
]

/** Which drawing services can draw now (a service out of credit sits out the rest of the run) */
export const drawersReady = (env, out = new Set()) =>
  DRAWERS.filter((d) => d.ready(env) && !out.has(d.name)).map((d) => d.name)

/**
 * Draws an AI illustration and saves it into the site: Pollinations first,
 * then Cloudflare. A service out of credit is skipped for the rest of the run
 * (`aiOut`, shared through the run's budget).
 */
export async function fromAi(
  story,
  { fetchImpl, id, repoDir, siteUrl, env, aiOut = new Set(), log = () => {} }
) {
  if (!repoDir) return null
  const prompt = aiPrompt(story)
  let bytes = null
  for (const drawer of DRAWERS) {
    if (!drawer.ready(env) || aiOut.has(drawer.name)) continue
    try {
      bytes = await drawer.draw(prompt, id, { fetchImpl, env })
      break
    } catch (error) {
      if (error instanceof OutOfCredit) aiOut.add(drawer.name)
      log(`  AI picture from ${drawer.name} failed: ${error.message}`)
    }
  }
  if (!bytes) return null
  if (bytes.length > MAX_AI_BYTES || bytes.length < 2_000) {
    throw new Error(`AI picture of ${bytes.length} bytes`)
  }
  mkdirSync(join(repoDir, "images"), { recursive: true })
  const file = join(repoDir, "images", `${id}.jpg`)
  writeFileSync(file, bytes)
  return {
    image: `${siteUrl}/images/${id}.jpg`,
    imageAlt: short(
      `Illustration: ${story.tags?.visual || story.imageQuery || story.tags?.field || story.title}`,
      200
    ),
    imageCredit: "AI-generated illustration",
    // not online until the site is pushed: the picture check reads it here
    localFile: file
  }
}

/** Photo libraries searched by words */
const LIBRARIES = {
  commons: fromCommons,
  "nasa-library": fromNasaLibrary,
  openverse: fromOpenverse,
  pexels: fromPexels,
  pixabay: fromPixabay
}

/**
 * Each source in order, libraries with the most specific search; then the
 * libraries again with each wider search, before a final AI illustration
 * (real photos first). `[source, query]` pairs.
 */
export function attempts(sources, queries) {
  const [first, ...wider] = queries
  const list = sources.map((s) => [s, LIBRARIES[s] ? first : undefined])
  const again = wider.flatMap((q) =>
    sources.filter((s) => LIBRARIES[s]).map((s) => [s, q])
  )
  const aiLast = list.length > 1 && list.at(-1)[0] === "ai"
  return aiLast
    ? [...list.slice(0, -1), ...again, list.at(-1)]
    : [...list, ...again]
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
    /** pictures other stories already use */
    avoid = new Set(),
    /** the quality bar (picture-check.mjs): `(found, story) => { ok, why, checked }` */
    check,
    log = () => {}
  }
) {
  const queries = searchQueries(story)
  budget.aiOut ??= new Set()
  const ctx = {
    fetchImpl,
    env,
    aiOut: budget.aiOut,
    log,
    userAgent,
    id,
    repoDir,
    siteUrl,
    avoid
  }
  for (const [source, query] of attempts(sourcesFor(story, allowed), queries)) {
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
        const finder = LIBRARIES[source]
        found = finder ? await finder(query, ctx) : null
      }
      let pictureCheck
      if (found && check) {
        const checked = await check(found, story)
        // a wider search matches loosely: only a real look can vouch for it
        const verdict =
          query && query !== queries[0] && checked.ok && !checked.checked
            ? { ok: false, why: "wider match not looked at", checked: false }
            : checked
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
