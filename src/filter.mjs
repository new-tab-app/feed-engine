/**
 * @file filter.mjs
 * @description Deciding what is worth a story: clean links, skip the noise,
 * merge the same story from several sites, and rank what's left.
 */

import { ORIGIN_POINTS, originOf } from "./origin.mjs"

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

/**
 * Film, TV, music and games headlines that are noise however they're written
 * up (the quality bar catches the rest, at the cost of a summary)
 */
const CREATIVE_NOISE = [
  /\bbox[- ]office\b/i,
  /\b(trailer|teaser|first look|poster|sneak peek)\b/i,
  /\b(hot 100|billboard 200|global 200|chart (debut|recap)|tops? the charts?)\b/i,
  /\bhospitali[sz]ed\b/i,
  /\b(renewed|cancell?ed) (for|after) (a )?(season|second|third)/i,
  /\bfans (choose|pick|vote)\b/i,
  /\b(nominations|nominees)\b.*\b(list|full|announced)\b/i,
  /\b(release date|premiere date|casting|cast as|joins (the )?cast)\b/i
]
const CREATIVE_SOURCE_TOPICS = ["film", "music", "games", "art"]

/** Why an entry is skipped, or "" to keep it */
export function ignoreReason(entry) {
  const title = entry.title ?? ""
  if (title.length < 12) {
    return "title too short"
  }
  const topics = entry.source?.topics ?? []
  const creative =
    topics.length > 0 && topics.every((t) => CREATIVE_SOURCE_TOPICS.includes(t))
  const noise = creative && CREATIVE_NOISE.find((re) => re.test(title))
  if (noise) {
    return `noise in film, music or games (${noise.source.slice(2, 30)}…)`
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
 * the others go in alsoCoveredBy, and their addresses in coverage (the long
 * read uses them). `candidates` need { url, title, source, tier, publishedAt }.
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
      if (c.source !== twin.source) {
        twin.coverage.push({ source: c.source, url: key })
      }
      continue
    }
    const entry = {
      ...c,
      url: key,
      alsoCoveredBy: [...(c.alsoCoveredBy ?? [])],
      coverage: [...(c.coverage ?? [])]
    }
    kept.push(entry)
    byUrl.set(key, entry)
  }
  return kept
}

/** Stories this close in time can be the same event */
export const TWIN_WINDOW_HOURS = 72
/** Weighted likeness (0–1) from which two stories count as the same event */
export const TWIN_SCORE = 0.5
/** …or a looser likeness when most of the shorter story's rare words recur */
export const TWIN_SCORE_WITH_OVERLAP = 0.35
export const TWIN_OVERLAP = 0.45

const COMMON = new Set(
  "a an the of to in on for and or with by at from is are was were be as its it this that new how why what has have had will would can could their they them into over after about more than also which who but not been said says first year years one two".split(
    " "
  )
)

/** Plural and tense endings off, so "images" and "image" match */
function stem(word) {
  for (const end of ["ing", "ed", "es", "s"]) {
    if (word.length > 4 && word.endsWith(end)) return word.slice(0, -end.length)
  }
  return word
}

function terms(text) {
  return String(text ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 2 && !COMMON.has(w))
    .map(stem)
}

/**
 * The words that describe a story: its headline (twice), the opening of its
 * summary and its named organisation (twice). Works on published stories
 * ({ title, summary, tags }) and on raw candidates ({ title, description }).
 */
export function storyTerms(story) {
  const lead = String(story.summary || story.description || "")
    .split(/\s+/)
    .slice(0, 60)
    .join(" ")
  const tags = Array.isArray(story.tags) ? story.tags : []
  const entity = tags
    .filter((t) => t.startsWith("entity:"))
    .map((t) => t.slice(7))
    .join(" ")
  const title = terms(story.title)
  const org = terms(entity)
  return [...title, ...title, ...terms(lead), ...org, ...org]
}

/**
 * Compares stories by their words, weighting rare words (names, places,
 * products) far above common ones, across the whole pool being compared.
 * Returns a function giving, for two stories in the pool, `cosine` (0–1: how
 * alike their words are overall) and `overlap` (0–1: how much of the shorter
 * one's weighted words the other shares).
 */
