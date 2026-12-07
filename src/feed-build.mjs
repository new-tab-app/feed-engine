#!/usr/bin/env node
/**
 * @file feed-build.mjs
 * @description Builds the published feed from the curated files in feed/: one
 * feed.json index for everyone and one file per article for the reader view.
 *
 * Usage:
 *   node src/feed-build.mjs [feedDir=feed] [outDir=build/feed]
 *
 * Input (see feed/README.md):
 *   feed/topics.json           [{ "id": "ai", "label": "AI" }, …]
 *   feed/articles/*.md         frontmatter + Markdown body
 *   feed/house/*.md            "From New Tab" cards (frontmatter only)
 *
 * Output:
 *   <outDir>/feed.json             index (no bodies), newest first
 *   <outDir>/articles/<id>.json    full article for the reader view
 *
 * Exits 1 and lists every problem if any file is wrong, so a bad article never
 * gets published. The extension checks the files again (feed-validate.ts).
 */
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync
} from "node:fs"
import { basename, join } from "node:path"
import { fileURLToPath } from "node:url"

/** Most recent articles kept in the index */
const MAX_ITEMS = 200
const WORDS_PER_MINUTE = 220
const ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

// ---------------------------------------------------------------------------
// Frontmatter (a small YAML subset: key: value, [lists], true/false, numbers,
// and JSON for nested values: cover: {"motif": "orbits"})
// ---------------------------------------------------------------------------

function parseValue(raw) {
  const v = raw.trim()
  if (v === "true" || v === "false") {
    return v === "true"
  }
  if (/^-?\d+(\.\d+)?$/.test(v)) {
    return Number(v)
  }
  if (v.startsWith("{") || /^\[\s*["{\[\d]/.test(v)) {
    try {
      return JSON.parse(v)
    } catch {
      // not JSON: fall through to the plain forms below
    }
  }
  if (v.startsWith("[") && v.endsWith("]")) {
    const inner = v.slice(1, -1).trim()
    return inner ? inner.split(",").map((part) => parseValue(part)) : []
  }
  if (
    (v.startsWith('"') && v.endsWith('"')) ||
    (v.startsWith("'") && v.endsWith("'"))
  ) {
    return v.slice(1, -1)
  }
  return v
}

export function parseFrontmatter(text) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text)
  if (!match) {
    return { data: {}, body: text }
  }
  // Indented lines continue the value above (a long JSON value split over lines)
  const entries = []
  for (const line of match[1].split(/\r?\n/)) {
    if (!line.trim() || line.trim().startsWith("#")) {
      continue
    }
    const colon = line.indexOf(":")
    if (/^\s/.test(line) && entries.length) {
      entries[entries.length - 1][1] += ` ${line.trim()}`
    } else if (colon > 0) {
      entries.push([line.slice(0, colon).trim(), line.slice(colon + 1)])
    }
  }
  const data = {}
  for (const [key, raw] of entries) {
    data[key] = parseValue(raw)
  }
  return { data, body: match[2] }
}

// ---------------------------------------------------------------------------
// Checks
// ---------------------------------------------------------------------------

const text = (v) =>
  typeof v === "string" ? v.trim() : v == null ? "" : String(v)

function isWebUrl(v) {
  try {
    const url = new URL(v)
    return url.protocol === "https:" || url.protocol === "http:"
  } catch {
    return false
  }
}

function toDate(v) {
  const s = text(v)
  if (!s) {
    return null
  }
  const d = new Date(s)
  return Number.isNaN(d.getTime()) ? null : d
}

/** File name without a leading date and the extension: 2026-12-03-my-post.md → my-post */
function idFromFile(file) {
  return basename(file, ".md").replace(/^\d{4}-\d{2}-\d{2}-/, "")
}

function readMinutesOf(body) {
  const words = body.split(/\s+/).filter(Boolean).length
  return Math.max(1, Math.round(words / WORDS_PER_MINUTE))
}

