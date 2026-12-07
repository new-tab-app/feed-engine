import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, it } from "vitest"

import {
  captions,
  carouselPage,
  fillSize,
  hashtag,
  hashtags,
  linksPage,
  pickCarousel,
  previewPage,
  photoFor,
  slideSafePicture,
  slides,
  storySlide,
  wordsFor
} from "../src/carousel.mjs"
import {
  addPhotos,
  buildPackages,
  dateLabel,
  downloadPhotos,
  photoAsDataUrl,
  pruneSocial,
  stampOf
} from "../src/social-run.mjs"

const NOW = Date.parse("2026-12-07T10:00:00Z")
const story = (n, extra = {}) => ({
  score: 100 - n,
  item: {
    id: `s${n}`,
    title: `Story number ${n}`,
    summary: `Summary ${n}`,
    topics: ["ai"],
    source: "Example",
    kind: "news",
    publishedAt: "2026-12-07T08:00:00Z",
    tags: ["field:machine learning"],
    image: "",
    cover: { word: "Word" },
    ...extra
  }
})
const many = (k, extra) =>
  Array.from({ length: k }, (_, i) => story(i + 1, extra))
const TECH = { id: "tech", name: "Tech", topics: ["ai"] }
const SITE = "https://example.org/site"

describe("pickCarousel", () => {
  it("waits for at least 5 new stories", () => {
    expect(pickCarousel(many(4), "tech", {}, { now: NOW })).toBeNull()
    expect(pickCarousel(many(5), "tech", {}, { now: NOW })).toHaveLength(5)
  })
  it("takes at most 8, best first", () => {
    const out = pickCarousel(many(12), "tech", {}, { now: NOW })
    expect(out.map((s) => s.item.id)).toEqual([
      "s1",
      "s2",
      "s3",
      "s4",
      "s5",
      "s6",
      "s7",
      "s8"
    ])
  })
  it("skips stories the channel already used, old ones and other channels", () => {
    const list = [
      ...many(5),
      story(9, { publishedAt: "2026-12-01T00:00:00Z" }),
      story(10, { topics: ["film"] })
    ]
    expect(pickCarousel(list, "tech", { s1: "x" }, { now: NOW })).toBeNull()
    expect(pickCarousel(list, "movies", {}, { now: NOW })).toBeNull()
  })
  it("keeps at most 2 papers, after the news", () => {
    const list = [
      ...many(4, { kind: "paper" }).map((s) => ({ ...s, score: 200 })),
      story(11),
      story(12),
      story(13)
    ]
    list.forEach((s, i) => (s.item = { ...s.item, id: `x${i}` }))
    const out = pickCarousel(list, "tech", {}, { now: NOW })
    expect(out.map((s) => s.item.kind)).toEqual([
      "news",
      "news",
      "news",
      "paper",
      "paper"
    ])
  })
})

