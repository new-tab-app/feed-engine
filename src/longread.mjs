/**
 * @file longread.mjs
 * @description Turns the day's strongest stories into long reads, automatically.
 *
 * Each run takes the best-scored stories of the last day and a half that have
 * no long read yet, and for each one:
 * 1. gathers other reports of the same event: the ones kept as `coverage`
 *    when the engine merged twins, then matches in the three-day index of
 *    everything our feeds published (`state.reports`, which also takes the
 *    coverage-only feeds in sources.json: broad news sites that are read but
 *    never become stories), then, if still short, one GDELT search (free for
 *    any use; its terms ask for at most one request every five seconds);
 * 2. reads them through the engine's fetcher, so robots.txt is respected;
 * 3. adds a short Wikipedia background for the story's main organisation;
 * 4. for a paper under CC BY, CC BY-SA or CC0, offers its figures (figures.mjs);
 * 5. writes, checks, fact-checks and repairs the story (story.mjs), and
 *    replaces the short summary with it, keeping the story's id.
 *
 * A story that cannot get two readable sources (one for a paper) keeps its
 * short summary; it is tried again in a later run, at most twice.
 */
import { extractArticle } from "./parse.mjs"
import { likeness, sameEvent, similarity, titleWords } from "./filter.mjs"
import { cleanGist } from "./gist.mjs"
import { cleanShortTitle } from "./headline.mjs"
import { isBaitTitle } from "./summarise.mjs"
import {
  arxivId,
  candidateFigures,
  chosenFigures,
  figuresIn,
  reusableLicence
} from "./figures.mjs"
import { storyText, writeLongStory } from "./story.mjs"

/** Stories this recent can be in today's edition */
export const LONG_READ_HOURS = 36
export const MAX_LONG_READ_TRIES = 2
/** Other reports read per story, besides the original */
export const MAX_OTHER_SOURCES = 3
/** One source alone makes a long read only when it is this long: the story
 * then stays well under half the length of what it draws on */
export const MIN_SOLE_SOURCE_WORDS = 1100
/** Reports shorter than this add little */
const MIN_SOURCE_WORDS = 250
const MAX_COVERAGE = 10
const WORDS_PER_MINUTE = 220

const words = (text) =>
  String(text ?? "")
    .split(/\s+/)
    .filter(Boolean).length
const isExcerpt = (s) => s.article?.license?.startsWith("Excerpt") ?? false

/**
 * Adds other reports of the same event to a story entry's coverage,
 * once per address, skipping its own, at most ten.
 */
export function addCoverage(entry, reports) {
  const own = entry.article?.sourceUrl
  const list = entry.coverage ?? []
  for (const r of reports ?? []) {
    if (!r?.url || r.url === own || list.some((c) => c.url === r.url)) continue
    if (list.length >= MAX_COVERAGE) break
    list.push({ source: r.source, url: r.url })
  }
  if (list.length) entry.coverage = list
  return entry
}

/** Reports kept in the index: four days, at most this many */
const REPORT_DAYS = 4
const MAX_REPORTS = 4000

/**
 * Adds what the feeds published this run to the index of recent reports
 * (title, address, source, date and the start of the description), once per
 * address, dropping those older than four days.
 */
export function indexReports(state, entries, now = Date.now()) {
  const since = now - REPORT_DAYS * 86_400_000
  const byUrl = new Map(
    (state.reports ?? [])
      .filter((r) => Date.parse(r.publishedAt) >= since)
      .map((r) => [r.url, r])
  )
  for (const e of entries) {
    const at = Date.parse(e.publishedAt) || now
    if (!e.url || !e.title || at < since || byUrl.has(e.url)) continue
    byUrl.set(e.url, {
      url: e.url,
      title: e.title,
      source: e.source,
      publishedAt: new Date(at).toISOString(),
      description: String(e.description ?? "").slice(0, 300)
    })
  }
  state.reports = [...byUrl.values()]
    .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt))
    .slice(0, MAX_REPORTS)
  return state.reports.length
}

/** Reports in the index about the same event as the story, from other sites */
export function matchingReports(entry, reports = []) {
  const story = {
    title: entry.item.title,
    summary: entry.item.summary,
    tags: entry.item.tags,
    publishedAt: entry.item.publishedAt
  }
  const own = hostOf(entry.article?.sourceUrl)
  const pool = reports.filter((r) => r.url && hostOf(r.url) !== own)
  if (!pool.length) return []
  const like = likeness([story, ...pool])
  return pool
    .filter((r) => sameEvent(story, r, like))
    .map((r) => ({ source: r.source, url: r.url, publishedAt: r.publishedAt }))
}

