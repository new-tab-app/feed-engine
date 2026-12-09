/**
 * @file longread-check.mjs
 * @description Runs the long-read step on a copy of the live state, publishing
 * nothing, and writes what it made to a file for review.
 *
 * Usage: node scripts/longread-check.mjs state.json out.json [limit]
 */
import { readFileSync, writeFileSync } from "node:fs"

import { canonicalUrl } from "../src/filter.mjs"
import { createFetcher, mapLimit } from "../src/http.mjs"
import { indexReports, longReads } from "../src/longread.mjs"
import { parseFeed } from "../src/parse.mjs"
import { longReadRunner, pickRunner } from "../src/run.mjs"
import { DEFAULT_CONFIG } from "../src/store.mjs"

const [, , input, output, limit = "2"] = process.argv
const state = JSON.parse(readFileSync(input, "utf8"))
const config = { ...DEFAULT_CONFIG, summariser: "auto" }
const userAgent = `NewTabFeedBot/1.0 (+${config.siteUrl}/about.html)`
const fetcher = createFetcher({ robotsCache: state.robots, userAgent })
// fill the report index from every feed, as an hourly run does
const sources = JSON.parse(
  readFileSync(new URL("../src/sources.json", import.meta.url), "utf8")
).filter((s) => s.role !== "signal")
const lists = await mapLimit(sources, 6, async (source) => {
  const res = await fetcher.get(source.url).catch(() => ({ status: "error" }))
  if (source.role === "coverage") console.log(`  ${source.id}: ${res.status}`)
  return res.status === 200
    ? parseFeed(res.body).map((e) => ({
        ...e,
        url: canonicalUrl(e.url),
        source: source.name
      }))
    : []
})
const indexed = indexReports(
  state,
  lists.flatMap((l) => (Array.isArray(l) ? l : []))
)
console.log(`${indexed} reports in the index`)
const made = await longReads({
  state,
  limit: Number(limit),
  run: longReadRunner(pickRunner(config), config),
  fetcher,
  userAgent,
  log: console.log
})
const written = state.stories.filter((s) => s.longRead)
writeFileSync(
  output,
  JSON.stringify(
    written.map((s) => ({ item: s.item, article: s.article })),
    null,
    2
  )
)
console.log(`${made} long reads written`)
