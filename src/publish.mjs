/**
 * @file publish.mjs
 * @description Writing the feed and the site into the gh-pages clone, and pushing it.
 *
 * Output (served by GitHub Pages):
 *   feed.json, articles/<id>.json     what the extension reads
 *   index.html, stories/<id>.html     the public site
 *   about.html, privacy.html, terms.html, lab.html, rss.xml, .nojekyll
 */
import { execFileSync } from "node:child_process"
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync
} from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

import { buildFeed } from "./feed-build.mjs"
import { renderLab } from "./lab.mjs"
import { originOf, storyOrigin } from "./origin.mjs"
import { tagList } from "./tags.mjs"
import {
  renderAbout,
  renderIndex,
  renderLegal,
  renderRss,
  renderStory
} from "./site.mjs"

/** The extension's privacy policy and terms, published with the site (sources in legal/) */
const LEGAL_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "legal")
const LEGAL_PAGES = ["privacy", "terms"]

const WORDS_PER_MINUTE = 220
const MAX_ITEMS = 200

/** Only NASA's own pictures are used, and only when they come with a description */
export function imageFor(candidate, page) {
  if (candidate.sourceId === "nasa" && page?.image && page?.imageAlt) {
    return { image: page.image, imageAlt: page.imageAlt, imageCredit: "NASA" }
  }
  return {}
}

/** The feed's item and article for a summarised story */
export function toFeedEntry(id, candidate, story, page, found) {
  const words = story.body.split(/\s+/).length
  const readMinutes = Math.max(1, Math.round(words / WORDS_PER_MINUTE))
  const picture = found ?? imageFor(candidate, page)
  const cover = {
    motif: story.cover.motif,
    ...(story.cover.word ? { word: story.cover.word } : {})
  }
  const license = story.excerpt
    ? `Excerpt from ${candidate.source}'s own feed.`
    : `Summary © New Tab. Original: ${candidate.source}.`
  const item = {
    id,
    title: story.title,
    ...(story.shortTitle ? { shortTitle: story.shortTitle } : {}),
    summary: story.summary,
    ...(story.whyItMatters ? { whyItMatters: story.whyItMatters } : {}),
    ...(story.gist ? { gist: story.gist } : {}),
    topics: story.topics,
    source: candidate.source,
    image: picture.image ?? "",
    imageAlt: picture.imageAlt ?? "",
    publishedAt: candidate.publishedAt,
    readMinutes,
    pick: false,
    kind: story.kind,
    ...(originOf(candidate.sourceKind)
      ? { origin: originOf(candidate.sourceKind) }
      : {}),
    cover,
    ...(story.tags && Object.keys(story.tags).length
      ? { tags: tagList(story.tags) }
      : {}),
    ...(picture.imageCredit ? { imageCredit: picture.imageCredit } : {}),
    ...(candidate.alsoCoveredBy?.length
      ? { alsoCoveredBy: candidate.alsoCoveredBy }
      : {})
  }
  const article = {
    id,
    title: story.title,
    author: page?.author ?? "",
    source: candidate.source,
    sourceUrl: candidate.url,
    license,
    publishedAt: candidate.publishedAt,
    image: item.image,
    imageAlt: item.imageAlt,
    readMinutes,
    body: story.body.trim(),
    ...(story.whyItMatters ? { whyItMatters: story.whyItMatters } : {}),
    ...(story.keyFacts?.length ? { keyFacts: story.keyFacts } : {}),
    ...(story.chart ? { chart: story.chart } : {})
  }
  return { item, article }
}

/**
 * The full feed: the engine's stories plus the hand-written ones in feed/,
 * newest first. The best-scored story of the last day is marked as a pick.
 */
