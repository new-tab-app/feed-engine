/**
 * @file carousel.mjs
 * @description Ready-to-post Instagram and Facebook carousels, one per channel:
 * which stories go in, the captions, and the HTML of each slide (turned into
 * JPEGs by social-run.mjs). Nothing here posts anything: you post by hand.
 *
 * Rules: a channel gets a carousel only when it has at least `min` stories it
 * hasn't had before, at most `maxPapers` of them research papers, and a story
 * is never in the same channel's carousels twice.
 */
import { storyChannels } from "./channels.mjs"
import { esc, page } from "./site.mjs"
import { tagsFromList } from "./tags.mjs"

export const SLIDE_SIZE = 1080
export const CAROUSEL_RULES = { min: 5, max: 8, maxPapers: 2, days: 2 }

/** A colour pair per channel, for slides without a picture */
const CHANNEL_COLOURS = {
  tech: ["#1d4ed8", "#0f172a"],
  science: ["#0f766e", "#164e63"],
  space: ["#312e81", "#020617"],
  environment: ["#15803d", "#134e4a"],
  startups: ["#c2410c", "#7c2d12"],
  finance: ["#047857", "#022c22"],
  art: ["#be185d", "#4c1d95"],
  movies: ["#b91c1c", "#1c1917"],
  music: ["#7c3aed", "#1e1b4b"],
  games: ["#0891b2", "#172554"],
  india: ["#ea580c", "#14532d"]
}
const colours = (id) => CHANNEL_COLOURS[id] ?? ["#334155", "#0f172a"]

/**
 * Pictures whose licence lets us build them into a new image without
 * conditions: our AI pictures, NASA's, public domain and CC0. Others (CC BY,
 * CC BY-SA, Pexels) stay off the slides until their terms are checked; those
 * slides get the channel's colours and the story's cover word instead.
 */
export function slideSafePicture(item) {
  if (!item.image) return false
  const credit = item.imageCredit ?? ""
  return /^AI-generated illustration$|NASA|public domain|\bCC0\b/i.test(credit)
}

/**
 * The stories for one channel's carousel, best first, or null when there
 * aren't enough. `posted` holds the story ids this channel has already used.
 */
export function pickCarousel(
  stories,
  channelId,
  posted = {},
  { now = Date.now(), ...rules } = {}
) {
  const { min, max, maxPapers, days } = { ...CAROUSEL_RULES, ...rules }
  const since = now - days * 86_400_000
  const ranked = stories
    .filter(
      (s) =>
        !posted[s.item.id] &&
        Date.parse(s.item.publishedAt) >= since &&
        storyChannels(s).includes(channelId)
    )
    .sort((a, b) => (b.score ?? 0) - (a.score ?? 0))
  const out = []
  let papers = 0
  for (const s of ranked) {
    if (out.length >= max) break
    if (s.item.kind === "paper") {
      if (papers >= maxPapers) continue
      papers++
    }
    out.push(s)
  }
  if (out.length < min) return null
  // news and launches first, papers after them
  return [
    ...out.filter((s) => s.item.kind !== "paper"),
    ...out.filter((s) => s.item.kind === "paper")
  ]
}

const shorten = (text, max) =>
  text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`

/** "machine learning" → "#MachineLearning"; empty when nothing usable is left */
export function hashtag(words) {
  const tag = String(words)
    .normalize("NFKD")
    .replace(/[^\p{L}\p{N} ]+/gu, " ")
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join("")
  return tag ? `#${tag}` : ""
}

/** Up to 8 hashtags: the brand, the channel, then the stories' fields */
export function hashtags(channel, stories) {
  const tags = ["#NewTabNews", hashtag(channel.name.replace("&", "and"))]
  for (const s of stories) {
    const field = tagsFromList(s.item.tags).field
    if (field) tags.push(hashtag(field))
  }
  return [...new Set(tags.filter(Boolean))].slice(0, 8)
}

/**
 * The two captions. Instagram doesn't make links in captions clickable, so it
 * points to the link in the bio; Facebook gets the carousel's own page.
 */
export function captions(channel, stories, { pageUrl }) {
  const list = stories
    .map((s, i) => `${i + 1}. ${shorten(s.item.title, 110)}`)
    .join("\n")
  const head = `${channel.name}: ${stories.length} stories worth your time today`
  const tags = hashtags(channel, stories).join(" ")
  return {
    instagram: `${head}\n\n${list}\n\nSwipe through, then read every story through the link in our bio.\n\n${tags}`,
    facebook: `${head}\n\n${list}\n\nRead every story: ${pageUrl}\n\n${tags}`
  }
}