function checkArticle(file, data, body, topicIds) {
  const problems = []
  const need = (key, max) => {
    const v = text(data[key])
    if (!v) {
      problems.push(`${key} is missing`)
    } else if (max && v.length > max) {
      problems.push(`${key} is longer than ${max} characters`)
    }
  }
  need("title", 120)
  need("summary", 280)
  need("source")
  if (!text(data.license)) {
    problems.push(
      'license is missing: say what gives you the right to show this text ("Own writing", "Summary by New Tab", "CC BY 4.0", …)'
    )
  }
  const topics = Array.isArray(data.topics) ? data.topics.map(text) : []
  if (!topics.length) {
    problems.push("topics is missing (e.g. topics: [ai])")
  }
  for (const t of topics) {
    if (!topicIds.has(t)) {
      problems.push(`topic "${t}" is not in feed/topics.json`)
    }
  }
  if (!toDate(data.publishedAt)) {
    problems.push("publishedAt is missing or not a date (e.g. 2026-12-03)")
  }
  if (data.expires !== undefined && !toDate(data.expires)) {
    problems.push("expires is not a date")
  }
  const image = text(data.image)
  if (image && !isWebUrl(image)) {
    problems.push("image must be an http(s) link")
  }
  if (image && !text(data.imageAlt)) {
    problems.push("imageAlt is missing (describe the image for screen readers)")
  }
  if (text(data.sourceUrl) && !isWebUrl(text(data.sourceUrl))) {
    problems.push("sourceUrl must be an http(s) link")
  }
  if (!body.trim()) {
    problems.push("the article has no text")
  }
  problems.push(...checkStoryFields(data))
  const id = text(data.id) || idFromFile(file)
  if (!ID_PATTERN.test(id)) {
    problems.push(`id "${id}" must be lowercase words joined by hyphens`)
  }
  return { id, problems }
}

const KINDS = [
  "news",
  "analysis",
  "paper",
  "launch",
  "release",
  "video",
  "opinion"
]
const MOTIFS = [
  "orbits",
  "matrix",
  "pages",
  "arc",
  "contours",
  "dusk",
  "flow",
  "hemicycle",
  "bars",
  "discs",
  "windows",
  "circuit",
  "network",
  "keys",
  "grooves"
]

