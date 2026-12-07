import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"

import {
  CHANNELS,
  balancePicks,
  channelsOf,
  storyChannels
} from "../src/channels.mjs"

const TOPIC_IDS = JSON.parse(
  readFileSync(new URL("../feed/topics.json", import.meta.url), "utf8")
).map((t) => t.id)
const SOURCES = JSON.parse(
  readFileSync(new URL("../src/sources.json", import.meta.url), "utf8")
)

describe("channels", () => {
  it("only use topics the feed knows", () => {
    for (const ch of CHANNELS) {
      for (const t of ch.topics ?? []) expect(TOPIC_IDS).toContain(t)
      expect(ch.topics?.length || ch.region).toBeTruthy()
    }
    expect(new Set(CHANNELS.map((c) => c.id)).size).toBe(CHANNELS.length)
  })
  it("every source's topics are known and every channel has a source", () => {
    for (const s of SOURCES) {
      for (const t of s.topics) expect(TOPIC_IDS).toContain(t)
    }
    for (const ch of CHANNELS) {
      expect(SOURCES.some((s) => channelsOf(s).includes(ch.id))).toBe(true)
    }
    expect(new Set(SOURCES.map((s) => s.id)).size).toBe(SOURCES.length)
  })
  it("places things by topic and by region", () => {
    expect(channelsOf({ topics: ["film"] })).toEqual(["movies"])
    expect(channelsOf({ topics: ["startups"], region: "india" })).toEqual([
      "startups",
      "india"
    ])
    expect(channelsOf({ topics: ["policy"] })).toEqual([])
  })
  it("reads a stored story's region tag, else its source's region", () => {
    const entry = (tags, region) => ({
      item: { topics: ["policy"], tags },
      ...(region ? { region } : {})
    })
    expect(storyChannels(entry(["region:india"]))).toEqual(["india"])
    expect(storyChannels(entry([], "india"))).toEqual(["india"])
    expect(storyChannels(entry(["region:global"]))).toEqual([])
  })
  it("takes picks in turns so one channel can't fill the run", () => {
    const c = (id, topics, score) => ({ id, topics, score })
    const ranked = [
      c("ai1", ["ai"], 90),
      c("ai2", ["ai"], 89),
      c("ai3", ["ai"], 88),
      c("film1", ["film"], 50),
      c("art1", ["art"], 40),
      c("other", ["policy"], 30)
    ]
    expect(balancePicks(ranked, 4).map((x) => x.id)).toEqual([
      "ai1",
      "film1",
      "art1",
      "other"
    ])
    expect(balancePicks(ranked, 10).map((x) => x.id)).toEqual([
      "ai1",
      "film1",
      "art1",
      "other",
      "ai2",
      "ai3"
    ])
    expect(balancePicks([], 5)).toEqual([])
  })
  it("never picks a story twice when it is in two channels", () => {
    const both = { id: "x", topics: ["startups"], region: "india", score: 9 }
    expect(balancePicks([both], 5)).toEqual([both])
  })
})
