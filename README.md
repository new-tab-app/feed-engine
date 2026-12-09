# Feed engine

The news feed behind the New Tab browser extension. Every hour it does the following:

1. Checks the news sources that are due.
2. Skips what isn't news and merges the same story reported by several sites.
3. Ranks the rest, and has an AI model write a short summary of the best few: Gemini's free tier by default, or Claude.
4. Publishes the feed and a small news site to GitHub Pages.

```
src/sources.json ─► fetch (http.mjs) ─► parse (parse.mjs) ─► filter + rank (filter.mjs)
     ─► page text (parse.mjs) ─► Gemini / Claude (gemini.mjs, api.mjs, summarise.mjs) ─► checks
     ─► state (store.mjs) ─► feed + site (publish.mjs, site.mjs) ─► gh-pages
                         └─► social drafts (social.mjs)
```

## Branches

| Branch     | Holds                                                                                                                                                                                       |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `main`     | The engine, its tests, the source list, the hand-written stories (`feed/`), the legal pages (`legal/`) and the workflows                                                                    |
| `gh-pages` | What the hourly run writes, served by Pages: `feed.json` and `articles/` (read by the extension), `index.html`, `stories/`, `rss.xml`, and `state/` (the engine's memory and social drafts) |

## Setup on GitHub

1. **Settings → General:** the repository must be **public**. Free Actions minutes and Pages both need it.
2. **Settings → Pages:** deploy from branch **`gh-pages`**, folder `/ (root)`.
3. **Free summaries:** make a Gemini API key at [aistudio.google.com/apikey](https://aistudio.google.com/apikey) (a Google account, no card). Add it under **Settings → Secrets and variables → Actions → Secrets** as `GEMINI_API_KEY`.
4. Optional: **Variables → `FEED_GEMINI_MODEL`** picks the Gemini model. The default is `gemini-flash-lite-latest`, which has the most generous free limits.
5. **Actions → Feed → Run workflow** to try it now. After that it runs every hour, at :17 past.

Without any key, runs publish the sites' own descriptions, marked as excerpts. To use Claude instead (paid), add `ANTHROPIC_API_KEY` and leave `GEMINI_API_KEY` out; `FEED_MODEL` picks the Claude model (default `claude-haiku-5-5`).

The extension reads `https://<owner>.github.io/<repo>/feed.json`. Set `PLASMO_PUBLIC_FEED_URL` in the extension's build to that address, without `feed.json`. The site address and the "ask to be left out" link are worked out from the repository's owner and name.

**Cost.** Actions and Pages are free for a public repository. With a Gemini key, summaries are free too:

- The free tier allows about 15 requests a minute and a few hundred a day. Check the current limits for your key in AI Studio. The engine makes at most 15 a run and 120 a day (`maxWritesPerRun`, `maxWritesPerDay`), spaced 4.5 seconds apart.
- If the day's quota runs out, the rest of that run is published as excerpts, and summaries resume the next day.
- On the free tier Google may use what it's sent to improve its products. That's only the public articles and our prompt, never anything about the extension's users.

With the Claude API instead (at most 120 summaries a day, roughly 4,000 tokens in and 600 out each), `claude-haiku-5-5` costs about $0.10 a day (around $3 a month), and `claude-opus-5-5` about $3 a day.

**Security.** The API keys are repository secrets: never print it in a workflow step. Workflows started by pull requests from forks don't receive secrets, and the CI workflow uses none.

## Settings (`config/cloud.json`)

| Setting                              | Default                      | What it does                                                                                                                                                                                                                                               |
| ------------------------------------ | ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `summariser`                         | `"auto"`                     | `"auto"`: Gemini if `GEMINI_API_KEY` is set, else the Claude API if `ANTHROPIC_API_KEY` is set, else excerpts. `"gemini"`, `"api"`: only that one. `"claude"`: the Claude CLI (running at home). `"none"`: the sites' own descriptions, marked as excerpts |
| `geminiModel`                        | `"gemini-flash-lite-latest"` | Overridden by the `FEED_GEMINI_MODEL` variable                                                                                                                                                                                                             |
| `model`                              | `"claude-haiku-5-5"`         | The Claude model. Overridden by the `FEED_MODEL` variable                                                                                                                                                                                                  |
| `maxWritesPerRun`, `maxWritesPerDay` | `15`, `120`                  | Summaries per run and per day                                                                                                                                                                                                                              |
| `perSource`                          | `3`                          | At most this many picks from one site per run                                                                                                                                                                                                              |
| `retagPerRun`, `gradePerRun`         | `10`, `15`                   | Older stories tagged and graded per run                                                                                                                                                                                                                    |
| `longReadsPerRun`, `longReadsPerDay` | `2`, `12`                    | Long reads per run and per day (see below)                                                                                                                                                                                                                 |
| `longReadModel`                      | `"gemini-flash-latest"`      | Gemini model for long reads; stronger and slower than the everyday one                                                                                                                                                                                     |
| `feedRepoDir`                        | `"site"`                     | Where the gh-pages checkout is                                                                                                                                                                                                                             |
| `push`                               | `true`                       | `false` commits but doesn't push                                                                                                                                                                                                                           |
| `socialTopDaily`, `socialTopWeekly`  | `5`, `10`                    | Size of the social drafts                                                                                                                                                                                                                                  |

## What it fetches, skips and keeps

- **Sources:** `src/sources.json` lists 81 story feeds, each with a tier (A–C), a schedule (hourly, daily or weekly) and topics. Hacker News is used only as a signal: stories it ranks highly score higher. 21 broad news feeds (BBC, The Guardian, NPR, CNBC, Engadget and others, `"role": "coverage"`) are read hourly but never become stories: they are second sources for long reads.
- **Politeness:** it identifies itself as `NewTabFeedBot`, follows robots.txt, and waits 2 seconds between requests to the same site. It uses ETag and Last-Modified, caps pages at 2 MB, and backs off from failing sites. robots.txt rules are read with `*` and `$` wildcards (RFC 9309). Each source's last error is kept in `state.json` (`sources.<id>.lastError`). Sites that refuse the engine outright are replaced rather than worked around: Pitchfork, GamesIndustry.biz and Eurogamer answer 403 to it, so Stereogum, Kotaku and PC Gamer take their place.
- **Skipped:** deals, sponsored posts, job ads, webinars, podcasts, round-ups, press releases, anything older than 3 days, and paywalled pages with too little text.
- **One story per event**, checked three times:
  1. Within a run, the same story from several sites (similar titles within 48 hours) is merged. The best source keeps it, and the others are listed as "also covered by".
  2. Before a summary is written, each pick is compared with the stories already in the feed, and skipped if the feed already covers it.
  3. After the summary, and again before every publish, stories are compared by headline, summary opening and named organisation. Rare words (names, products, places) count far more than common ones (`likeness` in `src/filter.mjs`). Two stories within 72 hours count as the same event at a weighted likeness of 0.5, or 0.35 when most of the shorter story's rare words recur. The better one stays: a higher grade, a real summary, a stronger source, then the newer.
- **Quality bar** (`src/quality.mjs`): the model grades every story from 1 to 5 for a general but curious reader. News needs 3, and research papers need 4. Gossip, rumours, routine price changes and small app updates get 2 and aren't published. The story body must be at least 100 words. Stories published before grading are graded 15 a run (`gradePerRun`), and weak ones are removed. Excerpts (when the summary quota runs out) are kept back until they have a real summary, unless there's no summariser at all.
- **Ranked:** by source tier, freshness, coverage, Hacker News points and substance.
- **Summaries:**
  - The article text is untrusted, so the model gets no tools, and the text is fenced off in the prompt.
  - The reply must be JSON of the right shape with known topics.
  - **Every number in it must appear in the article**, or the story is dropped.
- **Pictures:** only NASA's, credited, and only when they come with a description. Everything else gets a cover the extension draws.
- **Kept:** 7 days of stories, and 4 days of every report's title, address and opening line (`state.reports`, for long reads). Article text is never stored.

## Long reads

The strongest stories of the day are rewritten from several sources (`src/longread.mjs`, `src/story.mjs`), 2 a run and 12 a day:

- **Which stories:** the best by score and grade from the last 36 hours that have a real summary.
- **Sources:** the original, plus up to 3 other reports of the same event, found in this order: twins merged earlier (`coverage`), matches in the 4-day report index and the feed's other stories (by the same likeness as the twin check), and, if still short, one GDELT search. Pages are read through the same polite fetcher. Bing's and Google News's feeds are not used: Bing's terms allow only personal, non-commercial use, and Google News's robots.txt blocks them. A short Wikipedia summary of the story's organisation is added as background.
- **Enough to write:** two readable sources, or one if it is over 1,100 words (the story then stays well under half its length), or a research paper. Otherwise the short summary stays, and the story is tried again later (twice at most).
- **Checks:** 550–800 words in 4–5 sections, every section at least 60 words. Every number and every quote must appear in a source. A second call fact-checks the claims, and a third rewrites only the flagged ones.
- **Research papers:** the full text comes from arXiv's HTML version. Figures are offered only when the paper is under CC BY, CC BY-SA or CC0 (from the feed's `dc:rights`; about half of arXiv's AI papers). The writer picks at most two and explains each in plain words; they are saved on the site with a credit line.
- **Published:** the long read replaces the short summary and keeps the story's id. The article gets `sections`, `stat`, `timeline`, `pullQuote` (`{text, who}`), `remember`, `sources` and `figures`.

## Tags

Every summary comes with up to 10 tags, one per facet (`src/tags.mjs`): `field`, `entity`, `region`, `audience`, `tone`, `timeliness`, `depth`, `impact`, `visual` (a concrete thing to picture) and `style` (the look a picture should have). Facets with a fixed list reject anything else, and a bad tag is dropped, never the story.

The feed carries them as `"facet:value"` strings in each item's `tags`, for the extension's ranking and filters. Story pages show the field, organisation, region and audience. Stories without tags (made before tags existed, or whose summary came back without them) get them from a short tags-only prompt on their title and summary: up to `retagPerRun` (10) per run, newest first, three tries each. The summary is kept and no page is fetched again, so this also works for sites that can't be re-read. The new `visual` tag then drives the picture search for stories still without a picture.

## Pictures

Pictures are chosen by the story's tags from the sources in **`src/image-sources.json`**. Edit that file to reorder sources, switch one off (`"enabled": false`) or change what each is good for (`goodFor` topics and styles). Entries the engine has no code for yet (Unsplash, Pixabay, The Met, Smithsonian, Europeana, Library of Congress, ESA) are kept there as a catalogue, with their sites, API docs, licences and keys.

The engine can use:

1. **NASA**'s own picture, on NASA stories.
2. **NASA Image Library** for space, science and climate stories.
3. **Wikimedia Commons**: only landscape files under CC0, public domain, CC BY or CC BY-SA.
4. **Openverse**: Creative Commons images that allow commercial use. Anonymous use is often throttled.
5. **Pexels**, only when the `PEXELS_API_KEY` secret is set.
6. An **AI illustration** from Pollinations, saved into the site as `images/<id>.jpg`, only when the `POLLINATIONS_API_KEY` secret is set (without it, Pollinations adds a watermark). At most `aiImagesPerRun` per run. It's drawn in the story's `style`, from its `visual` or `field` tag, never from the title.

Stories tagged abstract, futuristic, data or playful go to the AI illustration first; the rest try the photo libraries first, searching with the `visual` tag. If nothing fits, the story keeps the drawn cover. Each run also gives up to `imageBackfillPerRun` older stories without a picture another try (3 tries each).

**Relevance.** A library photo is used only if at least half the words of the `visual` tag appear in its title, description or tags, and it isn't a cartoon, logo, icon, map, chart, screenshot, poster or a picture about Wikipedia itself.

**Saved copies.** Library photos are downloaded (up to 1.5 MB) and served from the feed site as `images/<id>.<ext>?v=<hash>`, with the credit line naming the author and licence. Browsers block or throttle pictures linked straight from Wikimedia, so the extension never loads them from there. Photos linked before this change are checked each run (20 at a time): those that fit are saved on the site, and those that don't are dropped so the story looks again.

Saved pictures add to the size of the `gh-pages` history over time. Pictures of stories that have left the feed are deleted from the site, but stay in git history.

## Layout lab

Every run also publishes `lab.html`, which shows the live feed in six layouts (magazine, grid, staggered, list, stream, headlines), with a phone-width toggle. It's for choosing which layouts go into the extension. Search engines are asked not to index it.

## Privacy policy and terms

`legal/privacy.md` and `legal/terms.md` are the New Tab extension's privacy policy and terms of use. Every run publishes them as `privacy.html` and `terms.html`, which the extension and its Chrome Web Store listing link to. Edit them here, and change the "Last updated" line when you do.

## Social drafts

On gh-pages, `state/social/<date>-daily-top-5.md` is written once a day, once there are enough stories. `…-weekly-top-10.md` is written once a week. Each holds an opening post listing the stories, then one post per story sized for X, Bluesky and LinkedIn, each linking to its page on the site. Read them before posting.

## Developing

```bash
npm install
```

```bash
npm test
```

```bash
npm run dry-run
```

`--dry-run` fetches and ranks, prints the picks and changes nothing. Other flags: `--no-summarise`, `--no-publish`, `--limit N`, and `--sources a,b`, which checks only those sources whatever their schedule. `npm run build:hand-written` checks the stories in `feed/`. Their format is in `feed/README.md`.

The feed format must stay what the extension expects. The extension checks every file again (`feed-validate.ts` in the New Tab repository), so a broken feed can't break it. But fields it doesn't know about are dropped, so add new fields there first.

## Running at home instead (Windows)

With the [Claude CLI](https://code.claude.com) signed in, the engine can run on your own computer. Settings and state then live in `%LOCALAPPDATA%\NewTabFeed`.

1. Run `npm install`, then `npm run dry-run`. The dry run creates `config.json` there.
2. In that file, set `"summariser": "claude"` and point `feedRepoDir` at a clone of the gh-pages branch. Use forward slashes in the path.
3. Install the hourly task, which also runs at sign-in and catches up after sleep:
   ```bash
   powershell -ExecutionPolicy Bypass -File windows\install-task.ps1
   ```
   `windows\uninstall-task.ps1` removes it.

Don't run both the home task and the cloud workflow, or they'll publish over each other.
