/**
 * @file longread-check.mjs
 * @description Runs the long-read step on a copy of the live state, publishing
 * nothing, and writes what it made to a file for review.
 *
 * Usage: node scripts/longread-check.mjs state.json out.json [limit]
 */
import { readFileSync, writeFileSync } from "node:fs"

import { createFetcher } from "../src/http.mjs"
import { longReads } from "../src/longread.mjs"
import { longReadRunner, pickRunner } from "../src/run.mjs"
import { DEFAULT_CONFIG } from "../src/store.mjs"

const [, , input, output, limit = "2"] = process.argv
const state = JSON.parse(readFileSync(input, "utf8"))
const config = { ...DEFAULT_CONFIG, summariser: "auto" }
const userAgent = `NewTabFeedBot/1.0 (+${config.siteUrl}/about.html)`
const made = await longReads({
  state,
  limit: Number(limit),
  run: longReadRunner(pickRunner(config), config),
  fetcher: createFetcher({ robotsCache: state.robots, userAgent }),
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
