/**
 * @file review.mjs
 * @description Your approval before a story goes on the site (where the ads
 * are) or into a social post. With "requireApproval" on, each new story
 * waits as pending. review.html lists the pending ones; you tick the good
 * ones and run the "Approve stories" workflow with the list it gives you.
 *
 * The New Tab extension's feed carries no ads and is not held back.
 */
import { fileURLToPath } from "node:url"

import { storyChannels } from "./channels.mjs"
import { esc, page } from "./site.mjs"
import {
  engineHome,
  loadConfig,
  loadState,
  releaseLock,
  saveState,
  takeLock
} from "./store.mjs"

/** Waiting for your decision */
export const isPending = (entry) => entry.approved === false && !entry.rejected

/** Ids of stories the site must not show: pending or rejected */
export function hiddenIds(stories) {
  return new Set(
    stories
      .filter((s) => s.approved === false || s.rejected)
      .map((s) => s.item.id)
  )
}

/** "a, b  c" → ["a", "b", "c"] */
export function parseIds(text) {
  return String(text ?? "")
    .split(/[\s,]+/)
    .map((id) => id.trim())
    .filter(Boolean)
}

/**
 * Approves and rejects stories by id; "all" approves every pending story.
 * Returns what changed and the ids it didn't know.
 */
export function applyReview(stories, { approve = [], reject = [] }) {
  const byId = new Map(stories.map((s) => [s.item.id, s]))
  const result = { approved: 0, rejected: 0, unknown: [] }
  const approveIds = approve.includes("all")
    ? stories.filter(isPending).map((s) => s.item.id)
    : approve
  for (const id of reject) {
    const s = byId.get(id)
    if (!s) {
      result.unknown.push(id)
      continue
    }
    Object.assign(s, { approved: false, rejected: true })
    result.rejected++
  }
  for (const id of approveIds) {
    const s = byId.get(id)
    if (!s) {
      result.unknown.push(id)
      continue
    }
    if (reject.includes(id)) continue
    s.approved = true
    delete s.rejected
    result.approved++
  }
  return result
}

/** The review page: pending stories, newest first, with a list to copy */
export function renderReview(stories, { siteUrl, repoUrl }) {
  const waiting = stories
    .filter(isPending)
    .sort((a, b) => b.item.publishedAt.localeCompare(a.item.publishedAt))
  const rows = waiting
    .map((s) => {
      const { item, article, social } = s
      const channels = storyChannels(s).join(", ") || "no channel"
      const hook = social?.word
        ? `<p class="meta">Slide: <strong>${esc(social.word)}.</strong> ${esc(social.line ?? "")}</p>`
        : ""
      return `<li style="margin:0 0 20px;list-style:none"><label style="display:flex;gap:12px;align-items:flex-start">
<input type="checkbox" value="${esc(item.id)}" style="margin-top:6px;width:20px;height:20px">
<span><strong>${esc(item.title)}</strong><br>${esc(item.summary)}
<p class="meta">${esc(item.source)} · ${esc(item.kind)} · ${esc(channels)} · ${esc(item.publishedAt.slice(0, 16).replace("T", " "))} UTC${article?.sourceUrl ? ` · <a href="${esc(article.sourceUrl)}" rel="noopener">original</a>` : ""}${article?.license?.startsWith("Excerpt") ? " · excerpt, not summarised" : ""}</p>${hook}</span></label></li>`
    })
    .join("\n")
  const workflow = `${repoUrl}/actions/workflows/approve.yml`
  const body = waiting.length
    ? `<p>${waiting.length} stories are waiting. Tick the ones that are right, then copy the list and paste it into <strong>Approve</strong> on <a href="${esc(workflow)}">Actions → Approve stories → Run workflow</a>. Anything you don't approve stays off the site and out of the posts. Paste ids into <strong>Reject</strong> to drop them for good.</p>
<p><button type="button" id="all">Tick all</button> <button type="button" id="none">Untick all</button></p>
<ul style="padding:0">${rows}</ul>
<p><strong>Ids to approve</strong> (<span id="count">0</span>):</p>
<textarea id="ids" readonly rows="4" style="width:100%"></textarea>
<script>
const boxes=[...document.querySelectorAll('input[type=checkbox]')]
const update=()=>{const ids=boxes.filter(b=>b.checked).map(b=>b.value);document.getElementById('ids').value=ids.join(' ');document.getElementById('count').textContent=ids.length}
boxes.forEach(b=>b.addEventListener('change',update))
document.getElementById('all').onclick=()=>{boxes.forEach(b=>b.checked=true);update()}
document.getElementById('none').onclick=()=>{boxes.forEach(b=>b.checked=false);update()}
</script>`
    : "<p>Nothing is waiting.</p>"
  return page({
    title: "Stories waiting for approval · New Tab News",
    description: "Stories waiting for approval.",
    url: `${siteUrl}/review.html`,
    siteUrl,
    noindex: true,
    body: `<h1>Waiting for approval</h1>${body}`
  })
}

export async function main(env = process.env) {
  const home = engineHome(env)
  const config = loadConfig(home, env)
  const approve = parseIds(env.APPROVE)
  const reject = parseIds(env.REJECT)
  if (!approve.length && !reject.length) {
    console.log("Nothing to do: give ids to approve or reject")
    return 1
  }
  if (!takeLock(home)) {
    console.log("Another run is still going; try again in a few minutes.")
    return 1
  }
  try {
    const state = loadState(home)
    const result = applyReview(state.stories, { approve, reject })
    console.log(
      `${result.approved} approved, ${result.rejected} rejected${result.unknown.length ? `; not found (already gone?): ${result.unknown.join(" ")}` : ""}`
    )
    saveState(home, state)
    // imported here so the review page's tests don't load the whole engine
    const { publishSite } = await import("./run.mjs")
    publishSite(state, config, (line) => console.log(line))
    return 0
  } catch (error) {
    console.log(`Review failed: ${error.stack ?? error}`)
    return 1
  } finally {
    releaseLock(home)
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().then((code) => process.exit(code))
}
