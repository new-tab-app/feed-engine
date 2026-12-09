import { describe, expect, it } from "vitest"

import { dedupe } from "../src/filter.mjs"
import {
  addCoverage,
  applyLongRead,
  entityOf,
  gdeltCoverage,
  indexReports,
  longReadCandidates,
  matchingReports,
  longReads,
  storyMarkdown,
  withRetry
} from "../src/longread.mjs"
import { parseFeed } from "../src/parse.mjs"
import { tidyFeed } from "../src/run.mjs"

const NOW = Date.parse("2026-12-09T12:00:00Z")
const hoursAgo = (h) => new Date(NOW - h * 3_600_000).toISOString()

function entry(id, extra = {}) {
  return {
    item: {
      id,
      title: `Story ${id}`,
      summary: "Short.",
      source: "Wire",
      publishedAt: hoursAgo(2),
      kind: "news",
      tags: [],
      ...extra.item
    },
    article: {
      id,
      title: `Story ${id}`,
      license: "Summary © New Tab. Original: Wire.",
      sourceUrl: `https://wire.example/${id}`,
      body: "Short body.",
      keyFacts: ["A fact"],
      whyItMatters: "It matters.",
      ...extra.article
    },
    score: 50,
    quality: 4,
    ...extra.entry
  }
}

const prose = (topic, n = 320) =>
  Array.from({ length: n }, (_, i) =>
    i % 12 === 11 ? `${topic}.` : topic
  ).join(" ")
const page = (text) =>
  `<html><body><article>${text
    .match(/.{1,400}(\s|$)/g)
    .map((p) => `<p>${p}</p>`)
    .join("")}</article></body></html>`

describe("coverage", () => {
  it("keeps other reports once each, never the story's own, at most ten", () => {
    const e = entry("a")
    addCoverage(e, [
      { source: "Wire", url: "https://wire.example/a" },
      { source: "Paper", url: "https://paper.example/1" },
      { source: "Paper", url: "https://paper.example/1" },
      ...Array.from({ length: 12 }, (_, i) => ({
        source: "X",
        url: `https://x.example/${i}`
      }))
    ])
    expect(e.coverage).toHaveLength(10)
    expect(e.coverage[0]).toEqual({
      source: "Paper",
      url: "https://paper.example/1"
    })
  })

  it("remembers the addresses of twins merged from the same run", () => {
    const [kept] = dedupe([
      {
        url: "https://a.example/1",
        title: "UK bans social media for under 16s from May",
        source: "A",
        tier: "A",
        publishedAt: hoursAgo(1)
      },
      {
        url: "https://b.example/2",
        title: "UK bans social media for under 16s from May 2027",
        source: "B",
        tier: "B",
        publishedAt: hoursAgo(1)
      }
    ])
    expect(kept.coverage).toEqual([{ source: "B", url: "https://b.example/2" }])
  })

  it("keeps a dropped twin's address on the story that stays", () => {
    const state = {
      stories: [
        entry("keep", {
          item: { title: "Ofcom fines platform over child safety failures" }
        }),
        entry("drop", {
          item: {
            title: "Ofcom fines platform over child safety failures",
            source: "Other"
          },
          article: { sourceUrl: "https://other.example/x" },
          entry: { quality: 3 }
        })
      ]
    }
    tidyFeed(state)
    expect(state.stories).toHaveLength(1)
    expect(state.stories[0].coverage).toEqual([
      { source: "Other", url: "https://other.example/x" }
    ])
  })

  it("reads the licence a feed gives", () => {
    const [e] = parseFeed(
      `<rss><channel><item><title>P</title><link>https://arxiv.org/abs/2612.1</link><dc:rights>http://creativecommons.org/licenses/by/4.0/</dc:rights></item></channel></rss>`
    )
    expect(e.rights).toBe("http://creativecommons.org/licenses/by/4.0/")
  })
})

