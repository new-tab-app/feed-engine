/**
 * @file parse.mjs
 * @description Reading feeds and article pages without extra libraries.
 *
 * - parseFeed: RSS 2.0, RSS 1.0 (RDF) and Atom → plain entries
 * - extractArticle: an article page → its title, date, author, image and main text
 *
 * Both are tolerant: a malformed feed or page gives fewer fields, never an error.
 */

const NAMED = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ndash: "–",
  mdash: "—",
  hellip: "…",
  lsquo: "‘",
  rsquo: "’",
  ldquo: "“",
  rdquo: "”",
  copy: "©",
  reg: "®",
  trade: "™",
  eacute: "é",
  middot: "·"
}

export function decodeEntities(text) {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code) => {
    if (code[0] === "#") {
      const n =
        code[1].toLowerCase() === "x"
          ? parseInt(code.slice(2), 16)
          : parseInt(code.slice(1), 10)
      return Number.isFinite(n) && n > 0 && n < 0x110000
        ? String.fromCodePoint(n)
        : ""
    }
    return NAMED[code.toLowerCase()] ?? whole
  })
}

/** Text of HTML: tags dropped, entities decoded, white space squeezed */
export function htmlToText(html) {
  return decodeEntities(
    String(html ?? "")
      .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
      .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
      .replace(/<br\s*\/?>|<\/p>/gi, " ")
      .replace(/<[^>]+>/g, " ")
  )
    .replace(/\s+/g, " ")
    .trim()
}

function unwrap(value) {
  return value.replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/, "$1").trim()
}

/** First matching tag's inner content, or "" */
function tag(xml, names) {
  for (const name of names) {
    const escaped = name.replace(":", "\\:")
    const m = new RegExp(
      `<${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)</${escaped}>`,
      "i"
    ).exec(xml)
    if (m) {
      return unwrap(m[1])
    }
  }
  return ""
}

function allTags(xml, name) {
  const re = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "gi")
  return [...xml.matchAll(re)].map((m) => htmlToText(unwrap(m[1])))
}

function attr(xml, tagName, attrName, where = "") {
  const re = new RegExp(`<${tagName}\\b([^>]*${where}[^>]*)\\/?>`, "i")
  const m = re.exec(xml)
  if (!m) {
    return ""
  }
  const a = new RegExp(`${attrName}\\s*=\\s*["']([^"']*)["']`, "i").exec(m[1])
  return a ? decodeEntities(a[1]) : ""
}

function entryLink(block) {
  const rss = htmlToText(tag(block, ["link"]))
  if (/^https?:\/\//.test(rss)) {
    return rss
  }
  return (
    attr(block, "link", "href", `rel=["']alternate["']`) ||
    attr(block, "link", "href") ||
    htmlToText(tag(block, ["guid"]))
  )
}

function toIso(text) {
  const t = Date.parse(htmlToText(text))
  return Number.isNaN(t) ? "" : new Date(t).toISOString()
}

/** Entries of an RSS or Atom feed, newest first as the feed lists them */
export function parseFeed(xml) {
  const text = String(xml ?? "")
  const blocks = [
    ...text.matchAll(/<(item|entry)(?:\s[^>]*)?>([\s\S]*?)<\/\1>/gi)
  ].map((m) => m[2])
  return blocks
    .map((block) => ({
      title: htmlToText(tag(block, ["title"])),
      url: entryLink(block).trim(),
      publishedAt: toIso(
        tag(block, ["pubDate", "published", "dc:date", "updated"])
      ),
      // feeds often escape their HTML, so it shows up again once decoded
      description: htmlToText(
        htmlToText(
          tag(block, ["description", "summary", "content:encoded", "content"])
        )
      ).slice(0, 2000),
      author: htmlToText(tag(block, ["dc:creator", "author"]))
        .replace(/\s*\S+@\S+\s*/g, " ")
        .trim(),
      categories: allTags(block, "category"),
      // the licence, where the feed gives one (arXiv: a Creative Commons address)
      rights: htmlToText(tag(block, ["dc:rights"]))
    }))
    .filter((e) => e.title && /^https?:\/\//.test(e.url))
}

function meta(html, key) {
  // attribute values may hold the other kind of quote (an abstract's "model's")
  const re = new RegExp(
    `<meta(?:\\s+[\\w:-]+=(?:"[^"]*"|'[^']*'))*?\\s+(?:property|name)=["']${key}["'](?:\\s+[\\w:-]+=(?:"[^"]*"|'[^']*'))*\\s*/?>`,
    "i"
  )
  const m = re.exec(html)
  if (!m) {
    return ""
  }
  const c = /\scontent=(?:"([^"]*)"|'([^']*)')/i.exec(m[0])
  return c ? decodeEntities(c[1] ?? c[2]).trim() : ""
}