/** The stories worth a long read now: recent, real summaries, best first */
export function longReadCandidates(stories, { now = Date.now(), limit = 2 }) {
  const since = now - LONG_READ_HOURS * 3_600_000
  return stories
    .filter(
      (s) =>
        !s.longRead &&
        !isExcerpt(s) &&
        (s.longReadTries ?? 0) < MAX_LONG_READ_TRIES &&
        (s.quality ?? 3) >= 3 &&
        Date.parse(s.item.publishedAt) >= since
    )
    .sort(
      (a, b) =>
        (b.score ?? 0) +
        (b.quality ?? 3) * 5 -
        ((a.score ?? 0) + (a.quality ?? 3) * 5)
    )
    .slice(0, limit)
}

/** A GDELT search for the same event in the last three days, in English */
export function gdeltUrl(title) {
  const terms = [...titleWords(title)]
    .sort((a, b) => b.length - a.length)
    .slice(0, 5)
  const query = `${terms.join(" ")} sourcelang:english`
  return `https://api.gdeltproject.org/api/v2/doc/doc?query=${encodeURIComponent(query)}&mode=artlist&format=json&timespan=3d&maxrecords=20&sort=hybridrel`
}

const GDELT_GAP_MS = 6_000
let lastGdelt = 0

/** Other reports from GDELT whose headline matches; [] when it is busy */
export async function gdeltCoverage(
  entry,
  {
    fetchImpl = fetch,
    gapMs = GDELT_GAP_MS,
    userAgent = "NewTabFeedBot/1.0"
  } = {}
) {
  const wait = lastGdelt + gapMs - Date.now()
  if (wait > 0) await new Promise((r) => setTimeout(r, wait))
  lastGdelt = Date.now()
  try {
    const res = await fetchImpl(gdeltUrl(entry.item.title), {
      headers: { "user-agent": userAgent },
      signal: AbortSignal.timeout(20_000)
    })
    if (!res.ok) return []
    const data = JSON.parse(await res.text())
    const ownHost = hostOf(entry.article?.sourceUrl)
    return (data.articles ?? [])
      .filter(
        (a) =>
          /^https:\/\//.test(a.url ?? "") &&
          hostOf(a.url) !== ownHost &&
          similarity(a.title ?? "", entry.item.title) >= 0.25
      )
      .map((a) => ({ source: a.domain || hostOf(a.url), url: a.url }))
  } catch {
    return []
  }
}

function hostOf(url) {
  try {
    return new URL(url).host.replace(/^www\./, "")
  } catch {
    return ""
  }
}

/** Reads a page through the fetcher; null unless it is real, open prose */
export async function readReport(report, { fetcher, kind = "report" }) {
  try {
    const res = await fetcher.get(report.url)
    if (res.status !== 200) return null
    const page = extractArticle(res.body)
    const text = page?.text ?? ""
    if (page?.paywall && words(text) < 400) return null
    if (words(text) < MIN_SOURCE_WORDS) return null
    return {
      name: report.source,
      url: report.url,
      kind,
      publishedAt: report.publishedAt,
      author: page.author ?? "",
      text
    }
  } catch {
    return null
  }
}

/**
 * An arXiv paper's HTML version, read through the fetcher (arXiv allows /html):
 * its full text as a source, and its figures when the licence allows reuse.
 */
export async function readPaper(entry, { fetcher }) {
  const id = arxivId(entry.article?.sourceUrl)
  const licence = reusableLicence(entry.rights)
  const none = { id, licence, figures: [], source: null }
  if (!id) return none
  const url = `https://arxiv.org/html/${id}`
  try {
    const res = await fetcher.get(url)
    if (res.status !== 200) return none
    const text = extractArticle(res.body).text ?? ""
    return {
      id,
      licence,
      figures: licence ? candidateFigures(figuresIn(res.body, url)) : [],
      source:
        words(text) >= MIN_SOURCE_WORDS
          ? {
              name: `${entry.item.source}: full paper`,
              url,
              kind: "the research paper, full text",
              text
            }
          : null
    }
  } catch {
    return none
  }
}

/** The story's main organisation from its tags ("entity:the lego group") */
export function entityOf(item) {
  const tag = (item.tags ?? []).find((t) => t.startsWith("entity:"))
  return tag ? tag.slice("entity:".length).trim() : ""
}

