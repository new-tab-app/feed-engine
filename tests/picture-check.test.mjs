/**
 * The quality bar for story pictures: rules on the address and description,
 * Gemini's look at the picture, and what happens to pictures turned down.
 */

import { describe, expect, it } from "vitest"
import { RateLimitError } from "../src/gemini.mjs"
import { findImage } from "../src/images.mjs"
import {
  checkPicture,
  lookAtPicture,
  suspectPicture,
  verdictProblem
} from "../src/picture-check.mjs"
import { recheckPictures } from "../src/run.mjs"

const fine = { words: "none", kind: "photo", empty: false, fits: true }

describe("suspectPicture", () => {
  it("flags banners, advisories and title cards by their address", () => {
    expect(
      suspectPicture({
        image:
          "https://assets.science.nasa.gov/dynamicimage/assets/x/Roman_banner.png?w=1024"
      })
    ).toMatch(/banner/i)
    expect(
      suspectPicture({
        image:
          "https://www.nasa.gov/wp-content/uploads/2026/12/starliner-media-accreditation-advisory-dec-12.jpg"
      })
    ).not.toBe("")
  })

  it("uses the library's address over the saved copy", () => {
    expect(
      suspectPicture({
        image: "https://site/images/a.jpg",
        imageOrigin: "https://lib/poster-of-the-film.jpg"
      })
    ).not.toBe("")
  })

  it("lets ordinary photos through", () => {
    expect(
      suspectPicture({
        image:
          "https://www.nasa.gov/wp-content/uploads/2026/12/twincyclones-vir-20261210-lrg.jpg",
        imageAlt: "The white cloud bands of two tropical cyclones"
      })
    ).toBe("")
    expect(
      suspectPicture({
        image: "https://x/black-hole.jpg",
        imageAlt: "Light bending near an event horizon"
      })
    ).toBe("")
  })
})

describe("verdictProblem", () => {
  it("turns down words on the picture, graphics, empty areas and misfits", () => {
    expect(verdictProblem(fine)).toBe("")
    expect(verdictProblem({ ...fine, words: "incidental" })).toBe("")
    expect(verdictProblem({ ...fine, words: "overlay" })).toMatch(/words/)
    expect(verdictProblem({ ...fine, kind: "graphic" })).toMatch(/graphic/)
    expect(verdictProblem({ ...fine, kind: "illustration" })).toBe("")
    expect(verdictProblem({ ...fine, empty: true })).toMatch(/empty/)
    expect(verdictProblem({ ...fine, fits: false })).toMatch(/subject/)
    expect(verdictProblem(null)).toBe("no verdict")
  })
})

describe("lookAtPicture", () => {
  it("sends the picture inline with the subject and reads the JSON reply", async () => {
    const sent = []
    const fetchImpl = async () => ({
      ok: true,
      status: 200,
      headers: new Headers({ "content-type": "image/jpeg" }),
      arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer
    })
    const run = async (parts, opts) => {
      sent.push({ parts, opts })
      return '```json\n{"words":"overlay","kind":"photo","empty":false,"fits":true}\n```'
    }
    const verdict = await lookAtPicture("https://x/a.jpg", "a rocket", {
      fetchImpl,
      run
    })
    expect(verdict.words).toBe("overlay")
    expect(sent[0].parts[0].inline_data).toEqual({
      mime_type: "image/jpeg",
      data: "AQID"
    })
    expect(sent[0].parts[1].text).toContain("a rocket")
  })

  it("refuses what isn't a picture", async () => {
    const fetchImpl = async () => ({
      ok: true,
      headers: new Headers({ "content-type": "text/html" }),
      arrayBuffer: async () => new ArrayBuffer(0)
    })
    await expect(
      lookAtPicture("https://x/a", "", { fetchImpl, run: async () => "{}" })
    ).rejects.toThrow(/not a picture/)
  })
})

