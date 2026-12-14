import { describe, expect, it } from "vitest"

import { cleanGist, gistPrompt } from "../src/gist.mjs"
import { applyLongRead } from "../src/longread.mjs"
import { toFeedEntry } from "../src/publish.mjs"
import { gistStories } from "../src/run.mjs"
import { buildPrompt } from "../src/summarise.mjs"

const GIST =
  "From 2 January, Cloudflare will stop serving its free 1.1.1.1 resolver in Belgium. A court ordered it to block piracy sites at the DNS level, and the fines for refusing were too high. Anyone whose router or phone uses it will need another resolver, or sites may stop loading. Cloudflare says it will appeal the order."

const entry = (id, extra = {}) => ({
  item: {
    id,
    title: "Cloudflare pulls its public DNS out of Belgium",
    summary: "Cloudflare will shut its public DNS in Belgium on 2 January.",
    publishedAt: "2026-12-12T10:00:00Z"
  },
  article: {
    body: "Cloudflare's 1.1.1.1 resolver goes dark in Belgium on 2 January after a court order.",
    license: "Summary © New Tab. Original: Example."
  },
  ...extra
})

describe("card gist", () => {
  it("keeps a gist of 45–110 words only", () => {
    expect(cleanGist(GIST)).toBe(GIST)
    expect(cleanGist("Too short to fill the card.")).toBeUndefined()
    expect(cleanGist(`${GIST} ${GIST} ${GIST}`)).toBeUndefined()
    expect(cleanGist(42)).toBeUndefined()
  })

  it("is asked for in the summary prompt and sent on the feed item", () => {
    expect(
      buildPrompt({ source: "S", title: "T", text: "x" }, ["tech"])
    ).toContain('"gist"')
    const { item } = toFeedEntry(
      "a",
      {
        url: "https://e.com",
        source: "S",
        publishedAt: "2026-12-12T10:00:00Z"
      },
      {
        title: "T",
        summary: "S",
        gist: GIST,
        body: "B",
        topics: ["tech"],
        kind: "news",
        cover: { motif: "network" }
      },
      null
    )
    expect(item.gist).toBe(GIST)
  })

  it("writes gists for older stories in one call, checking length and numbers", async () => {
    const state = {
      stories: [
        entry("a"),
        entry("b"),
        entry("c", { item: { ...entry("c").item, gist: GIST } }),
        entry("d", {
          article: { body: "x", license: "Excerpt from Example's own feed." }
        })
      ]
    }
    let calls = 0
    let prompt = ""
    const runner = async (p) => {
      calls++
      prompt = p
      return JSON.stringify({
        gists: [
          { n: 1, gist: GIST },
          { n: 2, gist: GIST.replace("2 January", "19 January") }
        ]
      })
    }
    expect(await gistStories({ state, limit: 10, runner })).toBe(1)
    expect(calls).toBe(1)
    expect(prompt).toContain("1. HEADLINE:")
    expect(prompt).not.toContain("3. HEADLINE:")
    expect(state.stories[0].item.gist).toBe(GIST)
    // an invented number is refused; the story is tried again later
    expect(state.stories[1].item.gist).toBeUndefined()
    expect(state.stories[1].gistTries).toBe(1)
    // excerpts wait for a real summary
    expect(state.stories[3].gistTries).toBeUndefined()
  })

  it("a long read brings its own gist, or waits for a new one", () => {
    const base = () =>
      entry("a", { item: { ...entry("a").item, gist: "old gist" } })
    const long = {
      title: "T",
      short: "S",
      sections: [{ heading: "", body: "B" }]
    }
    expect(
      applyLongRead(base(), { ...long, gist: GIST }, { sources: [] }).item.gist
    ).toBe(GIST)
    expect(applyLongRead(base(), long, { sources: [] }).item.gist).toBe(
      undefined
    )
  })

  it("numbers the stories in the batch prompt", () => {
    const p = gistPrompt([
      { title: "One", text: "a" },
      { title: "Two", text: "b" }
    ])
    expect(p).toContain("2. HEADLINE: Two")
  })
})