/** Checks for the optional story fields (see feed/README.md) */
export function checkStoryFields(data) {
  const problems = []
  const isObj = (v) => typeof v === "object" && v !== null && !Array.isArray(v)
  if (data.kind !== undefined && !KINDS.includes(data.kind)) {
    problems.push(`kind must be one of ${KINDS.join(", ")}`)
  }
  if (data.cover !== undefined) {
    if (!isObj(data.cover) || !MOTIFS.includes(data.cover.motif)) {
      problems.push(`cover needs a motif: one of ${MOTIFS.join(", ")}`)
    } else if (
      data.cover.palette !== undefined &&
      !(
        Array.isArray(data.cover.palette) &&
        data.cover.palette.length === 3 &&
        data.cover.palette.every((c) => /^#[0-9a-f]{6}$/i.test(c))
      )
    ) {
      problems.push('cover palette must be three colours like "#0c1424"')
    }
  }
  if (text(data.image) && !text(data.imageCredit)) {
    problems.push(
      "imageCredit is missing (who took the photo, and its licence)"
    )
  }
  for (const key of ["keyFacts", "alsoCoveredBy"]) {
    if (data[key] !== undefined && !Array.isArray(data[key])) {
      problems.push(`${key} must be a list`)
    }
  }
  for (const key of ["chart", "lean"]) {
    if (data[key] !== undefined && !isObj(data[key])) {
      problems.push(`${key} must be written as JSON: {…}`)
    }
  }
  for (const key of ["links", "facts"]) {
    if (
      data[key] !== undefined &&
      !(Array.isArray(data[key]) && data[key].every(isObj))
    ) {
      problems.push(`${key} must be a JSON list of objects: [{…}]`)
    }
  }
  for (const link of Array.isArray(data.links) ? data.links : []) {
    if (!isWebUrl(text(link?.url))) {
      problems.push("every link needs an http(s) url")
    }
  }
  return problems
}

/** Keeps only the optional fields that were given */
function pick(data, keys) {
  return Object.fromEntries(
    keys.filter((k) => data[k] !== undefined).map((k) => [k, data[k]])
  )
}

const ITEM_FIELDS = [
  "kind",
  "cover",
  "imageCredit",
  "imageFocus",
  "duration",
  "quote",
  "alsoCoveredBy",
  "lean",
  "tags"
]
const ARTICLE_FIELDS = ["whyItMatters", "keyFacts", "chart", "links", "facts"]

// ---------------------------------------------------------------------------
// Build
// ---------------------------------------------------------------------------

function markdownFiles(dir) {
  try {
    return readdirSync(dir)
      .filter((f) => f.endsWith(".md"))
      .sort()
  } catch {
    return []
  }
}

function buildHouse(feedDir, now, errors) {
  const cards = []
  for (const file of markdownFiles(join(feedDir, "house"))) {
    const { data } = parseFrontmatter(
      readFileSync(join(feedDir, "house", file), "utf8")
    )
    const until = toDate(data.until)
    if (until && until < now) {
      continue
    }
    const card = {
      id: text(data.id) || idFromFile(file),
      title: text(data.title),
      summary: text(data.summary),
      cta: text(data.cta) || "Learn more",
      url: text(data.url)
    }
    const problems = []
    if (!card.title) problems.push("title is missing")
    if (!card.summary) problems.push("summary is missing")
    if (!isWebUrl(card.url)) problems.push("url must be an http(s) link")
    if (problems.length) {
      errors.push(`house/${file}: ${problems.join("; ")}`)
    } else {
      cards.push(card)
    }
  }
  return cards
}

/**
 * Build the index and article files from a feed directory.
 * Returns { index, articles, errors }; nothing is written.
 */
export function buildFeed(feedDir, now = new Date()) {
  const errors = []
  let topics = []
  try {
    topics = JSON.parse(readFileSync(join(feedDir, "topics.json"), "utf8"))
  } catch {
    errors.push("topics.json is missing or not valid JSON")
  }
  const topicIds = new Set(topics.map((t) => t.id))
  const seen = new Map()
  const live = []

  for (const file of markdownFiles(join(feedDir, "articles"))) {
    const { data, body } = parseFrontmatter(
      readFileSync(join(feedDir, "articles", file), "utf8")
    )
    const { id, problems } = checkArticle(file, data, body, topicIds)
    if (seen.has(id)) {
      problems.push(`id "${id}" is also used by ${seen.get(id)}`)
    }
    seen.set(id, file)
    if (problems.length) {
      errors.push(`articles/${file}: ${problems.join("; ")}`)
      continue
    }
    const published = toDate(data.publishedAt)
    const expires = toDate(data.expires)
    if (data.draft === true || published > now || (expires && expires < now)) {
      continue
    }
    live.push({ id, data, body, published })
  }

  live.sort((a, b) => b.published - a.published)
  const kept = live.slice(0, MAX_ITEMS)

  const items = kept.map(({ id, data, body, published }) => ({
    id,
    title: text(data.title),
    summary: text(data.summary),
    topics: data.topics.map(text),
    source: text(data.source),
    image: text(data.image),
    imageAlt: text(data.imageAlt),
    publishedAt: published.toISOString(),
    readMinutes: readMinutesOf(body),
    pick: data.pick === true,
    ...pick(data, ITEM_FIELDS)
  }))

  const articles = Object.fromEntries(
    kept.map(({ id, data, body, published }) => [
      id,
      {
        id,
        title: text(data.title),
        author: text(data.author),
        source: text(data.source),
        sourceUrl: text(data.sourceUrl),
        license: text(data.license),
        publishedAt: published.toISOString(),
        image: text(data.image),
        imageAlt: text(data.imageAlt),
        readMinutes: readMinutesOf(body),
        body: body.trim(),
        ...pick(data, ARTICLE_FIELDS)
      }
    ])
  )

  const index = {
    version: 1,
    generatedAt: now.toISOString(),
    topics,
    items,
    house: buildHouse(feedDir, now, errors)
  }
  return { index, articles, errors }
}

/** Write the built feed to outDir (replacing what was there) */
export function writeFeed(outDir, { index, articles }) {
  rmSync(outDir, { recursive: true, force: true })
  mkdirSync(join(outDir, "articles"), { recursive: true })
  writeFileSync(join(outDir, "feed.json"), JSON.stringify(index))
  for (const [id, article] of Object.entries(articles)) {
    writeFileSync(
      join(outDir, "articles", `${id}.json`),
      JSON.stringify(article)
    )
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [feedDir = "feed", outDir = "build/feed"] = process.argv.slice(2)
  const result = buildFeed(feedDir)
  if (result.errors.length) {
    console.error(
      `Feed not built — fix these first:\n- ${result.errors.join("\n- ")}`
    )
    process.exit(1)
  }
  writeFeed(outDir, result)
  console.log(
    `Feed built: ${result.index.items.length} articles, ${result.index.house.length} house cards → ${outDir}`
  )
}
