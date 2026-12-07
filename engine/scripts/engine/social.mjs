/**
 * @file social.mjs
 * @description Ready-to-post drafts of the top stories for X, Bluesky and LinkedIn.
 *
 * Drafts are written to the engine folder on your computer (never to the public
 * repo), for you to review and post. Daily: top 5. Weekly: top 10.
 */
import { mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"

const LIMITS = { x: 280, bluesky: 300 }
/** X counts every link as 23 characters */
const X_LINK = 23

function shorten(text, max) {
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`
}

/** The top stories of the window, best first */
export function topStories(stories, { days, count, now = Date.now() }) {
  const since = now - days * 86_400_000
  return stories
    .filter((s) => Date.parse(s.item.publishedAt) >= since)
    .sort((a, b) => (b.score ?? 0) - (a.score ?? 0))
    .slice(0, count)
}

const storyUrl = (s, siteUrl) => `${siteUrl}/stories/${s.item.id}.html`

/** One post per story, sized for each network */
export function postsFor(story, siteUrl) {
  const url = storyUrl(story, siteUrl)
  const title = story.item.title
  const why = story.article.whyItMatters ?? story.item.summary
  const xText = shorten(`${title}\n\n${why}`, LIMITS.x - X_LINK - 1)
  const bskyText = shorten(
    `${title}\n\n${why}`,
    LIMITS.bluesky - url.length - 1
  )
  return {
    x: `${xText}\n${url}`,
    bluesky: `${bskyText}\n${url}`,
    linkedin: `${title}\n\n${story.item.summary}\n\nWhy it matters: ${why}\n\n${url}`
  }
}

/** A thread that opens with the list and follows with one post per story */
export function digest(stories, { title, siteUrl }) {
  const lines = stories.map((s, i) => `${i + 1}. ${s.item.title}`)
  const head = `${title}\n\n${lines.join("\n")}`
  const sections = stories.map((s, i) => {
    const p = postsFor(s, siteUrl)
    return `### ${i + 1}. ${s.item.title}\n\n**X**\n\n${p.x}\n\n**Bluesky**\n\n${p.bluesky}\n\n**LinkedIn**\n\n${p.linkedin}\n`
  })
  return `# ${title}\n\n## Opening post\n\n${shorten(head, 1200)}\n\nFull list: ${siteUrl}/\n\n## One post per story\n\n${sections.join("\n")}`
}

/**
 * Writes the daily draft once a day and the weekly one once a week.
 * `socialState` remembers when each was last written and is updated in place.
 */
export function writeDrafts(
  home,
  stories,
  socialState,
  config,
  now = new Date()
) {
  const dir = join(home, "social")
  mkdirSync(dir, { recursive: true })
  const day = now.toISOString().slice(0, 10)
  const written = []
  if (socialState.daily !== day) {
    const top = topStories(stories, {
      days: 1,
      count: config.socialTopDaily,
      now: now.getTime()
    })
    // wait until there are enough stories for a full list
    if (top.length >= config.socialTopDaily) {
      const file = join(dir, `${day}-daily-top-${top.length}.md`)
      writeFileSync(
        file,
        digest(top, {
          title: `Today's top ${top.length} in tech and science`,
          siteUrl: config.siteUrl
        })
      )
      socialState.daily = day
      written.push(file)
    }
  }
  const lastWeekly = Date.parse(socialState.weekly ?? "") || 0
  if (now.getTime() - lastWeekly >= 7 * 86_400_000 - 3600_000) {
    const top = topStories(stories, {
      days: 7,
      count: config.socialTopWeekly,
      now: now.getTime()
    })
    if (top.length >= 5) {
      const file = join(dir, `${day}-weekly-top-${top.length}.md`)
      writeFileSync(
        file,
        digest(top, {
          title: `The week's top ${top.length} in tech and science`,
          siteUrl: config.siteUrl
        })
      )
      socialState.weekly = now.toISOString()
      written.push(file)
    }
  }
  return written
}