/** The Article / NewsArticle object from the page's JSON-LD, if any */
function jsonLd(html) {
  const scripts = [
    ...html.matchAll(
      /<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi
    )
  ]
  for (const [, body] of scripts) {
    try {
      const data = JSON.parse(body.trim())
      const list = [data, ...(data["@graph"] ?? [])].flat()
      const article = list.find((d) =>
        /Article|BlogPosting|Report/.test(String(d?.["@type"] ?? ""))
      )
      if (article) {
        return article
      }
    } catch {
      // broken JSON-LD: ignore it
    }
  }
  return null
}

function mainHtml(html) {
  const cleaned = html.replace(
    /<(script|style|noscript|nav|header|footer|aside|form|figure|svg)\b[\s\S]*?<\/\1>/gi,
    " "
  )
  return (
    /<article\b[\s\S]*?<\/article>/i.exec(cleaned)?.[0] ??
    /<main\b[\s\S]*?<\/main>/i.exec(cleaned)?.[0] ??
    cleaned
  )
}

/** Paragraphs long enough to be prose, joined with blank lines */
function paragraphs(html) {
  return [...mainHtml(html).matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)]
    .map((m) => htmlToText(m[1]))
    .filter((p) => p.length >= 60)
    .join("\n\n")
}

function authorName(author) {
  const first = Array.isArray(author) ? author[0] : author
  return typeof first === "string" ? first : first?.name ?? ""
}

/** What we need from an article page: never stored beyond the 7-day window */
export function extractArticle(html) {
  const page = String(html ?? "")
  const ld = jsonLd(page)
  const ldBody = typeof ld?.articleBody === "string" ? ld.articleBody : ""
  // research pages (arXiv, bioRxiv, journals) put the abstract in a citation tag;
  // their visible paragraphs are mostly site boilerplate
  const abstract = meta(page, "citation_abstract")
  const text =
    ldBody.length > 400
      ? ldBody
      : abstract.split(/\s+/).length >= 60
        ? abstract
        : paragraphs(page)
  return {
    title: meta(page, "og:title") || htmlToText(tag(page, ["title"])),
    description: meta(page, "og:description") || meta(page, "description"),
    publishedAt: toIso(
      ld?.datePublished ?? meta(page, "article:published_time") ?? ""
    ),
    author: authorName(ld?.author) || meta(page, "author"),
    image: meta(page, "og:image"),
    imageAlt: meta(page, "og:image:alt"),
    canonical: attr(page, "link", "href", `rel=["']canonical["']`),
    paywall: /isAccessibleForFree["']?\s*:\s*["']?false/i.test(page),
    text: limitWords(text, 2500)
  }
}

/** At most `max` words, keeping paragraph breaks */
export function limitWords(text, max) {
  const out = []
  let count = 0
  for (const para of String(text).split(/\n\s*\n/)) {
    const words = para.trim().split(/\s+/).filter(Boolean)
    if (!words.length) {
      continue
    }
    if (count + words.length > max) {
      out.push(words.slice(0, max - count).join(" "))
      break
    }
    out.push(words.join(" "))
    count += words.length
  }
  return out.filter(Boolean).join("\n\n")
}
