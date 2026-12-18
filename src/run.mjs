#!/usr/bin/env node
/**
 * @file run.mjs
 * @description One run of the feed engine: check the sources that are due,
 * pick the best new articles, summarise them, publish the feed and the site.
 *
 * Usage:
 *   node src/run.mjs [--dry-run] [--no-summarise] [--no-publish] [--limit N] [--sources a,b]
 *
 *   --dry-run        fetch and rank, print the picks, change nothing
 *   --no-summarise   use the sites' own descriptions instead of the Claude CLI
 *   --no-publish     update the engine's state but don't touch the feed repo
 *   --limit N        summarise at most N stories this run
 *   --sources a,b    only these source ids (ignores their schedule)
 *
 * Settings: config.json in the engine folder (see store.mjs). Log: engine.log there.
 */
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

import { runApi } from "./api.mjs"
import { runGemini } from "./gemini.mjs"
import { findImage, fitsStory, saveCopy } from "./images.mjs"
import { addCoverage, indexReports, longReads, withRetry } from "./longread.mjs"
import { normaliseTags, retagPrompt, tagList, tagsFromList } from "./tags.mjs"
import {
  canonicalUrl,
  dedupe,
  dropTwins,
  findTwin,
  ignoreReason,
  rank,
  relatedStories,
  storyId
} from "./filter.mjs"
import { cleanGist, gistPrompt } from "./gist.mjs"
import { cleanShortTitle, fitsHeadline, retitlePrompt } from "./headline.mjs"
import {
  gradeOf,
  gradePrompt,
  needsGrade,
  qualityProblem,
  RUBRIC_VERSION
} from "./quality.mjs"
import { createFetcher, mapLimit } from "./http.mjs"
import { extractArticle, limitWords, parseFeed } from "./parse.mjs"
import { assembleFeed, gitPublish, toFeedEntry, writeSite } from "./publish.mjs"
import { balancePicks } from "./channels.mjs"
import { storySourceId } from "./origin.mjs"
import {
  countSource,
  countWritten,
  pruneDaily,
  sourceReport,
  withinDailyCaps
} from "./daily.mjs"
import { checkPicture, PICTURE_CHECK_VERSION } from "./picture-check.mjs"
import { hiddenIds, isPending, renderReview } from "./review.mjs"
import { writeDrafts } from "./social.mjs"
import {
  engineHome,
  isDue,
  loadConfig,
  loadState,
  prune,
  releaseLock,
  saveState,
  takeLock
} from "./store.mjs"
import {
  inventedNumbers,
  isBaitTitle,
  parseReply,
  runClaude,
  summarise
} from "./summarise.mjs"

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = join(HERE, "..")
const MAX_AGE_MS = 3 * 86_400_000
const MAX_IMAGE_TRIES = 3

export function parseArgs(argv) {
  const opts = {
    dryRun: false,
    summarise: true,
    publish: true,
    limit: null,
    sources: null
  }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === "--dry-run") opts.dryRun = true
    else if (a === "--no-summarise") opts.summarise = false
    else if (a === "--no-publish") opts.publish = false
    else if (a === "--limit") opts.limit = Number(argv[++i])
    else if (a === "--sources") opts.sources = argv[++i].split(",")
  }
  return opts
}

/** Points from Hacker News, by canonical link */
function hnSignal(entries) {
  const points = new Map()
  for (const e of entries) {
    const m = /Points:\s*(\d+)/i.exec(e.description)
    points.set(canonicalUrl(e.url), m ? Number(m[1]) : 200)
  }
  return points
}

/**
 * Before robots.txt wildcards were read properly, rules like `Disallow: *s=`
 * blocked whole sites and backed them off for days. Clears those counts once.
 */
export function resetOldFailures(state) {
  if (state.robotsReader === 2) return state
  for (const st of Object.values(state.sources ?? {})) {
    // fetch them on the next run rather than a day later
    if (st.failures) delete st.lastChecked
    delete st.failures
  }
  state.robotsReader = 2
  return state
}

