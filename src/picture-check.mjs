/**
 * @file picture-check.mjs
 * @description The quality bar for story pictures. A picture is kept only when
 * it is a photo or illustration of what the story is about, with no words
 * printed across it, no large black or empty areas, and it isn't a graphic,
 * screenshot, logo or chart.
 *
 * Two layers:
 * - suspectPicture: free rules on what is known without looking (the address,
 *   the alt text, the credit): "banner", "poster", "advisory", "title card",
 *   "logo"… A suspect picture is turned down when the look below can't run.
 * - lookAtPicture: Gemini (the free tier, the same key as the summaries) looks
 *   at the picture itself and answers in JSON (verdictProblem reads it).
 *
 * checkPicture combines the two and never throws. Each run has a budget of
 * looks (`budget.looks`); when it is spent, or Gemini's quota runs out, the
 * rules decide and the picture is marked unchecked, so a later run
 * (recheckPictures in run.mjs) looks at it then. A picture that is turned down
 * leaves the story to the next source, and in the end to the colour cover the
 * extension draws.
 */
import { readFileSync } from "node:fs"

import { RateLimitError, runGemini } from "./gemini.mjs"

/** Bump to look at every picture again (e.g. after changing the prompt) */
export const PICTURE_CHECK_VERSION = 1

/** Words in a picture's address or description that usually mean words on it */
const SUSPECT =
  /\b(banners?|posters?|flyers?|advisory|accreditation|title ?cards?|thumbnails?|promo|graphics?|infographics?|logos?|wordmarks?|lockups?|screenshots?|screen ?grabs?|quote ?cards?|social ?cards?|og[ -]?image|header ?image|hero ?image|cover ?art|key ?art|save the date|livestream|webinar)\b/i

/** Words in a description that mean the picture is a designed graphic */
const ALT_SUSPECT =
  /\b(banner|poster|flyer|title card|infographic|logo|wordmark|screenshot|graphic with text|text reads)\b/i

/** Rule check on what's known without looking at the picture */
export function suspectPicture({
  image = "",
  imageOrigin = "",
  imageAlt = ""
}) {
  const address = decodeURIComponent(
    String(imageOrigin || image)
      .replace(/[?#].*$/, "")
      .split("/")
      .slice(-2)
      .join(" ")
  ).replace(/[_\-.]+/g, " ")
  if (SUSPECT.test(address)) return `its address says "${address.trim()}"`
  if (ALT_SUSPECT.test(imageAlt)) return "its description names a graphic"
  return ""
}

/** The question put to the model with the picture */
export function lookPrompt(subject) {
  return `You are the photo editor of a calm, premium news app. The picture will fill a story card, with the app's own headline set over it.

The story's picture should show: ${subject || "(not given: judge only the other questions)"}

Look at the picture and answer in JSON only:
{"words": "none" | "incidental" | "overlay",
 "kind": "photo" | "illustration" | "graphic" | "screenshot" | "logo" | "chart" | "document",
 "empty": true | false,
 "fits": true | false,
 "why": "at most 12 words"}

- words: "overlay" when a title, caption, banner, date, watermark or any text is laid over or printed into the picture; "incidental" for signs, labels or screens that are part of the scene itself; "none" otherwise.
- kind: "graphic" for designed announcements, title cards, posters and promotional art.
- empty: true when a quarter or more of the picture is plain black, white or one flat colour, or the picture is blurry, tiny or broken.
- fits: true when the picture shows the subject above, or something a reader would accept as a picture of it.`
}

/** Why a verdict turns the picture down ("" when it's fine) */
export function verdictProblem(verdict) {
  if (!verdict || typeof verdict !== "object") return "no verdict"
  if (verdict.words === "overlay") return "words printed on it"
  if (
    ["graphic", "screenshot", "logo", "chart", "document"].includes(
      verdict.kind
    )
  ) {
    return `it's a ${verdict.kind}`
  }
  if (verdict.empty === true) return "large empty or black areas"
  if (verdict.fits === false) return "doesn't show the story's subject"
  return ""
}

const MAX_LOOK_BYTES = 4_000_000
const LOOK_TYPES = /^image\/(jpeg|png|webp)$/

/** Gemini looks at the picture; resolves with its verdict object */
export async function lookAtPicture(
  url,
  subject,
  {
    fetchImpl = fetch,
    run = runGemini,
    userAgent = "NewTabFeedBot/1.0",
    model,
    localFile
  }
) {
  const { type, bytes } = localFile
    ? { type: "image/jpeg", bytes: readFileSync(localFile) }
    : await download(url, { fetchImpl, userAgent })
  const text = await run(
    [
      { inline_data: { mime_type: type, data: bytes.toString("base64") } },
      { text: lookPrompt(subject) }
    ],
    { maxOutputTokens: 300, ...(model ? { model } : {}) }
  )
  return JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/g, ""))
}

async function download(url, { fetchImpl, userAgent }) {
  const res = await fetchImpl(url, {
    headers: { "user-agent": userAgent },
    signal: AbortSignal.timeout(30_000)
  })
  if (!res.ok) throw new Error(`${new URL(url).host} returned ${res.status}`)
  const type = (res.headers.get("content-type") ?? "").split(";")[0].trim()
  if (!LOOK_TYPES.test(type))
    throw new Error(`not a picture (${type || "no type"})`)
  const bytes = Buffer.from(await res.arrayBuffer())
  if (bytes.length > MAX_LOOK_BYTES)
    throw new Error(`picture of ${bytes.length} bytes`)
  return { type, bytes }
}

/**
 * Whether to keep a found picture. Resolves with
 * `{ ok, why, checked }`: `checked` is false when only the rules decided.
 * `budget.looks` counts down the looks left this run; it drops to 0 when
 * Gemini's quota runs out.
 */
export async function checkPicture(
  found,
  subject,
  {
    budget = { looks: 0 },
    env = process.env,
    look = lookAtPicture,
    fetchImpl,
    userAgent,
    model,
    log = () => {}
  } = {}
) {
  const suspect = suspectPicture(found)
  const canLook = budget.looks > 0 && Boolean(env.GEMINI_API_KEY)
  if (canLook) {
    budget.looks--
    try {
      const verdict = await look(found.imageOrigin || found.image, subject, {
        fetchImpl,
        userAgent,
        model,
        localFile: found.localFile
      })
      const why = verdictProblem(verdict)
      return { ok: !why, why, checked: true }
    } catch (error) {
      if (error instanceof RateLimitError) budget.looks = 0
      log(`  couldn't look at picture: ${error.message}`)
    }
  }
  return suspect
    ? { ok: false, why: suspect, checked: false }
    : { ok: true, why: "", checked: false }
}
