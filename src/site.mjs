/**
 * @file site.mjs
 * @description The public news site: a front page, one page per story (with
 * share previews), an about page and an RSS feed. Plain HTML, no scripts.
 */
import { marked } from "marked"

export function esc(text) {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
}

/** The little Markdown our summaries use: paragraphs, **bold**, *italic*, [links](…) */
export function markdownToHtml(md) {
  const inline = (s) =>
    esc(s)
      .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
      .replace(/\*(.+?)\*/g, "<em>$1</em>")
      .replace(
        /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g,
        '<a href="$2" rel="noopener">$1</a>'
      )
  return String(md ?? "")
    .split(/\n\s*\n/)
    .map((block) => block.trim())
    .filter(Boolean)
    .map((block) => {
      if (/^[-*] /.test(block)) {
        const items = block
          .split(/\n/)
          .map((l) => `<li>${inline(l.replace(/^[-*] /, ""))}</li>`)
        return `<ul>${items.join("")}</ul>`
      }
      if (/^#{1,6} /.test(block)) {
        return `<h2>${inline(block.replace(/^#+ /, ""))}</h2>`
      }
      return `<p>${inline(block.replace(/\s*\n\s*/g, " "))}</p>`
    })
    .join("\n")
}

const CSS = `
:root{--bg:#f7f7f5;--fg:#16181d;--muted:#5d6370;--card:#fff;--line:#e3e4e8;--accent:#0f766e}
@media (prefers-color-scheme:dark){:root{--bg:#0f1115;--fg:#eceef2;--muted:#9aa1ad;--card:#171a21;--line:#2a2e38;--accent:#2dd4bf}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.6 system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
a{color:var(--accent)}header,main,footer{max-width:1100px;margin:0 auto;padding:16px}
header{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap}
header a.brand{font-weight:800;font-size:20px;color:var(--fg);text-decoration:none}
.grid{display:grid;gap:16px;grid-template-columns:repeat(auto-fill,minmax(280px,1fr))}
.card{background:var(--card);border:1px solid var(--line);border-radius:16px;overflow:hidden;display:flex;flex-direction:column}
.card a{color:inherit;text-decoration:none}.card .cover{aspect-ratio:2/1;display:grid;place-items:center;font-weight:800;letter-spacing:.04em;color:#fff;font-size:28px;text-transform:uppercase}
img.cover{width:100%;object-fit:cover;display:block}.hero{margin:0 0 16px}.hero img{width:100%;border-radius:16px;display:block}.hero figcaption{margin-top:6px}
.card .in{padding:14px 16px}.meta{color:var(--muted);font-size:13px}.card h2{font-size:18px;line-height:1.3;margin:6px 0}
.card p{margin:0;color:var(--muted);font-size:15px}
article{max-width:720px;margin:0 auto}article h1{font-size:32px;line-height:1.2;margin:8px 0 16px}
.lede{font-size:19px;font-weight:500}.why{border-left:4px solid var(--accent);padding:12px 16px;background:var(--card);border-radius:12px}
.btn{display:inline-block;background:var(--accent);color:#fff;padding:10px 18px;border-radius:999px;font-weight:600;text-decoration:none}
.legal table{border-collapse:collapse;width:100%;font-size:14px;display:block;overflow-x:auto}.legal th,.legal td{border:1px solid var(--line);padding:6px 10px;text-align:left;vertical-align:top}
.tags span{display:inline-block;border:1px solid var(--line);border-radius:999px;padding:2px 10px;margin:0 6px 6px 0;font-size:13px;color:var(--muted)}
footer{color:var(--muted);font-size:14px;border-top:1px solid var(--line);margin-top:32px}
`

const GRADIENTS = [
  ["#0f766e", "#164e63"],
  ["#7c3aed", "#1e3a8a"],
  ["#b45309", "#7f1d1d"],
  ["#be185d", "#4c1d95"],
  ["#15803d", "#134e4a"],
  ["#1d4ed8", "#0f172a"]
]

function gradientFor(id) {
  let h = 0
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  const [a, b] = GRADIENTS[h % GRADIENTS.length]
  return `background:linear-gradient(135deg,${a},${b})`
}

/** The site's page frame. `noindex` asks search engines to skip the page. */
export function page({
  title,
  description,
  url,
  image,
  body,
  siteUrl,
  type = "website",
  noindex = false
}) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<link rel="canonical" href="${esc(url)}">
${noindex ? '<meta name="robots" content="noindex">\n' : ""}<link rel="alternate" type="application/rss+xml" title="New Tab News" href="${esc(siteUrl)}/rss.xml">
<meta property="og:type" content="${type}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="${esc(url)}">
${image ? `<meta property="og:image" content="${esc(image)}">` : ""}
<meta name="twitter:card" content="${image ? "summary_large_image" : "summary"}">
<style>${CSS}</style>
</head>
<body>
<header><a class="brand" href="${esc(siteUrl)}/">New Tab News</a><nav><a href="${esc(siteUrl)}/about.html">About</a> · <a href="${esc(siteUrl)}/rss.xml">RSS</a></nav></header>
<main>
${body}
</main>
<footer>Short summaries of what's new in tech, science and culture, linking to the original reporting. New Tab is created and maintained by Suru Labs. <a href="${esc(siteUrl)}/about.html">How it works</a> · <a href="${esc(siteUrl)}/privacy.html">Privacy</a> · <a href="${esc(siteUrl)}/terms.html">Terms</a>.</footer>
</body>
</html>
`
}

const metaLine = (item) =>
  [item.source, item.publishedAt.slice(0, 10)]
    .filter(Boolean)
    .map(esc)
    .join(" · ")

function card(item, siteUrl) {
  const word = item.cover?.word ?? item.topics[0] ?? ""
  return `<div class="card"><a href="${esc(siteUrl)}/stories/${esc(item.id)}.html">
