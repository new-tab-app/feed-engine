/**
 * @file http.mjs
 * @description Polite fetching: a clear user agent, robots.txt, a pause between
 * requests to the same site, a size cap, timeouts and conditional requests.
 */

export const USER_AGENT =
  "NewTabFeedBot/1.0 (+https://new-tab-app.github.io/feed-engine/about.html)"
const MAX_BYTES = 2 * 1024 * 1024
const TIMEOUT_MS = 20_000
const SAME_HOST_GAP_MS = 2_000
const ROBOTS_TTL_MS = 24 * 60 * 60 * 1000

/**
 * Disallow rules from robots.txt that apply to us (our own group, else "*").
 * Returns a list of path prefixes.
 */
export function parseRobots(text, agent = "NewTabFeedBot") {
  const groups = []
  let current = null
  for (const raw of String(text ?? "").split(/\r?\n/)) {
    const line = raw.replace(/#.*/, "").trim()
    const m = /^([a-z-]+)\s*:\s*(.*)$/i.exec(line)
    if (!m) {
      continue
    }
    const key = m[1].toLowerCase()
    const value = m[2].trim()
    if (key === "user-agent") {
      if (!current || current.rules.length) {
        current = { agents: [], rules: [] }
        groups.push(current)
      }
      current.agents.push(value.toLowerCase())
    } else if (current && (key === "disallow" || key === "allow")) {
      current.rules.push({ allow: key === "allow", path: value })
    }
  }
  const mine =
    groups.find((g) => g.agents.includes(agent.toLowerCase())) ??
    groups.find((g) => g.agents.includes("*"))
  return mine?.rules.filter((r) => r.path) ?? []
}

/**
 * Whether a robots.txt path pattern matches a path (with its query): `*` is
 * any run of characters and a final `$` anchors the end, as Google and RFC 9309
 * read them. Patterns are matched from the start of the path.
 */
export function robotsMatches(pattern, path) {
  const anchored = pattern.endsWith("$")
  const body = anchored ? pattern.slice(0, -1) : pattern
  const source = body
    .split("*")
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
    .join(".*")
  return new RegExp(`^${source}${anchored ? "$" : ""}`).test(path)
}

/** Longest matching rule wins (allow on a tie); allowed when nothing matches */
export function robotsAllows(rules, path) {
  let best = null
  for (const rule of rules) {
    if (!robotsMatches(rule.path, path)) continue
    const len = rule.path.length
    if (!best || len > best.len || (len === best.len && rule.allow)) {
      best = { len, allow: rule.allow }
    }
  }
  return best ? best.allow : true
}

async function readCapped(res) {
  const reader = res.body?.getReader()
  if (!reader) {
    return ""
  }
  const chunks = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) {
      break
    }
    size += value.length
    if (size > MAX_BYTES) {
      await reader.cancel()
      break
    }
    chunks.push(value)
  }
  return Buffer.concat(chunks).toString("utf8")
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/**
 * A fetcher that remembers robots.txt per site and spaces out requests.
 * `robotsCache` is the stored { [origin]: { at, rules } } and is updated in place.
 */
export function createFetcher({
  robotsCache = {},
  fetchImpl = fetch,
  userAgent = USER_AGENT
} = {}) {
  const lastHit = new Map()

  async function raw(url, headers = {}) {
    const host = new URL(url).host
    const wait = (lastHit.get(host) ?? 0) + SAME_HOST_GAP_MS - Date.now()
    if (wait > 0) {
      await sleep(wait)
    }
    lastHit.set(host, Date.now())
    const res = await fetchImpl(url, {
      headers: { "user-agent": userAgent, ...headers },
      redirect: "follow",
      signal: AbortSignal.timeout(TIMEOUT_MS)
    })
    const body = res.status === 200 ? await readCapped(res) : ""
    return {
      status: res.status,
      body,
      url: res.url || url,
      etag: res.headers.get("etag") ?? "",
      lastModified: res.headers.get("last-modified") ?? ""
    }
  }

  async function allowed(url) {
    const { origin, pathname, search } = new URL(url)
    let entry = robotsCache[origin]
    if (!entry || Date.now() - entry.at > ROBOTS_TTL_MS) {
      let rules = []
      try {
        const res = await raw(`${origin}/robots.txt`)
        rules = res.status === 200 ? parseRobots(res.body) : []
      } catch {
        rules = []
      }
      entry = { at: Date.now(), rules }
      robotsCache[origin] = entry
    }
    return robotsAllows(entry.rules, pathname + search)
  }

  /** GET a URL if robots.txt allows it; { status: 304 } when unchanged */
  /** @param {string} url @param {{ etag?: string, lastModified?: string }} [cache] */
  async function get(url, { etag, lastModified } = {}) {
    if (!(await allowed(url))) {
      return { status: 0, body: "", url, blocked: true }
    }
    const headers = {}
    if (etag) headers["if-none-match"] = etag
    if (lastModified) headers["if-modified-since"] = lastModified
    return raw(url, headers)
  }

  return { get, allowed }
}

/** Runs `task` over `list` with at most `limit` at a time */
export async function mapLimit(list, limit, task) {
  const results = new Array(list.length)
  let next = 0
  const worker = async () => {
    while (next < list.length) {
      const i = next++
      try {
        results[i] = await task(list[i], i)
      } catch (error) {
        results[i] = { error }
      }
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(limit, list.length) }, worker)
  )
  return results
}