/** New, recent, story-like entries from the sources that are due */
async function collect({ sources, state, fetcher, log, now }) {
  const results = await mapLimit(sources, 6, async (source) => {
    const st = state.sources[source.id] ?? {}
    const res = await fetcher.get(source.url, st)
    st.lastChecked = new Date(now).toISOString()
    state.sources[source.id] = st
    if (res.status === 304) return []
    if (res.status !== 200) {
      st.lastError = res.blocked ? "robots.txt" : `HTTP ${res.status}`
      // robots.txt is read again each day, so a block isn't backed off
      if (!res.blocked) st.failures = (st.failures ?? 0) + 1
      log(
        `  ${source.id}: ${res.blocked ? "blocked by robots.txt" : st.lastError}`
      )
      return []
    }
    st.failures = 0
    delete st.lastError
    st.etag = res.etag
    st.lastModified = res.lastModified
    return parseFeed(res.body).map((e) => ({ ...e, source }))
  })
  const entries = results.flatMap((r) => (Array.isArray(r) ? r : []))
  const signal = hnSignal(entries.filter((e) => e.source.role === "signal"))
  // every report (from story and coverage-only feeds) can be a second source
  // for a long read; coverage-only feeds never become stories themselves
  indexReports(
    state,
    entries
      .filter((e) => e.source.role !== "signal")
      .map((e) => ({ ...e, url: canonicalUrl(e.url), source: e.source.name })),
    now
  )
  const fresh = []
  for (const e of entries) {
    if (e.source.role === "signal" || e.source.role === "coverage") continue
    const url = canonicalUrl(e.url)
    const age = now - (Date.parse(e.publishedAt) || now)
    if (!url || state.seen[url] || age > MAX_AGE_MS || ignoreReason(e)) continue
    state.seen[url] = new Date(now).toISOString()
    countSource(
      state,
      new Date(now).toISOString().slice(0, 10),
      e.source.id,
      "seen"
    )
    fresh.push({
      url,
      title: e.title,
      description: e.description,
      publishedAt: e.publishedAt || new Date(now).toISOString(),
      source: e.source.name,
      sourceId: e.source.id,
      sourceKind: e.source.kind,
      tier: e.source.tier,
      topics: e.source.topics,
      ...(e.source.region ? { region: e.source.region } : {}),
      hnPoints: signal.get(url) ?? 0,
      ...(e.rights ? { rights: e.rights } : {})
    })
  }
  return fresh
}

function fallbackStory(candidate, topics) {
  const text = limitWords(candidate.description, 120)
  if (text.split(/\s+/).length < 25) return null
  return {
    title: candidate.title.slice(0, 120),
    summary: limitWords(text, 40).slice(0, 260),
    body: text,
    kind: "news",
    topics: candidate.topics.filter((t) => topics.includes(t)).slice(0, 2),
    cover: { motif: "pages" },
    excerpt: true
  }
}

/** The CLI on your computer, the API in the cloud, or none (excerpts only) */
/** @param {{ summariser: string }} config @param {Record<string, string | undefined>} [env] */
/**
 * The model for long reads: Gemini's stronger free model (it is slower and
 * often busy, so it gets more time and retries), else the summariser itself
 */
export function longReadRunner(runner, config) {
  if (!runner) return null
  if (runner === runGemini) {
    return withRetry(
      (prompt) =>
        runGemini(prompt, {
          model: config.longReadModel,
          maxOutputTokens: 16000,
          timeoutMs: 300_000
        }),
      { tries: 4, waitMs: 30_000 }
    )
  }
  return withRetry(
    (prompt) =>
      runner(prompt, { command: config.claudeCommand, model: config.model }),
    { tries: 2 }
  )
}

export function pickRunner(config, env = process.env) {
  const { summariser } = config
  if (summariser === "claude") return runClaude
  if ((summariser === "gemini" || summariser === "auto") && env.GEMINI_API_KEY)
    return runGemini
  if ((summariser === "api" || summariser === "auto") && env.ANTHROPIC_API_KEY)
    return runApi
  return null
}

