---
title: How your browser decides what to download again
summary: Caching is why sites feel faster the second time. What Cache-Control actually tells the browser.
topics: [web]
tags: ["field:web performance", "audience:developers", "tone:neutral", "timeliness:evergreen", "depth:standard", "visual:server rack", "style:industrial"]
source: New Tab Notes
author: New Tab
publishedAt: 2026-11-28
license: Own writing (sample)
kind: analysis
cover: {"motif": "windows"}
---

The second visit to a site is usually faster, because your browser kept copies of files it already downloaded. The question is how long it may trust those copies.

## The server decides

With every file, a server can send a `Cache-Control` header:

- `max-age=300` — "this copy is good for 5 minutes"
- `no-cache` — "ask me before reusing it"
- `no-store` — "don't keep it at all"

## Checking without downloading

When a copy is old, the browser can ask "has this changed?" using a tag it saved (an _ETag_). If nothing changed, the server answers with a tiny "304 Not Modified" instead of the whole file.

That's how a news feed can stay fresh without downloading everything on every visit.
