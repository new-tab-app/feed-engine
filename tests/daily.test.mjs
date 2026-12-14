/**
 * Daily caps by source and creative channel, where stories come from, and the source report.
 */

import { describe, expect, it } from "vitest"
import {
  countWritten,
  dayLog,
  sourceReport,
  withinDailyCaps
} from "../src/daily.mjs"
import { score } from "../src/filter.mjs"
import { originOf, storyOrigin } from "../src/origin.mjs"

const DAY = "2026-12-14"
const NOW = Date.parse(`${DAY}T12:00:00Z`)

const cand = (sourceId, topics, extra = {}) => ({
  sourceId,
  topics,
  title: `${sourceId} ${topics.join(" ")}`,
  ...extra
})

describe("daily caps", () => {
  it("takes at most perSource a day from one source, counting what was written earlier", () => {
    const state = {}
    dayLog(state, DAY).sources.verge = { written: 2 }
    const ranked = [1, 2, 3].map(() => cand("verge", ["web"]))
    expect(withinDailyCaps(ranked, state, DAY, { perSource: 3 })).toHaveLength(
      1
    )
  })

  it("caps each creative channel, but not stories that also fit another channel", () => {
    const state = {}
    const ranked = [
      cand("a", ["film"]),
      cand("b", ["film"]),
      cand("c", ["film"]),
      cand("d", ["games", "hardware"]),
      cand("e", ["games", "hardware"])
    ]
    const kept = withinDailyCaps(ranked, state, DAY, {
      perSource: 9,
      perCreative: 2
    })
    expect(kept.map((c) => c.sourceId)).toEqual(["a", "b", "d", "e"])
  })

  it("counts what was written by source and channel", () => {
    const state = {}
    countWritten(state, DAY, [
      { sourceId: "variety", item: { topics: ["film"] } },
      { sourceId: "variety", item: { topics: ["film", "business"] } }
    ])
    expect(state.daily[DAY].sources.variety.written).toBe(2)
    expect(state.daily[DAY].channels).toMatchObject({ movies: 2, finance: 1 })
  })
})

describe("where stories come from", () => {
  it("names primary sources, press and analysis", () => {
    expect(originOf("lab")).toBe("primary")
    expect(originOf("eng")).toBe("primary")
    expect(originOf("news")).toBe("press")
    expect(originOf("mag")).toBe("analysis")
    expect(originOf("???")).toBe("")
  })

  it("finds the origin of stories stored before it was kept", () => {
    expect(storyOrigin({ item: { source: "Netflix TechBlog" } })).toBe(
      "primary"
    )
    expect(
      storyOrigin({ item: { source: "Somewhere", origin: "press" } })
    ).toBe("press")
  })

  it("ranks the people who did the work above a report on it", () => {
    const base = { tier: "A", publishedAt: new Date(NOW).toISOString() }
    expect(score({ ...base, sourceKind: "lab" }, NOW)).toBeGreaterThan(
      score({ ...base, sourceKind: "news" }, NOW)
    )
  })
})

describe("source report", () => {
  it("lists sources by what they wrote, and those with nothing written", () => {
    const state = {
      daily: {
        [DAY]: {
          sources: { a: { seen: 9, written: 3, removed: 1 } },
          channels: {}
        },
        "2026-11-01": {
          sources: { a: { seen: 50, written: 50 } },
          channels: {}
        }
      },
      stories: [
        { sourceId: "a", quality: 4, item: {} },
        { sourceId: "a", quality: 3, item: {} }
      ]
    }
    const md = sourceReport(
      state,
      [
        { id: "a", name: "Alpha Lab", kind: "lab" },
        { id: "b", name: "Beta News", kind: "news" }
      ],
      NOW
    )
    expect(md).toContain("| Alpha Lab | lab | 9 | 3 | 1 | 2 | 3.5 |")
    expect(md).toMatch(/Nothing written \(1\)[\s\S]*Beta News/)
  })
})

describe("noise in film, music and games", async () => {
  const { ignoreReason } = await import("../src/filter.mjs")
  const from = (topics, title) =>
    ignoreReason({ title, url: "https://x.com/a", source: { topics } })

  it("skips box office, trailers, chart numbers and celebrity health by headline", () => {
    expect(
      from(["film"], "Korea Box Office: Thriller Holds Off Rival")
    ).toMatch(/noise/)
    expect(
      from(["film"], "Watch the first trailer for the new Dune film")
    ).toMatch(/noise/)
    expect(from(["music"], "Singer Hospitalized After Canceling Tour")).toMatch(
      /noise/
    )
    expect(
      from(["music"], "Fans Choose This Week's Favorite New Music")
    ).toMatch(/noise/)
  })

  it("keeps stories about the work, and the same words from other fields", () => {
    expect(from(["film"], "How the sound of Dune was made")).toBe("")
    expect(from(["engineering"], "A trailer for our new database engine")).toBe(
      ""
    )
  })
})