async function write({
  picks,
  opts,
  config,
  topics,
  fetcher,
  log,
  state,
  picture = async () => null
}) {
  const made = []
  const runner = pickRunner(config)
  const model = runner === runGemini ? config.geminiModel : config.model
  /** Set once the free quota is used up: the rest of the run uses excerpts */
  let limited = false
  for (const c of picks) {
    let page = null
    try {
      const res = await fetcher.get(c.url)
      page = res.status === 200 ? extractArticle(res.body) : null
    } catch {
      page = null
    }
    if (page?.paywall && (page.text ?? "").length < 800) {
      log(`  skip (paywalled): ${c.title}`)
      continue
    }
    const article = {
      ...c,
      text: page?.text ?? "",
      description: page?.description || c.description
    }
    let story = null
    if (opts.summarise && runner && !limited) {
      const related = relatedStories(
        {
          title: c.title,
          description: article.description,
          publishedAt: c.publishedAt
        },
        [...state.stories, ...made]
          .filter((s) => !s.article?.license?.startsWith("Excerpt"))
          .map((s) => s.item)
      )
      const out = await summarise(article, {
        topics,
        run: runner,
        config: { command: config.claudeCommand, model },
        related
      })
      if (out.skipped) log(`  not kept: ${c.title} (${out.skipped})`)
      if (out.error) log(`  summary failed: ${c.title} (${out.error})`)
      story = out.story
      if (out.error?.startsWith("rate limited")) {
        limited = true
        story = fallbackStory(article, topics)
      }
    } else {
      story = fallbackStory(article, topics)
    }
    if (!story?.topics?.length) continue
    // the same event from another site, already in the feed
    const twin = findTwin(
      {
        title: story.title,
        summary: story.summary,
        tags: story.tags ? tagList(story.tags) : [],
        publishedAt: c.publishedAt
      },
      [...state.stories, ...made].map((s) => s.item)
    )
    if (twin) {
      log(`  same story as ${twin.id}: ${story.title}`)
      const entry = state.stories.find((s) => s.item.id === twin.id)
      if (entry)
        addCoverage(entry, [
          { source: c.source, url: c.url },
          ...(c.coverage ?? [])
        ])
      continue
    }
    const id = storyId(story.title, c.publishedAt)
    const found = await picture(story, c, page, id)
    made.push({
      ...toFeedEntry(id, c, story, page, found ?? undefined),
      score: c.score,
      sourceId: c.sourceId,
      // the site's own headline, kept in the state only: the last resort when
      // a short headline can't be written
      ...(story.title !== c.title ? { originalTitle: c.title } : {}),
      // new stories wait for your approval before the site and posts show them
      ...(config.requireApproval ? { approved: false } : {}),
      ...(story.social && Object.keys(story.social).length
        ? { social: story.social }
        : {}),
      ...(c.region ? { region: c.region } : {}),
      ...(story.imageQuery ? { imageQuery: story.imageQuery } : {}),
      ...(found?.imageSource === "ai" ? { aiKeyedV4: true } : {}),
      ...(found?.imageOrigin ? { imageOrigin: found.imageOrigin } : {}),
      ...(found?.pictureCheck ? { pictureCheck: found.pictureCheck } : {}),
      ...(story.quality
        ? { quality: story.quality, rubric: RUBRIC_VERSION }
        : {}),
      ...(found ? {} : { pictureTries: 1 }),
      ...(c.rights ? { rights: c.rights } : {}),
      ...(c.coverage?.length ? { coverage: c.coverage.slice(0, 10) } : {})
    })
    log(`  + ${id}`)
  }
  state.stories.push(...made)
  return made
}

/**
 * Stories published as excerpts (no key yet, or the quota ran out) get a real
 * summary once there's room: newest first, keeping their id so links stay.
 * (Stories that only lack tags are left to retagStories.)
 */
export async function upgradeExcerpts({
  state,
  room,
  runner,
  model,
  config,
  topics,
  fetcher,
  log,
  picture = async () => null
}) {
  if (!runner || room <= 0) return 0
  const excerpts = state.stories
    .filter((s) => s.article.license.startsWith("Excerpt") && !s.upgradeTried)
    .sort((a, b) => b.item.publishedAt.localeCompare(a.item.publishedAt))
    .slice(0, room)
  let upgraded = 0
  for (const entry of excerpts) {
    const { item, article } = entry
    let page = null
    try {
      const res = await fetcher.get(article.sourceUrl)
      page = res.status === 200 ? extractArticle(res.body) : null
    } catch {
      page = null
    }
    if (!page?.text) {
      log(`  can't re-read: ${item.id}`)
      continue
    }
    const candidate = {
      url: article.sourceUrl,
      title: item.title,
      source: item.source,
      publishedAt: item.publishedAt,
      topics: item.topics,
      alsoCoveredBy: item.alsoCoveredBy,
      description: page.description || article.body,
      text: page.text
    }
    const out = await summarise(candidate, {
      topics,
      run: runner,
      config: { command: config.claudeCommand, model }
    })
    if (out.error) log(`  upgrade failed: ${item.id} (${out.error})`)
    if (out.skipped) log(`  upgrade not kept: ${item.id} (${out.skipped})`)
    if (out.error?.startsWith("rate limited")) break
    if (!out.story?.topics?.length) {
      // the model judged it not worth a summary: don't spend quota on it again
      if (out.skipped) entry.upgradeTried = true
      continue
    }
    const found = await picture(out.story, candidate, page, item.id)
    Object.assign(
      entry,
      toFeedEntry(item.id, candidate, out.story, page, found ?? undefined),
      out.story.imageQuery ? { imageQuery: out.story.imageQuery } : {},
      out.story.social && Object.keys(out.story.social).length
        ? { social: out.story.social }
        : {},
      found?.imageSource === "ai" ? { aiKeyedV4: true } : {},
      found?.imageOrigin ? { imageOrigin: found.imageOrigin } : {},
      found?.pictureCheck ? { pictureCheck: found.pictureCheck } : {},
      out.story.quality
        ? { quality: out.story.quality, rubric: RUBRIC_VERSION }
        : {},
      found ? {} : { pictureTries: (entry.pictureTries ?? 0) + 1 }
    )
    upgraded++
    log(`  ↑ ${item.id}`)
  }
  return upgraded
}

/** Tries per story at tagging before giving up on it */
export const MAX_TAG_TRIES = 3

