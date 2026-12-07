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
