/**
 * @file carousel.mjs
 * @description Ready-to-post Instagram and Facebook carousels, one per channel:
 * which stories go in, the captions, and the HTML of each slide (turned into
 * JPEGs by social-run.mjs). Nothing here posts anything: you post by hand.
 *
 * Rules: a channel gets a carousel only when it has at least `min` approved
 * stories it hasn't had before, at most `maxPapers` of them research papers,
 * and a story is never in the same channel's carousels twice.
 *
 * Design ("One Word"): a full photo, one lowercase word that makes people ask
 * what happened, and one short line. Emoji go in the captions, never on slides.
 */
import { storyChannels } from "./channels.mjs"
import { esc, page } from "./site.mjs"
import { tagsFromList } from "./tags.mjs"

export const SLIDE_WIDTH = 1080
export const SLIDE_HEIGHT = 1350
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
 * A story's own picture can go on its slide when its licence carries no
 * conditions: our AI pictures, NASA's, public domain and CC0. Photos of the
 * story's subject come from slidephoto.mjs instead, with their credit.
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
        s.approved !== false &&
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

/** An emoji per channel, for the captions only */
const EMOJI = {
  tech: "💡",
  science: "🔬",
  space: "🚀",
  environment: "🌿",
  startups: "🚀",
  finance: "📈",
  art: "🎨",
  movies: "🎬",
  music: "🎧",
  games: "🎮",
  india: "🇮🇳"
}

/**
 * The two captions. Instagram doesn't make links in captions clickable, so it
 * points to the link in the bio; Facebook gets the carousel's own page, which
 * also lists the photo credits and licences.
 */
export function captions(channel, stories, { pageUrl }) {
  const list = stories
    .map(
      (s, i) => `${i + 1}. ${wordsFor(s).word} — ${shorten(s.item.title, 100)}`
    )
    .join("\n")
  const head = `${EMOJI[channel.id] ?? "📰"} today in ${channel.name.toLowerCase()}, in ${stories.length} words`
  const tags = hashtags(channel, stories).join(" ")
  const credits = `📷 Photo credits and licences: ${pageUrl}`
  return {
    instagram: `${head}\n\n${list}\n\n👉 Every story is one tap away: link in bio\n\n${credits}\n\n${tags}`,
    facebook: `${head}\n\n${list}\n\n👉 Read every story: ${pageUrl}\n\n${tags}`
  }
}

const FONTS =
  '<link href="https://fonts.googleapis.com/css2?family=Fraunces:ital,opsz,wght@1,9..144,300&family=Space+Grotesk:wght@400;500&display=swap" rel="stylesheet">'

const SLIDE_CSS = `
*{box-sizing:border-box;margin:0}
html,body{width:${SLIDE_WIDTH}px;height:${SLIDE_HEIGHT}px;overflow:hidden;background:#000}
body{font-family:"Space Grotesk","Segoe UI",system-ui,sans-serif;color:#fff}
.s{position:relative;width:100%;height:100%;overflow:hidden}
.ph{position:absolute;inset:0;background-size:cover;background-position:50% 18%}
.bw{filter:grayscale(1) contrast(1.1)}
.g{position:absolute;inset:0;background:linear-gradient(180deg,rgba(0,0,0,.28) 0%,transparent 16%,transparent 52%,rgba(0,0,0,.78) 100%)}
.tl,.tr{position:absolute;top:60px;font-size:22px;font-weight:500;opacity:.88}.tl{left:64px}.tr{right:64px}
.w{position:absolute;left:62px;right:62px;bottom:168px;font:300 italic 150px/1 Fraunces,Georgia,serif;letter-spacing:-.04em;overflow-wrap:anywhere}
.l{position:absolute;left:66px;right:66px;bottom:92px;display:flex;justify-content:space-between;gap:24px;font-size:26px;opacity:.94}
.c{position:absolute;left:66px;right:66px;bottom:46px;font-size:15px;opacity:.55}
.tx .w{bottom:auto;top:50%;transform:translateY(-58%);left:56px;right:56px;line-height:.9}
.tx .l,.tx .tl,.tx .tr{opacity:1}
.two{position:absolute;inset:0;display:grid;grid-template-columns:1fr 1fr}.two div{background-size:cover;background-position:50% 18%}
`

const frame = (inner) =>
  `<!doctype html><html><head><meta charset="utf-8">${FONTS}<style>${SLIDE_CSS}</style></head><body><div class="s">${inner}</div></body></html>`

/** A CSS url(), using the downloaded copy in `images` when there is one */
const cssUrl = (url, images) => {
  const src = images?.get(url) ?? encodeURI(url)
  return `url('${src.replace(/'/g, "%27")}')`
}
const fill = (id) => `background:${colours(id)[1]}`

/**
 * The slide photo of a story: the one found for its subject (slidephoto.mjs),
 * else its own picture when that can go on a slide, else none.
 */
export function photoFor(story) {
  if (story.slidePhoto?.image) return story.slidePhoto
  if (slideSafePicture(story.item)) {
    return { image: story.item.image, credit: story.item.imageCredit ?? "" }
  }
  return null
}

/** The slide's one word and short line, with fallbacks for older stories */
export function wordsFor(story) {
  const fallback = String(
    story.item.cover?.word ?? story.item.topics?.[0] ?? "news"
  )
  return {
    word: story.social?.word ?? fallback.toLowerCase(),
    line: story.social?.line ?? shorten(story.item.title, 60)
  }
}