/**
 * Stories without tags (published before tags, or whose summary came back
 * without them) get tags from a short prompt on their title and summary:
 * newest first, a few tries each over later runs. Cheap: no page is fetched
 * and the summary is kept. Their picture search words come from the new tags.
 */
export async function retagStories({
  state,
  limit,
  runner,
  model,
  config = {},
  log = () => {}
}) {
  if (!runner || limit <= 0) return 0
  const untagged = state.stories
    .filter((s) => !s.item.tags?.length && (s.tagTries ?? 0) < MAX_TAG_TRIES)
    .sort((a, b) => b.item.publishedAt.localeCompare(a.item.publishedAt))
    .slice(0, limit)
  let tagged = 0
  for (const entry of untagged) {
    entry.tagTries = (entry.tagTries ?? 0) + 1
    const prompt = retagPrompt({
      title: entry.item.title,
      summary: entry.item.summary || entry.article.body?.slice(0, 1200) || "",
      topics: entry.item.topics,
      source: entry.item.source
    })
    let tags = {}
    try {
      const reply = parseReply(
        await runner(prompt, { command: config.claudeCommand, model })
      )
      tags = normaliseTags(reply?.tags)
    } catch (error) {
      log(`  tags failed: ${entry.item.id} (${error.message})`)
      if (error.message.startsWith("rate limited")) break
      continue
    }
    if (!Object.keys(tags).length) {
      log(`  no tags: ${entry.item.id}`)
      continue
    }
    entry.item.tags = tagList(tags)
    if (tags.visual && !entry.imageQuery) entry.imageQuery = tags.visual
    tagged++
    log(`  # ${entry.item.id}`)
  }
  return tagged
}

/** Tries per story at a short headline before using the site's own */
export const MAX_RETITLE_TRIES = 3

/**
 * Stories whose headline is over ten words and that have no short one (from
 * before short headlines, or whose summary sent none that fits) get one: up
 * to `limit` stories, newest first, in ONE prompt. A short headline must be
 * 3–10 words, not bait, and use no number the story doesn't. After three
 * failed tries the site's own headline is used if it fits. The full headline
 * is kept for the story page.
 */
export async function retitleStories({
  state,
  limit,
  runner,
  model,
  config = {},
  log = () => {}
}) {
  if (!runner || limit <= 0) return 0
  const long = state.stories
    .filter((s) => !s.item.shortTitle && !fitsHeadline(s.item.title))
    .sort((a, b) => b.item.publishedAt.localeCompare(a.item.publishedAt))
  for (const entry of long) {
    if ((entry.retitleTries ?? 0) < MAX_RETITLE_TRIES) continue
    const original = cleanShortTitle(entry.originalTitle, isBaitTitle)
    if (original) entry.item.shortTitle = original
  }
  const due = long
    .filter((s) => (s.retitleTries ?? 0) < MAX_RETITLE_TRIES)
    .slice(0, limit)
  if (!due.length) return 0
  for (const entry of due) entry.retitleTries = (entry.retitleTries ?? 0) + 1
  let reply
  try {
    reply = parseReply(
      await runner(
        retitlePrompt(
          due.map((s) => ({
            title: s.item.title,
            summary: s.item.summary || s.article?.short || ""
          }))
        ),
        { command: config.claudeCommand, model }
      )
    )
  } catch (error) {
    log(`  short headlines failed (${error.message})`)
    return 0
  }
  let fixed = 0
  for (const t of Array.isArray(reply?.titles) ? reply.titles : []) {
    const entry = due[Number(t?.n) - 1]
    const short = cleanShortTitle(t?.title, isBaitTitle)
    if (!entry || !short) continue
    const known = [
      entry.item.title,
      entry.item.summary,
      entry.article?.body,
      entry.article?.short
    ].join(" ")
    if (inventedNumbers({ title: short }, known).length) continue
    entry.item.shortTitle = short
    delete entry.retitleTries
    fixed++
    log(`  ✂ ${entry.item.id}: ${short}`)
  }
  return fixed
}

/** Tries per story at a gist before giving up (the card shows the summary) */
export const MAX_GIST_TRIES = 3

/**
 * Stories without a card gist (from before gists, long reads that sent none,
 * or a reply of the wrong length) get one from our own text: up to `limit`
 * stories, newest first, in ONE prompt. A gist must be 45–110 words and use
 * no number the story doesn't. Excerpts are left until they have a summary.
 */
