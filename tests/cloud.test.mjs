/**
 * Running in the cloud: summaries through the Claude API, and settings from the environment.
 */

import { existsSync, mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { replyText, runApi } from "../src/api.mjs"
import { pickRunner } from "../src/run.mjs"
import { loadConfig, withEnv } from "../src/store.mjs"
import { runClaude } from "../src/summarise.mjs"
const tmp = () => mkdtempSync(join(tmpdir(), "engine-cloud-"))
describe("cloud", () => {
  const reply = (text, stop = "end_turn") => ({
    stop_reason: stop,
    content: [
      { type: "thinking", thinking: "" },
      { type: "text", text }
    ]
  })
  it("calls the API, with the fallback on models that take it", async () => {
    const calls = []
    const client = {
      messages: {
        create: async (body) => {
          calls.push({ path: "messages", body })
          return reply('{"keep":false}')
        }
      },
      beta: {
        messages: {
          create: async (body) => {
            calls.push({ path: "beta", body })
            return reply('{"keep":true}')
          }
        }
      }
    }
    expect(await runApi("p", { model: "claude-opus-5-5", client })).toBe(
      '{"keep":true}'
    )
    expect(calls[0]).toMatchObject({
      path: "beta",
      body: { fallbacks: "default", output_config: { effort: "low" } }
    })
    expect(await runApi("p", { model: "claude-haiku-5-5", client })).toBe(
      '{"keep":false}'
    )
    expect(calls[1].path).toBe("messages")
    expect(() => replyText(reply("", "refusal"))).toThrow(/declined/)
  })
  it("picks the summariser and reads overrides from the environment", () => {
    expect(pickRunner({ summariser: "claude" }, {})).toBe(runClaude)
    expect(pickRunner({ summariser: "api" }, { ANTHROPIC_API_KEY: "x" })).toBe(
      runApi
    )
    expect(pickRunner({ summariser: "api" }, {})).toBeNull()
    expect(pickRunner({ summariser: "none" }, {})).toBeNull()
    expect(
      withEnv(
        { model: "a", siteUrl: "s" },
        {
          FEED_MODEL: "b",
          FEED_SITE_URL: "https://x.github.io/f/",
          FEED_REPO_URL: "https://github.com/x/f"
        }
      )
    ).toEqual({
      model: "b",
      siteUrl: "https://x.github.io/f",
      repoUrl: "https://github.com/x/f"
    })
    expect(withEnv({ model: "a" }, {})).toEqual({ model: "a" })
  })
  it("reads the cloud settings file named by NEWTAB_FEED_CONFIG", () => {
    const dir = tmp()
    const file = join(dir, "cloud.json")
    writeFileSync(
      file,
      JSON.stringify({ summariser: "api", feedRepoDir: "site" })
    )
    const config = loadConfig(join(dir, "home"), {
      NEWTAB_FEED_CONFIG: file,
      FEED_MODEL: "claude-haiku-5-5"
    })
    expect(config).toMatchObject({
      summariser: "api",
      feedRepoDir: "site",
      model: "claude-haiku-5-5",
      maxWritesPerDay: 120
    })
    expect(existsSync(join(dir, "home", "config.json"))).toBe(false)
  })
})