/** The opening slide: two photos in black and white, and the day's words */
export function coverSlide(channel, stories, { brand, images }) {
  const photos = stories.map(photoFor).filter(Boolean).slice(0, 2)
  const back = photos.length
    ? `<div class="two">${photos.map((p) => `<div class="bw" style="background-image:${cssUrl(p.image, images)}"></div>`).join("")}</div>`
    : `<div class="ph" style="${fill(channel.id)}"></div>`
  const words = stories.map((s) => `${wordsFor(s).word}.`).join(" ")
  return frame(
    `${back}<div class="g" style="background:linear-gradient(180deg,rgba(0,0,0,.25),rgba(0,0,0,.72))"></div>
<div class="tl">${esc(brand.toLowerCase())}</div><div class="tr">${esc(channel.name.toLowerCase())}</div>
<div class="w" style="font-size:132px">today, in ${stories.length} words.</div>
<div class="l"><span>${esc(shorten(words, 70))}</span><span>→</span></div>`
  )
}

/** One slide per story: the photo, one word, one short line */
export function storySlide(channel, story, { index, total, images }) {
  const photo = photoFor(story)
  const { word, line } = wordsFor(story)
  if (!photo) return textSlide(channel, { word, line, index, total })
  const back = `<div class="ph" style="background-image:${cssUrl(photo.image, images)}"></div><div class="g"></div>`
  const size = word.length > 10 ? 116 : 150
  return frame(
    `${back}<div class="tl">${esc(channel.name.toLowerCase())}</div><div class="tr">${String(index).padStart(2, "0")}/${String(total).padStart(2, "0")}</div>
<div class="w" style="font-size:${size}px">${esc(word)}.</div>
<div class="l"><span>${esc(line)}. Story in bio.</span><span>→</span></div>
${photo?.credit ? `<div class="c">${esc(photo.credit)}, cropped</div>` : ""}`
  )
}

/**
 * Font size that lets one word fill the slide's width (Fraunces italic
 * averages about 0.36 em a letter), between 150 and 330 px
 */
export function fillSize(word) {
  const letters = Math.max(1, [...word].length + 1)
  return Math.max(150, Math.min(330, Math.floor(968 / (letters * 0.36))))
}

/**
 * A story slide without a photo: the channel's bright colour, and the word
 * as big as the width allows, so it reads as a design and not a gap
 */
export function textSlide(channel, { word, line, index, total }) {
  const [bright, deep] = colours(channel.id)
  return frame(
    `<div class="tx"><div class="ph" style="background:radial-gradient(120% 90% at 20% 15%,${bright} 0%,${bright} 45%,${deep} 140%)"></div>
<div class="tl">${esc(channel.name.toLowerCase())}</div><div class="tr">${String(index).padStart(2, "0")}/${String(total).padStart(2, "0")}</div>
<div class="w" style="font-size:${fillSize(word)}px">${esc(word)}.</div>
<div class="l"><span>${esc(line)}. Story in bio.</span><span>→</span></div></div>`
  )
}

/** The last slide: where to read the stories */
export function closingSlide(channel, { brand, siteHost }) {
  return frame(
    `<div class="ph" style="${fill(channel.id)}"></div>
<div class="tl">${esc(brand.toLowerCase())}</div><div class="tr">${esc(channel.name.toLowerCase())}</div>
<div class="w" style="font-size:132px">the rest of the story.</div>
<div class="l"><span>link in bio · ${esc(siteHost)}</span><span>↗</span></div>`
  )
}

/**
 * Every slide of a carousel, in order. `images` maps a photo's address to a
 * downloaded copy (a data: URL), so the browser doesn't wait on slow hosts.
 */
export function slides(channel, stories, { brand, siteUrl, images }) {
  const siteHost = siteUrl.replace(/^https?:\/\//, "")
  return [
    coverSlide(channel, stories, { brand, images }),
    ...stories.map((s, i) =>
      storySlide(channel, s, { index: i + 1, total: stories.length, images })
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

/** The credits of a carousel's photos, with their licences */
export function photoCredits(stories) {
  return stories
    .map((s) => ({ story: s, photo: photoFor(s) }))
    .filter(({ photo }) => photo?.credit)
}

/** The public page for one carousel: its stories, and its photo credits */
export function carouselPage(channel, stories, { siteUrl, url, date }) {
  const credits = photoCredits(stories)
  const shareAlike = credits.some(({ photo }) => /by-sa/i.test(photo.credit))
  const creditList = credits.length
    ? `<h2>Photo credits</h2><ul>${credits
        .map(
          ({ story, photo }) =>
            `<li>${esc(wordsFor(story).word)}: ${photo.source ? `<a href="${esc(photo.source)}" rel="noopener">${esc(photo.credit)}</a>` : esc(photo.credit)}${photo.licenceUrl ? ` (<a href="${esc(photo.licenceUrl)}" rel="noopener">licence</a>)` : ""}, cropped, with text added.</li>`
        )
        .join(
          ""
        )}</ul>${shareAlike ? '<p class="meta">Slides with a CC BY-SA photo are shared under the same licence.</p>' : ""}`
    : ""
  return page({
    title: `${channel.name}, ${date} · New Tab News`,
    description: `${stories.length} ${channel.name} stories from New Tab News.`,
    url,
    siteUrl,
    body: `<article><h1>${esc(channel.name)}</h1><p class="meta">${esc(date)}</p><ol>${storyList(stories, siteUrl)}</ol>${creditList}</article>`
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
          `<a href="${esc(base)}/${i + 1}.jpg" download><img src="${esc(base)}/${i + 1}.jpg" alt="Slide ${i + 1}" loading="lazy" style="width:160px;aspect-ratio:4/5;object-fit:cover;border-radius:8px;margin:0 6px 6px 0"></a>`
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
