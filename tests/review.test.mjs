import { mkdtempSync, readFileSync, existsSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, it } from "vitest"

import { writeSite } from "../src/publish.mjs"
import {
  applyReview,
  hiddenIds,
  isPending,
  parseIds,
  renderReview
} from "../src/review.mjs"
import {
  artistName,
  findSlidePhoto,
  scorePhoto,
  watermarked
} from "../src/slidephoto.mjs"
import { checkStory, normaliseSocial } from "../src/summarise.mjs"

const entry = (id, extra = {}) => ({
  item: {
    id,
    title: `Title ${id}`,
    summary: `Summary ${id}`,
    topics: ["film"],
    source: "Example",
    kind: "news",
    publishedAt: `2026-12-07T0${id.length}:00:00Z`,
    tags: []
  },
  article: {
    id,
    title: `Title ${id}`,
    body: "Body.",
    license: "Summary",
    sourceUrl: `https://example.org/${id}`,
    source: "Example"
  },
  ...extra
})

describe("review", () => {
  it("reads ids from a pasted list", () => {
    expect(parseIds(" a, b\nc  ")).toEqual(["a", "b", "c"])
    expect(parseIds(undefined)).toEqual([])
  })
  it("knows what is pending and what the site must hide", () => {
    const list = [
      entry("old"),
      entry("new", { approved: false }),
      entry("ok", { approved: true }),
      entry("no", { approved: false, rejected: true })
    ]
    expect(list.filter(isPending).map((s) => s.item.id)).toEqual(["new"])
    expect([...hiddenIds(list)]).toEqual(["new", "no"])
  })
  it("approves, rejects and reports unknown ids", () => {
    const list = [
      entry("a", { approved: false }),
      entry("b", { approved: false }),
      entry("c", { approved: false })
    ]
    const r = applyReview(list, { approve: ["a", "c", "zz"], reject: ["c"] })
    expect(r).toEqual({ approved: 1, rejected: 1, unknown: ["zz"] })
    expect(list.map((s) => [s.approved, s.rejected ?? false])).toEqual([
      [true, false],
      [false, false],
      [false, true]
    ])
    expect(applyReview(list, { approve: ["all"] }).approved).toBe(1)
    expect(list[1].approved).toBe(true)
    expect(applyReview(list, { approve: ["c"] }).approved).toBe(1)
    expect(list[2].rejected).toBeUndefined()
  })
  it("lists pending stories with their slide words", () => {
    const html = renderReview(
      [
        entry("p", {
          approved: false,
          social: { word: "finally", line: "<i>" }
        }),
        entry("live")
      ],
      { siteUrl: "https://s", repoUrl: "https://github.com/o/r" }
    )
    expect(html).toContain('value="p"')
    expect(html).not.toContain('value="live"')
    expect(html).toContain("finally.")
    expect(html).toContain("&lt;i&gt;")
    expect(html).toContain(
      "https://github.com/o/r/actions/workflows/approve.yml"
    )
    expect(html).toContain('content="noindex"')
    expect(renderReview([], { siteUrl: "s", repoUrl: "r" })).toContain(
      "Nothing is waiting"
    )
  })
  it("keeps hidden stories off the site but in the extension's feed", () => {
    const dir = mkdtempSync(join(tmpdir(), "review-site-"))
    const a = entry("shown")
    const b = entry("held", { approved: false })
    const feed = {
      index: { version: 1, items: [a.item, b.item] },
      articles: { shown: a.article, held: b.article }
    }
    writeSite(dir, feed, { siteUrl: "https://s", hidden: hiddenIds([a, b]) })
    expect(existsSync(join(dir, "stories", "shown.html"))).toBe(true)
    expect(existsSync(join(dir, "stories", "held.html"))).toBe(false)
    expect(readFileSync(join(dir, "index.html"), "utf8")).not.toContain(
      "Title held"
    )
    expect(readFileSync(join(dir, "rss.xml"), "utf8")).not.toContain(
      "Title held"
    )
    expect(
      JSON.parse(readFileSync(join(dir, "feed.json"), "utf8")).items
    ).toHaveLength(2)
  })
})

describe("social words from the model", () => {
  it("keeps one honest lowercase word, a short line and a photo subject", () => {
    expect(
      normaliseSocial({
        word: "Outshines.",
        line: "Shraddha, ahead of Salman",
        photo: "Shraddha Kapoor"
      })
    ).toEqual({
      word: "outshines",
      line: "Shraddha, ahead of Salman",
      photo: "Shraddha Kapoor"
    })
    expect(
      normaliseSocial({
        word: "two words",
        line: "x".repeat(80),
        photo: "null"
      })
    ).toEqual({})
    expect(normaliseSocial({ word: "shocking", line: "Wow!" })).toEqual({})
    expect(normaliseSocial(null)).toEqual({})
  })
  it("cleans the social part of a reply without dropping the story", () => {
    const story = {
      title: "T",
      summary: "S",
      body: "word ".repeat(120).trim(),
      kind: "news",
      topics: ["film"],
      cover: { motif: "arc" },
      social: { word: "two words" }
    }
    expect(checkStory(story, ["film"])).toEqual([])
    expect(story.social).toEqual({})
  })
})

