/**
 * @file slidephoto.mjs
 * @description A photo for a story's social slide: the person, film, band or
 * place the story is about (its social.photo), found on Wikimedia Commons
 * under a licence that allows commercial reuse with a credit (CC0, public
 * domain, CC BY, CC BY-SA). Never copied from social media or news sites.
 *
 * Slides are tall, so portraits are preferred; bigger and newer is better,
 * and the subject's name should be in the file's title. Photos with a
 * watermark or a source's logo are skipped.
 */

/** Licences that allow commercial reuse and changes, with a credit */
const FREE =
  /^(cc0|cc[- ]by(-sa)?( \d(\.\d)?)?|public domain|pd\b|pdm|attribution)/i
/** Files that are not photos of the subject */
const NOT_A_PHOTO =
  /signature|logo|autograph|poster|map|diagram|chart|icon|coat of arms|flag of/i

/** Commons marks these files, or the text says so */
const WATERMARK = /watermark/i
/**
 * Sources whose photos usually carry a logo even when Commons hasn't marked
 * them. Matched against the author, the credit and the categories.
 */
const WATERMARKED_SOURCES = /bollywood ?hungama/i

/** True when the file carries, or likely carries, a watermark or logo */
export function watermarked(meta, title = "") {
  const field = (key) => plain(meta?.[key]?.value)
  if (WATERMARK.test(title)) return true
  if (WATERMARK.test(field("Categories"))) return true
  if (WATERMARK.test(field("ImageDescription"))) return true
  const from = [field("Artist"), field("Credit"), field("Categories")].join(" ")
  return WATERMARKED_SOURCES.test(from)
}

/** Words that say what kind of thing it is, not which one */
const GENERIC = new Set([
  "the",
  "and",
  "film",
  "movie",
  "show",
  "series",
  "band",
  "trailer",
  "actor",
  "actress",
  "singer",
  "star",
  "netflix"
])

function plain(html) {
  return String(html ?? "")
    .replace(/<[^>]*>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/\s+/g, " ")
    .trim()
}

/** The author's name without links: "Name (https://…)" → "Name" */
export function artistName(html) {
  return (
    plain(html)
      .replace(/\(?https?:\/\/\S+\)?/g, "")
      .replace(/\s+/g, " ")
      .trim() || "Unknown author"
  )
}

const short = (text, max) =>
  text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text

/** Higher is better; null when the file can't be used */
export function scorePhoto(info, title, subject) {
  const meta = info.extmetadata ?? {}
  const licence = plain(meta.LicenseShortName?.value)
  if (!FREE.test(licence) || /\b(nc|nd)\b/i.test(licence)) return null
  if (NOT_A_PHOTO.test(title) || !info.thumburl) return null
  if (watermarked(meta, title)) return null
  const { width = 0, height = 0 } = info
  if (Math.max(width, height) < 700 || Math.min(width, height) < 450)
    return null
  // every name word must be in the title ("film", "the" and the like don't count)
  const words = subject
    .toLowerCase()
    .split(/[\s:]+/)
    .filter((w) => w.length > 2 && !GENERIC.has(w))
  if (!words.length) return null
  const lower = title.toLowerCase()
  // or Commons files it under a category that is exactly the subject's name
  const categories = plain(meta.Categories?.value).toLowerCase().split("|")
  const filed = categories.includes(subject.toLowerCase().trim())
  if (!filed && !words.every((w) => lower.includes(w))) return null
  const named = 1
  const year =
    Number(String(meta.DateTimeOriginal?.value ?? "").match(/\d{4}/)?.[0]) || 0
  const portrait = height >= width ? 20 : 0
  const size = Math.min(20, (Math.min(width, height) - 450) / 50)
  const recent = year ? Math.max(0, Math.min(20, (year - 2010) * 1.5)) : 0
  // "X with Y", "X and Y": someone else may take the frame
  const crowd = /\bwith\b|&|,| and /i.test(title) ? 25 : 0
  return Math.round(named * 30 + portrait + size + recent - crowd)
}

/**
 * The best photo of `subject`, or null. Returns the picture, a credit line
 * for the slide, and the licence's name and link for the credits page.
 */
export async function findSlidePhoto(
  subject,
  { fetchImpl = fetch, userAgent }
) {
  if (!subject) return null
  const params = new URLSearchParams({
    action: "query",
    format: "json",
    generator: "search",
    gsrnamespace: "6",
    gsrsearch: `${subject} filetype:bitmap`,
    gsrlimit: "12",
    prop: "imageinfo",
    iiprop: "url|size|extmetadata",
    iiurlwidth: "1350",
    origin: "*"
  })
  const res = await fetchImpl(
    `https://commons.wikimedia.org/w/api.php?${params}`,
    {
      headers: { "user-agent": userAgent },
      signal: AbortSignal.timeout(20_000)
    }
  )
  if (!res.ok) throw new Error(`commons.wikimedia.org returned ${res.status}`)
  const data = await res.json()
  let best = null
  for (const page of Object.values(data?.query?.pages ?? {})) {
    const info = page.imageinfo?.[0]
    if (!info) continue
    const title = page.title.replace(/^File:/, "")
    const score = scorePhoto(info, title, subject)
    if (score === null || (best && best.score >= score)) continue
    const meta = info.extmetadata ?? {}
    const licence = plain(meta.LicenseShortName?.value)
    best = {
      score,
      image: info.thumburl,
      credit: `Photo: ${short(artistName(meta.Artist?.value), 60)} / Wikimedia Commons, ${licence}`,
      licence,
      licenceUrl: plain(meta.LicenseUrl?.value) || "",
      source: info.descriptionurl ?? ""
    }
  }
  if (!best) return null
  const { score, ...photo } = best
  return photo
}
