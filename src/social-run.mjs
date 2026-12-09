/**
 * @file social-run.mjs
 * @description Makes the ready-to-post carousels (see carousel.mjs) from the
 * engine's stories and publishes them to the site under social/:
 *
 *   social/index.html                 the page you post from (not indexed)
 *   social/links.html                 the link for the Instagram bio
 *   social/<stamp>/<channel>/1.jpg …  the slides, in order
 *   social/<stamp>/<channel>/caption-instagram.txt, caption-facebook.txt
 *   social/<stamp>/<channel>/index.html  the carousel's own page
 *
 * Run by .github/workflows/social.yml a few times a day. Nothing is posted:
 * you download the slides and post them by hand.
 */
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"

import {
  SLIDE_HEIGHT,
  SLIDE_WIDTH,
  captions,
  carouselPage,
  linksPage,
  photoFor,
  pickCarousel,
  previewPage,
  slides
} from "./carousel.mjs"
import { CHANNELS } from "./channels.mjs"
import { gitPublish } from "./publish.mjs"
import { findSlidePhoto } from "./slidephoto.mjs"
import {
  engineHome,
  loadConfig,
  loadState,
  releaseLock,
  saveState,
  takeLock
} from "./store.mjs"

const KEEP_PACKAGES_DAYS = 14
const KEEP_POSTED_DAYS = 7
const BRAND = "New Tab News"

/** "2026-12-07-0300": the folder of one run's carousels (UTC) */
export function stampOf(now) {
  const iso = now.toISOString()
  return `${iso.slice(0, 10)}-${iso.slice(11, 13)}${iso.slice(14, 16)}`
}

/** "7 Dec 2026" */
export function dateLabel(now) {
  return now.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC"
  })
}

/** Drops what's older than the windows, and the old packages' folders */
export function pruneSocial(social, { now, socialDir }) {
  const postedCutoff = now.getTime() - KEEP_POSTED_DAYS * 86_400_000
  for (const [channel, ids] of Object.entries(social.posted)) {
    social.posted[channel] = Object.fromEntries(
      Object.entries(ids).filter(([, at]) => Date.parse(at) >= postedCutoff)
    )
  }
  const packageCutoff = now.getTime() - KEEP_PACKAGES_DAYS * 86_400_000
  const [keep, drop] = [[], []]
  for (const p of social.packages) {
    ;(Date.parse(p.at) >= packageCutoff ? keep : drop).push(p)
  }
  for (const p of drop) {
    if (socialDir)
      rmSync(join(socialDir, p.dir), { recursive: true, force: true })
  }
  social.packages = keep
  return drop.length
}

/**
 * Makes a carousel for every channel that has enough new stories, writes its
 * files, and updates the preview and link pages. `render(htmlList, dir)`
 * turns the slides into 1.jpg, 2.jpg, … in `dir`. Returns the packages made.
 */
export async function buildPackages({
  state,
  config,
  repoDir,
  render,
  now = new Date(),
  channels = CHANNELS,
  findPhoto = async () => null,
  fetchPhoto = async () => null,
  log = () => {}
}) {
  const social = state.social ?? (state.social = {})
  social.posted ??= {}
  social.packages ??= []
  const siteUrl = config.siteUrl
  const socialDir = join(repoDir, "social")
  const stamp = stampOf(now)
  const date = dateLabel(now)
  const made = []
  for (const channel of channels) {
    const posted = (social.posted[channel.id] ??= {})
    const picked = pickCarousel(state.stories, channel.id, posted, {
      now: now.getTime()
    })
    if (!picked) continue
    const dir = `${stamp}/${channel.id}`
    const out = join(socialDir, dir)
    mkdirSync(out, { recursive: true })
    const pageUrl = `${siteUrl}/social/${dir}/`
    await addPhotos(picked, { findPhoto, log })
    const images = await downloadPhotos(picked, { fetchPhoto, log })
    const html = slides(channel, picked, { brand: BRAND, siteUrl, images })
    await render(html, out)
    const text = captions(channel, picked, { pageUrl })
    writeFileSync(join(out, "caption-instagram.txt"), text.instagram)
    writeFileSync(join(out, "caption-facebook.txt"), text.facebook)
    writeFileSync(
      join(out, "index.html"),
      carouselPage(channel, picked, { siteUrl, url: pageUrl, date })
    )
    for (const s of picked) posted[s.item.id] = now.toISOString()
    const record = {
      channel: channel.id,
      date,
      dir,
      at: now.toISOString(),
      stories: picked.map((s) => s.item.id),
      slideCount: html.length,
      captions: text
    }
    social.packages.push(record)
    made.push(record)
    log(`  carousel: ${channel.name} (${picked.length} stories)`)
  }
  pruneSocial(social, { now, socialDir })
  writePages({ social, stories: state.stories, channels, siteUrl, socialDir })
  return made
}

/**
 * Looks up a slide photo for each story that has a subject and hasn't been
 * looked up yet. The result (or null, for none) is kept on the story.
 */
