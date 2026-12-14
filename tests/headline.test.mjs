import { join } from "node:path"
import { describe, expect, it } from "vitest"

import { relatedStories } from "../src/filter.mjs"
import {
  MAX_TITLE_WORDS,
  fitsHeadline,
  headlineWords,
  retitlePrompt
} from "../src/headline.mjs"
import { applyLongRead } from "../src/longread.mjs"
import { assembleFeed, toFeedEntry } from "../src/publish.mjs"
import { retitleStories } from "../src/run.mjs"
import { cleanShortTitle } from "../src/headline.mjs"
import { isBaitTitle } from "../src/summarise.mjs"

const entry = (id, title, extra = {}) => ({
  item: {
    id,
    title,
    summary: "Cloudflare stopped serving its 1.1.1.1 resolver in Belgium.",
    publishedAt: "2026-12-12T10:00:00Z"
  },
  article: { title, body: "Belgium ordered DNS blocks in 2026." },
  ...extra
})

describe("headlines", () => {
  it("counts words as a reader does", () => {
    expect(headlineWords("Cloudflare pulls 1.1.1.1 DNS from Belgium")).toBe(6)
    expect(headlineWords("Rivian – a milestone: Uber pays")).toBe(5)
    expect(MAX_TITLE_WORDS).toBe(10)
    expect(
      fitsHeadline("Belgium loses Cloudflare's free DNS over piracy")
    ).toBe(true)
    expect(
      fitsHeadline(
        "Cinemas stock pop-up storage and run 24/7 as dual blockbusters spark box office chaos"
      )
    ).toBe(false)
    expect(fitsHeadline("Rivian")).toBe(false)
  })

  it("asks for all the long headlines in one prompt", () => {
    const p = retitlePrompt([
      { title: "One long title", summary: "a" },
      { title: "Two long title", summary: "b" }
    ])
    expect(p).toContain("1. HEADLINE: One long title")
    expect(p).toContain("2. HEADLINE: Two long title")
  })

  it("shortens long headlines in one call and checks each", async () => {
    const long =
      "Cloudflare pulls 1.1.1.1 DNS from Belgium over a piracy block order today"
    const state = {
      stories: [
        entry("a", long),
        entry("b", long + " again"),
        entry("c", "Short and fine headline here"),
        entry("d", long + " three")
      ]
    }
    let calls = 0
    const runner = async () => {
      calls++
      return JSON.stringify({
        titles: [
          { n: 1, title: "Belgium loses Cloudflare's free DNS" },
          { n: 2, title: "Shocking! Belgium loses DNS" },
          { n: 3, title: "Belgium loses DNS for 99 days" }
        ]
      })
    }
    const fixed = await retitleStories({ state, limit: 10, runner })
    expect(calls).toBe(1)
    expect(fixed).toBe(1)
    expect(state.stories[0].item.shortTitle).toBe(
      "Belgium loses Cloudflare's free DNS"
    )
    // the full headline stays for the story page
    expect(state.stories[0].item.title).toBe(long)
    expect(state.stories[0].article.title).toBe(long)
    // bait and invented numbers are refused; the story is tried again later
    expect(state.stories[1].retitleTries).toBe(1)
    expect(state.stories[3].retitleTries).toBe(1)
    // a headline that already fits needs no short one
    expect(state.stories[2].retitleTries).toBeUndefined()
    expect(state.stories[2].item.shortTitle).toBeUndefined()
  })

  it("falls back to the site's headline after three failed tries", async () => {
    const long =
      "Cloudflare pulls 1.1.1.1 DNS from Belgium over a piracy block order today"
    const state = {
      stories: [
        entry("a", long, {
          retitleTries: 3,
          originalTitle: "Cloudflare quits Belgium's DNS market"
        })
      ]
    }
    await retitleStories({
      state,
      limit: 10,
      runner: async () => "{}"
    })
    expect(state.stories[0].item.shortTitle).toBe(
      "Cloudflare quits Belgium's DNS market"
    )
  })
})