export async function gistStories({
  state,
  limit,
  runner,
  model,
  config = {},
  log = () => {}
}) {
  if (!runner || limit <= 0) return 0
  const due = state.stories
    .filter(
      (s) =>
        !s.item.gist &&
        !s.article?.license?.startsWith("Excerpt") &&
        (s.gistTries ?? 0) < MAX_GIST_TRIES
    )
    .sort((a, b) => b.item.publishedAt.localeCompare(a.item.publishedAt))
    .slice(0, limit)
  if (!due.length) return 0
  for (const entry of due) entry.gistTries = (entry.gistTries ?? 0) + 1
  const textOf = (s) =>
    [s.item.summary, s.article?.body].filter(Boolean).join("\n\n")
  let reply
  try {
    reply = parseReply(
      await runner(
        gistPrompt(due.map((s) => ({ title: s.item.title, text: textOf(s) }))),
        { command: config.claudeCommand, model }
      )
    )
  } catch (error) {
    log(`  gists failed (${error.message})`)
    return 0
  }
  let written = 0
  for (const g of Array.isArray(reply?.gists) ? reply.gists : []) {
    const entry = due[Number(g?.n) - 1]
    const gist = cleanGist(g?.gist)
    if (!entry || !gist) continue
    const known = `${entry.item.title} ${textOf(entry)}`
    if (inventedNumbers({ summary: gist }, known).length) continue
    entry.item.gist = gist
    delete entry.gistTries
    written++
  }
  return written
}

/** Tries per story at grading before giving up on it */
export const MAX_GRADE_TRIES = 3

/** No more tries: grading (or grading again) failed too often */
function gaveUpGrading(s) {
  return gradeOf(s.quality)
    ? (s.regradeTries ?? 0) >= MAX_GRADE_TRIES
    : (s.gradeTries ?? 0) >= MAX_GRADE_TRIES
}

/**
 * Stories published before grading (and upgraded excerpts without a grade)
 * get one from a short prompt, newest first. Weak ones are dropped by tidyFeed.
 */
export async function gradeStories({
  state,
  limit,
  runner,
  model,
  config = {},
  log = () => {}
}) {
  if (!runner || limit <= 0) return 0
  const excerpt = (s) => s.article?.license?.startsWith("Excerpt")
  const ungraded = state.stories
    .filter((s) => needsGrade(s) && !excerpt(s) && !gaveUpGrading(s))
    .sort((a, b) => b.item.publishedAt.localeCompare(a.item.publishedAt))
    .slice(0, limit)
  let graded = 0
  for (const entry of ungraded) {
    const again = Boolean(gradeOf(entry.quality))
    if (again) entry.regradeTries = (entry.regradeTries ?? 0) + 1
    else entry.gradeTries = (entry.gradeTries ?? 0) + 1
    try {
      const reply = parseReply(
        await runner(
          gradePrompt({
            title: entry.item.title,
            summary: entry.item.summary,
            body: entry.article?.body,
            source: entry.item.source,
            kind: entry.item.kind,
            topics: entry.item.topics
          }),
          { command: config.claudeCommand, model }
        )
      )
      const grade = gradeOf(reply?.quality)
      if (!grade) continue
      entry.quality = grade
      entry.rubric = RUBRIC_VERSION
      graded++
      log(`  ${again ? "regraded" : "graded"} ${grade}: ${entry.item.id}`)
    } catch (error) {
      log(`  grading failed: ${entry.item.id} (${error.message})`)
      if (error.message.startsWith("rate limited")) break
    }
  }
  return graded
}

/**
 * The last check before publishing: one story per event (the better one
 * stays), and graded stories below the bar are removed. Excerpts stay in the
 * state to be summarised later but are only shown when there's no summariser.
 * Returns the stories to publish.
 */
export function tidyFeed(
  state,
  { showExcerpts = false, log = () => {}, now = Date.now() } = {}
) {
  // a creative story graded before the creative bar waits to be graded again
  const weak = state.stories.filter(
    (s) =>
      qualityProblem({ quality: s.quality, ...s.item }) &&
      !(needsGrade(s) && !gaveUpGrading(s))
  )
  for (const s of weak) {
    countSource(
      state,
      new Date(now).toISOString().slice(0, 10),
      storySourceId(s),
      "removed"
    )
    log(
      `  removed (${qualityProblem({ quality: s.quality, ...s.item })}): ${s.item.id}`
    )
  }
  const strong = state.stories.filter((s) => !weak.includes(s))
  const twins = dropTwins(strong)
  for (const { story, twin } of twins) {
    log(`  removed (same story as ${twin.item.id}): ${story.item.id}`)
    addCoverage(twin, [
      { source: story.item.source, url: story.article?.sourceUrl },
      ...(story.coverage ?? [])
    ])
  }
  const gone = new Set([...weak, ...twins.map((t) => t.story)])
  state.stories = state.stories.filter((s) => !gone.has(s))
  return state.stories.filter(
    (s) => showExcerpts || !s.article?.license?.startsWith("Excerpt")
  )
}

/** Clears a story's picture so later runs look for another */
function dropPicture(entry) {
  Object.assign(entry.item, { image: "", imageAlt: "" })
  delete entry.item.imageCredit
  Object.assign(entry.article, { image: "", imageAlt: "" })
  delete entry.imageOrigin
  delete entry.pictureCheck
  entry.pictureTries = 0
}

