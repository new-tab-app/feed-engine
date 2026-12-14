/**
 * @file origin.mjs
 * @description Where a story comes from: the people who did the work
 * ("primary": engineering blogs, labs, journals, preprints, government), a
 * news outlet reporting on it ("press"), or a magazine or newsletter that
 * explains it ("analysis"). Primary sources rank higher, so the feed tells
 * readers what others don't, and the app keeps press re-reports to a few a day.
 */
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const ORIGIN_OF_KIND = {
  eng: "primary",
  lab: "primary",
  journal: "primary",
  gov: "primary",
  preprint: "primary",
  news: "press",
  agg: "press",
  mag: "analysis",
  nl: "analysis"
}

/** Points added to a candidate's score by where it comes from */
export const ORIGIN_POINTS = { primary: 12, analysis: 5, press: 0 }

/** "primary", "press" or "analysis" for a source kind ("" when unknown) */
export function originOf(kind) {
  return ORIGIN_OF_KIND[kind] ?? ""
}

let byName = null

/** A source from sources.json by its display name (for stories stored without a source id) */
export function sourceByName(name) {
  if (!byName) {
    const sources = JSON.parse(
      readFileSync(
        join(dirname(fileURLToPath(import.meta.url)), "sources.json"),
        "utf8"
      )
    )
    byName = new Map(sources.map((s) => [s.name, s]))
  }
  return byName.get(name) ?? null
}

/** A stored story's origin: its own, else its source's ("" when unknown) */
export function storyOrigin(entry) {
  return entry.item?.origin ?? originOf(sourceByName(entry.item?.source)?.kind)
}

/** A stored story's source id: its own, else from its source's name */
export function storySourceId(entry) {
  return entry.sourceId ?? sourceByName(entry.item?.source)?.id ?? ""
}