const SLIDE_CSS = `
*{box-sizing:border-box;margin:0}
html,body{width:${SLIDE_SIZE}px;height:${SLIDE_SIZE}px}
body{font-family:"Inter","Segoe UI",system-ui,-apple-system,Roboto,"Noto Sans",sans-serif;color:#fff;overflow:hidden}
.slide{position:relative;width:100%;height:100%;padding:72px;display:flex;flex-direction:column;background-size:cover;background-position:center}
.shade{position:absolute;inset:0;background:linear-gradient(180deg,rgba(0,0,0,.25) 0%,rgba(0,0,0,.15) 35%,rgba(0,0,0,.85) 72%,rgba(0,0,0,.92) 100%)}
.word{position:absolute;right:-20px;top:120px;font-size:200px;font-weight:900;letter-spacing:-.04em;opacity:.12;text-transform:uppercase;white-space:nowrap}
.top,.bottom{position:relative;z-index:1}
.top{display:flex;justify-content:space-between;align-items:center;font-size:28px;font-weight:700}
.chip{background:rgba(255,255,255,.18);border:2px solid rgba(255,255,255,.35);padding:8px 22px;border-radius:999px}
.bottom{margin-top:auto}
h1{font-size:64px;line-height:1.08;font-weight:800;letter-spacing:-.02em}
.summary{margin-top:28px;font-size:32px;line-height:1.4;opacity:.92}
.credit{margin-top:32px;font-size:22px;opacity:.7}
.list{margin-top:48px;font-size:32px;line-height:1.35;font-weight:600;list-style:none;padding:0}
.list li{display:flex;gap:18px;margin-top:18px}.list b{opacity:.6;min-width:40px}
.big{font-size:96px;line-height:1;font-weight:900;letter-spacing:-.03em}
.cta{display:inline-block;margin-top:40px;background:#fff;color:#111;font-size:36px;font-weight:800;padding:20px 40px;border-radius:999px}
`

function frame(inner, style) {
  return `<!doctype html><html><head><meta charset="utf-8"><style>${SLIDE_CSS}</style></head><body><div class="slide" style="${style}">${inner}</div></body></html>`
}

const gradient = (id) => {
  const [a, b] = colours(id)
  return `background-image:linear-gradient(135deg,${a},${b})`
}

/** The opening slide: channel, date and the headlines */
export function coverSlide(channel, stories, { date, brand }) {
  const items = stories
    .map(
      (s, i) =>
        `<li><b>${i + 1}</b><span>${esc(shorten(s.item.title, 70))}</span></li>`
    )
    .join("")
  return frame(
    `<div class="top"><span>${esc(brand)}</span><span class="chip">${esc(date)}</span></div>
<div class="bottom"><div class="big">${esc(channel.name)}</div><ol class="list">${items}</ol><p class="credit">Swipe for the stories →</p></div>`,
    gradient(channel.id)
  )
}

/** One slide per story: picture (when allowed), headline, summary, source */
export function storySlide(channel, story, { index, total, brand }) {
  const { item } = story
  const picture = slideSafePicture(item)
  const credit = [
    `Source: ${item.source}`,
    picture && item.imageCredit ? item.imageCredit : ""
  ]
    .filter(Boolean)
    .join(" · ")
  const style = picture
    ? `background-image:url('${encodeURI(item.image).replace(/'/g, "%27")}');background-color:#111`
    : gradient(channel.id)
  const word =
    !picture && item.cover?.word
      ? `<div class="word">${esc(item.cover.word)}</div>`
      : ""
  return frame(
    `${picture ? '<div class="shade"></div>' : ""}${word}
<div class="top"><span class="chip">${esc(channel.name)}</span><span>${index}/${total}</span></div>
<div class="bottom"><h1>${esc(shorten(item.title, 110))}</h1><p class="summary">${esc(shorten(item.summary, 220))}</p><p class="credit">${esc(credit)} · ${esc(brand)}</p></div>`,
    style
  )
}