describe("captions and slides", () => {
  it("makes hashtags from words", () => {
    expect(hashtag("machine learning")).toBe("#MachineLearning")
    expect(hashtag("c++ / ai!")).toBe("#CAi")
    expect(hashtag("!!")).toBe("")
    expect(hashtags({ name: "Movies & TV" }, many(2))).toEqual([
      "#NewTabNews",
      "#MoviesAndTV",
      "#MachineLearning"
    ])
  })
  it("points Instagram to the bio and Facebook to the page", () => {
    const list = many(5)
    list[0].social = { word: "outshines", line: "Ahead of Salman" }
    const c = captions(TECH, list, { pageUrl: `${SITE}/social/x/` })
    expect(c.instagram).toContain("today in tech, in 5 words")
    expect(c.instagram).toContain("1. outshines — Story number 1")
    expect(c.instagram).toContain("link in bio")
    expect(c.instagram).toContain(
      `Photo credits and licences: ${SITE}/social/x/`
    )
    expect(c.facebook).toContain(`Read every story: ${SITE}/social/x/`)
  })
  it("puts only pictures with a free licence on slides", () => {
    const item = (imageCredit) => ({ image: "https://x/a.jpg", imageCredit })
    expect(slideSafePicture(item("AI-generated illustration"))).toBe(true)
    expect(slideSafePicture(item("Image: KSC / NASA Image Library"))).toBe(true)
    expect(
      slideSafePicture(item("Photo: A / Wikimedia Commons, Public domain"))
    ).toBe(true)
    expect(
      slideSafePicture(item("Photo: A / Wikimedia Commons, CC BY-SA 4.0"))
    ).toBe(false)
    expect(slideSafePicture(item("Photo: A / Pexels"))).toBe(false)
    expect(slideSafePicture({ image: "" })).toBe(false)
  })
  it("has a cover, one slide per story and a closing slide", () => {
    const list = many(5)
    list[0].slidePhoto = {
      image: "https://x/a.jpg",
      credit: "Photo: A / Wikimedia Commons, CC BY 3.0"
    }
    list[0].social = { word: "outshines", line: "Ahead of Salman" }
    list[1].item.title = "<script>alert(1)</script>"
    list[1].social = { word: "<b>", line: "<script>x</script>" }
    const images = new Map([["https://x/a.jpg", "data:image/jpeg;base64,AAA"]])
    const out = slides(TECH, list, { brand: "B", siteUrl: SITE, images })
    expect(out).toHaveLength(7)
    expect(out[0]).toContain("today, in 5 words.")
    expect(out[0]).toContain("outshines. &lt;b&gt;. word.")
    expect(out[1]).toContain("url('data:image/jpeg;base64,AAA')")
    expect(out[1]).toContain("outshines.")
    expect(out[1]).toContain("Ahead of Salman. Story in bio.")
    expect(out[1]).toContain("CC BY 3.0, cropped")
    expect(out[2]).not.toContain("<script>")
    expect(out[2]).not.toContain("<b>.")
    expect(out[3]).toContain("Story number 3. Story in bio.")
    expect(out[6]).toContain("example.org/site")
    // no downloaded copy: the photo is linked
    expect(slides(TECH, list, { brand: "B", siteUrl: SITE })[1]).toContain(
      "url('https://x/a.jpg')"
    )
  })
  it("picks the found photo, else a free picture, else none", () => {
    const s = story(1)
    expect(photoFor(s)).toBeNull()
    s.item.image = "https://x/ai.jpg"
    s.item.imageCredit = "AI-generated illustration"
    expect(photoFor(s)).toEqual({
      image: "https://x/ai.jpg",
      credit: "AI-generated illustration"
    })
    s.slidePhoto = { image: "https://x/p.jpg", credit: "c" }
    expect(photoFor(s).image).toBe("https://x/p.jpg")
    expect(wordsFor(story(2))).toEqual({ word: "word", line: "Story number 2" })
  })
  it("leaves stories out until they are approved", () => {
    const list = many(5)
    list[0].approved = false
    expect(pickCarousel(list, "tech", {}, { now: NOW })).toBeNull()
    list[0].approved = true
    expect(pickCarousel(list, "tech", {}, { now: NOW })).toHaveLength(5)
  })
  it("builds the carousel, link and preview pages", () => {
    const list = many(5)
    expect(
      carouselPage(TECH, list, { siteUrl: SITE, url: "u", date: "d" })
    ).toContain(`${SITE}/stories/s1.html`)
    expect(linksPage([], { siteUrl: SITE })).toContain("No posts yet")
    const preview = previewPage(
      [
        {
          channel: TECH,
          date: "d",
          dir: "2026-12-07-1000/tech",
          slideCount: 3,
          captions: { instagram: "IG <b>", facebook: "FB" }
        }
      ],
      { siteUrl: SITE }
    )
    expect(preview).toContain('name="robots" content="noindex"')
    expect(preview).toContain(`${SITE}/social/2026-12-07-1000/tech/3.jpg`)
    expect(preview).toContain("IG &lt;b&gt;")
  })
})

describe("buildPackages", () => {
  const tmp = () => mkdtempSync(join(tmpdir(), "social-test-"))
  const fakeRender = async (htmlList, dir) => {
    htmlList.forEach((h, i) => writeFileSync(join(dir, `${i + 1}.jpg`), h))
  }
  it("names folders and dates in UTC", () => {
    const now = new Date("2026-12-07T03:05:00Z")
    expect(stampOf(now)).toBe("2026-12-07-0305")
    expect(dateLabel(now)).toBe("7 Dec 2026")
  })
  it("writes a package per channel with enough stories, and never repeats", async () => {
    const repoDir = tmp()
    const state = {
      stories: [...many(6), story(20, { topics: ["film"] })],
      social: {}
    }
    const args = {
      state,
      config: { siteUrl: SITE },
      repoDir,
      render: fakeRender,
      now: new Date(NOW),
      channels: [TECH, { id: "movies", name: "Movies & TV", topics: ["film"] }]
    }
    const made = await buildPackages(args)
    expect(made.map((p) => p.channel)).toEqual(["tech"])
    const dir = join(repoDir, "social", "2026-12-07-1000", "tech")
    expect(existsSync(join(dir, "8.jpg"))).toBe(true)
    expect(readFileSync(join(dir, "caption-instagram.txt"), "utf8")).toContain(
      "in 6 words"
    )
    expect(existsSync(join(dir, "index.html"))).toBe(true)
    expect(
      readFileSync(join(repoDir, "social", "links.html"), "utf8")
    ).toContain("Story number 1")
    expect(
      readFileSync(join(repoDir, "social", "index.html"), "utf8")
    ).toContain("2026-12-07-1000/tech/1.jpg")
    expect(Object.keys(state.social.posted.tech)).toHaveLength(6)
    // the same stories are not used again
    expect(
      await buildPackages({ ...args, now: new Date(NOW + 3600_000) })
    ).toEqual([])
  })
  it("drops old packages and their folders", () => {
    const socialDir = tmp()
    const now = new Date(NOW)
    const social = {
      posted: {
        tech: { a: "2026-11-01T00:00:00Z", b: "2026-12-06T00:00:00Z" }
      },
      packages: [
        { dir: "old/tech", at: "2026-11-01T00:00:00Z" },
        { dir: "new/tech", at: "2026-12-06T00:00:00Z" }
      ]
    }
    expect(pruneSocial(social, { now, socialDir })).toBe(1)
    expect(social.packages.map((p) => p.dir)).toEqual(["new/tech"])
    expect(Object.keys(social.posted.tech)).toEqual(["b"])
  })
})

