/**
 * @file story-sample.mjs
 * @description One long story, written from several reports, for the owner to judge.
 *
 * Usage: node scripts/story-sample.mjs sample.json out.json
 * sample.json: {"today": "...", "sources": [{"name","kind","url"}], "background": [...]}.
 * Each source is fetched here and read with the engine's own extractor.
 */
import { readFileSync, writeFileSync } from "node:fs"

import { runGemini } from "../src/gemini.mjs"
import { extractArticle } from "../src/parse.mjs"
import { writeLongStory } from "../src/story.mjs"

const [, , input, output] = process.argv
const sample = JSON.parse(readFileSync(input, "utf8"))
const model = process.env.STORY_MODEL || "gemini-pro-latest"

async function load(source) {
  const res = await fetch(source.url, {
    headers: { "user-agent": "Mozilla/5.0 (compatible; NewTabFeedBot/1.0)" }
  })
  const page = res.ok ? extractArticle(await res.text()) : null
  const text = page?.text ?? ""
  console.log(
    `${source.name}: ${res.status}, ${text.split(/\s+/).length} words`
  )
  return { ...source, text }
}

const sources = (await Promise.all(sample.sources.map(load))).filter(
  (s) => s.text.length > 400
)
const background = (
  await Promise.all((sample.background ?? []).map(load))
).filter((s) => s.text.length > 200)
const models = [model, "gemini-flash-latest", "gemini-flash-lite-latest"]
const used = new Set()
/** Overloaded (503) or slow replies are common on the free tier: wait, retry, then fall back */
async function run(prompt) {
  for (const name of [...new Set(models)]) {
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const text = await runGemini(prompt, {
          model: name,
          maxOutputTokens: 16000,
          timeoutMs: 420_000
        })
        used.add(name)
        return text
      } catch (error) {
        console.log(`${name} attempt ${attempt}: ${error.message}`)
        await new Promise((resolve) => setTimeout(resolve, attempt * 20_000))
      }
    }
  }
  throw new Error("every model failed")
}
runGemini(prompt, { model, maxOutputTokens: 16000, timeoutMs: 420_000 })
const result = await writeLongStory({
  sources,
  background,
  today: sample.today,
  run
})
writeFileSync(
  output,
  JSON.stringify(
    {
      models: [...used],
      sources: [...sources, ...background].map(({ text, ...s }) => s),
      ...result
    },
    null,
    2
  )
)
console.log(
  JSON.stringify(result.problems),
  `unsupported: ${result.unsupported?.length ?? "-"}`
)
