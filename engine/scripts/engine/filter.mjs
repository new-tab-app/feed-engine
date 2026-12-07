/**
 * @file filter.mjs
 * @description Deciding what is worth a story: clean links, skip the noise,
 * merge the same story from several sites, and rank what's left.
 */

const TRACKING = /^(utm_|fbclid$|gclid$|mc_|ref$|ref_src$|cmpid$|s_cid$)/i

/** One spelling per link: https, no www, no tracking, no trailing slash or hash */
export function canonicalUrl(url) {
  try {
    const u = new URL(url)
    u.protocol = "https:"
    u.hostname = u.hostname.replace(/^www\./, "").toLowerCase()
    u.hash = ""
    for (const key of [...u.searchParams.keys()]) {
      if (TRACKING.test(key)) {
        u.searchParams.delete(key)
      }
    }
    u.pathname = u.pathname.replace(/\/+$/, "") || "/"
    return u.toString().replace(/\/$/, "")
  } catch {
    return ""
  }
}

/** Titles of things that aren't stories */
const IGNORE_TITLE = [
  /\b(deal|deals|% off|discount|coupon|promo code|black friday|cyber monday)\b/i,
  /\b(sponsored|partner content|advertorial|paid post)\b/i,
  /\b(we'?re hiring|job opening|careers at|join our team)\b/i,
  /\b(webinar|register now|live stream|join us (at|for))\b/i,
  /\b(podcast|episode \d+|ep\. ?\d+)\b/i,
  /\b(weekly roundup|this week in|links? for|newsletter #?\d+|digest)\b/i,
  /\bpress release\b/i,
  /^\s*(the\s+)?best\s+.+\s+(to buy|for \d{4})\b/i
]

/** Why an entry is skipped, or "" to keep it */
export function ignoreReason(entry) {
  const title = entry.title ?? ""
  if (title.length < 12) {
    return "title too short"
  }
  const hit = IGNORE_TITLE.find((re) => re.test(title))
  if (hit) {
    return `not a story (${hit.source.slice(3, 30)}…)`
  }
  if (/\/(jobs|careers|events|webinars?|podcasts?|deals)\//i.test(entry.url)) {
    return "not a story (section)"
  }
  return ""
}

const STOP = new Set(
  "a an the of to in on for and or with by at from is are was were be as its it this that new how why what".split(
    " "
  )
)

export function titleWords(title) {
  return new Set(
    String(title)
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter((w) => w.length > 2 && !STOP.has(w))
  )
}

/** How alike two titles are, 0–1 */
export function similarity(a, b) {
  const x = titleWords(a)
  const y = titleWords(b)
  if (!x.size || !y.size) {
    return 0
  }
  let both = 0
  for (const w of x) {
    if (y.has(w)) both++
  }
  return both / (x.size + y.size - both)
}

const SAME_STORY = 0.5
const SAME_STORY_HOURS = 48

/**
 * Merges the same story from several sources: the better source keeps it and
 * the others go in alsoCoveredBy. `candidates` need { url, title, source, tier, publishedAt }.
 */
export function dedupe(candidates) {
  const tierRank = { S: 0, A: 1, B: 2, C: 3 }
  const sorted = [...candidates].sort(
    (a, b) => (tierRank[a.tier] ?? 4) - (tierRank[b.tier] ?? 4)
  )
  const kept = []
  const byUrl = new Map()
  for (const c of sorted) {
    const key = canonicalUrl(c.url)
    if (byUrl.has(key)) {
      continue
    }
    const t = Date.parse(c.publishedAt) || 0
    const twin = kept.find(
      (k) =>
        Math.abs((Date.parse(k.publishedAt) || 0) - t) <
          SAME_STORY_HOURS * 3600_000 &&
        similarity(k.title, c.title) >= SAME_STORY
    )
    if (twin) {
      if (c.source !== twin.source && !twin.alsoCoveredBy.includes(c.source)) {
        twin.alsoCoveredBy.push(c.source)
      }
      continue
    }
    const entry = {
      ...c,
      url: key,
      alsoCoveredBy: [...(c.alsoCoveredBy ?? [])]
    }
    kept.push(entry)
    byUrl.set(key, entry)
  }
  return kept
}

const TIER_POINTS = { S: 0, A: 30, B: 20, C: 10 }

/**
 * Higher is better. Fresh, from a strong source, covered elsewhere, discussed
 * on Hacker News, and with real text to summarise.
 */
export function score(c, now = Date.now()) {
  const ageHours = Math.max(
    0,
    (now - (Date.parse(c.publishedAt) || now)) / 3600_000
  )
  const freshness = Math.max(0, 30 - ageHours * 0.6)
  const coverage = Math.min(20, (c.alsoCoveredBy?.length ?? 0) * 7)
  const hn = c.hnPoints ? Math.min(25, Math.log2(1 + c.hnPoints) * 3) : 0
  const substance = Math.min(15, (c.description?.length ?? 0) / 40)
  return Math.round(
    (TIER_POINTS[c.tier] ?? 10) + freshness + coverage + hn + substance
  )
}

/** Best first, at most `perSource` from any one source */
export function rank(candidates, { perSource = 3, now = Date.now() } = {}) {
  const counts = new Map()
  return candidates
    .map((c) => ({ ...c, score: score(c, now) }))
    .sort((a, b) => b.score - a.score)
    .filter((c) => {
      const n = counts.get(c.sourceId) ?? 0
      counts.set(c.sourceId, n + 1)
      return n < perSource
    })
}

/** A safe id from the date and title: "2026-12-04-some-title" */
export function storyId(title, publishedAt) {
  const day = (publishedAt || new Date().toISOString()).slice(0, 10)
  const slug = String(title)
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .split("-")
    .slice(0, 8)
    .join("-")
  return `${day}-${slug || "story"}`
}
