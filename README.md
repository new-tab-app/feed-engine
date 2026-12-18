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

| Setting                              | Default                          | What it does                                                                                                                                                                                                                                               |
| ------------------------------------ | -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `summariser`                         | `"auto"`                         | `"auto"`: Gemini if `GEMINI_API_KEY` is set, else the Claude API if `ANTHROPIC_API_KEY` is set, else excerpts. `"gemini"`, `"api"`: only that one. `"claude"`: the Claude CLI (running at home). `"none"`: the sites' own descriptions, marked as excerpts |
| `geminiModel`                        | `"gemini-flash-lite-latest"`     | Overridden by the `FEED_GEMINI_MODEL` variable                                                                                                                                                                                                             |
| `model`                              | `"claude-haiku-5-5"`             | The Claude model. Overridden by the `FEED_MODEL` variable                                                                                                                                                                                                  |
| `maxWritesPerRun`, `maxWritesPerDay` | `15`, `120`                      | Summaries per run and per day                                                                                                                                                                                                                              |
| `perSource`                          | `3`                              | At most this many picks from one site per run                                                                                                                                                                                                              |
| `perSourcePerDay`                    | `4`                              | At most this many stories a day from one site, so no outlet takes over the feed                                                                                                                                                                            |
| `creativePerChannelPerDay`           | `4`                              | At most this many stories a day in each of Art, Movies & TV, Music and Games (stories that also fit another channel aren't counted)                                                                                                                        |
| `retagPerRun`, `gradePerRun`         | `10`, `15`                       | Older stories tagged and graded per run                                                                                                                                                                                                                    |
| `retitlePerRun`                      | `20`                             | Short headlines written per run, in one prompt                                                                                                                                                                                                             |
| `gistPerRun`                         | `8`                              | Card gists written per run for stories without one, in one prompt                                                                                                                                                                                          |
| `longReadsPerRun`, `longReadsPerDay` | `2`, `12`                        | Long reads per run and per day (see below)                                                                                                                                                                                                                 |
| `longReadModel`                      | `"gemini-flash-latest"`          | Gemini model for long reads; stronger and slower than the everyday one                                                                                                                                                                                     |
| `feedRepoDir`                        | `"site"`                         | Where the gh-pages checkout is                                                                                                                                                                                                                             |
| `push`                               | `true`                           | `false` commits but doesn't push                                                                                                                                                                                                                           |
| `socialTopDaily`, `socialTopWeekly`  | `5`, `10`                        | Size of the social drafts                                                                                                                                                                                                                                  |
| `requireApproval`                    | `false` (`true` in `cloud.json`) | New stories wait for your approval before they go on the site or into a carousel. See "Approving stories"                                                                                                                                                  |

## What it fetches, skips and keeps

- **Sources:** `src/sources.json` lists 103 story feeds, each with a tier (A–C), a schedule (hourly, daily or weekly) and topics. Hacker News is used only as a signal: stories it ranks highly score higher. 21 broad news feeds (BBC, The Guardian, NPR, CNBC, Engadget and others, `"role": "coverage"`) are read hourly but never become stories: they are second sources for long reads.
- **Politeness:** it identifies itself as `NewTabFeedBot`, follows robots.txt, and waits 2 seconds between requests to the same site. It uses ETag and Last-Modified, caps pages at 2 MB, and backs off from failing sites. robots.txt rules are read with `*` and `$` wildcards (RFC 9309). Each source's last error is kept in `state.json` (`sources.<id>.lastError`). Sites that refuse the engine outright are replaced rather than worked around: Pitchfork, GamesIndustry.biz and Eurogamer answer 403 to it, so Stereogum, Kotaku and PC Gamer take their place.
- **Skipped:** deals, sponsored posts, job ads, webinars, podcasts, round-ups, press releases, anything older than 3 days, and paywalled pages with too little text. From film, music and games sources, headlines that are noise however they're written up are skipped before a summary is spent on them: box office, trailers and first looks, chart numbers, celebrities in hospital, renewals and cancellations, fan polls, nomination lists, release dates and casting (`CREATIVE_NOISE` in `src/filter.mjs`).
- **One story per event**, checked three times:
  1. Within a run, the same story from several sites (similar titles within 48 hours) is merged. The best source keeps it, and the others are listed as "also covered by".
  2. Before a summary is written, each pick is compared with the stories already in the feed, and skipped if the feed already covers it.
  3. After the summary, and again before every publish, stories are compared by headline, summary opening and named organisation. Rare words (names, products, places) count far more than common ones (`likeness` in `src/filter.mjs`). Two stories within 72 hours count as the same event at a weighted likeness of 0.5, or 0.35 when most of the shorter story's rare words recur. The better one stays: a higher grade, a real summary, a stronger source, then the newer.
- **Quality bar** (`src/quality.mjs`): the model grades every story from 1 to 5 for a general but curious reader. News needs 3, and research papers need 4. Stories only about film, TV, music, games or art need 4 too, because most of what's published there is noise: the rubric names it (trailers, box-office or chart numbers, casting, rumours, nomination lists, verdict-only reviews, celebrities' health and relationships) and keeps 4–5 for how a work was made or why it matters, real shifts in the industry, major award results with context, the death of a widely known figure, and significant new work explained. Creative stories graded before this bar (`rubric` below 2) are graded again before they can be removed. Gossip, rumours, routine price changes and small app updates get 2 and aren't published. The story body must be at least 100 words. Stories published before grading are graded 15 a run (`gradePerRun`), and weak ones are removed. Excerpts (when the summary quota runs out) are kept back until they have a real summary, unless there's no summariser at all.
- **Ranked:** by source tier, where the story comes from, freshness, coverage, Hacker News points and substance. Primary sources (engineering blogs, labs, journals, preprints, government: the people who did the work) get 12 points and magazines and newsletters 5, over news outlets reporting on it (`src/origin.mjs`). Each feed item carries `origin` (`primary`, `analysis` or `press`); the extension uses it to keep press re-reports to two in the Daily Five.
- **Daily caps** (`src/daily.mjs`): at most `perSourcePerDay` stories a day from one site, and `creativePerChannelPerDay` in each creative channel.
- **Source report:** `state/source-report.md` on gh-pages ([live](https://new-tab-app.github.io/feed-engine/state/source-report.md)), updated each run: for every source over the last 7 days, the new articles seen, stories written, stories removed below the bar, stories live now and their average grade, with sources that wrote nothing listed separately (candidates to replace).
- **Balanced by channel:** each run takes its picks in turns across the channels in `config/channels.json` (Tech, Science, Space, Environment, Startups, Finance, Art, Movies & TV, Music, Games, India), so one busy channel can't take every slot. A channel takes stories by topic, or by region (India: the story's `region` tag, or its source's `region`).
- **Summaries:**
  - The article text is untrusted, so the model gets no tools, and the text is fenced off in the prompt.
  - The reply must be JSON of the right shape with known topics.
  - **Every number in it must appear in the article**, or the story is dropped.
  - **Explain, don't retell** (`buildPrompt` in `src/summarise.mjs`): readers have usually seen the news as a headline elsewhere, so the body opens with what the story changes or reveals, then what happened, then the context the headline leaves out, and ends on what to watch.
  - **Threads:** up to 3 earlier New Tab stories from the last 14 days that share the story's names and subject (but are not the same event, `relatedStories` in `src/filter.mjs`) go into the prompt, so the summary can connect to them in a sentence. Their numbers count as known.
  - **Two headlines** (`src/headline.mjs`): `title` is the full headline for the story page (plain, max 90 characters), and `shortTitle` is the card headline, at most **10 words** (counted, not characters), saying what the story means rather than what was announced. Both must stay true to the story; a headline with bait phrases ("you won't believe", "shocking"), an exclamation mark, emoji or shouting is replaced by the original (`isBaitTitle`) or dropped. Stories with a long headline and no usable short one get one from a batched prompt per run (`retitlePerRun`, 20), checked for length, bait and invented numbers; after three failed tries the site's own headline is used if it fits. The extension shows `shortTitle` on cards and falls back to `title`.
  - **Card gist** (`src/gist.mjs`): each feed item carries `gist`, the whole story in 3–4 sentences (60–90 words: what happened, why it matters, what comes next), shown on the Daily Five card under the short headline. Gists of the wrong length are dropped; stories without one (older stories, long reads that sent none) get one from our own text in a batched prompt per run (`gistPerRun`, 8), checked for length and invented numbers. The extension falls back to the summary.
  - **Why it matters:** each feed item carries `whyItMatters` (one sentence, max 160 characters). Older stories get it from their article. Long reads write their own line and short headline, and keep the earlier ones when they don't.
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

Pictures are chosen by the story's tags from the sources in **`src/image-sources.json`**. Edit that file to reorder sources, switch one off (`"enabled": false`) or change what each is good for (`goodFor` topics and styles). Entries the engine has no code for yet (Unsplash, The Met, Smithsonian, Europeana, Library of Congress, ESA) are kept there as a catalogue, with their sites, API docs, licences and keys.

The engine can use:

1. **NASA**'s own picture, on NASA stories.
2. **NASA Image Library** for space, science and climate stories.
3. **Wikimedia Commons**: only landscape files under CC0, public domain, CC BY or CC BY-SA.
4. **Openverse**: Creative Commons images that allow commercial use. Anonymous use is often throttled.
5. **Pexels**, only when the `PEXELS_API_KEY` secret is set.
6. **Pixabay** photos, only when the `PIXABAY_API_KEY` secret is set (free key at pixabay.com/api/docs). Downloaded and saved on the site, as Pixabay asks.
7. An **AI illustration**, saved into the site as `images/<id>.jpg`, at most `aiImagesPerRun` per run. It's drawn in the story's `style`, from its `visual` or `field` tag, never from the title. Pollinations draws it when the `POLLINATIONS_API_KEY` secret is set; when Pollinations has no credit left (it answers 402) or has no token, **Cloudflare Workers AI** (FLUX.1 schnell, within Cloudflare's free daily allowance) draws it when the `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` secrets are set. A service out of credit sits out the rest of the run.

Stories tagged abstract, futuristic, data or playful go to the AI illustration first; the rest try the photo libraries first. The libraries are searched with the `visual` tag first, then wider: its main subject ("rocket thruster component in a cleanroom" → "thruster component"), then the story's field. A picture found with a wider search is kept only when Gemini has looked at it (see the quality bar below), so loose matches never get through on rules alone. If nothing fits, the story keeps the drawn cover. Each run also gives up to `imageBackfillPerRun` older stories without a picture another try (3 tries each).

**Relevance.** A library photo is used only if at least half the words of the `visual` tag appear in its title, description or tags, and it isn't a cartoon, logo, icon, map, chart, screenshot, poster or a picture about Wikipedia itself.

**Quality bar** (`src/picture-check.mjs`). Every picture a source offers is checked before a story takes it. A picture is turned down when it has words printed across it (titles, captions, banners, dates), is a graphic, screenshot, logo, chart or document, has large black or empty areas, or doesn't show what the story is about. Gemini (the free tier, the same `GEMINI_API_KEY` as the summaries) looks at the picture itself, up to `pictureLooksPerRun` (20) times a run. When the looks run out or the quota is used up, rules on the picture's address and description decide ("banner", "poster", "advisory", "title card"…) and the picture is looked at in a later run. Pictures already published are looked at too, `pictureRecheckPerRun` (10) a run, newest first. A picture that is turned down goes to the next source, or the story gets the extension's colour cover. Turned-down pictures are remembered (the newest 500, `rejectedPictures` in the state) so no story picks them again. Set `pictureLooksPerRun` to 0 to use the rules only.

**Saved copies.** Library photos are downloaded (up to 1.5 MB) and served from the feed site as `images/<id>.<ext>?v=<hash>`, with the credit line naming the author and licence. Browsers block or throttle pictures linked straight from Wikimedia, so the extension never loads them from there. Photos linked before this change are checked each run (20 at a time): those that fit are saved on the site, and those that don't are dropped so the story looks again.

Saved pictures add to the size of the `gh-pages` history over time. Pictures of stories that have left the feed are deleted from the site, but stay in git history.

## Layout lab

Every run also publishes `lab.html`, which shows the live feed in six layouts (magazine, grid, staggered, list, stream, headlines), with a phone-width toggle. It's for choosing which layouts go into the extension. Search engines are asked not to index it.

## Privacy policy and terms

`legal/privacy.md` and `legal/terms.md` are the New Tab extension's privacy policy and terms of use. Every run publishes them as `privacy.html` and `terms.html`, which the extension and its Chrome Web Store listing link to. Edit them here, and change the "Last updated" line when you do.

## Social drafts

On gh-pages, `state/social/<date>-daily-top-5.md` is written once a day, once there are enough stories. `…-weekly-top-10.md` is written once a week. Each holds an opening post listing the stories, then one post per story sized for X, Bluesky and LinkedIn, each linking to its page on the site. Read them before posting.

## Instagram and Facebook carousels

Twice a day (`.github/workflows/social.yml`, 02:47 and 12:47 UTC) the engine makes a ready-to-post carousel for every channel in `config/channels.json` that has enough new stories. Nothing is posted for you: open **`<site>/social/`**, download the slides in order, copy the caption and post.

- **Which stories:** at least 5 and at most 8 approved stories from the channel's last 2 days that it hasn't used before, best first. At most 2 research papers, placed after the news. No 5, no carousel.
- **Design ("One Word"):** 1080×1350 JPEGs (Instagram's 4:5 portrait), drawn by a headless Chromium. The cover reads "today, in N words." with the list of words. Each story slide is a full photo with one giant italic word, a short line under it and "Story in bio. →"; the closing slide sends people to the link in the bio. Emoji are used in the captions only, never on the slides.
- **Words:** the summariser writes each story's `social.word` (one lowercase, curious word) and `social.line` (at most 60 characters). Both go through the clickbait check, and any number in the line must appear in the article. Older stories without them use their topic and shortened title.
- **Photos:**
  - The summariser names the best-known public figure or famous place in the story (`social.photo`), never a private person, and nothing for films, shows, products and companies.
  - `src/slidephoto.mjs` looks that name up on Wikimedia Commons. It takes only CC0, public-domain, CC BY and CC BY-SA photos, at least 700 px on the long side, with every word of the name in the file's title (or filed under a Commons category that is exactly the name). It skips photos with a watermark: files Commons files under "Images with watermarks", any whose title or description mentions one, and sources that usually add a logo (Bollywood Hungama). Portraits, bigger and newer photos score higher.
  - The photo is downloaded once and drawn into the slide. Each slide carries a credit line ("Photo: author / Wikimedia Commons, licence, cropped"). The carousel's page lists every credit with its licence link; slides that use a CC BY-SA photo are shared under the same licence.
  - Without a Commons photo, the story's own picture is used only when it is an AI illustration, NASA's, public domain or CC0. Otherwise the slide has no photo: the channel's bright colour, with the word as large as the width allows.
  - Photos are never taken from social media or news sites.
- **Captions:** `caption-instagram.txt` opens with the channel's emoji and "today in <channel>, in N words", lists each word with its headline, points to the link in the bio (Instagram doesn't make caption links clickable) and links the credits page. `caption-facebook.txt` links to the carousel's own page. Both end with up to 8 hashtags.
- **Link in bio:** put `<site>/social/links.html` in the Instagram bio. It always lists the stories of each channel's newest carousel.
- **Kept:** carousels for 14 days. `state.social.posted` remembers which stories each channel used.

`npm run social` runs it at home, with the same settings as the feed.

## Approving stories

With `requireApproval` on, every new story is saved as waiting. Until you approve it, it is left out of the site's pages, `index.html`, `rss.xml` and the carousels. The New Tab extension's `feed.json` carries no ads and still gets every story.

1. Open **`<site>/review.html`** (not indexed by search engines). It lists the waiting stories, newest first, with their summary, source, channels, a link to the original and the slide's word and line.
2. Tick the good ones (or **Tick all**) and copy the ids from the box at the bottom.
3. On GitHub: **Actions → Approve stories → Run workflow**. Paste the ids into **Approve** (or type `all`), and any you want dropped for good into **Reject**.

The workflow (`.github/workflows/approve.yml`, `node src/review.mjs`) saves your decisions and publishes the site again. Carousels are made at 02:47 and 12:47 UTC (08:17 and 18:17 in India), so approve before then, or run **Social posts** by hand afterwards.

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

## Made by

New Tab and this feed engine are created and maintained by Suru Labs.
