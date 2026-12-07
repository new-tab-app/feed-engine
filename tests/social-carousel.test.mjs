import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, it } from "vitest"

import {
  captions,
  carouselPage,
  hashtag,
  hashtags,
  linksPage,
  pickCarousel,
  previewPage,
  slideSafePicture,
  slides
} from "../src/carousel.mjs"
import {
  buildPackages,
  dateLabel,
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
    const c = captions(TECH, many(5), { pageUrl: `${SITE}/social/x/` })
    expect(c.instagram).toContain("1. Story number 1")
    expect(c.instagram).toContain("link in our bio")
    expect(c.instagram).not.toContain("http")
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
    list[0].item.image = "https://x/a.jpg"
    list[0].item.imageCredit = "AI-generated illustration"
    list[1].item.title = "<script>alert(1)</script>"
    const out = slides(TECH, list, {
      date: "7 Dec 2026",
      brand: "B",
      siteUrl: SITE
    })
    expect(out).toHaveLength(7)
    expect(out[0]).toContain("Story number 1")
    expect(out[1]).toContain("url('https://x/a.jpg')")
    expect(out[1]).toContain("AI-generated illustration")
    expect(out[2]).not.toContain("<script>")
    expect(out[2]).toContain("Word")
    expect(out[6]).toContain("example.org/site")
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
      "Tech: 6 stories"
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