describe("checkPicture", () => {
  const env = { GEMINI_API_KEY: "k" }

  it("keeps or turns down a picture by Gemini's look, spending the budget", async () => {
    const budget = { looks: 2 }
    const ok = await checkPicture({ image: "https://x/a.jpg" }, "s", {
      budget,
      env,
      look: async () => fine
    })
    expect(ok).toEqual({ ok: true, why: "", checked: true })
    const bad = await checkPicture({ image: "https://x/b.jpg" }, "s", {
      budget,
      env,
      look: async () => ({ ...fine, words: "overlay" })
    })
    expect(bad).toMatchObject({ ok: false, checked: true })
    expect(budget.looks).toBe(0)
  })

  it("falls back to the rules without looks left, and stops looking once the quota is gone", async () => {
    const budget = { looks: 3 }
    const quota = await checkPicture({ image: "https://x/a.jpg" }, "s", {
      budget,
      env,
      look: async () => {
        throw new RateLimitError("quota")
      }
    })
    expect(quota).toEqual({ ok: true, why: "", checked: false })
    expect(budget.looks).toBe(0)
    const suspect = await checkPicture(
      { image: "https://x/event-banner.png" },
      "s",
      { budget, env, look: async () => fine }
    )
    expect(suspect).toMatchObject({ ok: false, checked: false })
  })

  it("doesn't look without a Gemini key", async () => {
    let looked = false
    const verdict = await checkPicture({ image: "https://x/a.jpg" }, "s", {
      budget: { looks: 5 },
      env: {},
      look: async () => {
        looked = true
        return fine
      }
    })
    expect(looked).toBe(false)
    expect(verdict.checked).toBe(false)
  })
})

describe("findImage with the picture check", () => {
  const story = { title: "Telescope", topics: ["space"], tags: {} }
  const page = (image) => ({ image, imageAlt: "A telescope" })

  it("tries the next source when a picture is turned down", async () => {
    const avoid = new Set()
    const found = await findImage(
      story,
      { sourceId: "nasa" },
      page("https://nasa/Roman_banner.png"),
      {
        id: "s1",
        sources: ["nasa"],
        avoid,
        check: async () => ({
          ok: false,
          why: "words printed on it",
          checked: true
        })
      }
    )
    expect(found).toBeNull()
    expect(avoid.has("https://nasa/Roman_banner.png")).toBe(true)
  })

  it("keeps a picture that passes and says it was looked at", async () => {
    const found = await findImage(
      story,
      { sourceId: "nasa" },
      page("https://nasa/telescope.jpg"),
      {
        id: "s1",
        sources: ["nasa"],
        check: async () => ({ ok: true, why: "", checked: true })
      }
    )
    expect(found).toMatchObject({
      image: "https://nasa/telescope.jpg",
      pictureCheck: { v: 1, checked: true }
    })
  })
})

describe("recheckPictures", () => {
  const entry = (id, image, extra = {}) => ({
    item: {
      id,
      title: id,
      image,
      imageAlt: "alt",
      imageCredit: "NASA",
      tags: [],
      publishedAt: `2026-12-1${id.at(-1)}T00:00:00Z`
    },
    article: { image, imageAlt: "alt" },
    ...extra
  })

  it("takes down pictures that fail, remembers them and marks the rest checked", async () => {
    const state = {
      stories: [
        entry("s1", "https://x/banner.png"),
        entry("s2", "https://x/ok.jpg"),
        entry("s3", "https://x/done.jpg", {
          pictureCheck: { v: 1, checked: true }
        })
      ]
    }
    const looked = []
    const dropped = await recheckPictures({
      state,
      limit: 5,
      check: async (found) => {
        looked.push(found.image)
        return found.image.includes("banner")
          ? { ok: false, why: "words printed on it", checked: true }
          : { ok: true, why: "", checked: true }
      }
    })
    expect(dropped).toBe(1)
    expect(looked).toEqual(["https://x/ok.jpg", "https://x/banner.png"])
    expect(state.stories[0].item.image).toBe("")
    expect(state.rejectedPictures).toEqual(["https://x/banner.png"])
    expect(state.stories[1].pictureCheck).toEqual({ v: 1, checked: true })
  })
})
