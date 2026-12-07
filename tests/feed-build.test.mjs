/**
 * The hand-written stories in feed/: turned into the same feed.json and article files, refusing anything wrong.
 */

import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import {
  buildFeed,
  checkStoryFields,
  parseFrontmatter
} from "../src/feed-build.mjs"
const NOW = /* @__PURE__ */ new Date("2026-12-03T09:00:00Z")
function articleFile(fields, body = "Some words here.") {
  const front = Object.entries(fields)
    .map(([k, v]) => `${k}: ${v}`)
    .join("\n")
  return `---
${front}
---
${body}
`
}
const GOOD = {
  title: "A plain guide to embeddings",
  summary: "The idea behind recommendations, explained with a map of words.",
  topics: "[ai]",
  source: "Model Notes",
  publishedAt: "2026-12-02",
  license: "Own writing"
}
function feedDir(files, house = {}) {
  const dir = mkdtempSync(join(tmpdir(), "feed-"))
  mkdirSync(join(dir, "articles"))
  mkdirSync(join(dir, "house"))
  writeFileSync(
    join(dir, "topics.json"),
    JSON.stringify([
      { id: "ai", label: "AI" },
      { id: "design", label: "Design" }
    ])
  )
  for (const [name, text] of Object.entries(files)) {
    writeFileSync(join(dir, "articles", name), text)
  }
  for (const [name, text] of Object.entries(house)) {
    writeFileSync(join(dir, "house", name), text)
  }
  return dir
}
describe("parseFrontmatter", () => {
  it("reads strings, quoted strings, lists, booleans and numbers", () => {
    const { data, body } = parseFrontmatter(
      '---\ntitle: "Hello: world"\ntopics: [ai, "design"]\npick: true\nreadMinutes: 7\n# a comment\n---\n\nBody text\n'
    )
    expect(data).toEqual({
      title: "Hello: world",
      topics: ["ai", "design"],
      pick: true,
      readMinutes: 7
    })
    expect(body.trim()).toBe("Body text")
  })
  it("reads a JSON value split over indented lines (as a formatter writes it)", () => {
    const { data } = parseFrontmatter(
      '---\ntitle: T\nkeyFacts:\n  [\n    "One",\n    "Two"\n  ]\nchart:\n  {\n    "title": "C",\n    "bars": [{ "label": "A", "value": 1 }]\n  }\nsource: S\n---\nBody'
    )
    expect(data.keyFacts).toEqual(["One", "Two"])
    expect(data.chart).toEqual({ title: "C", bars: [{ label: "A", value: 1 }] })
    expect(data.source).toBe("S")
  })
  it("treats a file without frontmatter as all body", () => {
    expect(parseFrontmatter("Just text").data).toEqual({})
  })
})
describe("buildFeed", () => {
  it("builds an index the extension accepts, newest first, with one file per article", () => {
    const dir = feedDir({
      "2026-12-01-older.md": articleFile({
        ...GOOD,
        publishedAt: "2026-12-01"
      }),
      "2026-12-02-plain-guide-embeddings.md": articleFile({
        ...GOOD,
        pick: "true"
      })
    })
    const { index, articles, errors } = buildFeed(dir, NOW)
    expect(errors).toEqual([])
    expect(index.items.map((i) => i.id)).toEqual([
      "plain-guide-embeddings",
      "older"
    ])
    expect(index.items[0].pick).toBe(true)
    expect(index.items[0]).not.toHaveProperty("body")
    expect(articles["plain-guide-embeddings"].body).toContain(
      "Some words here."
    )
  })
  it("works out reading time from the length of the text", () => {
    const words = Array.from({ length: 660 }, () => "word").join(" ")
    const dir = feedDir({ "a.md": articleFile(GOOD, words) })
    expect(buildFeed(dir, NOW).index.items[0].readMinutes).toBe(3)
  })
  it("leaves out drafts, expired articles and ones dated in the future", () => {
    const dir = feedDir({
      "draft.md": articleFile({ ...GOOD, draft: "true" }),
      "expired.md": articleFile({ ...GOOD, expires: "2026-12-01" }),
      "future.md": articleFile({ ...GOOD, publishedAt: "2026-12-10" }),
      "live.md": articleFile(GOOD)
    })
    const { index, errors } = buildFeed(dir, NOW)
    expect(errors).toEqual([])
    expect(index.items.map((i) => i.id)).toEqual(["live"])
  })
  it("refuses an article without a licence (the reader view shows its full text)", () => {
    const { license, ...noLicence } = GOOD
    void license
    const dir = feedDir({ "a.md": articleFile(noLicence) })
    expect(buildFeed(dir, NOW).errors.join("\n")).toMatch(/a\.md.*license/i)
  })
  it("refuses unknown topics, missing fields, non-web images and duplicate ids", () => {
    const dir = feedDir({
      "a.md": articleFile({ ...GOOD, topics: "[cooking]" }),
      "b.md": articleFile({ ...GOOD, title: '""' }),
      "c.md": articleFile({ ...GOOD, image: "javascript:alert(1)" }),
      "d.md": articleFile({ ...GOOD, id: "same" }),
      "e.md": articleFile({ ...GOOD, id: "same" })
    })
    const errors = buildFeed(dir, NOW).errors.join("\n")
    expect(errors).toMatch(/a\.md.*cooking/)
    expect(errors).toMatch(/b\.md.*title/)
    expect(errors).toMatch(/c\.md.*image/)
    expect(errors).toMatch(/e\.md.*same/)
  })
  it("needs alt text when an article has an image", () => {
    const dir = feedDir({
      "a.md": articleFile({ ...GOOD, image: "https://example.com/a.webp" })
    })
    expect(buildFeed(dir, NOW).errors.join("\n")).toMatch(/imageAlt/)
  })
  it("adds house cards that are still running", () => {
    const dir = feedDir(
      { "a.md": articleFile(GOOD) },
      {
        "brain.md": articleFile({
          title: "Meet your second brain",
          summary: "A companion app that remembers what you read.",
          cta: "Learn more",
          url: "https://example.com/brain"
        }),
        "old.md": articleFile({
          title: "Old promo",
          summary: "Gone",
          url: "https://example.com/old",
          until: "2026-11-01"
        })
      }
    )
    const { index, errors } = buildFeed(dir, NOW)
    expect(errors).toEqual([])
    expect(index.house.map((h) => h.id)).toEqual(["brain"])
  })
})
describe("story fields", () => {
  it("reads JSON values and carries story fields into the index and article", () => {
    const dir = feedDir({
      "2026-12-02-sky.md": articleFile({
        ...GOOD,
        kind: "analysis",
        cover: '{"motif": "dusk", "word": "Rayleigh"}',
        whyItMatters: "It explains sunsets.",
        keyFacts: "[Blue scatters most, Red least]",
        chart:
          '{"title": "Scattering", "bars": [{"label": "Red", "value": 1}, {"label": "Blue", "value": 5.9}]}'
      })
    })
    const { index, articles, errors } = buildFeed(dir, NOW)
    expect(errors).toEqual([])
    const item = index.items[0]
    expect(item?.kind).toBe("analysis")
    expect(item?.cover).toEqual({ motif: "dusk", word: "Rayleigh" })
    const article = articles.sky
    expect(article?.whyItMatters).toBe("It explains sunsets.")
    expect(article?.chart?.bars).toHaveLength(2)
    expect(article?.keyFacts).toHaveLength(2)
  })
  it("refuses wrong story fields with a reason for each", () => {
    expect(checkStoryFields({})).toEqual([])
    const problems = checkStoryFields({
      kind: "gossip",
      cover: { motif: "orbits", palette: ["red"] },
      image: "https://example.com/a.jpg",
      keyFacts: "one",
      chart: "big",
      links: [{ label: "x", url: "ftp://x" }]
    })
    expect(problems.join("\n")).toMatch(/kind must be/)
    expect(problems.join("\n")).toMatch(/palette/)
    expect(problems.join("\n")).toMatch(/imageCredit/)
    expect(problems.join("\n")).toMatch(/keyFacts must be a list/)
    expect(problems.join("\n")).toMatch(/chart must be written as JSON/)
    expect(problems.join("\n")).toMatch(/http\(s\) url/)
    expect(checkStoryFields({ cover: { motif: "nope" } })[0]).toMatch(/motif/)
    expect(checkStoryFields({ facts: "x" })[0]).toMatch(/JSON list/)
  })
})
