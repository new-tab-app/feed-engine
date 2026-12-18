/**
 * Pictures from free sources, tried in order, with credits.
 */

import { existsSync, mkdtempSync, readFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import {
  aiPrompt,
  findImage,
  fromCommons,
  fromOpenverse,
  fitsStory,
  fromPexels,
  saveCopy
} from "../src/images.mjs"
import { backfillImages, localiseImages } from "../src/run.mjs"

const json = (body) => ({ ok: true, status: 200, json: async () => body })
const commonsPage = (title, licence, w = 1600, h = 900, index = 1) => ({
  title,
  index,
  imageinfo: [
    {
      thumburl: `https://upload.wikimedia.org/thumb/${title}`,
      width: w,
      height: h,
      extmetadata: {
        LicenseShortName: { value: licence },
        Artist: { value: '<a href="/wiki/User:Ann">Ann Lee</a>' },
        ImageDescription: { value: "A <b>robot</b> arm in a lab" }
      }
    }
  ]
})

describe("pictures", () => {
  it("takes the first landscape Commons file under a free licence", async () => {
    const urls = []
    const fetchImpl = async (url, init) => {
      urls.push({ url, init })
      return json({
        query: {
          pages: {
            1: commonsPage("File:NC.jpg", "CC BY-NC 2.0", 1600, 900, 1),
            2: commonsPage("File:Tall.jpg", "CC BY 4.0", 900, 1600, 2),
            3: commonsPage("File:Good.jpg", "CC BY-SA 4.0", 1600, 900, 3)
          }
        }
      })
    }
    const found = await fromCommons("robot arm", {
      fetchImpl,
      userAgent: "Bot/1"
    })
    expect(found).toEqual({
      image: "https://upload.wikimedia.org/thumb/File:Good.jpg",
      imageAlt: "A robot arm in a lab",
      imageCredit: "Photo: Ann Lee / Wikimedia Commons, CC BY-SA 4.0"
    })
    expect(urls[0].url).toContain("gsrsearch=robot+arm+filetype%3Abitmap")
    expect(urls[0].init.headers["user-agent"]).toBe("Bot/1")
  })
  it("credits Openverse and Pexels, and skips Pexels without a key", async () => {
    const ov = await fromOpenverse("lighthouse", {
      fetchImpl: async () =>
        json({
          results: [
            {
              url: "https://live.staticflickr.com/1.jpg",
              title: "Lighthouse at dusk",
              creator: "Sam",
              source: "flickr",
              license: "by",
              license_version: "2.0"
            }
          ]
        })
    })
    expect(ov.imageCredit).toBe("Photo: Sam / flickr, CC BY 2.0")
    expect(await fromPexels("x", { fetchImpl: () => {}, env: {} })).toBeNull()
    const px = await fromPexels("x", {
      env: { PEXELS_API_KEY: "k" },
      fetchImpl: async (url, init) => {
        expect(init.headers.authorization).toBe("k")
        return json({
          photos: [
            {
              src: { large2x: "https://images.pexels.com/1.jpg" },
              alt: "A",
              photographer: "Jo"
            }
          ]
        })
      }
    })
    expect(px.imageCredit).toBe("Photo: Jo / Pexels")
  })
  it("falls through failing sources to an AI picture, saved in the site", async () => {
    const dir = mkdtempSync(join(tmpdir(), "engine-img-"))
    const lines = []
    const png = new Uint8Array(5000).fill(1)
    const fetchImpl = async (url) => {
      if (url.includes("wikimedia")) return { ok: false, status: 429 }
      if (url.includes("openverse")) return json({ results: [] })
      if (url.includes("images-api.nasa.gov"))
        return json({ collection: { items: [] } })
      return {
        ok: true,
        status: 200,
        headers: new Headers({ "content-type": "image/jpeg" }),
        arrayBuffer: async () => png.buffer
      }
    }
    const budget = { ai: 1 }
    const story = { title: "T", summary: "S.", imageQuery: "wind turbine" }
    const found = await findImage(story, {}, null, {
      id: "s1",
      budget,
      fetchImpl,
      env: { POLLINATIONS_TOKEN: "t" },
      repoDir: dir,
      siteUrl: "https://s.example",
      aiGapMs: 0,
      log: (l) => lines.push(l)
    })
    expect(found).toMatchObject({
      image: "https://s.example/images/s1.jpg",
      imageCredit: "AI-generated illustration",
      imageSource: "ai"
    })
    expect(existsSync(join(dir, "images", "s1.jpg"))).toBe(true)
    expect(readFileSync(join(dir, "images", "s1.jpg")).length).toBe(5000)
    expect(budget.ai).toBe(0)
    expect(lines[0]).toMatch(
      /commons failed: commons.wikimedia.org returned 429/
    )
    // budget spent and nothing else fits: the drawn cover stays
    expect(
      await findImage(story, {}, null, {
        id: "s2",
        budget,
        fetchImpl,
        env: {},
        repoDir: dir,
        sources: ["ai"]
      })
    ).toBeNull()
  })
  it("skips the photo libraries when there's nothing concrete to search", async () => {
    let called = false
    const found = await findImage({ title: "T" }, {}, null, {
      id: "x",
      sources: ["commons", "openverse"],
      fetchImpl: async () => {
        called = true
      }
    })
    expect(found).toBeNull()
    expect(called).toBe(false)
    expect(aiPrompt({ title: "T", imageQuery: "A Dam" })).toMatch(
      /^Bold flat vector illustration of a dam,/
    )
    const named = aiPrompt({
      title: "Norman Foster says",
      cover: { word: "DESIGN" },
      topics: ["design"]
    })
    expect(named).toContain("design, design")
    expect(named).not.toMatch(/foster|no /i)
  })
  it("uses NASA's own picture first", async () => {
    const found = await findImage(
      { title: "T" },
      { sourceId: "nasa" },
      { image: "https://nasa.gov/a.jpg", imageAlt: "Mars" },
      { id: "n" }
    )
    expect(found).toMatchObject({ imageCredit: "NASA", imageSource: "nasa" })
  })
  it("gives older stories up to 3 tries at a picture", async () => {
    const state = {
      stories: [
        {
          item: { id: "a", publishedAt: "2026-12-07", title: "A", summary: "" },
          article: {},
          imageQuery: "dam"
        },
        {
          item: { id: "b", publishedAt: "2026-12-06", image: "x" },
          article: {}
        }
      ]
    }
    const n = await backfillImages({
      state,
      limit: 5,
      picture: async (story) => ({
        image: `https://i/${story.imageQuery}.jpg`,
        imageAlt: "d",
        imageCredit: "c",
        imageSource: "commons"
      }),
      log() {}
    })
    expect(n).toBe(1)
    expect(state.stories[0].item.image).toBe("https://i/dam.jpg")
    expect(state.stories[0].article.image).toBe("https://i/dam.jpg")
    expect(state.stories[0].pictureTries).toBe(1)
    state.stories[0].item.image = ""
    for (let i = 0; i < 4; i++) {
      await backfillImages({
        state,
        limit: 5,
        picture: async () => null,
        log() {}
      })
    }
    expect(state.stories[0].pictureTries).toBe(3)
  })
  it("takes down AI pictures when there's no token", async () => {
    const entry = {
      item: {
        id: "a",
        publishedAt: "x",
        image: "https://s/images/a.jpg",
        imageAlt: "i",
        imageCredit: "AI-generated illustration"
      },
      article: { image: "https://s/images/a.jpg", imageAlt: "i" },
      pictureTries: 3
    }
    await backfillImages({
      state: { stories: [entry] },
      limit: 0,
      picture: async () => null,
      log() {},
      env: {}
    })
    expect(entry.item.image).toBe("")
    expect(entry.item.imageCredit).toBeUndefined()
    expect(entry.article.image).toBe("")
  })
})

describe("watermarked pictures", () => {
  it("keeps keyed AI pictures and redraws older ones when a token is set", async () => {
    const ai = (id, keyed) => ({
      item: {
        id,
        publishedAt: "x",
        image: `https://s/images/${id}.jpg`,
        imageAlt: "i",
        imageCredit: "AI-generated illustration"
      },
      article: { image: "x", imageAlt: "i" },
      pictureTries: 1,
      ...(keyed ? { aiKeyedV4: true } : {})
    })
    const keyed = ai("k", true)
    const old = ai("o", false)
    await backfillImages({
      state: { stories: [keyed, old] },
      limit: 0,
      picture: async () => null,
      log() {},
      env: { POLLINATIONS_TOKEN: "t" }
    })
    expect(keyed.item.image).toBe("https://s/images/k.jpg")
    expect(old.item.image).toBe("")
    expect(old.pictureTries).toBe(0)
  })
})

describe("layout lab", () => {
  it("publishes lab.html with every layout and no outside scripts", async () => {
    const { renderLab, LAYOUTS } = await import("../src/lab.mjs")
    const html = renderLab()
    for (const [id] of LAYOUTS) expect(html).toContain(`data-layout="${id}"`)
    expect(html).toContain('fetch("feed.json"')
    expect(html).not.toMatch(/<script[^>]+src=/)
  })
})

describe("tags and picture sources", () => {
  it("cleans the model's tags and lists them as facet:value", async () => {
    const { normaliseTags, tagList, tagsFromList } = await import(
      "../src/tags.mjs"
    )
    const tags = normaliseTags({
      field: " Robotics ",
      audience: "developers",
      tone: "angry",
      style: "futuristic",
      visual: "null",
      entity: "a:b",
      extra: "x"
    })
    expect(tags).toEqual({
      field: "robotics",
      audience: "developers",
      style: "futuristic"
    })
    const list = tagList(tags)
    expect(list).toEqual([
      "field:robotics",
      "audience:developers",
      "style:futuristic"
    ])
    expect(tagsFromList(list)).toEqual(tags)
  })
  it("orders picture sources by the story's topic and style", async () => {
    const { sourcesFor } = await import("../src/images.mjs")
    expect(
      sourcesFor({ topics: ["space"], tags: { style: "scientific" } })
    ).toEqual(["nasa", "nasa-library", "commons", "pixabay", "ai"])
    expect(sourcesFor({ topics: ["ai"], tags: { style: "abstract" } })).toEqual(
      ["ai", "nasa", "pixabay"]
    )
    expect(
      sourcesFor({ topics: ["business"], tags: { style: "human" } })
    ).toEqual(["nasa", "commons", "openverse", "pexels", "pixabay", "ai"])
  })
  it("draws in the story's style from its tags, never its title", async () => {
    const { aiPrompt } = await import("../src/images.mjs")
    const p = aiPrompt({
      title: "Jane Doe resigns",
      tags: { visual: "wind turbines", style: "natural" }
    })
    expect(p).toContain("wind turbines")
    expect(p).toContain("natural greens")
    expect(p).not.toMatch(/jane/i)
  })
})

describe("one picture per story", () => {
  it("skips a picture another story uses, and clears older duplicates", async () => {
    const { fromCommons } = await import("../src/images.mjs")
    const page = (title, index) => ({
      title,
      index,
      imageinfo: [
        {
          thumburl: `https://u/${title}`,
          width: 1600,
          height: 900,
          extmetadata: { LicenseShortName: { value: "CC BY 4.0" } }
        }
      ]
    })
    const fetchImpl = async () => ({
      ok: true,
      json: async () => ({
        query: { pages: { 1: page("A", 1), 2: page("B", 2) } }
      })
    })
    const found = await fromCommons("x", {
      fetchImpl,
      avoid: new Set(["https://u/A"])
    })
    expect(found.image).toBe("https://u/B")
    const entry = (id, day) => ({
      item: {
        id,
        publishedAt: day,
        image: "https://u/A",
        imageAlt: "a",
        imageCredit: "c"
      },
      article: { image: "https://u/A", imageAlt: "a" }
    })
    const state = {
      stories: [entry("old", "2026-12-06"), entry("new", "2026-12-07")]
    }
    await backfillImages({
      state,
      limit: 0,
      picture: async () => null,
      log() {},
      env: {}
    })
    expect(state.stories[1].item.image).toBe("https://u/A")
    expect(state.stories[0].item.image).toBe("")
  })
})

const photo = (type = "image/jpeg", size = 5000) => ({
  ok: true,
  status: 200,
  headers: { get: (h) => (h.toLowerCase() === "content-type" ? type : null) },
  arrayBuffer: async () => new Uint8Array(size).fill(7).buffer
})

describe("pictures that fit the story", () => {
  it("rejects cartoons, logos and Wikipedia pictures, and off-topic photos", () => {
    expect(fitsStory("people editing", "An anime girl editing Wikipedia")).toBe(
      false
    )
    expect(fitsStory("company", "Acme logo on white")).toBe(false)
    expect(fitsStory("server racks", "Rack of servers in a data centre")).toBe(
      true
    )
    expect(fitsStory("solar panels on a roof", "Solar panel array")).toBe(true)
    expect(fitsStory("robot arm", "A disco ball in a club")).toBe(false)
  })

  it("skips Commons files that don't fit and takes the next one", async () => {
    const off = commonsPage("File:Anime.jpg", "CC0", 1600, 900, 1)
    off.imageinfo[0].extmetadata.ImageDescription.value =
      "An anime girl editing Wikipedia"
    const fetchImpl = async () =>
      json({
        query: {
          pages: {
            1: off,
            2: commonsPage("File:Arm.jpg", "CC BY 4.0", 1600, 900, 2)
          }
        }
      })
    const found = await fromCommons("robot arm", { fetchImpl, userAgent: "B" })
    expect(found.image).toContain("File:Arm.jpg")
  })
})

describe("saved copies of library photos", () => {
  it("saves the photo on the site with a versioned address", async () => {
    const repoDir = mkdtempSync(join(tmpdir(), "feed-"))
    const seen = []
    const url = await saveCopy("https://upload.wikimedia.org/a.png", {
      fetchImpl: async (u, init) => {
        seen.push(init)
        return photo("image/png")
      },
      id: "story-1",
      repoDir,
      siteUrl: "https://site.test",
      userAgent: "Bot/1"
    })
    expect(url).toMatch(/^https:\/\/site\.test\/images\/story-1\.png\?v=\w{8}$/)
    expect(existsSync(join(repoDir, "images", "story-1.png"))).toBe(true)
    expect(seen[0].headers["user-agent"]).toBe("Bot/1")
  })

  it("refuses files that aren't pictures or are too big", async () => {
    const ctx = {
      id: "s",
      repoDir: mkdtempSync(join(tmpdir(), "feed-")),
      siteUrl: "https://site.test"
    }
    await expect(
      saveCopy("https://x/a", {
        ...ctx,
        fetchImpl: async () => photo("text/html")
      })
    ).rejects.toThrow()
    await expect(
      saveCopy("https://x/a", {
        ...ctx,
        fetchImpl: async () => photo("image/jpeg", 3_000_000)
      })
    ).rejects.toThrow()
  })

  it("findImage serves the copy and remembers the library's address", async () => {
    const repoDir = mkdtempSync(join(tmpdir(), "feed-"))
    const avoid = new Set()
    const fetchImpl = async (url) =>
      String(url).includes("api.php")
        ? json({
            query: {
              pages: { 1: commonsPage("File:Arm.jpg", "CC BY 4.0", 1600, 900) }
            }
          })
        : photo()
    const found = await findImage(
      { title: "Robots", topics: ["science"], tags: { visual: "robot arm" } },
      {},
      null,
      {
        id: "robots",
        fetchImpl,
        sources: ["commons"],
        repoDir,
        siteUrl: "https://site.test",
        avoid
      }
    )
    expect(found.image).toMatch(/^https:\/\/site\.test\/images\/robots\.jpg/)
    expect(found.imageOrigin).toContain("File:Arm.jpg")
    expect(avoid.has(found.imageOrigin)).toBe(true)
  })

  it("moves linked photos onto the site and drops ones that don't fit", async () => {
    const entry = (id, alt, visual) => ({
      item: {
        id,
        image: `https://upload.wikimedia.org/${id}.jpg`,
        imageAlt: alt,
        imageCredit: "Photo: Ann / Wikimedia Commons, CC BY 4.0",
        tags: [`visual:${visual}`]
      },
      article: { image: `https://upload.wikimedia.org/${id}.jpg` }
    })
    const state = {
      stories: [
        entry("fits", "Rack of servers", "server racks"),
        entry("off", "An anime girl editing Wikipedia", "people editing"),
        {
          item: {
            id: "ai",
            image: "https://site.test/images/ai.jpg",
            imageCredit: "AI-generated illustration"
          },
          article: {}
        }
      ]
    }
    const saved = []
    const done = await localiseImages({
      state,
      siteUrl: "https://site.test",
      save: async (url, id) => {
        saved.push(url)
        return `https://site.test/images/${id}.jpg?v=abcd1234`
      }
    })
    expect(done).toBe(2)
    expect(saved).toEqual(["https://upload.wikimedia.org/fits.jpg"])
    const [fits, off] = state.stories
    expect(fits.item.image).toBe("https://site.test/images/fits.jpg?v=abcd1234")
    expect(fits.article.image).toBe(fits.item.image)
    expect(fits.imageOrigin).toBe("https://upload.wikimedia.org/fits.jpg")
    expect(off.item.image).toBe("")
    expect(off.pictureTries).toBe(0)
  })
})