export function assembleFeed(stories, feedDir, now = new Date()) {
  const hand = buildFeed(feedDir, now)
  if (hand.errors.length) {
    throw new Error(`feed/ has problems:\n- ${hand.errors.join("\n- ")}`)
  }
  const articles = { ...hand.articles }
  const items = [...hand.index.items]
  const taken = new Set(items.map((i) => i.id))
  for (const s of stories) {
    if (!taken.has(s.item.id)) {
      taken.add(s.item.id)
      // stories from before the card showed it carry the line in the article only
      const why = s.item.whyItMatters ?? s.article?.whyItMatters
      // stories from before origins were stored take their source's
      const origin = storyOrigin(s)
      items.push({
        ...s.item,
        ...(why ? { whyItMatters: why } : {}),
        ...(origin ? { origin } : {})
      })
      articles[s.item.id] = s.article
    }
  }
  items.sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt))
  const kept = items.slice(0, MAX_ITEMS)
  const dayAgo = now.getTime() - 86_400_000
  const best = stories
    .filter((s) => Date.parse(s.item.publishedAt) >= dayAgo)
    .sort((a, b) => (b.score ?? 0) - (a.score ?? 0))
    .slice(0, 3)
    .map((s) => s.item.id)
  for (const item of kept) {
    if (best.includes(item.id)) item.pick = true
  }
  const keptIds = new Set(kept.map((i) => i.id))
  return {
    index: { ...hand.index, generatedAt: now.toISOString(), items: kept },
    articles: Object.fromEntries(
      Object.entries(articles).filter(([id]) => keptIds.has(id))
    )
  }
}

function replaceDir(dir) {
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
}

/**
 * Writes everything into the clone; old story files are removed. Stories in
 * `hidden` (waiting for approval, or rejected) stay in the extension's feed
 * but get no page, and are left off the front page and the RSS feed.
 */
/** @param {string} repoDir @param {{ index: any, articles: any }} feed @param {{ siteUrl: string, repoUrl?: string, hidden?: Set<string> }} opts */
export function writeSite(
  repoDir,
  { index, articles },
  { siteUrl, repoUrl, hidden = new Set() }
) {
  const onSite = index.items.filter((item) => !hidden.has(item.id))
  replaceDir(join(repoDir, "articles"))
  replaceDir(join(repoDir, "stories"))
  writeFileSync(join(repoDir, "feed.json"), JSON.stringify(index))
  for (const [id, article] of Object.entries(articles)) {
    writeFileSync(
      join(repoDir, "articles", `${id}.json`),
      JSON.stringify(article)
    )
  }
  for (const item of onSite) {
    const article = articles[item.id]
    if (article) {
      writeFileSync(
        join(repoDir, "stories", `${item.id}.html`),
        renderStory(item, article, { siteUrl })
      )
    }
  }
  writeFileSync(join(repoDir, "index.html"), renderIndex(onSite, { siteUrl }))
  writeFileSync(join(repoDir, "about.html"), renderAbout({ siteUrl, repoUrl }))
  for (const slug of LEGAL_PAGES) {
    const md = readFileSync(join(LEGAL_DIR, `${slug}.md`), "utf8")
    writeFileSync(
      join(repoDir, `${slug}.html`),
      renderLegal(md, { siteUrl, slug })
    )
  }
  writeFileSync(join(repoDir, "lab.html"), renderLab())
  writeFileSync(join(repoDir, "rss.xml"), renderRss(onSite, { siteUrl }))
  // Pictures are saved here (<id>.<ext>); drop those whose story has left the
  // feed or no longer uses that file
  const imageDir = join(repoDir, "images")
  if (existsSync(imageDir)) {
    // a story's own picture, and the paper figures of its long read
    const live = new Set(
      [
        ...index.items.map((i) => i.image),
        ...Object.values(articles).flatMap((a) =>
          (a.figures ?? []).map((f) => f.image)
        )
      ]
        .map((url) => /\/images\/([^/?#]+)/.exec(url ?? "")?.[1])
        .filter(Boolean)
    )
    for (const file of readdirSync(imageDir)) {
      if (!live.has(file)) rmSync(join(imageDir, file))
    }
  }
  writeFileSync(join(repoDir, ".nojekyll"), "")
  return readdirSync(join(repoDir, "articles")).length
}

/** Commits and pushes the clone if anything changed; returns what happened */
export function gitPublish(repoDir, { push = true, message } = {}) {
  const git = (...args) =>
    execFileSync("git", args, {
      cwd: repoDir,
      encoding: "utf8",
      windowsHide: true
    })
  git("add", "-A")
  if (!git("status", "--porcelain").trim()) {
    return "nothing changed"
  }
  git("commit", "-m", message ?? `Feed update ${new Date().toISOString()}`)
  if (!push) {
    return "committed (not pushed)"
  }
  try {
    git("pull", "--rebase", "--autostash")
  } catch {
    // offline or nothing upstream yet: the push below says what's wrong
  }
  git("push")
  return "pushed"
}
