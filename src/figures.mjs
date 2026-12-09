/**
 * @file figures.mjs
 * @description Diagrams and charts from research papers, when the licence allows.
 *
 * A paper's own figure (its method diagram, its main result) often explains it
 * better than any words. We show one only when the paper's licence allows reuse
 * with credit: CC BY, CC BY-SA or CC0. arXiv's default licence (and anything
 * marked NC or ND) does not, so those papers get none.
 *
 * Flow: the licence comes from the feed (arXiv's RSS gives it in dc:rights);
 * the figures and captions come from arXiv's HTML version of the paper; the
 * story writer sees the captions, picks at most two that help the story and
 * writes a plain caption for each; the pictures are then saved on the site
 * like photos, with a credit line.
 */

/** Licences that allow reuse with credit, and their short names */
const REUSABLE = [
  [/creativecommons\.org\/licenses\/by\/(\d\.\d)/i, "CC BY"],
  [/creativecommons\.org\/licenses\/by-sa\/(\d\.\d)/i, "CC BY-SA"],
  [/creativecommons\.org\/publicdomain\/zero\/(\d\.\d)/i, "CC0"]
]

/** "CC BY 4.0" for a licence that allows reuse; "" for any other */
export function reusableLicence(url) {
  for (const [pattern, name] of REUSABLE) {
    const match = pattern.exec(String(url ?? ""))
    if (match) return `${name} ${match[1]}`
  }
  return ""
}

/** The arXiv id in an abs, pdf or html address ("2612.11961"), or "" */
export function arxivId(url) {
  const match = /arxiv\.org\/(?:abs|pdf|html)\/(\d{4}\.\d{4,5})/i.exec(
    String(url ?? "")
  )
  return match ? match[1] : ""
}

const text = (html) =>
  String(html)
    .replace(/<annotation[\s\S]*?<\/annotation>/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#?\w+;/g, " ")
    .replace(/\s+/g, " ")
    .trim()

/**
 * The single-picture figures in arXiv's HTML version of a paper, in order:
 * [{number, src, caption}]. Figures made of several pictures are left out:
 * one panel of them rarely stands on its own.
 */
export function figuresIn(html, pageUrl) {
  const found = []
  const figure =
    /<figure[^>]*class="ltx_figure(?!_panel)[^"]*"[^>]*>([\s\S]*?)<\/figure>/g
  for (const [, inner] of String(html).matchAll(figure)) {
    const images = [...inner.matchAll(/<img[^>]*\ssrc="([^"]+)"/g)].map(
      (m) => m[1]
    )
    const caption = text(
      /<figcaption[^>]*>([\s\S]*?)<\/figcaption>/.exec(inner)?.[1] ?? ""
    )
    const number = Number(/^Figure\s+(\d+)/i.exec(caption)?.[1])
    if (
      images.length !== 1 ||
      !number ||
      !/\.(png|jpe?g|webp)$/i.test(images[0])
    )
      continue
    found.push({
      number,
      src: new URL(images[0], pageUrl).href,
      caption: caption.replace(/^Figure\s+\d+\s*[:.]?\s*/i, "")
    })
  }
  return found
}

/** At most this many captions go to the writer */
const MAX_CANDIDATES = 8

/** The figures worth offering the writer: captioned, and the first few */
export function candidateFigures(figures) {
  return figures
    .filter((f) => f.caption.split(" ").length >= 4)
    .slice(0, MAX_CANDIDATES)
}

/** "Figure 2 from Smith et al., arXiv:2612.11961, CC BY 4.0" */
export function figureCredit({ number, authors = [], id, licence }) {
  const who =
    authors.length > 2
      ? `${authors[0]} et al.`
      : authors.join(" and ") || "the authors"
  return `Figure ${number} from ${who}, arXiv:${id}, ${licence}`
}

/**
 * The figures of a paper the story can show: [] unless the licence allows it.
 * `rights` is the paper's licence address (arXiv RSS dc:rights).
 */
export async function paperFigures({ url, rights, fetchImpl = fetch }) {
  const id = arxivId(url)
  const licence = reusableLicence(rights)
  if (!id || !licence) return { id, licence, figures: [] }
  const page = `https://arxiv.org/html/${id}`
  const res = await fetchImpl(page, {
    headers: { "user-agent": "NewTabFeedBot/1.0" },
    signal: AbortSignal.timeout(30_000)
  })
  if (!res.ok) return { id, licence, figures: [] }
  return {
    id,
    licence,
    figures: candidateFigures(figuresIn(await res.text(), page))
  }
}

/**
 * The writer's picks joined to the paper's figures: [{number, src, caption,
 * after, credit}]. Unknown numbers and repeats are dropped; at most two.
 */
export function chosenFigures(picks, paper, authors = []) {
  if (!Array.isArray(picks)) return []
  const byNumber = new Map(paper.figures.map((f) => [f.number, f]))
  const seen = new Set()
  return picks
    .filter(
      (p) =>
        byNumber.has(p?.number) &&
        !seen.has(p.number) &&
        seen.add(p.number) &&
        typeof p.caption === "string" &&
        p.caption.trim()
    )
    .slice(0, 2)
    .map((p) => ({
      number: p.number,
      src: byNumber.get(p.number).src,
      caption: p.caption.trim().slice(0, 240),
      after: Number.isInteger(p.after) ? p.after : 0,
      credit: figureCredit({
        number: p.number,
        authors,
        id: paper.id,
        licence: paper.licence
      })
    }))
}