export async function addPhotos(stories, { findPhoto, log = () => {} }) {
  for (const s of stories) {
    if (s.slidePhoto !== undefined || !s.social?.photo) continue
    try {
      s.slidePhoto = await findPhoto(s.social.photo)
    } catch (error) {
      log(`  no slide photo for ${s.item.id}: ${error.message}`)
      continue
    }
    if (s.slidePhoto) log(`  slide photo: ${s.social.photo}`)
  }
}

/** At most this many bytes per photo */
const MAX_PHOTO_BYTES = 8 * 1024 * 1024

/**
 * Downloads each slide photo once and returns a map from its address to a
 * data: URL. A photo that fails is left out, and its slide links it instead.
 */
export async function downloadPhotos(stories, { fetchPhoto, log = () => {} }) {
  const images = new Map()
  for (const s of stories) {
    const url = photoFor(s)?.image
    if (!url || images.has(url)) continue
    try {
      const data = await fetchPhoto(url)
      if (data) images.set(url, data)
    } catch (error) {
      log(`  photo not downloaded: ${url} (${error.message})`)
    }
  }
  return images
}

/** A picture as a data: URL, with our user agent (Wikimedia asks for one) */
export async function photoAsDataUrl(url, { userAgent, fetchImpl = fetch }) {
  const res = await fetchImpl(url, {
    headers: { "user-agent": userAgent },
    signal: AbortSignal.timeout(30_000)
  })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const type = res.headers.get("content-type") ?? ""
  if (!/^image\/(jpeg|png|webp)/.test(type))
    throw new Error(`not a picture: ${type}`)
  const bytes = Buffer.from(await res.arrayBuffer())
  if (bytes.length > MAX_PHOTO_BYTES) throw new Error("too big")
  return `data:${type.split(";")[0]};base64,${bytes.toString("base64")}`
}

/** The preview page and the link-in-bio page */
export function writePages({ social, stories, channels, siteUrl, socialDir }) {
  mkdirSync(socialDir, { recursive: true })
  const byId = new Map(stories.map((s) => [s.item.id, s]))
  const byChannel = new Map(channels.map((c) => [c.id, c]))
  const newestFirst = [...social.packages]
    .filter((p) => byChannel.has(p.channel))
    .sort((a, b) => b.at.localeCompare(a.at))
  writeFileSync(
    join(socialDir, "index.html"),
    previewPage(
      newestFirst.map((p) => ({ ...p, channel: byChannel.get(p.channel) })),
      { siteUrl }
    )
  )
  const latest = []
  for (const channel of channels) {
    const p = newestFirst.find((x) => x.channel === channel.id)
    const live = p?.stories.map((id) => byId.get(id)).filter(Boolean) ?? []
    if (live.length) latest.push({ channel, stories: live, date: p.date })
  }
  writeFileSync(join(socialDir, "links.html"), linksPage(latest, { siteUrl }))
}

/**
 * Slides to JPEGs with a headless Chromium (Playwright). The browser is
 * installed by the workflow; PLAYWRIGHT_CHROMIUM_PATH points at another one.
 */
export async function createRenderer(env = process.env) {
  const { chromium } = await import("playwright")
  const browser = await chromium.launch(
    env.PLAYWRIGHT_CHROMIUM_PATH
      ? { executablePath: env.PLAYWRIGHT_CHROMIUM_PATH }
      : {}
  )
  const page = await browser.newPage({
    viewport: { width: SLIDE_WIDTH, height: SLIDE_HEIGHT }
  })
  return {
    async render(htmlList, dir) {
      for (const [i, html] of htmlList.entries()) {
        // a picture that doesn't load leaves the dark background: still usable
        await page
          .setContent(html, { waitUntil: "networkidle", timeout: 30_000 })
          .catch(() => {})
        await page.screenshot({
          path: join(dir, `${i + 1}.jpg`),
          type: "jpeg",
          quality: 90
        })
      }
    },
    close: () => browser.close()
  }
}

export async function main(env = process.env) {
  const home = engineHome(env)
  const config = loadConfig(home, env)
  const log = (line) => console.log(line)
  if (!config.feedRepoDir || !existsSync(config.feedRepoDir)) {
    log('Not made: set "feedRepoDir" to your gh-pages clone')
    return 1
  }
  if (!takeLock(home)) {
    log("Another run is still going; skipping this one.")
    return 0
  }
  let renderer = null
  try {
    const state = loadState(home)
    renderer = await createRenderer(env)
    const userAgent = `NewTabFeedBot/1.0 (+${config.siteUrl}/about.html)`
    const made = await buildPackages({
      state,
      config,
      repoDir: config.feedRepoDir,
      render: renderer.render,
      findPhoto: (subject) => findSlidePhoto(subject, { userAgent }),
      fetchPhoto: (url) => photoAsDataUrl(url, { userAgent }),
      log
    })
    saveState(home, state)
    log(`${made.length} carousels made`)
    log(
      gitPublish(config.feedRepoDir, {
        push: config.push,
        message: `Social posts ${new Date().toISOString()}`
      })
    )
    return 0
  } catch (error) {
    log(`Social run failed: ${error.stack ?? error}`)
    return 1
  } finally {
    await renderer?.close()
    releaseLock(home)
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().then((code) => process.exit(code))
}
