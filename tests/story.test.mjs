import { describe, expect, it } from "vitest"

import {
  buildStoryPrompt,
  checkLongStory,
  unsourcedNumbers,
  unsourcedQuotes,
  writeLongStory
} from "../src/story.mjs"

const sources = [
  {
    name: "Wire",
    text: "The ban starts on 26 May 2027. Fines reach £18 million or 10% of revenue. “Prepare now, meet the deadline,” the regulator said."
  }
]
const para =
  "Platforms with an infinite feed must check ages before letting anyone in. ".repeat(
    10
  )
const good = {
  title: "UK sets a date for its social media ban",
  short: "It starts in May 2027.",
  sections: [0, 1, 2, 3].map((i) => ({ heading: i ? "Next" : "", body: para })),
  stat: { value: "£18m", label: "the largest fixed fine" },
  pullQuote: { text: "Prepare now, meet the deadline", who: "The regulator" }
}

describe("long story checks", () => {
  it("accepts a full story whose numbers and quotes are in the sources", () => {
    expect(checkLongStory(good, sources)).toEqual([])
  })
  it("names thin sections and a story that is too short", () => {
    const thin = {
      ...good,
      sections: good.sections.map((s) => ({ ...s, body: "One line." }))
    }
    const problems = checkLongStory(thin, sources)
    expect(problems).toContain("thin sections: 4")
    expect(problems.some((p) => p.startsWith("too short"))).toBe(true)
  })
  it("finds numbers no source gives", () => {
    expect(
      unsourcedNumbers({ ...good, short: "About 300 apps." }, sources)
    ).toEqual(["300"])
  })
  it("finds quotes that are not word for word in a source", () => {
    const story = {
      ...good,
      short: "“Get ready or pay the price,” said Ofcom."
    }
    expect(unsourcedQuotes(story, sources)).toEqual([
      "Get ready or pay the price,"
    ])
    expect(unsourcedQuotes(good, sources)).toEqual([])
  })
  it("puts every source between markers in the prompt", () => {
    const prompt = buildStoryPrompt({
      sources,
      background: [{ name: "Ref", text: "Background." }],
      today: "9 December 2026"
    })
    expect(prompt).toContain("SOURCE 1\nName: Wire")
    expect(prompt).toContain("SOURCE 2\nName: Ref")
  })
  it("retries once with the problems named, then fact-checks", async () => {
    const prompts = []
    const replies = [
      JSON.stringify({ ...good, sections: [] }),
      JSON.stringify(good),
      '{"unsupported": []}'
    ]
    const run = async (p) => (prompts.push(p), replies.shift())
    const out = await writeLongStory({ sources, today: "today", run })
    expect(out.problems).toEqual([])
    expect(out.unsupported).toEqual([])
    expect(prompts[1]).toContain("Your last draft had these problems")
    expect(prompts[2]).toContain("You are a fact checker")
  })
  it("repairs only when the fact check flags a claim", async () => {
    const flagged = '{"unsupported": [{"claim": "x", "why": "y"}]}'
    const replies = [
      JSON.stringify(good),
      flagged,
      JSON.stringify({ ...good, short: "Fixed." })
    ]
    const prompts = []
    const run = async (p) => (prompts.push(p), replies.shift())
    const out = await writeLongStory({ sources, today: "today", run })
    expect(prompts[2]).toContain("CLAIMS")
    expect(out.repaired).toBe(true)
    expect(out.story.short).toBe("Fixed.")
    expect(out.draft.short).toBe(good.short)
  })
})