describe("the report index", () => {
  it("keeps four days of reports, once per address, newest first", () => {
    const state = {
      reports: [
        {
          url: "https://old.example/1",
          title: "Old",
          publishedAt: hoursAgo(120)
        }
      ]
    }
    indexReports(
      state,
      [
        {
          url: "https://a.example/1",
          title: "A",
          source: "A",
          publishedAt: hoursAgo(5),
          description: "x".repeat(500)
        },
        {
          url: "https://a.example/1",
          title: "A again",
          source: "A",
          publishedAt: hoursAgo(5)
        },
        {
          url: "https://b.example/2",
          title: "B",
          source: "B",
          publishedAt: hoursAgo(1)
        },
        { url: "", title: "No address", publishedAt: hoursAgo(1) }
      ],
      NOW
    )
    expect(state.reports.map((r) => r.title)).toEqual(["B", "A"])
    expect(state.reports[1].description).toHaveLength(300)
  })

  it("finds other sites' reports of the same event, not the story's own site", () => {
    const e = entry("a", {
      item: {
        title: "UK sets May 2027 date for under-16 social media ban",
        summary:
          "Ofcom will enforce the ban on TikTok, Instagram and Snapchat.",
        source: "The Record"
      },
      article: { sourceUrl: "https://therecord.media/uk-ban" }
    })
    const reports = [
      {
        url: "https://bbc.example/uk-ban",
        source: "BBC News",
        title: "Under-16 social media ban to start in May 2027, UK says",
        description: "Ofcom will enforce it.",
        publishedAt: hoursAgo(3)
      },
      {
        url: "https://therecord.media/other",
        source: "The Record",
        title: "UK sets May 2027 date for under-16 social media ban",
        publishedAt: hoursAgo(2)
      },
      {
        url: "https://news.example/football",
        source: "News",
        title: "Arsenal win the cup final",
        publishedAt: hoursAgo(2)
      },
      {
        url: "https://old.example/uk-ban",
        source: "Old",
        title: "UK sets May 2027 date for under-16 social media ban",
        publishedAt: hoursAgo(100)
      }
    ]
    expect(matchingReports(e, reports).map((r) => r.source)).toEqual([
      "BBC News"
    ])
  })
})

describe("choosing stories", () => {
  it("takes recent, graded, real summaries without a long read, best first", () => {
    const stories = [
      entry("old", {
        item: { publishedAt: hoursAgo(40) },
        entry: { score: 99 }
      }),
      entry("done", { entry: { longRead: true, score: 99 } }),
      entry("excerpt", {
        article: { license: "Excerpt from Wire's own feed." },
        entry: { score: 99 }
      }),
      entry("weak", { entry: { quality: 2, score: 99 } }),
      entry("tried", { entry: { longReadTries: 2, score: 99 } }),
      entry("good", { entry: { score: 60 } }),
      entry("best", { entry: { score: 80 } }),
      entry("ok", { entry: { score: 40 } })
    ]
    expect(
      longReadCandidates(stories, { now: NOW, limit: 2 }).map((s) => s.item.id)
    ).toEqual(["best", "good"])
  })

  it("reads the organisation from the story's tags", () => {
    expect(entityOf({ tags: ["field:policy", "entity:ofcom"] })).toBe("ofcom")
    expect(entityOf({ tags: [] })).toBe("")
  })
})

describe("GDELT", () => {
  it("keeps other sites whose headlines match, and nothing when it is busy", async () => {
    const e = entry("a", {
      item: { title: "UK sets date for under-16 social media ban" }
    })
    const reply = {
      articles: [
        {
          url: "https://news.example/1",
          domain: "news.example",
          title: "UK sets May date for under-16 social media ban"
        },
        {
          url: "https://wire.example/other",
          domain: "wire.example",
          title: "UK sets date for under-16 social media ban"
        },
        {
          url: "https://news.example/2",
          domain: "news.example",
          title: "Football results"
        }
      ]
    }
    const ok = async () => new Response(JSON.stringify(reply))
    expect(await gdeltCoverage(e, { fetchImpl: ok, gapMs: 0 })).toEqual([
      { source: "news.example", url: "https://news.example/1" }
    ])
    const busy = async () =>
      new Response("Please limit requests", { status: 429 })
    expect(await gdeltCoverage(e, { fetchImpl: busy, gapMs: 0 })).toEqual([])
  })
})

describe("retries", () => {
  it("tries again after an error but stops at once on a used-up quota", async () => {
    let calls = 0
    const flaky = withRetry(
      async () => (++calls < 2 ? Promise.reject(new Error("503")) : "ok"),
      { waitMs: 0 }
    )
    expect(await flaky("p")).toBe("ok")
    const quota = Object.assign(new Error("rate limited"), {
      name: "RateLimitError"
    })
    let quotaCalls = 0
    const limited = withRetry(
      async () => (quotaCalls++, Promise.reject(quota)),
      { waitMs: 0 }
    )
    await expect(limited("p")).rejects.toThrow("rate limited")
    expect(quotaCalls).toBe(1)
  })
})