/** Pictures turned down are remembered (the newest 500) so no story picks them again */
const MAX_REJECTED = 500
export function rememberRejected(state, address) {
  if (!address) return
  const list = (state.rejectedPictures ??= [])
  if (!list.includes(address)) list.push(address)
  if (list.length > MAX_REJECTED) list.splice(0, list.length - MAX_REJECTED)
}

/** What a story's picture should show, for the picture check */
export const pictureSubject = (story) =>
  String(story.tags?.visual || story.imageQuery || story.title || "").trim()

/**
 * Published pictures not yet looked at (made before the picture check, or
 * when a run's looks ran out) are looked at now, newest first. A picture that
 * fails the bar is taken down and remembered, so backfillImages looks for
 * another. `check(found, story)` is the run's picture check.
 */
export async function recheckPictures({ state, limit, check, log = () => {} }) {
  if (limit <= 0) return 0
  const due = state.stories
    .filter(
      (s) =>
        s.item.image &&
        !(s.pictureCheck?.checked && s.pictureCheck.v >= PICTURE_CHECK_VERSION)
    )
    .sort((a, b) => b.item.publishedAt.localeCompare(a.item.publishedAt))
    .slice(0, limit)
  let dropped = 0
  for (const entry of due) {
    const { item } = entry
    const story = {
      title: item.title,
      imageQuery: entry.imageQuery,
      tags: tagsFromList(item.tags)
    }
    const found = {
      image: item.image,
      imageOrigin: entry.imageOrigin,
      imageAlt: item.imageAlt
    }
    const verdict = await check(found, story)
    if (!verdict.ok) {
      log(`  picture taken down (${verdict.why}): ${item.id}`)
      rememberRejected(state, entry.imageOrigin ?? item.image)
      dropPicture(entry)
      dropped++
    } else if (verdict.checked) {
      entry.pictureCheck = { v: PICTURE_CHECK_VERSION, checked: true }
    }
  }
  return dropped
}

/**
 * Library photos still linked from the library's own site (made before copies
 * were saved): a photo that fits the story is saved on the site; one that
 * doesn't (a cartoon, a logo, or nothing to do with the visual tag) is dropped
 * so the story looks again. `save(url, id)` returns the site address.
 */
export async function localiseImages({
  state,
  siteUrl,
  save,
  limit = 20,
  log = () => {}
}) {
  let done = 0
  for (const entry of state.stories) {
    if (done >= limit) break
    const { item } = entry
    const linked =
      item.image &&
      !item.image.startsWith(`${siteUrl}/`) &&
      /^(Photo|Image): /.test(item.imageCredit ?? "")
    if (!linked) continue
    done++
    const visual = tagsFromList(item.tags).visual ?? entry.imageQuery ?? ""
    if (!fitsStory(visual, item.imageAlt)) {
      log(`  picture didn't fit, looking again: ${item.id}`)
      dropPicture(entry)
      continue
    }
    try {
      const origin = item.image
      const image = await save(origin, item.id)
      Object.assign(item, { image })
      Object.assign(entry.article, { image })
      entry.imageOrigin = origin
      log(`  picture saved on the site: ${item.id}`)
    } catch (error) {
      log(
        `  couldn't save picture, looking again: ${item.id} (${error.message})`
      )
      dropPicture(entry)
    }
  }
  return done
}

/**
 * Stories with no picture yet (published before pictures, or when every
 * source failed) get a few tries over later runs, newest first.
 */
export async function backfillImages({
  state,
  limit,
  picture,
  log,
  env = process.env
}) {
  // AI pictures made without a token (or before the keyed endpoint) carry a
  // watermark: take them down so they're drawn again
  for (const entry of state.stories) {
    const watermarked =
      entry.item.imageCredit === "AI-generated illustration" &&
      (!env.POLLINATIONS_TOKEN || !entry.aiKeyedV4)
    if (!watermarked) continue
    Object.assign(entry.item, { image: "", imageAlt: "" })
    delete entry.item.imageCredit
    Object.assign(entry.article, { image: "", imageAlt: "" })
    entry.pictureTries = 0
  }
  // the same library picture on two stories: the older story looks again
  // (saved copies differ by name, so compare the library's own address)
  const seen = new Set()
  const newestFirst = [...state.stories].sort((a, b) =>
    b.item.publishedAt.localeCompare(a.item.publishedAt)
  )
  for (const entry of newestFirst) {
    const image = entry.imageOrigin ?? entry.item.image
    if (!entry.item.image) continue
    if (seen.has(image)) {
      Object.assign(entry.item, { image: "", imageAlt: "" })
      delete entry.item.imageCredit
      Object.assign(entry.article, { image: "", imageAlt: "" })
      entry.pictureTries = 0
    }
    seen.add(image)
  }
  if (limit <= 0) return 0
  const bare = state.stories
    .filter((s) => !s.item.image && (s.pictureTries ?? 0) < MAX_IMAGE_TRIES)
    .sort((a, b) => b.item.publishedAt.localeCompare(a.item.publishedAt))
    .slice(0, limit)
  let added = 0
  for (const entry of bare) {
    const { item, article } = entry
    const story = {
      title: item.title,
      summary: item.summary,
      imageQuery: entry.imageQuery,
      tags: tagsFromList(item.tags),
      cover: item.cover,
      topics: item.topics
    }
    const found = await picture(story, { sourceId: "" }, null, item.id)
    entry.pictureTries = (entry.pictureTries ?? 0) + 1
    if (!found) continue
    const fields = {
      image: found.image,
      imageAlt: found.imageAlt,
      imageCredit: found.imageCredit
    }
    if (found.imageSource === "ai") entry.aiKeyedV4 = true
    if (found.imageOrigin) entry.imageOrigin = found.imageOrigin
    if (found.pictureCheck) entry.pictureCheck = found.pictureCheck
    Object.assign(item, fields)
    Object.assign(article, { image: found.image, imageAlt: found.imageAlt })
    added++
    log(`  picture (${found.imageSource}): ${item.id}`)
  }
  return added
}

