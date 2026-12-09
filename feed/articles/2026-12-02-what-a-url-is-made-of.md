---
title: What a web address is made of
summary: Scheme, host, path, query, fragment — reading a URL tells you where you're going before you click.
topics: [web]
tags: ["field:web basics", "audience:students", "tone:neutral", "timeliness:evergreen", "depth:quick", "visual:street signpost", "style:urban"]
source: New Tab Notes
author: New Tab
publishedAt: 2026-12-02
license: Own writing (sample)
kind: analysis
cover: {"motif": "circuit", "word": "URL"}
---

Take `https://shop.example.com/shoes?size=42#reviews`. Each part has a job:

- **`https://`** — the scheme: how to talk to the server (securely, here).
- **`shop.example.com`** — the host: which server. The part that matters most for trust is the end: `example.com`.
- **`/shoes`** — the path: which page on that server.
- **`?size=42`** — the query: extra details for the page.
- **`#reviews`** — the fragment: where to scroll; it never leaves your browser.

## A safety habit

Read the host from right to left. `example.com.login-check.net` belongs to `login-check.net`, not to `example.com`.