const story = {
  title: "UK sets a date for its social media ban",
  short: "It starts in May.",
  sections: [
    { heading: "", body: "Opening." },
    { heading: "What next", body: "Then." }
  ],
  stat: { value: "£18m", label: "largest fixed fine" },
  pullQuote: { text: "Prepare now", who: "Ofcom" },
  remember: "May."
}

describe("publishing a long read", () => {
  it("replaces the short summary, keeps the id and credits the sources", () => {
    const e = applyLongRead(entry("a"), story, {
      sources: [
        { name: "Wire", url: "https://wire.example/a" },
        { name: "No address", url: "" }
      ]
    })
    expect(e.item.id).toBe("a")
    expect(e.item.title).toBe(story.title)
    expect(e.item.summary).toBe("It starts in May.")
    expect(e.article.body).toBe("Opening.\n\n## What next\n\nThen.")
    expect(e.article.sources).toEqual([
      { label: "Wire", url: "https://wire.example/a" }
    ])
    expect(e.article.keyFacts).toBeUndefined()
    expect(e.article.whyItMatters).toBeUndefined()
    expect(e.longRead).toBe(true)
    expect(storyMarkdown(story)).toContain("## What next")
  })
})

describe("a run", () => {
  const sources = {
    "https://wire.example/a": page(
      `Ofcom said the ban starts on 26 May 2027. ${prose("ban")}`
    ),
    "https://paper.example/1": page(
      `The fines reach £18 million. ${prose("fines")}`
    ),
    "https://thin.example/2": page("Too short to use.")
  }
  const fetcher = {
    get: async (url) =>
      sources[url]
        ? { status: 200, body: sources[url] }
        : { status: 404, body: "" }
  }
  const noWeb = async () => new Response("", { status: 404 })
  const long = (n) =>
    Array.from(
      { length: n },
      () => "The ban starts in May and Ofcom will enforce it with fines."
    ).join(" ")
  const written = {
    ...story,
    sections: [
      { heading: "", body: long(14) },
      { heading: "The rules", body: long(14) },
      { heading: "Fines", body: long(14) },
      { heading: "What next", body: long(14) }
    ],
    stat: { value: "£18m", label: "largest fixed fine" },
    pullQuote: undefined
  }

  it("writes a long read from the original and the reports our sources found", async () => {
    const e = entry("a", {
      entry: {
        coverage: [
          { source: "Thin", url: "https://thin.example/2" },
          { source: "Paper", url: "https://paper.example/1" }
        ]
      }
    })
    const state = { stories: [e] }
    const prompts = []
    const replies = [JSON.stringify(written), '{"unsupported": []}']
    const lines = []
    const made = await longReads({
      state,
      limit: 2,
      run: async (p) => (prompts.push(p), replies.shift()),
      fetcher,
      fetchImpl: noWeb,
      gdeltGapMs: 0,
      now: NOW,
      log: (l) => lines.push(l)
    })
    expect(made).toBe(1)
    expect(lines[0]).toMatch(/long read from 2 sources: a/)
    expect(prompts[0]).toContain("Name: Wire")
    expect(prompts[0]).toContain("Name: Paper")
    expect(prompts[0]).not.toContain("Name: Thin")
    expect(e.article.sources.map((s) => s.label)).toEqual(["Wire", "Paper"])
    expect(e.longRead).toBe(true)
  })

  it("keeps the short summary when no second source can be read", async () => {
    const e = entry("b", { article: { sourceUrl: "https://wire.example/a" } })
    const lines = []
    await longReads({
      state: { stories: [e] },
      limit: 1,
      run: async () => {
        throw new Error("should not be asked")
      },
      fetcher,
      fetchImpl: noWeb,
      gdeltGapMs: 0,
      now: NOW,
      log: (l) => lines.push(l)
    })
    expect(lines[0]).toMatch(/no second source yet/)
    expect(e.longRead).toBeUndefined()
    expect(e.longReadTries).toBe(1)
  })
})