/**
 * Writes the feed, the site and the review page into the gh-pages clone, and
 * commits (and pushes) it. Pending and rejected stories get no site page.
 */
export function publishSite(
  state,
  config,
  log = () => {},
  stories = state.stories
) {
  const feed = assembleFeed(stories, join(REPO, "feed"))
  const count = writeSite(config.feedRepoDir, feed, {
    ...config,
    hidden: hiddenIds(state.stories)
  })
  writeFileSync(
    join(config.feedRepoDir, "review.html"),
    renderReview(state.stories, config)
  )
  const waiting = state.stories.filter(isPending).length
  log(
    `Published ${count} stories${waiting ? ` (${waiting} waiting for approval)` : ""}: ${gitPublish(config.feedRepoDir, { push: config.push })}`
  )
}

export async function main(argv = process.argv.slice(2)) {
  const opts = parseArgs(argv)
  const home = engineHome()
  mkdirSync(home, { recursive: true })
  const config = loadConfig(home)
  const logFile = join(home, "engine.log")
  const log = (line) => {
    console.log(line)
    if (!opts.dryRun)
      appendFileSync(logFile, `${new Date().toISOString()} ${line}\n`)
  }
  if (!takeLock(home)) {
    console.log("Another run is still going; skipping this one.")
    return 0
  }
  try {
    const now = Date.now()
    const state = resetOldFailures(prune(loadState(home), now))
    const all = JSON.parse(readFileSync(join(HERE, "sources.json"), "utf8"))
    const topics = JSON.parse(
      readFileSync(join(REPO, "feed", "topics.json"), "utf8")
    ).map((t) => t.id)
    const sources = opts.sources
      ? all.filter((s) => opts.sources.includes(s.id))
      : all.filter((s) => isDue(s, state.sources[s.id], now))
    log(`Run started: ${sources.length} of ${all.length} sources due`)
    const fetcher = createFetcher({
      robotsCache: state.robots,
      userAgent: `NewTabFeedBot/1.0 (+${config.siteUrl}/about.html)`
    })
    const runner = opts.summarise ? pickRunner(config) : null
    if (!runner && opts.summarise && config.summariser !== "none") {
      log(
        "No summariser key (GEMINI_API_KEY or ANTHROPIC_API_KEY): publishing the sites' own descriptions instead of summaries"
      )
    }
    const fresh = await collect({ sources, state, fetcher, log, now })
    const day = new Date(now).toISOString().slice(0, 10)
    const doneToday = state.writes[day] ?? 0
    const room = Math.max(
      0,
      Math.min(
        opts.limit ?? config.maxWritesPerRun,
        config.maxWritesPerDay - doneToday
      )
    )
    // skip what the feed already covers before spending a summary on it,
    // then take picks in turns by channel, so one busy channel can't take every slot
    const known = state.stories.map((s) => s.item)
    const unseen = rank(dedupe(fresh), {
      perSource: config.perSource,
      now
    }).filter((c) => {
      const twin = findTwin(c, known)
      if (twin) {
        log(`  already covered: ${c.title} (${twin.id})`)
        // a later report of a story we have: the long read can use it
        const entry = state.stories.find((s) => s.item.id === twin.id)
        if (entry)
          addCoverage(entry, [
            { source: c.source, url: c.url },
            ...(c.coverage ?? [])
          ])
      }
      return !twin
    })
    // no outlet takes over a day, and film, music, games and art get a few strong stories
    const capped = withinDailyCaps(unseen, state, day, {
      perSource: config.perSourcePerDay,
      perCreative: config.creativePerChannelPerDay
    })
    const picks = balancePicks(capped, room)
    log(`${fresh.length} new articles, ${picks.length} picked`)
    if (opts.dryRun) {
      for (const p of picks)
        console.log(`  [${p.score}] ${p.source}: ${p.title}`)
      return 0
    }
    const budget = {
      ai: config.aiImagesPerRun,
      looks: config.pictureLooksPerRun
    }
    // one picture per story: skip those already on another story, and those turned down
    const avoid = new Set([
      ...state.stories
        .map((s) => s.imageOrigin ?? s.item.image)
        .filter(Boolean),
      ...(state.rejectedPictures ?? [])
    ])
    const userAgent = `NewTabFeedBot/1.0 (+${config.siteUrl}/about.html)`
    const check = async (found, story) => {
      const verdict = await checkPicture(found, pictureSubject(story), {
        budget,
        userAgent,
        model: config.geminiModel,
        log
      })
      if (!verdict.ok) rememberRejected(state, found.imageOrigin ?? found.image)
      return verdict
    }
    const picture = (story, candidate, page, id) =>
      findImage(story, candidate, page, {
        id,
        avoid,
        check,
        sources: config.images,
        budget,
        repoDir: opts.publish ? config.feedRepoDir : "",
        siteUrl: config.siteUrl,
        userAgent,
        log
      })
    const made = await write({
      picks,
      opts,
      config,
      topics,
      fetcher,
      log,
      state,
      picture
    })
    const upgraded = await upgradeExcerpts({
      state,
      room: room - made.length,
      runner,
      model: runner === runGemini ? config.geminiModel : config.model,
      config,
      topics,
      fetcher,
      log,
      picture
    })
    if (upgraded) log(`${upgraded} excerpts replaced with summaries`)
    state.writes[day] = doneToday + made.length + upgraded
    countWritten(state, day, made)
    const tagged = await retagStories({
      state,
      limit: config.retagPerRun,
      runner,
      model: runner === runGemini ? config.geminiModel : config.model,
      config,
      log
    })
    if (tagged) log(`${tagged} older stories got tags`)
    const graded = await gradeStories({
      state,
      limit: config.gradePerRun,
      runner,
      model: runner === runGemini ? config.geminiModel : config.model,
      config,
      log
    })
    if (graded) log(`${graded} older stories graded`)
    const longDone = state.longReads?.[day] ?? 0
    const longRoom = Math.min(
      config.longReadsPerRun,
      config.longReadsPerDay - longDone
    )
    const long = await longReads({
      state,
      limit: longRoom,
      run: longReadRunner(runner, config),
      fetcher,
      userAgent,
      now,
      log,
      saveFigure:
        opts.publish && config.feedRepoDir
          ? (url, id) =>
              saveCopy(url, {
                id,
                repoDir: config.feedRepoDir,
                siteUrl: config.siteUrl,
                userAgent
              })
          : null
    })
    if (long) {
      state.longReads = { [day]: longDone + long }
      log(`${long} long reads written`)
    }
    const retitled = await retitleStories({
      state,
      limit: config.retitlePerRun,
      runner,
      model: runner === runGemini ? config.geminiModel : config.model,
      config,
      log
    })
    if (retitled) log(`${retitled} short headlines written`)
    const gisted = await gistStories({
      state,
      limit: config.gistPerRun,
      runner,
      model: runner === runGemini ? config.geminiModel : config.model,
      config,
      log
    })
    if (gisted) log(`${gisted} card gists written`)
    const takenDown = await recheckPictures({
      state,
      limit: config.pictureRecheckPerRun,
      check,
      log
    })
    if (takenDown) log(`${takenDown} pictures taken down by the picture check`)
    if (opts.publish && config.feedRepoDir) {
      await localiseImages({
        state,
        siteUrl: config.siteUrl,
        log,
        save: (url, id) =>
          saveCopy(url, {
            id,
            repoDir: config.feedRepoDir,
            siteUrl: config.siteUrl,
            userAgent: `NewTabFeedBot/1.0 (+${config.siteUrl}/about.html)`
          })
      })
    }
    const pictured = await backfillImages({
      state,
      limit: config.imageBackfillPerRun,
      picture,
      log
    })
    if (pictured) log(`${pictured} older stories got a picture`)
    const shown = tidyFeed(state, { showExcerpts: !runner, log, now })
    pruneDaily(state, now)
    writeFileSync(join(home, "source-report.md"), sourceReport(state, all, now))
    for (const file of writeDrafts(home, shown, state.social, config)) {
      log(`Social drafts: ${file}`)
    }
    saveState(home, state)
    if (opts.publish && config.feedRepoDir) {
      publishSite(state, config, log, shown)
    } else if (opts.publish) {
      log(
        'Not published: set "feedRepoDir" in config.json to your gh-pages clone'
      )
    }
    return 0
  } catch (error) {
    log(`Run failed: ${error.stack ?? error}`)
    return 1
  } finally {
    releaseLock(home)
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().then((code) => process.exit(code))
}