describe("slide photos", () => {
  it("looks each subject up once and keeps the result", async () => {
    const asked = []
    const findPhoto = async (subject) => {
      asked.push(subject)
      if (subject === "Broken") throw new Error("down")
      return subject === "Shraddha Kapoor"
        ? { image: "https://x/s.jpg", credit: "c" }
        : null
    }
    const list = [
      { ...story(1), social: { photo: "Shraddha Kapoor" } },
      { ...story(2), social: { photo: "Nobody" } },
      { ...story(3), social: { photo: "Broken" } },
      story(4),
      { ...story(5), social: { photo: "Old" }, slidePhoto: null }
    ]
    const lines = []
    await addPhotos(list, { findPhoto, log: (l) => lines.push(l) })
    expect(asked).toEqual(["Shraddha Kapoor", "Nobody", "Broken"])
    expect(list[0].slidePhoto.image).toBe("https://x/s.jpg")
    expect(list[1].slidePhoto).toBeNull()
    expect(list[2].slidePhoto).toBeUndefined()
    expect(lines.join(" ")).toContain("down")
  })
  it("downloads each photo once, skipping failures", async () => {
    const a = {
      ...story(1),
      slidePhoto: { image: "https://x/a.jpg", credit: "c" }
    }
    const b = {
      ...story(2),
      slidePhoto: { image: "https://x/a.jpg", credit: "c" }
    }
    const c = {
      ...story(3),
      slidePhoto: { image: "https://x/bad.jpg", credit: "c" }
    }
    let calls = 0
    const fetchPhoto = async (url) => {
      calls++
      if (url.includes("bad")) throw new Error("nope")
      return "data:image/jpeg;base64,AAA"
    }
    const images = await downloadPhotos([a, b, c, story(4)], { fetchPhoto })
    expect(calls).toBe(2)
    expect([...images.keys()]).toEqual(["https://x/a.jpg"])
  })
  it("turns a picture into a data URL, and refuses what isn't one", async () => {
    const reply =
      (status, type, body = "hi") =>
      async () =>
        new Response(body, { status, headers: { "content-type": type } })
    expect(
      await photoAsDataUrl("u", {
        userAgent: "t",
        fetchImpl: reply(200, "image/jpeg")
      })
    ).toBe("data:image/jpeg;base64,aGk=")
    await expect(
      photoAsDataUrl("u", {
        userAgent: "t",
        fetchImpl: reply(404, "image/jpeg")
      })
    ).rejects.toThrow("HTTP 404")
    await expect(
      photoAsDataUrl("u", {
        userAgent: "t",
        fetchImpl: reply(200, "text/html")
      })
    ).rejects.toThrow("not a picture")
  })
})

describe("slides without a photo", () => {
  it("fill the slide with the word on the channel's bright colour", () => {
    const channel = { id: "movies", name: "Movies & TV" }
    const html = storySlide(
      channel,
      {
        item: { title: "T", topics: ["film"] },
        social: { word: "multiverse", line: "Miles meets himself" }
      },
      { index: 5, total: 5 }
    )
    expect(html).toContain('class="tx"')
    expect(html).toContain("#b91c1c")
    expect(html).toContain(`font-size:${fillSize("multiverse")}px`)
    expect(html).toContain("multiverse.")
    expect(html).toContain("Miles meets himself. Story in bio.")
    expect(html).toContain("05/05")
    expect(html).not.toContain("cropped")
  })
  it("size the word to the width, within limits", () => {
    expect(fillSize("ai")).toBe(330)
    expect(fillSize("multiverse")).toBe(244)
    expect(fillSize("extraordinarily")).toBe(168)
    expect(fillSize("internationalisation")).toBe(150)
    expect(fillSize("")).toBe(330)
  })
})
