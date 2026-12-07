# The feed

Everything in this folder becomes the feed every New Tab user sees. You curate it here; a GitHub Action publishes it.

```
feed/
  topics.json          the topics users can follow
  articles/*.md        one file per article (frontmatter + text)
  house/*.md           "From New Tab" cards (promote the companion app)
```

## Add an article

Create `feed/articles/2026-12-03-my-article.md` (the date prefix is only for sorting; the id becomes `my-article`):

```markdown
---
title: A plain guide to embeddings # required, ≤ 120 characters
summary: One or two sentences for the card. # required, ≤ 280 characters
topics: [ai] # required, ids from topics.json
source: Model Notes # required: who wrote / where it's from
author: Jane Doe # optional
sourceUrl: https://example.com/original # optional: where it first appeared
publishedAt: 2026-12-03 # required; a future date = scheduled
expires: 2027-01-31 # optional: drops out after this date
image: https://example.com/picture.webp # optional, publisher image (https)
imageAlt: A map of dots grouped by colour # required when there's an image
pick: true # optional: "Pick" label + small boost
draft: true # optional: not published
license: Own writing # required — see below
---

The article text in Markdown: paragraphs, ## headings, lists, **bold**, _italic_,
`code`, > quotes and [links](https://…). Raw HTML is not shown.
```

Reading time is worked out from the text. The **first paragraph** is shown larger as the lead in the summary view, so make it the hook: what happened and why anyone should care, in two or three sentences. Then two or three short paragraphs with the detail.

### Story fields (all optional)

```markdown
kind: news # news, analysis, paper, launch, release, video, opinion: sets the label and the card shape
cover: {"motif": "orbits", "word": "Moon"} # the drawn cover (most stories have no photo)
imageCredit: NASA, public domain # required when there's an image
imageFocus: [50, 30] # where the photo's subject is, % across and down
duration: "4:12" # videos
quote: "A line from the piece" # shown large on the card
alsoCoveredBy: [Outlet A, Outlet B]
lean: {"left": 4, "centre": 6, "right": 3} # political stories: outlets by leaning
whyItMatters: One or two sentences in a box under the text.
keyFacts: [Fact one, Fact two]
chart: {"title": "Scattering", "bars": [{"label": "Red", "value": 1, "display": "1×"}, {"label": "Blue", "value": 5.9}]}
links: [{"label": "Paper (PDF)", "url": "https://…"}]
facts: [{"label": "Release", "value": "Friday"}]
```

Values that start with `{` or `[` followed by `"` are read as JSON. **Cover motifs:** orbits, matrix, pages, arc, contours, dusk, flow, hemicycle, bars, discs, windows, circuit, network, keys, grooves, with an optional `palette` of three colours (`["#0c1424", "#1b2a4a", "#93c5fd"]`) and a short `word` (≤ 24 characters). Without `cover`, the motif is picked from the topic, so every story gets a picture with no download.

### The licence line (required)

The summary view shows the **full text** inside New Tab. Only publish text you have the right to show:

- your own writing → `license: Own writing`
- openly licensed work → its licence, e.g. `license: CC BY 4.0`, with `author` and `sourceUrl` filled in so the credit shows
- written permission from the author → `license: Used with permission of <name>`

Don't copy articles from other sites. For someone else's article, write your own short take and link to the original with `sourceUrl`.

**Images** are loaded from the publisher's site (no referrer is sent). Use images you're allowed to show, and always add `imageAlt`.

## House cards

`feed/house/second-brain.md`:

```markdown
---
title: Meet your second brain
summary: A companion app that remembers what you read.
cta: Learn more
url: https://example.com/second-brain
until: 2027-03-01 # optional end date
---
```

At most one shows per feed, never in the first four cards, always labelled "From New Tab". Free users can dismiss a card (hidden 30 days) but can't switch them off; Premium can.

## Check and publish

```bash
pnpm feed:build      # checks every file and builds build/feed (nothing uploaded)
```

Pull requests that touch `feed/` run the same check. Merging to `main` publishes automatically (also once a day, so scheduled articles go live and expired ones drop out). New articles reach users within about 30 minutes (the extension refreshes at most every 30 minutes; `feed.json` is cached for 5).

One-time setup (repository → Settings → Secrets and variables → Actions):

- `SUPABASE_URL` — `https://<project-ref>.supabase.co`
- `SUPABASE_SERVICE_ROLE_KEY` — Supabase → Project settings → API keys → service role (secret: never put it in the extension or the repo)

Then set `PLASMO_PUBLIC_FEED_URL=https://<project-ref>.supabase.co/storage/v1/object/public/feed` in `.env.production` when building the extension.

To publish by hand: `SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… pnpm feed:publish`.
