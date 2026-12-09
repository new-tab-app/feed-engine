/**
 * @file channels.mjs
 * @description The channels the stories are grouped into (config/channels.json):
 * each takes stories by topic, or by region ("india"). They decide which
 * stories each run picks, so one busy channel can't take every slot, and they
 * are the groups of the social posts.
 */
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

import { tagsFromList } from "./tags.mjs"

/** The channel list */
export const CHANNELS = JSON.parse(
  readFileSync(
    join(
      dirname(fileURLToPath(import.meta.url)),
      "..",
      "config",
      "channels.json"
    ),
    "utf8"
  )
)

/**
 * The channels something belongs to, from its topics and region. The region
 * is the story's region tag, or its source's region when it has no tags.
 */
export function channelsOf({ topics = [], region = "" }, channels = CHANNELS) {
  return channels
    .filter(
      (ch) =>
        (ch.topics ?? []).some((t) => topics.includes(t)) ||
        Boolean(ch.region && ch.region === region)
    )
    .map((ch) => ch.id)
}

/** The channels of a stored story */
export function storyChannels(entry, channels = CHANNELS) {
  const region = tagsFromList(entry.item.tags).region || entry.region || ""
  return channelsOf({ topics: entry.item.topics, region }, channels)
}

/**
 * Up to `room` picks from a ranked list (best first), taken in turns: each
 * round, every channel with something left gives its best, in order of how
 * good that best is. What fits no channel waits in a queue of its own.
 */
export function balancePicks(ranked, room, channels = CHANNELS) {
  const queues = new Map()
  for (const c of ranked) {
    const ids = channelsOf(c, channels)
    for (const id of ids.length ? ids : ["(none)"]) {
      if (!queues.has(id)) queues.set(id, [])
      queues.get(id).push(c)
    }
  }
  const picked = new Set()
  const out = []
  while (out.length < room) {
    const heads = []
    for (const queue of queues.values()) {
      while (queue.length && picked.has(queue[0])) queue.shift()
      if (queue.length) heads.push(queue[0])
    }
    if (!heads.length) break
    heads.sort((a, b) => (b.score ?? 0) - (a.score ?? 0))
    for (const c of heads) {
      if (out.length >= room) break
      if (picked.has(c)) continue
      picked.add(c)
      out.push(c)
    }
  }
  return out
}