/** The last slide: where to read the stories */
export function closingSlide(channel, { brand, siteHost }) {
  return frame(
    `<div class="top"><span>${esc(brand)}</span><span class="chip">${esc(channel.name)}</span></div>
<div class="bottom"><div class="big">Read every story</div><p class="summary">Short summaries with links to the original reporting.</p><span class="cta">Link in bio · ${esc(siteHost)}</span></div>`,
    gradient(channel.id)
  )
}

/** Every slide of a carousel, in order */
export function slides(channel, stories, { date, brand, siteUrl }) {
  const siteHost = siteUrl.replace(/^https?:\/\//, "")
  return [
    coverSlide(channel, stories, { date, brand }),
    ...stories.map((s, i) =>
      storySlide(channel, s, { index: i + 1, total: stories.length, brand })
    ),
    closingSlide(channel, { brand, siteHost })
  ]
}

const storyLink = (s, siteUrl) => `${siteUrl}/stories/${s.item.id}.html`

function storyList(stories, siteUrl) {
  return stories
    .map(
      (s) =>
        `<li><a href="${esc(storyLink(s, siteUrl))}"><strong>${esc(s.item.title)}</strong></a><br><span class="meta">${esc(s.item.source)}</span> · ${esc(s.item.summary)}</li>`
    )
    .join("\n")
}

/** The public page for one carousel: its stories, linking to their pages */
export function carouselPage(channel, stories, { siteUrl, url, date }) {
  return page({
    title: `${channel.name}, ${date} · New Tab News`,
    description: `${stories.length} ${channel.name} stories from New Tab News.`,
    url,
    siteUrl,
    body: `<article><h1>${esc(channel.name)}</h1><p class="meta">${esc(date)}</p><ol>${storyList(stories, siteUrl)}</ol></article>`
  })
}

/**
 * The link-in-bio page: the newest carousel of every channel. `latest` is a
 * list of { channel, stories, date }.
 */
export function linksPage(latest, { siteUrl }) {
  const sections = latest
    .map(
      ({ channel, stories, date }) =>
        `<section><h2>${esc(channel.name)} <span class="meta">${esc(date)}</span></h2><ol>${storyList(stories, siteUrl)}</ol></section>`
    )
    .join("\n")
  return page({
    title: "Today's stories from our posts · New Tab News",
    description:
      "The stories from New Tab News's latest Instagram and Facebook posts.",
    url: `${siteUrl}/social/links.html`,
    siteUrl,
    body: `<article><h1>From our posts</h1><p>Every story from our latest posts, by channel. <a href="${esc(siteUrl)}/">See all of today's news</a>.</p>${sections || "<p>No posts yet.</p>"}</article>`
  })
}

/**
 * The page you work from: every package of the last days with its slides,
 * both captions to copy, and links to download. Search engines skip it.
 * `packages` is a list of { channel, date, dir, slideCount, captions }.
 */
export function previewPage(packages, { siteUrl }) {
  const blocks = packages
    .map(({ channel, date, dir, slideCount, captions: c }) => {
      const base = `${siteUrl}/social/${dir}`
      const thumbs = Array.from(
        { length: slideCount },
        (_, i) =>
          `<a href="${esc(base)}/${i + 1}.jpg" download><img src="${esc(base)}/${i + 1}.jpg" alt="Slide ${i + 1}" loading="lazy" style="width:160px;border-radius:8px;margin:0 6px 6px 0"></a>`
      ).join("")
      return `<section><h2>${esc(channel.name)} <span class="meta">${esc(date)}</span></h2>
<p>${thumbs}</p>
<p class="meta">Instagram caption</p><textarea readonly rows="10" style="width:100%">${esc(c.instagram)}</textarea>
<p class="meta">Facebook caption</p><textarea readonly rows="10" style="width:100%">${esc(c.facebook)}</textarea>
<p><a href="${esc(base)}/">Carousel page</a> · Slides: ${esc(base)}/1.jpg to ${slideCount}.jpg</p></section>`
    })
    .join("\n<hr>\n")
  return page({
    title: "Posts ready to share · New Tab News",
    description: "Carousels ready to post on Instagram and Facebook.",
    url: `${siteUrl}/social/`,
    siteUrl,
    noindex: true,
    body: `<h1>Ready to post</h1><p>Newest first. Download the slides in order, paste the caption, and post. The link in the Instagram bio should be <a href="${esc(siteUrl)}/social/links.html">${esc(siteUrl)}/social/links.html</a>.</p>${blocks || "<p>Nothing yet: a channel needs at least 5 new stories.</p>"}`
  })
}