export function likeness(pool) {
  const docs = new Map(pool.map((s) => [s, storyTerms(s)]))
  const seenIn = new Map()
  for (const words of docs.values()) {
    for (const w of new Set(words)) seenIn.set(w, (seenIn.get(w) ?? 0) + 1)
  }
  // as if compared with at least 50 other stories, so a small pool (the first
  // runs, or a test) weighs words the way a full feed does
  const n = Math.max(docs.size, 50)
  const vectors = new Map()
  const vector = (s) => {
    if (vectors.has(s)) return vectors.get(s)
    const counts = new Map()
    for (const w of docs.get(s) ?? storyTerms(s)) {
      counts.set(w, (counts.get(w) ?? 0) + 1)
    }
    const v = new Map()
    let norm = 0
    let mass = 0
    for (const [w, c] of counts) {
      const rarity = Math.log((n + 1) / ((seenIn.get(w) ?? 0) + 0.5))
      v.set(w, { weight: c * rarity, rarity })
      norm += (c * rarity) ** 2
      mass += rarity
    }
    const out = { v, norm: Math.sqrt(norm) || 1, mass: mass || 1 }
    vectors.set(s, out)
    return out
  }
  return (a, b) => {
    const x = vector(a)
    const y = vector(b)
    let dot = 0
    let shared = 0
    for (const [w, { weight, rarity }] of x.v) {
      const other = y.v.get(w)
      if (!other) continue
      dot += weight * other.weight
      shared += rarity
    }
    return {
      cosine: dot / (x.norm * y.norm),
      overlap: shared / Math.min(x.mass, y.mass)
    }
  }
}

const hoursApart = (a, b) =>
  Math.abs(
    (Date.parse(a.publishedAt) || 0) - (Date.parse(b.publishedAt) || 0)
  ) / 3600_000

/**
 * Whether two stories report the same event: near-identical headlines, or a
 * strong weighted match on headline, summary and organisation, within 72 hours.
 */
export function sameEvent(a, b, like) {
  if (hoursApart(a, b) > TWIN_WINDOW_HOURS) return false
  if (similarity(a.title, b.title) >= SAME_STORY) return true
  const { cosine, overlap } = like(a, b)
  return (
    cosine >= TWIN_SCORE ||
    (cosine >= TWIN_SCORE_WITH_OVERLAP && overlap >= TWIN_OVERLAP)
  )
}

/** The first of `others` that reports the same event as `story`, or null */
export function findTwin(story, others) {
  if (!others.length) return null
  const like = likeness([...others, story])
  return others.find((o) => o !== story && sameEvent(story, o, like)) ?? null
}

/** Likeness (0–1) from which an earlier story counts as part of the same thread */
export const RELATED_SCORE = 0.2
/** How far back a related story may be */
export const RELATED_WINDOW_DAYS = 14

/**
 * Earlier stories that are part of the same thread as `story` (the same
 * company, ruling, film or place) but not the same event: the best `limit`
 * by weighted likeness. The summary may connect to them in a sentence.
 */
export function relatedStories(story, others, { limit = 3 } = {}) {
  const since =
    (Date.parse(story.publishedAt) || Date.now()) -
    RELATED_WINDOW_DAYS * 86_400_000
  const pool = others.filter(
    (o) => o !== story && (Date.parse(o.publishedAt) || 0) >= since
  )
  if (!pool.length) return []
  const like = likeness([...pool, story])
  return pool
    .map((o) => ({ o, cosine: like(story, o).cosine }))
    .filter(
      ({ o, cosine }) => cosine >= RELATED_SCORE && !sameEvent(story, o, like)
    )
    .sort((a, b) => b.cosine - a.cosine)
    .slice(0, limit)
    .map(({ o }) => o)
}

/**
 * Keeps one story per event. `stories` are state entries ({ item, quality,
 * score, article }); the better one stays (higher grade, a real summary, a
 * stronger source, then the newer). Returns the stories dropped.
 */
export function dropTwins(stories) {
  const items = stories.map((s) => s.item)
  const like = likeness(items)
  const excerpt = (s) => s.article?.license?.startsWith("Excerpt") ?? false
  const better = (a, b) =>
    (b.quality ?? 3) - (a.quality ?? 3) ||
    Number(excerpt(a)) - Number(excerpt(b)) ||
    (b.score ?? 0) - (a.score ?? 0) ||
    Date.parse(b.item.publishedAt) - Date.parse(a.item.publishedAt)
  const ranked = [...stories].sort(better)
  const kept = []
  const dropped = []
  for (const s of ranked) {
    const twin = kept.find((k) => sameEvent(s.item, k.item, like))
    if (twin) dropped.push({ story: s, twin })
    else kept.push(s)
  }
  return dropped
}

const TIER_POINTS = { S: 0, A: 30, B: 20, C: 10 }

/**
 * Higher is better. Fresh, from a strong source, from the people who did the
 * work rather than a report on it, covered elsewhere, discussed on Hacker
 * News, and with real text to summarise.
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
    (TIER_POINTS[c.tier] ?? 10) +
      (ORIGIN_POINTS[originOf(c.sourceKind)] ?? 0) +
      freshness +
      coverage +
      hn +
      substance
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