/** A short Wikipedia summary of the story's organisation, as a source; or null */
export async function wikiBackground(
  item,
  { fetchImpl = fetch, userAgent = "NewTabFeedBot/1.0" } = {}
) {
  const entity = entityOf(item)
  if (!entity) return null
  const title = entity.replace(/^the /, "").replace(/\s+/g, "_")
  try {
    const res = await fetchImpl(
      `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title)}?redirect=true`,
      {
        headers: { "user-agent": userAgent },
        signal: AbortSignal.timeout(15_000)
      }
    )
    if (!res.ok) return null
    const data = await res.json()
    if (data.type !== "standard" || words(data.extract) < 25) return null
    return {
      name: `Wikipedia: ${data.title}`,
      url: data.content_urls?.desktop?.page ?? "",
      kind: "reference",
      text: data.extract
    }
  } catch {
    return null
  }
}

/** Waits and tries again when the model is busy (503) or slow; stops on a used-up quota */
export function withRetry(task, { tries = 3, waitMs = 20_000 } = {}) {
  return async (prompt) => {
    let last
    for (let attempt = 1; attempt <= tries; attempt++) {
      try {
        return await task(prompt)
      } catch (error) {
        last = error
        if (error.name === "RateLimitError") throw error
        if (attempt < tries)
          await new Promise((r) => setTimeout(r, attempt * waitMs))
      }
    }
    throw last
  }
}

/** The story as Markdown: the opening, then each headed part */
export function storyMarkdown(story) {
  return story.sections
    .map((s) => (s.heading ? `## ${s.heading}\n\n${s.body}` : s.body))
    .join("\n\n")
    .trim()
}

/** Puts the long read in place of the short summary; the id stays */
export function applyLongRead(entry, story, { sources, figures = [] }) {
  const body = storyMarkdown(story)
  const title = story.title
  // the long read's short headline, or the one the story already had
  const shortTitle =
    cleanShortTitle(story.shortTitle, isBaitTitle) ?? entry.item.shortTitle
  // the card's gist: the long read's; the short summary's would describe less
  // than the story now says, so without one the story waits for gistStories
  const gist = cleanGist(story.gist)
  if (!gist) delete entry.item.gist
  // the why-it-matters line: the long read's, or the one the short summary wrote
  const why =
    typeof story.whyItMatters === "string" &&
    story.whyItMatters.trim() &&
    story.whyItMatters.length <= 200
      ? story.whyItMatters.trim()
      : entry.item.whyItMatters ?? entry.article?.whyItMatters
  const readMinutes = Math.max(
    1,
    Math.round(words(storyText(story)) / WORDS_PER_MINUTE)
  )
  entry.item = {
    ...entry.item,
    title,
    ...(shortTitle ? { shortTitle } : {}),
    ...(why ? { whyItMatters: why } : {}),
    ...(gist ? { gist } : {}),
    summary: story.short,
    readMinutes
  }
  entry.article = {
    ...entry.article,
    title,
    license: figures.length
      ? "Written by New Tab from the sources listed. Quotes belong to the people named; each figure is credited under it."
      : "Written by New Tab from the sources listed. Quotes belong to the people named.",
    readMinutes,
    body,
    short: story.short,
    sections: story.sections,
    ...(story.stat ? { stat: story.stat } : {}),
    ...(story.timeline?.length ? { timeline: story.timeline } : {}),
    ...(story.pullQuote?.text ? { pullQuote: story.pullQuote } : {}),
    ...(story.remember ? { remember: story.remember } : {}),
    sources: sources
      .filter((s) => s.url)
      .map((s) => ({ label: s.name, url: s.url })),
    ...(figures.length ? { figures } : {})
  }
  // the long read replaces these; keeping them would repeat it
  delete entry.article.keyFacts
  delete entry.article.whyItMatters
  entry.longRead = true
  return entry
}

/**
 * One story's long read. `run(prompt)` is the model; `saveFigure(url, name)`
 * stores a picture on the site and returns its address. Resolves with a
 * line for the log.
 */
