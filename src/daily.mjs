/**
 * @file daily.mjs
 * @description What each run did, by day: per source (articles seen, stories
 * written, stories removed below the bar) and per channel (stories written).
 * It sets the daily caps (no outlet takes over a day; film, music, games and
 * art get a few strong stories, not every headline) and feeds the source
 * report (source-report.md next to the state), which shows which sources earn
 * their place.
 */
import { channelsOf, CHANNELS } from "./channels.mjs"
import { gradeOf } from "./quality.mjs"
import { storySourceId } from "./origin.mjs"

/** Channels where a day's stories are capped: most of what they publish is noise */
export const CREATIVE_CHANNELS = ["art", "movies", "music", "games"]
/** Days of history kept for the report */
const KEEP_DAYS = 14

/** The day's record, created when missing */
export function dayLog(state, day) {
  state.daily ??= {}
  state.daily[day] ??= { sources: {}, channels: {} }
  return state.daily[day]
}

/** Adds to one source's count for the day ("seen", "written" or "removed") */
export function countSource(state, day, sourceId, field, n = 1) {
  if (!sourceId) return
  const log = dayLog(state, day)
  const row = (log.sources[sourceId] ??= {})
  row[field] = (row[field] ?? 0) + n
}

/** Records stories written today, by source and channel */
export function countWritten(state, day, entries, channels = CHANNELS) {
  const log = dayLog(state, day)
  for (const e of entries) {
    countSource(state, day, storySourceId(e), "written")
    for (const ch of channelsOf(
      { topics: e.item.topics, region: e.region },
      channels
    )) {
      log.channels[ch] = (log.channels[ch] ?? 0) + 1
    }
  }
}

/**
 * The ranked candidates that still fit today's caps, in order: at most
 * `perSource` stories a day from one source, and at most `perCreative` a day
 * in each of the creative channels (for candidates that only fit those).
 */
export function withinDailyCaps(
  ranked,
  state,
  day,
  { perSource = 4, perCreative = 3, channels = CHANNELS } = {}
) {
  const log = dayLog(state, day)
  const bySource = Object.fromEntries(
    Object.entries(log.sources).map(([id, r]) => [id, r.written ?? 0])
  )
  const byChannel = { ...log.channels }
  return ranked.filter((c) => {
    if ((bySource[c.sourceId] ?? 0) >= perSource) return false
    const chs = channelsOf(c, channels)
    const creative =
      chs.length > 0 && chs.every((ch) => CREATIVE_CHANNELS.includes(ch))
    if (creative && chs.some((ch) => (byChannel[ch] ?? 0) >= perCreative))
      return false
    bySource[c.sourceId] = (bySource[c.sourceId] ?? 0) + 1
    if (creative) for (const ch of chs) byChannel[ch] = (byChannel[ch] ?? 0) + 1
    return true
  })
}

/** Drops days older than the report needs */
export function pruneDaily(state, now = Date.now()) {
  const cutoff = now - KEEP_DAYS * 86_400_000
  state.daily = Object.fromEntries(
    Object.entries(state.daily ?? {}).filter(
      ([day]) => Date.parse(day) >= cutoff
    )
  )
}

/**
 * The last 7 days by source, as Markdown: articles seen, stories written,
 * removed below the bar, live in the feed now and their average grade.
 * Sources with nothing written are listed last: candidates to replace.
 */
export function sourceReport(state, sources, now = Date.now()) {
  const from = now - 7 * 86_400_000
  const rows = new Map(
    sources.map((s) => [
      s.id,
      { source: s, seen: 0, written: 0, removed: 0, live: 0, grades: [] }
    ])
  )
  for (const [day, log] of Object.entries(state.daily ?? {})) {
    if (Date.parse(day) < from) continue
    for (const [id, r] of Object.entries(log.sources)) {
      const row = rows.get(id)
      if (!row) continue
      row.seen += r.seen ?? 0
      row.written += r.written ?? 0
      row.removed += r.removed ?? 0
    }
  }
  for (const entry of state.stories) {
    const row = rows.get(storySourceId(entry))
    if (!row) continue
    row.live++
    const grade = gradeOf(entry.quality)
    if (grade) row.grades.push(grade)
  }
  const avg = (g) =>
    g.length ? (g.reduce((a, b) => a + b, 0) / g.length).toFixed(1) : "–"
  const list = [...rows.values()].sort(
    (a, b) => b.written - a.written || b.seen - a.seen
  )
  const line = (r) =>
    `| ${r.source.name} | ${r.source.kind} | ${r.seen} | ${r.written} | ${r.removed} | ${r.live} | ${avg(r.grades)} |`
  const head = [
    "| Source | Kind | Seen | Written | Removed | Live | Avg grade |",
    "| --- | --- | ---: | ---: | ---: | ---: | ---: |"
  ]
  const active = list.filter((r) => r.written > 0 || r.live > 0)
  const quiet = list.filter((r) => r.written === 0 && r.live === 0)
  return [
    `# Sources, last 7 days`,
    "",
    `Updated ${new Date(now).toISOString().slice(0, 16).replace("T", " ")} UTC. Seen: new articles in the source's feed. Written: stories made from them. Removed: taken out below the quality bar. Live: in the feed now.`,
    "",
    ...head,
    ...active.map(line),
    "",
    `## Nothing written (${quiet.length})`,
    "",
    "Candidates to replace, or sources whose feed failed.",
    "",
    ...head,
    ...quiet.map(line),
    ""
  ].join("\n")
}
