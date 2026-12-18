/**
 * More stories with a picture: wider searches, Pixabay, and Cloudflare
 * Workers AI when Pollinations has no credit.
 */

import { mkdtempSync, existsSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import {
  attempts,
  drawersReady,
  fromAi,
  fromPixabay,
  searchQueries
} from "../src/images.mjs"

const json = (body, status = 200) => ({
  ok: status < 400,
  status,
  json: async () => body,
  headers: new Headers({ "content-type": "application/json" })
})
const jpeg = () => ({
  ok: true,
  status: 200,
  headers: new Headers({ "content-type": "image/jpeg" }),
  arrayBuffer: async () => new Uint8Array(5000).buffer
})

describe("wider searches", () => {
  it("goes from the visual tag to its main subject to the field", () => {
    expect(
      searchQueries({
        tags: { visual: "solar panels on a farmhouse roof", field: "energy" }
      })
    ).toEqual(["solar panels on a farmhouse roof", "solar panels", "energy"])
    expect(
      searchQueries({
        tags: { visual: "metallic rocket thruster component in a cleanroom" }
      })[1]
    ).toBe("thruster component")
    expect(
      searchQueries({ tags: { visual: "computer screen showing video" } })[1]
    ).toBe("computer screen")
    expect(searchQueries({ tags: { visual: "rocket" } })).toEqual(["rocket"])
    expect(searchQueries({ tags: {} })).toEqual([])
  })

  it("tries every library with each wider search before the AI picture", () => {
    expect(
      attempts(["nasa", "commons", "pixabay", "ai"], ["a b c", "a b"])
    ).toEqual([
      ["nasa", undefined],
      ["commons", "a b c"],
      ["pixabay", "a b c"],
      ["commons", "a b"],
      ["pixabay", "a b"],
      ["ai", undefined]
    ])
    // AI first for abstract stories stays first
    expect(attempts(["ai", "commons"], ["x", "y"])).toEqual([
      ["ai", undefined],
      ["commons", "x"],
      ["commons", "y"]
    ])
  })
})

describe("findImage with wider searches", () => {
  it("keeps a wider match only when the picture check looked at it", async () => {
    const { findImage } = await import("../src/images.mjs")
    const story = {
      title: "T",
      topics: [],
      tags: { visual: "red kite over hills", style: "natural" }
    }
    // Commons: nothing for the full tag, a photo for "red kite"
    const fetchImpl = async (url) =>
      json({
        query: url.includes("hills")
          ? { pages: {} }
          : {
              pages: {
                1: {
                  title: "File:Red kite.jpg",
                  index: 1,
                  imageinfo: [
                    {
                      thumburl: "https://c/kite.jpg",
                      width: 1600,
                      height: 900,
                      extmetadata: {
                        LicenseShortName: { value: "CC0" },
                        ImageDescription: { value: "A red kite" }
                      }
                    }
                  ]
                }
              }
            }
      })
    const run = (checked) =>
      findImage(story, { sourceId: "" }, null, {
        id: "s",
        sources: ["commons"],
        fetchImpl,
        check: async () => ({ ok: true, why: "", checked })
      })
    expect(await run(false)).toBeNull()
    expect((await run(true))?.image).toBe("https://c/kite.jpg")
  })
})

describe("Pixabay", () => {
  it("needs a key, and takes a wide photo whose tags fit", async () => {
    expect(
      await fromPixabay("wind turbines", { env: {}, fetchImpl: async () => {} })
    ).toBeNull()
    const urls = []
    const found = await fromPixabay("wind turbines", {
      env: { PIXABAY_API_KEY: "k" },
      fetchImpl: async (url) => {
        urls.push(url)
        return json({
          hits: [
            { largeImageURL: "https://p/cat.jpg", tags: "cat, pet", user: "A" },
            {
              largeImageURL: "https://p/wind.jpg",
              tags: "wind turbines, energy, field",
              user: "Bo"
            }
          ]
        })
      }
    })
    expect(found).toEqual({
      image: "https://p/wind.jpg",
      imageAlt: "wind turbines, energy, field",
      imageCredit: "Photo: Bo / Pixabay"
    })
    expect(urls[0]).toContain("image_type=photo")
    expect(urls[0]).toContain("safesearch=true")
  })
})

describe("AI pictures", () => {
  const story = {
    title: "T",
    tags: { visual: "a lighthouse", style: "natural" }
  }
  const repoDir = () => mkdtempSync(join(tmpdir(), "ai-"))

  it("falls back to Cloudflare when Pollinations has no credit, and skips Pollinations after", async () => {
    const env = {
      POLLINATIONS_TOKEN: "p",
      CLOUDFLARE_ACCOUNT_ID: "acc",
      CLOUDFLARE_API_TOKEN: "cf"
    }
    const calls = []
    const fetchImpl = async (url, init) => {
      calls.push(url)
      if (url.includes("pollinations")) return json({}, 402)
      expect(JSON.parse(init.body).prompt).toContain("lighthouse")
      return json({
        result: { image: Buffer.alloc(5000, 1).toString("base64") }
      })
    }
    const aiOut = new Set()
    const dir = repoDir()
    const found = await fromAi(story, {
      fetchImpl,
      env,
      id: "s1",
      repoDir: dir,
      siteUrl: "https://site",
      aiOut
    })
    expect(found.image).toBe("https://site/images/s1.jpg")
    expect(existsSync(found.localFile)).toBe(true)
    expect(aiOut.has("pollinations")).toBe(true)
    calls.length = 0
    await fromAi(story, {
      fetchImpl,
      env,
      id: "s2",
      repoDir: dir,
      siteUrl: "https://site",
      aiOut
    })
    expect(calls.every((u) => u.includes("cloudflare"))).toBe(true)
  })

  it("uses Pollinations when it has credit", async () => {
    const found = await fromAi(story, {
      fetchImpl: async () => jpeg(),
      env: { POLLINATIONS_TOKEN: "p" },
      id: "s3",
      repoDir: repoDir(),
      siteUrl: "https://site"
    })
    expect(found.imageCredit).toBe("AI-generated illustration")
  })

  it("says which services can draw", () => {
    expect(drawersReady({})).toEqual([])
    expect(
      drawersReady(
        {
          POLLINATIONS_TOKEN: "p",
          CLOUDFLARE_ACCOUNT_ID: "a",
          CLOUDFLARE_API_TOKEN: "t"
        },
        new Set(["pollinations"])
      )
    ).toEqual(["cloudflare"])
  })
})