export async function makeLongRead(
  entry,
  {
    fetcher,
    fetchImpl = fetch,
    run,
    today,
    saveFigure = null,
    userAgent = "NewTabFeedBot/1.0",
    gdeltGapMs,
    index = []
  }
) {
  entry.longReadTries = (entry.longReadTries ?? 0) + 1
  const paper = entry.item.kind === "paper"
  const paperRead = paper
    ? await readPaper(entry, { fetcher })
    : { figures: [], source: null }
  const lead =
    paperRead.source ??
    (await readReport(
      {
        source: entry.item.source,
        url: entry.article.sourceUrl,
        publishedAt: entry.item.publishedAt
      },
      { fetcher, kind: paper ? "the research paper" : "report" }
    ))
  let reports = [...(entry.coverage ?? []), ...matchingReports(entry, index)]
  const others = []
  const want = lead ? MAX_OTHER_SOURCES : MAX_OTHER_SOURCES + 1
  const readSome = async (list) => {
    for (const r of list) {
      if (others.length >= want) break
      if (others.some((o) => hostOf(o.url) === hostOf(r.url))) continue
      const read = await readReport(r, { fetcher })
      if (read) others.push(read)
    }
  }
  await readSome(reports)
  if (others.length < 2 && !paper) {
    reports = await gdeltCoverage(entry, {
      fetchImpl,
      userAgent,
      gapMs: gdeltGapMs
    })
    addCoverage(entry, reports)
    await readSome(reports)
  }
  const sources = [lead, ...others].filter(Boolean)
  const enough =
    sources.length >= 2 ||
    paper ||
    (lead && words(lead.text) >= MIN_SOLE_SOURCE_WORDS)
  if (!sources.length || !enough) {
    return `no long read (${lead ? "no second source yet" : "original not readable"}): ${entry.item.id}`
  }
  const background = [
    await wikiBackground(entry.item, { fetchImpl, userAgent })
  ].filter(Boolean)

  const figuresOffer = saveFigure ? paperRead : { ...paperRead, figures: [] }

  const result = await writeLongStory({
    sources,
    background,
    today,
    figures: figuresOffer.figures,
    run
  })
  if (!result.story) {
    return `no long read (${result.problems.join("; ")}): ${entry.item.id}`
  }
  const figures = []
  const byline = entry.article.author || lead?.author || ""
  const authors = byline ? byline.split(/,\s*|\s+and\s+/) : []
  for (const f of chosenFigures(result.story.figures, figuresOffer, authors)) {
    try {
      const image = await saveFigure(f.src, `${entry.item.id}-fig${f.number}`)
      figures.push({
        image,
        caption: f.caption,
        credit: f.credit,
        after: f.after
      })
    } catch {
      // a figure that will not download is left out; the story stands without it
    }
  }
  applyLongRead(entry, result.story, {
    sources: [...sources, ...background],
    figures
  })
  const checked = result.unsupported?.length
    ? `, ${result.unsupported.length} claim(s) ${result.repaired ? "repaired" : "flagged"}`
    : ""
  return `long read from ${sources.length + background.length} sources${figures.length ? ` with ${figures.length} figure(s)` : ""}${checked}: ${entry.item.id}`
}

/**
 * The run's long reads: at most `limit` stories (and what is left of the
 * day's allowance). Stops early when the model's quota is used up.
 */
export async function longReads({
  state,
  limit,
  run,
  fetcher,
  fetchImpl = fetch,
  saveFigure = null,
  now = Date.now(),
  userAgent,
  gdeltGapMs,
  log = () => {}
}) {
  if (!run || limit <= 0) return 0
  const today = new Date(now).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC"
  })
  // the feed's other stories can be second sources too
  const index = [
    ...(state.reports ?? []),
    ...state.stories.map((s) => ({
      url: s.article?.sourceUrl,
      title: s.item.title,
      description: s.item.summary,
      source: s.item.source,
      publishedAt: s.item.publishedAt
    }))
  ]
  let made = 0
  // stories that cannot get sources cost no model call, so look further down
  for (const entry of longReadCandidates(state.stories, {
    now,
    limit: limit * 4
  })) {
    if (made >= limit) break
    try {
      const line = await makeLongRead(entry, {
        fetcher,
        fetchImpl,
        run,
        today,
        saveFigure,
        userAgent,
        gdeltGapMs,
        index
      })
      if (entry.longRead) made++
      log(`  ${line}`)
    } catch (error) {
      log(`  long read failed: ${entry.item.id} (${error.message})`)
      // the model was busy, not the story's fault: it may try again
      entry.longReadTries = Math.max(0, (entry.longReadTries ?? 1) - 1)
      if (error.name === "RateLimitError") break
    }
  }
  return made
}