${
  item.image
    ? `<img class="cover" src="${esc(item.image)}" alt="${esc(item.imageAlt)}" loading="lazy">`
    : `<div class="cover" style="${gradientFor(item.id)}" aria-hidden="true">${esc(word)}</div>`
}
<div class="in"><div class="meta">${metaLine(item)}</div><h2>${esc(item.title)}</h2><p>${esc(item.summary)}</p></div></a></div>`
}

export function renderIndex(items, { siteUrl }) {
  return page({
    title: "New Tab News: today in tech, science and culture",
    description:
      "Short, plain summaries of the day's most important stories, with links to the original reporting.",
    url: `${siteUrl}/`,
    siteUrl,
    body: `<h1>Today</h1>\n<div class="grid">\n${items.map((i) => card(i, siteUrl)).join("\n")}\n</div>`
  })
}

/** The tags a reader cares about, as small labels */
function tagChips(tags) {
  const shown = (tags ?? []).filter((t) =>
    /^(field|entity|region|audience):/.test(t)
  )
  if (!shown.length) return ""
  return `<p class="tags">${shown.map((t) => `<span>${esc(t.slice(t.indexOf(":") + 1))}</span>`).join("")}</p>`
}

export function renderStory(item, article, { siteUrl }) {
  const [lede, ...rest] = article.body.split(/\n\s*\n/)
  const facts = article.keyFacts?.length
    ? `<h2>Key facts</h2><ul>${article.keyFacts.map((f) => `<li>${esc(f)}</li>`).join("")}</ul>`
    : ""
  const also = article.sources?.length
    ? `<p class="meta">Written from ${article.sources.map((s) => `<a href="${esc(s.url)}" rel="noopener">${esc(s.label)}</a>`).join(", ")}</p>`
    : item.alsoCoveredBy?.length
      ? `<p class="meta">Also covered by ${item.alsoCoveredBy.map(esc).join(", ")}</p>`
      : ""
  const figures = (article.figures ?? [])
    .map(
      (f) =>
        `<figure><img src="${esc(f.image)}" alt="${esc(f.caption)}" loading="lazy"><figcaption>${esc(f.caption)} <span class="meta">${esc(f.credit)}</span></figcaption></figure>`
    )
    .join("")
  return page({
    title: `${item.title} · New Tab News`,
    description: item.summary,
    url: `${siteUrl}/stories/${item.id}.html`,
    image: item.image,
    siteUrl,
    type: "article",
    body: `<article>
<div class="meta">${metaLine(item)}</div>
<h1>${esc(item.title)}</h1>
${item.image ? `<figure class="hero"><img src="${esc(item.image)}" alt="${esc(item.imageAlt)}">${item.imageCredit ? `<figcaption class="meta">${esc(item.imageCredit)}</figcaption>` : ""}</figure>` : ""}
<p class="lede">${esc(lede ?? "")}</p>
${markdownToHtml(rest.join("\n\n"))}
${figures}
${article.whyItMatters ? `<div class="why"><strong>Why it matters.</strong> ${esc(article.whyItMatters)}</div>` : ""}
${facts}
${tagChips(item.tags)}
${also}
<p class="meta">${esc(article.license)}</p>
${article.sourceUrl ? `<p><a class="btn" href="${esc(article.sourceUrl)}" rel="noopener">Read the full story on ${esc(article.source)}</a></p>` : ""}
</article>`
  })
}

export function renderAbout({
  siteUrl,
  repoUrl = "https://github.com/new-tab-app/feed-engine"
}) {
  return page({
    title: "About New Tab News",
    description: "How New Tab News picks and summarises stories.",
    url: `${siteUrl}/about.html`,
    siteUrl,
    body: `<article><h1>About</h1>
<p>New Tab News reads the public RSS feeds of around 80 engineering blogs, research labs, science journals and specialist publications. It skips adverts, job posts and event listings, merges the same story from several sites, and picks the most important few each hour.</p>
<p>Each pick is summarised in a few short paragraphs by an AI model, then checked: every number in a summary must appear in the original. Every story links to the original article, which is where the full reporting is.</p>
<p>Our fetcher identifies itself as <code>NewTabFeedBot</code>, follows robots.txt, and waits between requests to the same site. Publishers who'd rather not be included can open an issue on <a href="${esc(repoUrl)}/issues">GitHub</a>.</p>
</article>`
  })
}

/**
 * A legal page (privacy policy, terms) from our own Markdown in legal/.
 * The Markdown is ours, not web text, so marked's HTML goes in as it is.
 */
export function renderLegal(markdown, { siteUrl, slug }) {
  const title = (markdown.match(/^# (.+)$/m)?.[1] ?? slug).trim()
  return page({
    title,
    description: `${title}: what the New Tab extension stores and why.`,
    url: `${siteUrl}/${slug}.html`,
    siteUrl,
    body: `<article class="legal">${marked.parse(markdown)}</article>`
  })
}

export function renderRss(items, { siteUrl }) {
  const entries = items
    .slice(0, 50)
    .map(
      (i) =>
        `<item><title>${esc(i.title)}</title><link>${esc(siteUrl)}/stories/${esc(i.id)}.html</link><guid>${esc(siteUrl)}/stories/${esc(i.id)}.html</guid><pubDate>${new Date(i.publishedAt).toUTCString()}</pubDate><description>${esc(i.summary)}</description></item>`
    )
    .join("\n")
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel><title>New Tab News</title><link>${esc(siteUrl)}/</link><description>Today in tech, science and culture</description>
${entries}
</channel></rss>
`
}
