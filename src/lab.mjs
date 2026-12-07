/**
 * @file lab.mjs
 * @description lab.html: the live feed in several layouts, side by side with a
 * switcher, to choose which ones go into the extension. It reads feed.json in
 * the browser, so it always shows the current stories.
 */

export const LAYOUTS = [
  ["magazine", "Magazine", "A big top story, two beside it, then a grid"],
  ["grid", "Grid", "Even cards, picture on top"],
  ["masonry", "Staggered", "Cards of different heights, like a pinboard"],
  ["list", "List", "Compact rows, small picture on the left"],
  ["stream", "Stream", "One large story per row, picture first"],
  ["headlines", "Headlines", "Text only, grouped by topic"]
]

const CSS = `
:root{--bg:#f7f7f5;--fg:#16181d;--muted:#5d6370;--card:#fff;--line:#e3e4e8;--accent:#0f766e}
@media (prefers-color-scheme:dark){:root{--bg:#0f1115;--fg:#eceef2;--muted:#9aa1ad;--card:#171a21;--line:#2a2e38;--accent:#2dd4bf}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
a{color:inherit;text-decoration:none}
.bar{position:sticky;top:0;z-index:5;background:var(--bg);border-bottom:1px solid var(--line);padding:12px 16px;display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.bar h1{font-size:18px;margin:0 12px 0 0}
.bar button{font:inherit;font-size:14px;border:1px solid var(--line);background:var(--card);color:var(--fg);padding:6px 12px;border-radius:999px;cursor:pointer}
.bar button[aria-pressed=true]{background:var(--accent);border-color:var(--accent);color:#fff}
.bar .sep{flex:1}
.note{max-width:1200px;margin:12px auto 0;padding:0 16px;color:var(--muted);font-size:14px}
.frame{margin:16px auto;padding:0 16px;max-width:1200px;transition:max-width .2s}
.frame.phone{max-width:420px}
.meta{color:var(--muted);font-size:12px;text-transform:uppercase;letter-spacing:.04em}
.cover{display:grid;place-items:center;color:#fff;font-weight:800;letter-spacing:.05em;text-transform:uppercase;overflow:hidden;background:#334}
.cover img{width:100%;height:100%;object-fit:cover;display:block}
.card{background:var(--card);border:1px solid var(--line);border-radius:16px;overflow:hidden;display:flex;flex-direction:column}
.card .in{padding:12px 14px}.card h2{font-size:17px;line-height:1.3;margin:4px 0 6px}.card p{margin:0;color:var(--muted);font-size:14px}
/* magazine */
.magazine{display:grid;gap:16px;grid-template-columns:2fr 1fr}
.magazine .top{grid-row:span 2}.magazine .top .cover{aspect-ratio:16/10;font-size:44px}.magazine .top h2{font-size:26px}
.magazine .side .cover{aspect-ratio:2/1;font-size:24px}
.magazine .rest{grid-column:1/-1;display:grid;gap:16px;grid-template-columns:repeat(auto-fill,minmax(240px,1fr))}
.magazine .rest .cover{aspect-ratio:2/1;font-size:22px}
/* grid */
.grid{display:grid;gap:16px;grid-template-columns:repeat(auto-fill,minmax(260px,1fr))}.grid .cover{aspect-ratio:16/9;font-size:24px}
/* masonry */
.masonry{columns:280px;column-gap:16px}.masonry .card{break-inside:avoid;margin-bottom:16px}
.masonry .cover{font-size:26px}.masonry .h0{aspect-ratio:4/5}.masonry .h1{aspect-ratio:1/1}.masonry .h2{aspect-ratio:16/9}
/* list */
.list{display:flex;flex-direction:column;gap:2px;max-width:760px;margin:0 auto}
.list .card{flex-direction:row;border-radius:12px;align-items:stretch}.list .cover{width:120px;flex:none;font-size:13px}
.list h2{font-size:16px}.list p{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
/* stream */
.stream{display:flex;flex-direction:column;gap:24px;max-width:640px;margin:0 auto}.stream .cover{aspect-ratio:4/3;font-size:40px}.stream h2{font-size:22px}
/* headlines */
.headlines{columns:300px;column-gap:32px}.headlines section{break-inside:avoid;margin-bottom:24px}
.headlines h3{font-size:13px;text-transform:uppercase;letter-spacing:.06em;color:var(--accent);margin:0 0 8px}
.headlines a{display:block;padding:6px 0;border-bottom:1px solid var(--line);font-weight:600;line-height:1.35}
.headlines a span{display:block;font-weight:400;color:var(--muted);font-size:12px}
@media (max-width:720px){.magazine{grid-template-columns:1fr}.magazine .top{grid-row:auto}}
.frame.phone .magazine{grid-template-columns:1fr}.frame.phone .magazine .top{grid-row:auto}.frame.phone .magazine .top h2{font-size:21px}
`