describe("slide photo finder", () => {
  const info = (extra = {}, meta = {}) => ({
    thumburl: "https://u/p.jpg",
    width: 1000,
    height: 1500,
    extmetadata: {
      LicenseShortName: { value: "CC BY-SA 3.0" },
      DateTimeOriginal: { value: "2023-01-01" },
      ...meta
    },
    ...extra
  })
  it("scores free, sharp photos of the named subject alone", () => {
    expect(
      scorePhoto(info(), "Shraddha Kapoor at an event.jpg", "Shraddha Kapoor")
    ).toBeGreaterThan(0)
    expect(scorePhoto(info(), "Someone else.jpg", "Shraddha Kapoor")).toBeNull()
    expect(
      scorePhoto(
        info({}, { Categories: { value: "Shraddha Kapoor|Events" } }),
        "Shraddha at an event.jpg",
        "Shraddha Kapoor"
      )
    ).toBeGreaterThan(0)
    expect(
      scorePhoto(
        info({}, { Categories: { value: "Shraddha Kapoor films" } }),
        "Poster wall.jpg",
        "Shraddha Kapoor"
      )
    ).toBeNull()
    expect(
      scorePhoto(
        info({}, { LicenseShortName: { value: "CC BY-NC 2.0" } }),
        "Shraddha Kapoor.jpg",
        "Shraddha Kapoor"
      )
    ).toBeNull()
    expect(
      scorePhoto(
        info({ width: 300, height: 400 }),
        "Shraddha Kapoor.jpg",
        "Shraddha Kapoor"
      )
    ).toBeNull()
    expect(
      scorePhoto(info(), "Shraddha Kapoor signature.png", "Shraddha Kapoor")
    ).toBeNull()
    expect(scorePhoto(info(), "Film.jpg", "the film")).toBeNull()
    const alone = scorePhoto(
      info(),
      "Shah Rukh Khan 2023.jpg",
      "Shah Rukh Khan"
    )
    const crowd = scorePhoto(
      info(),
      "Anoop with Shah Rukh Khan.jpg",
      "Shah Rukh Khan"
    )
    expect(alone).toBeGreaterThan(crowd)
  })
  it("skips watermarked photos and sources that add logos", () => {
    const meta = (extra) => ({
      LicenseShortName: { value: "CC BY 3.0" },
      ...extra
    })
    expect(watermarked(meta({}), "Samantha.jpg")).toBe(false)
    expect(
      watermarked(
        meta({ Categories: { value: "Images with watermarks|Samantha" } }),
        "Samantha.jpg"
      )
    ).toBe(true)
    expect(watermarked(meta({}), "Samantha (watermarked).jpg")).toBe(true)
    expect(
      watermarked(
        meta({ ImageDescription: { value: "Photo with a watermark" } }),
        "x.jpg"
      )
    ).toBe(true)
    expect(
      watermarked(meta({ Artist: { value: "Bollywood Hungama" } }), "x.jpg")
    ).toBe(true)
    expect(
      watermarked(
        meta({ Credit: { value: "http://www.bollywoodhungama.com/photos" } }),
        "x.jpg"
      )
    ).toBe(true)
    expect(
      scorePhoto(
        info({}, { Artist: { value: "Bollywood Hungama" } }),
        "Samantha Ruth Prabhu.jpg",
        "Samantha Ruth Prabhu"
      )
    ).toBeNull()
  })
  it("cleans author names", () => {
    expect(
      artistName("<a href='x'>PR WIRE</a> (https://silverscreen.in)")
    ).toBe("PR WIRE")
    expect(artistName("")).toBe("Unknown author")
  })
  it("returns the best photo with its credit and licence", async () => {
    const pages = {
      1: {
        title: "File:Shraddha Kapoor 2015.jpg",
        imageinfo: [
          info(
            { thumburl: "https://u/old.jpg" },
            { DateTimeOriginal: { value: "2015" } }
          )
        ]
      },
      2: {
        title: "File:Shraddha Kapoor 2024.jpg",
        imageinfo: [
          info(
            {
              thumburl: "https://u/new.jpg",
              descriptionurl: "https://c/File:New.jpg"
            },
            {
              Artist: { value: "Jane (https://j.example)" },
              LicenseUrl: {
                value: "https://creativecommons.org/licenses/by-sa/3.0"
              },
              DateTimeOriginal: { value: "2024" }
            }
          )
        ]
      },
      3: { title: "File:Nothing.jpg" }
    }
    let asked = ""
    const fetchImpl = async (url) => {
      asked = url
      return new Response(JSON.stringify({ query: { pages } }))
    }
    expect(
      await findSlidePhoto("Shraddha Kapoor", { fetchImpl, userAgent: "t" })
    ).toEqual({
      image: "https://u/new.jpg",
      credit: "Photo: Jane / Wikimedia Commons, CC BY-SA 3.0",
      licence: "CC BY-SA 3.0",
      licenceUrl: "https://creativecommons.org/licenses/by-sa/3.0",
      source: "https://c/File:New.jpg"
    })
    expect(asked).toContain("Shraddha+Kapoor")
    expect(await findSlidePhoto("", { fetchImpl, userAgent: "t" })).toBeNull()
    const empty = async () => new Response(JSON.stringify({}))
    expect(
      await findSlidePhoto("X Y", { fetchImpl: empty, userAgent: "t" })
    ).toBeNull()
    const down = async () => new Response("", { status: 503 })
    await expect(
      findSlidePhoto("X", { fetchImpl: down, userAgent: "t" })
    ).rejects.toThrow("503")
  })
})