describe("related stories", () => {
  const story = (id, title, summary, publishedAt) => ({
    id,
    title,
    summary,
    publishedAt
  })
  it("finds an earlier story in the same thread, not the same event", () => {
    const earlier = story(
      "e1",
      "Belgian court orders Cloudflare to block piracy sites",
      "A Brussels court told Cloudflare to block football piracy domains on its resolver.",
      "2026-12-05T10:00:00Z"
    )
    const unrelated = story(
      "u1",
      "Rivian hits autonomy milestone with Uber",
      "Rivian's robotaxi deal with Uber unlocks a payment.",
      "2026-12-11T10:00:00Z"
    )
    const fillers = Array.from({ length: 20 }, (_, i) =>
      story(
        `f${i}`,
        `Filler story number ${i} about gardens ${i}`,
        `Gardens and flowers ${i}.`,
        "2026-12-10T10:00:00Z"
      )
    )
    const now = story(
      "n",
      "Cloudflare pulls 1.1.1.1 resolver from Belgium",
      "Cloudflare stopped serving its resolver in Belgium after the piracy order.",
      "2026-12-12T10:00:00Z"
    )
    const found = relatedStories(now, [earlier, unrelated, ...fillers])
    expect(found.map((s) => s.id)).toEqual(["e1"])
  })
})

describe("short headline and why it matters in the feed", () => {
  const story = {
    title:
      "Cloudflare pulls its 1.1.1.1 DNS from Belgium after a court's piracy order",
    shortTitle: "Belgium loses Cloudflare's free DNS",
    summary: "Cloudflare will shut its public DNS in Belgium.",
    whyItMatters: "Belgian devices set to 1.1.1.1 may stop resolving sites.",
    body: "Body text.",
    topics: ["tech"],
    kind: "news",
    cover: { motif: "network" }
  }
  const candidate = {
    url: "https://example.com/a",
    source: "Example",
    publishedAt: "2026-12-12T10:00:00Z"
  }

  it("puts both on the feed item", () => {
    const { item } = toFeedEntry("a", candidate, story, null)
    expect(item.title).toBe(story.title)
    expect(item.shortTitle).toBe(story.shortTitle)
    expect(item.whyItMatters).toBe(story.whyItMatters)
  })

  it("gives older stories their why-it-matters line from the article", () => {
    const { item, article } = toFeedEntry("a", candidate, story, null)
    delete item.whyItMatters
    const { index } = assembleFeed(
      [{ item, article }],
      join(import.meta.dirname, "../feed"),
      new Date("2026-12-12T12:00:00Z")
    )
    expect(index.items.find((i) => i.id === "a")?.whyItMatters).toBe(
      story.whyItMatters
    )
  })

  it("drops a short headline that is too long or bait", () => {
    expect(cleanShortTitle("Belgium loses Cloudflare's DNS", isBaitTitle)).toBe(
      "Belgium loses Cloudflare's DNS"
    )
    expect(
      cleanShortTitle(
        "Cloudflare pulls 1.1.1.1 DNS from Belgium over a piracy block order",
        isBaitTitle
      )
    ).toBeUndefined()
    expect(cleanShortTitle("Shocking DNS news for Belgium", isBaitTitle)).toBe(
      undefined
    )
  })
})

describe("long reads keep the card's line and short headline", () => {
  const long = {
    title: "Cloudflare pulls its public DNS out of Belgium after a court order",
    short: "Cloudflare is leaving.",
    sections: [{ heading: "", body: "Text." }]
  }
  const entry = () => ({
    item: {
      id: "a",
      title: "Old title",
      shortTitle: "Belgium loses Cloudflare's free DNS",
      summary: "s"
    },
    article: { whyItMatters: "Belgian devices may stop resolving sites." }
  })

  it("keeps the earlier ones when the long read sends none", () => {
    const e = applyLongRead(entry(), long, { sources: [] })
    expect(e.item.title).toBe(long.title)
    expect(e.item.shortTitle).toBe("Belgium loses Cloudflare's free DNS")
    expect(e.item.whyItMatters).toBe(
      "Belgian devices may stop resolving sites."
    )
  })

  it("uses the long read's own when they are good", () => {
    const e = applyLongRead(
      entry(),
      {
        ...long,
        shortTitle: "Cloudflare quits Belgium's DNS",
        whyItMatters: "Anyone in Belgium using 1.1.1.1 must switch."
      },
      { sources: [] }
    )
    expect(e.item.shortTitle).toBe("Cloudflare quits Belgium's DNS")
    expect(e.item.whyItMatters).toBe(
      "Anyone in Belgium using 1.1.1.1 must switch."
    )
  })
})