const SCRIPT = `
const LAYOUTS = __LAYOUTS__;
const GRADIENTS = [["#0f766e","#164e63"],["#7c3aed","#1e3a8a"],["#b45309","#7f1d1d"],["#be185d","#4c1d95"],["#15803d","#134e4a"],["#1d4ed8","#0f172a"]];
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
const hash = (id) => [...id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 0);
function cover(item, cls = "") {
  if (item.image) return '<div class="cover ' + cls + '"><img src="' + esc(item.image) + '" alt="' + esc(item.imageAlt) + '" loading="lazy"></div>';
  const [a, b] = GRADIENTS[hash(item.id) % GRADIENTS.length];
  return '<div class="cover ' + cls + '" style="background:linear-gradient(135deg,' + a + ',' + b + ')" aria-hidden="true">' + esc(item.cover?.word ?? item.topics[0]) + '</div>';
}
const meta = (i) => '<div class="meta">' + esc(i.source) + ' · ' + esc(i.topics.join(", ")) + '</div>';
const link = (i) => "stories/" + encodeURIComponent(i.id) + ".html";
function card(i, cls = "", coverCls = "") {
  return '<a class="card ' + cls + '" href="' + link(i) + '">' + cover(i, coverCls) + '<div class="in">' + meta(i) + '<h2>' + esc(i.title) + '</h2><p>' + esc(i.summary) + '</p></div></a>';
}
const RENDER = {
  magazine(items) {
    const [top, a, b, ...rest] = items;
    return '<div class="magazine">' + (top ? card(top, "top") : "") + [a, b].filter(Boolean).map((i) => card(i, "side")).join("") +
      '<div class="rest">' + rest.map((i) => card(i)).join("") + '</div></div>';
  },
  grid: (items) => '<div class="grid">' + items.map((i) => card(i)).join("") + '</div>',
  masonry: (items) => '<div class="masonry">' + items.map((i) => card(i, "", "h" + (hash(i.id) % 3))).join("") + '</div>',
  list: (items) => '<div class="list">' + items.map((i) => card(i)).join("") + '</div>',
  stream: (items) => '<div class="stream">' + items.map((i) => card(i)).join("") + '</div>',
  headlines(items) {
    const groups = {};
    for (const i of items) (groups[i.topics[0]] ??= []).push(i);
    return '<div class="headlines">' + Object.entries(groups).map(([t, list]) =>
      '<section><h3>' + esc(t) + '</h3>' + list.map((i) => '<a href="' + link(i) + '">' + esc(i.title) + '<span>' + esc(i.source) + '</span></a>').join("") + '</section>').join("") + '</div>';
  }
};
let items = [];
const state = { layout: new URLSearchParams(location.search).get("layout") || "magazine", phone: false };
function show() {
  document.querySelectorAll("[data-layout]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.layout === state.layout)));
  document.querySelector("[data-phone]").setAttribute("aria-pressed", String(state.phone));
  const frame = document.getElementById("frame");
  frame.className = "frame" + (state.phone ? " phone" : "");
  frame.innerHTML = items.length ? RENDER[state.layout](items) : "<p>No stories yet.</p>";
  document.getElementById("about").textContent = LAYOUTS.find((l) => l[0] === state.layout)[2] + " · " + items.length + " stories";
  history.replaceState(null, "", "?layout=" + state.layout);
}
document.addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  if (b.dataset.layout) state.layout = b.dataset.layout;
  if (b.hasAttribute("data-phone")) state.phone = !state.phone;
  show();
});
fetch("feed.json", { cache: "no-store" }).then((r) => r.json()).then((feed) => {
  items = [...feed.items].sort((a, b) => (b.pick - a.pick) || Date.parse(b.publishedAt) - Date.parse(a.publishedAt));
  show();
}).catch(() => { document.getElementById("frame").textContent = "Couldn't load feed.json."; });
`

export function renderLab() {
  const buttons = LAYOUTS.map(
    ([id, name]) => `<button type="button" data-layout="${id}">${name}</button>`
  ).join("")
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex">
<title>Layout lab</title>
<style>${CSS}</style>
</head>
<body>
<div class="bar"><h1>Layout lab</h1>${buttons}<span class="sep"></span><button type="button" data-phone>Phone width</button></div>
<p class="note" id="about"></p>
<main id="frame" class="frame"><p>Loading the feed…</p></main>
<script>${SCRIPT.replace("__LAYOUTS__", JSON.stringify(LAYOUTS))}</script>
</body>
</html>
`
}
