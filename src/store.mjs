/**
 * @file store.mjs
 * @description The engine's memory between runs, kept in one JSON file, and the
 * folder it lives in (%LOCALAPPDATA%\NewTabFeed on Windows, ~/.new-tab-feed elsewhere).
 */
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync
} from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"

import { GEMINI_DEFAULT_MODEL } from "./gemini.mjs"
import { DEFAULT_IMAGE_SOURCES } from "./images.mjs"

const KEEP_DAYS = 7
const LOCK_STALE_MS = 2 * 60 * 60 * 1000

/** @param {Record<string, string | undefined>} [env] @param {string} [platform] */
export function engineHome(env = process.env, platform = process.platform) {
  if (env.NEWTAB_FEED_HOME) {
    return env.NEWTAB_FEED_HOME
  }
  if (platform === "win32" && env.LOCALAPPDATA) {
    return join(env.LOCALAPPDATA, "NewTabFeed")
  }
  return join(homedir(), ".new-tab-feed")
}

export const DEFAULT_CONFIG = {
  /**
   * "claude": the Claude CLI; "gemini": Gemini's free tier (GEMINI_API_KEY);
   * "api": the Claude API (ANTHROPIC_API_KEY); "auto": Gemini if its key is set,
   * else the Claude API if its key is set; "none": the sites' own descriptions
   */
  summariser: "claude",
  claudeCommand: "claude",
  /** Claude model (CLI or API) */
  model: "haiku",
  /** Gemini model */
  geminiModel: GEMINI_DEFAULT_MODEL,
  /** Where pictures come from, tried in order (see images.mjs); [] for drawn covers only */
  images: DEFAULT_IMAGE_SOURCES,
  /** AI illustrations per run (Pollinations' free tier draws one every 45 s) */
  aiImagesPerRun: 3,
  /**
   * Pictures Gemini looks at per run for the quality bar (picture-check.mjs):
   * new pictures first, then published ones not looked at yet
   */
  pictureLooksPerRun: 20,
  /** Published pictures re-checked per run (from the looks above) */
  pictureRecheckPerRun: 10,
  /** Older stories without a picture that get one try per run */
  imageBackfillPerRun: 10,
  /** Older stories without tags given tags per run (a short, cheap prompt each) */
  retagPerRun: 10,
  gradePerRun: 15,
  /** Headlines over ten words shortened per run, in one batched prompt */
  retitlePerRun: 20,
  /** Older stories given a card gist per run, in one batched prompt */
  gistPerRun: 8,
  /** The day's strongest stories rewritten from several sources (longread.mjs) */
  longReadsPerRun: 2,
  longReadsPerDay: 12,
  /** Gemini model for long reads: stronger than the everyday one */
  longReadModel: "gemini-flash-latest",
  maxWritesPerRun: 15,
  maxWritesPerDay: 120,
  perSource: 3,
  /** Stories a day from one source, so no outlet takes over the feed */
  perSourcePerDay: 4,
  /** Stories a day in each of Art, Movies & TV, Music and Games */
  creativePerChannelPerDay: 4,
  /** Folder of your clone of the gh-pages branch */
  feedRepoDir: "",
  siteUrl: "https://new-tab-app.github.io/feed-engine",
  /** Where publishers can ask to be left out */
  repoUrl: "https://github.com/new-tab-app/feed-engine",
  push: true,
  socialTopDaily: 5,
  socialTopWeekly: 10,
  /** New stories wait for your approval (review.html) before the site and the social posts show them */
  requireApproval: false
}

/** Settings: NEWTAB_FEED_CONFIG names a file (the cloud run uses config/cloud.json), else config.json in the engine folder */
export function loadConfig(home, env = process.env) {
  if (env.NEWTAB_FEED_CONFIG) {
    return withEnv(
      {
        ...DEFAULT_CONFIG,
        ...JSON.parse(readFileSync(env.NEWTAB_FEED_CONFIG, "utf8"))
      },
      env
    )
  }
  const file = join(home, "config.json")
  if (!existsSync(file)) {
    mkdirSync(home, { recursive: true })
    writeFileSync(file, JSON.stringify(DEFAULT_CONFIG, null, 2))
    return { ...DEFAULT_CONFIG }
  }
  return withEnv({
    ...DEFAULT_CONFIG,
    ...JSON.parse(readFileSync(file, "utf8"))
  })
}

/** FEED_MODEL, FEED_GEMINI_MODEL, FEED_SITE_URL and FEED_REPO_URL override the file (set by the cloud workflow) */
/** @param {any} config @param {Record<string, string | undefined>} [env] @returns {any} */
export function withEnv(config, env = process.env) {
  return {
    ...config,
    ...(env.FEED_MODEL ? { model: env.FEED_MODEL } : {}),
    ...(env.FEED_GEMINI_MODEL ? { geminiModel: env.FEED_GEMINI_MODEL } : {}),
    ...(env.FEED_SITE_URL
      ? { siteUrl: env.FEED_SITE_URL.replace(/\/$/, "") }
      : {}),
    ...(env.FEED_REPO_URL
      ? { repoUrl: env.FEED_REPO_URL.replace(/\/$/, "") }
      : {})
  }
}

export function emptyState() {
  return {
    sources: {},
    robots: {},
    seen: {},
    stories: [],
    writes: {},
    social: {}
  }
}

export function loadState(home) {
  try {
    return {
      ...emptyState(),
      ...JSON.parse(readFileSync(join(home, "state.json"), "utf8"))
    }
  } catch {
    return emptyState()
  }
}

/** Written to a temporary file first, so a crash never leaves half a file */
export function saveState(home, state) {
  const file = join(home, "state.json")
  writeFileSync(`${file}.tmp`, JSON.stringify(state))
  renameSync(`${file}.tmp`, file)
}

/** Drops stories and links older than the 7-day window */
export function prune(state, now = Date.now()) {
  const cutoff = now - KEEP_DAYS * 86_400_000
  state.stories = state.stories.filter(
    (s) => Date.parse(s.item.publishedAt) >= cutoff
  )
  state.seen = Object.fromEntries(
    Object.entries(state.seen).filter(
      ([, at]) => Date.parse(at) >= cutoff - 7 * 86_400_000
    )
  )
  state.writes = Object.fromEntries(
    Object.entries(state.writes).filter(([day]) => Date.parse(day) >= cutoff)
  )
  return state
}

const CADENCE_MS = {
  hourly: 50 * 60_000,
  daily: 20 * 3600_000,
  weekly: 6.5 * 86_400_000
}

/** Whether a source is due a check, given when it was last checked */
export function isDue(source, sourceState, now = Date.now()) {
  const last = Date.parse(sourceState?.lastChecked ?? "") || 0
  const failures = sourceState?.failures ?? 0
  // a failing source is tried less often: ×2 per failure, at most a week
  const backoff = Math.min(2 ** failures, 168)
  return (
    now - last >= (CADENCE_MS[source.cadence] ?? CADENCE_MS.daily) * backoff
  )
}

/** One run at a time: false if another run holds the lock */
export function takeLock(home) {
  const file = join(home, "run.lock")
  if (existsSync(file) && Date.now() - statSync(file).mtimeMs < LOCK_STALE_MS) {
    return false
  }
  writeFileSync(file, String(process.pid))
  return true
}

export function releaseLock(home) {
  try {
    unlinkSync(join(home, "run.lock"))
  } catch {
    // already gone
  }
}
