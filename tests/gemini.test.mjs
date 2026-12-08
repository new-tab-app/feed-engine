/**
 * Free summaries through Gemini, and the legal pages published with the site.
 */

import { mkdtempSync, readFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { runApi } from "../src/api.mjs"
import {
  GEMINI_DEFAULT_MODEL,
  RateLimitError,
  geminiText,
  runGemini
} from "../src/gemini.mjs"
import { writeSite } from "../src/publish.mjs"
import { pickRunner } from "../src/run.mjs"
import { DEFAULT_CONFIG, withEnv } from "../src/store.mjs"
import { renderLegal } from "../src/site.mjs"

const ok = (body) => ({ ok: true, status: 200, json: async () => body })
const textReply = (text) => ({
  candidates: [{ content: { parts: [{ text }] }, finishReason: "STOP" }]
})

describe("gemini", () => {
  it("sends the prompt with the key in a header and returns the text", async () => {
    const calls = []
    const fetchImpl = async (url, init) => {
      calls.push({ url, init })
      return ok(textReply('{"keep":true}'))
    }
    const out = await runGemini("the prompt", {
      model: "m-1",
      apiKey: "k",
      fetchImpl,
      gapMs: 0
    })
    expect(out).toBe('{"keep":true}')
    expect(calls[0].url).toMatch(/\/models\/m-1:generateContent$/)
    expect(calls[0].url).not.toContain("k")
    expect(calls[0].init.headers["x-goog-api-key"]).toBe("k")
    const body = JSON.parse(calls[0].init.body)
    expect(body.contents[0].parts[0].text).toBe("the prompt")
    expect(body.generationConfig.responseMimeType).toBe("application/json")
    expect(body.tools).toBeUndefined()
  })
  it("throws a rate-limit error on 429 and a short error otherwise", async () => {
    const status = (code) => async () => ({ ok: false, status: code })
    await expect(
      runGemini("p", { apiKey: "k", fetchImpl: status(429), gapMs: 0 })
    ).rejects.toBeInstanceOf(RateLimitError)
    await expect(
      runGemini("p", { apiKey: "k", fetchImpl: status(429), gapMs: 0 })
    ).rejects.toThrow(/^rate limited/)
    await expect(
      runGemini("p", { apiKey: "k", fetchImpl: status(500), gapMs: 0 })
    ).rejects.toThrow("Gemini API returned 500")
  })
  it("rejects blocked and empty replies", () => {
    expect(() =>
      geminiText({ promptFeedback: { blockReason: "SAFETY" } })
    ).toThrow(/blocked/)
    expect(() =>
      geminiText({
        candidates: [{ content: { parts: [] }, finishReason: "SAFETY" }]
      })
    ).toThrow(/SAFETY/)
    expect(geminiText(textReply("x"))).toBe("x")
  })
  it("picks Gemini first in auto mode, then the Claude API, then nothing", () => {
    expect(pickRunner({ summariser: "gemini" }, { GEMINI_API_KEY: "g" })).toBe(
      runGemini
    )
    expect(pickRunner({ summariser: "gemini" }, {})).toBeNull()
    expect(
      pickRunner(
        { summariser: "auto" },
        { GEMINI_API_KEY: "g", ANTHROPIC_API_KEY: "a" }
      )
    ).toBe(runGemini)
    expect(pickRunner({ summariser: "auto" }, { ANTHROPIC_API_KEY: "a" })).toBe(
      runApi
    )
    expect(pickRunner({ summariser: "auto" }, {})).toBeNull()
  })
  it("takes the Gemini model from FEED_GEMINI_MODEL", () => {
    expect(DEFAULT_CONFIG.geminiModel).toBe(GEMINI_DEFAULT_MODEL)
    expect(withEnv({ geminiModel: "a" }, { FEED_GEMINI_MODEL: "b" })).toEqual({
      geminiModel: "b"
    })
  })
})

describe("legal pages", () => {
  it("renders Markdown with tables and links", () => {
    const html = renderLegal(
      "# Privacy Policy\n\n| A | B |\n| - | - |\n| 1 | 2 |\n\nSee the [Terms](terms.html).",
      { siteUrl: "https://s.example", slug: "privacy" }
    )
    expect(html).toContain("<title>Privacy Policy</title>")
    expect(html).toContain("<table>")
    expect(html).toContain('href="terms.html"')
    expect(html).toContain('href="https://s.example/privacy.html"')
  })
  it("publishes privacy.html and terms.html with the site", () => {
    const dir = mkdtempSync(join(tmpdir(), "engine-legal-"))
    writeSite(
      dir,
      { index: { items: [] }, articles: {} },
      { siteUrl: "https://s.example" }
    )
    const privacy = readFileSync(join(dir, "privacy.html"), "utf8")
    expect(privacy).toContain("Privacy Policy")
    expect(privacy).toContain("GitHub")
    expect(privacy).not.toContain("Supabase Storage")
    expect(readFileSync(join(dir, "terms.html"), "utf8")).toContain(
      "Terms of Use"
    )
    expect(readFileSync(join(dir, "index.html"), "utf8")).toContain(
      "/privacy.html"
    )
  })
})

describe("excerpt upgrades", () => {
  it("replaces excerpts with summaries, newest first, keeping the id", async () => {
    const { upgradeExcerpts } = await import("../src/run.mjs")
    const entry = (id, publishedAt, license) => ({
      score: 1,
      item: {
        id,
        title: `Title ${id}`,
        source: "Site",
        publishedAt,
        topics: ["ai"]
      },
      article: { sourceUrl: `https://site.example/${id}`, license, body: "x" }
    })
    const state = {
      stories: [
        entry("old", "2026-12-06T00:00:00Z", "Excerpt from Site's own feed."),
        entry("new", "2026-12-07T00:00:00Z", "Excerpt from Site's own feed."),
        {
          ...entry(
            "done",
            "2026-12-07T01:00:00Z",
            "Summary © New Tab. Original: Site."
          ),
          item: {
            id: "done",
            title: "Done",
            source: "Site",
            publishedAt: "2026-12-07T01:00:00Z",
            topics: ["ai"],
            tags: ["field:robotics"]
          }
        }
      ]
    }
    const html =
      "<html><body><article><p>" +
      "The lab released 3 models today. ".repeat(40) +
      "</p></article></body></html>"
    const fetcher = { get: async () => ({ status: 200, body: html }) }
    const reply = JSON.stringify({
      keep: true,
      title: "Lab releases 3 models",
      summary: "The lab released 3 models.",
      body: `The lab released 3 models.\n\nMore detail here. ${"Plain words. ".repeat(60)}`,
      whyItMatters: "It matters.",
      keyFacts: ["3 models"],
      kind: "news",
      topics: ["ai"],
      cover: { motif: "circuit", word: "MODELS" }
    })
    const lines = []
    const n = await upgradeExcerpts({
      state,
      room: 1,
      runner: async () => reply,
      model: "m",
      config: {},
      topics: ["ai"],
      fetcher,
      log: (l) => lines.push(l)
    })
    expect(n).toBe(1)
    const [old, upgraded] = state.stories
    expect(upgraded.item.id).toBe("new")
    expect(upgraded.item.title).toBe("Lab releases 3 models")
    expect(upgraded.article.license).toMatch(/^Summary/)
    expect(old.article.license).toMatch(/^Excerpt/)
    expect(
      await upgradeExcerpts({ state, room: 5, runner: null, fetcher, log() {} })
    ).toBe(0)
  })
})

describe("retagging", () => {
  const story = (id, publishedAt, extra = {}) => ({
    item: {
      id,
      title: `Title ${id}`,
      summary: `Summary ${id}`,
      source: "Site",
      publishedAt,
      topics: ["ai"],
      ...extra
    },
    article: { sourceUrl: `https://site.example/${id}`, license: "Summary" }
  })
  const reply = JSON.stringify({
    tags: {
      field: "Robotics",
      audience: "developers",
      tone: "made-up",
      visual: "industrial robot arm"
    }
  })

  it("tags untagged stories newest first from title and summary, keeping the summary", async () => {
    const { retagStories } = await import("../src/run.mjs")
    const prompts = []
    const state = {
      stories: [
        story("old", "2026-12-05T00:00:00Z"),
        story("new", "2026-12-07T00:00:00Z"),
        story("tagged", "2026-12-08T00:00:00Z", { tags: ["field:space"] })
      ]
    }
    const n = await retagStories({
      state,
      limit: 1,
      runner: async (prompt) => {
        prompts.push(prompt)
        return reply
      },
      model: "m"
    })
    expect(n).toBe(1)
    const [old, fresh, tagged] = state.stories
    expect(fresh.item.tags).toEqual([
      "field:robotics",
      "audience:developers",
      "visual:industrial robot arm"
    ])
    expect(fresh.item.summary).toBe("Summary new")
    expect(fresh.imageQuery).toBe("industrial robot arm")
    expect(old.item.tags).toBeUndefined()
    expect(tagged.item.tags).toEqual(["field:space"])
    expect(prompts[0]).toContain("Title new")
    expect(prompts[0]).toContain("Summary new")
  })

  it("gives up on a story after a few empty replies, and stops on a rate limit", async () => {
    const { retagStories, MAX_TAG_TRIES } = await import("../src/run.mjs")
    const state = { stories: [story("a", "2026-12-07T00:00:00Z")] }
    let calls = 0
    const empty = async () => {
      calls++
      return "{}"
    }
    for (let i = 0; i < MAX_TAG_TRIES + 2; i++) {
      await retagStories({ state, limit: 5, runner: empty })
    }
    expect(calls).toBe(MAX_TAG_TRIES)
    const two = {
      stories: [
        story("x", "2026-12-07T00:00:00Z"),
        story("y", "2026-12-06T00:00:00Z")
      ]
    }
    let tries = 0
    const limited = async () => {
      tries++
      throw new Error("rate limited: the free daily quota is used up")
    }
    expect(await retagStories({ state: two, limit: 5, runner: limited })).toBe(
      0
    )
    expect(tries).toBe(1)
    expect(await retagStories({ state: two, limit: 5, runner: null })).toBe(0)
  })

  it("leaves summaries that only lack tags to retagging, not re-summarising", async () => {
    const { upgradeExcerpts } = await import("../src/run.mjs")
    const state = { stories: [story("s", "2026-12-07T00:00:00Z")] }
    let fetched = 0
    const fetcher = {
      get: async () => {
        fetched++
        return { status: 404, body: "" }
      }
    }
    expect(
      await upgradeExcerpts({
        state,
        room: 5,
        runner: async () => "{}",
        fetcher,
        log() {}
      })
    ).toBe(0)
    expect(fetched).toBe(0)
  })
})

describe("research pages", () => {
  it("reads the abstract from citation_abstract, not the page's boilerplate", async () => {
    const { extractArticle } = await import("../src/parse.mjs")
    const abstract = "We study how a model's plans form. ".repeat(20).trim()
    const html = `<html><head><meta name="citation_abstract" content="${abstract}"></head>
<body><p>${"arXivLabs is a framework for collaborators. ".repeat(30)}</p></body></html>`
    const page = extractArticle(html)
    expect(page.text).toContain("We study how a model's plans form.")
    expect(page.text).not.toContain("arXivLabs")
  })
})
