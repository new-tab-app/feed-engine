# Feed engine

The news feed behind the New Tab browser extension. Every hour it does the following:

1. Checks the news sources that are due.
2. Skips what isn't news and merges the same story reported by several sites.
3. Ranks the rest, and has Claude write a short summary of the best few.
4. Publishes the feed and a small news site to GitHub Pages.

```
src/sources.json ─► fetch (http.mjs) ─► parse (parse.mjs) ─► filter + rank (filter.mjs)
     ─► page text (parse.mjs) ─► Claude (summarise.mjs / api.mjs) ─► checks
     ─► state (store.mjs) ─► feed + site (publish.mjs, site.mjs) ─► gh-pages
                         └─► social drafts (social.mjs)
```

## Branches

| Branch     | Holds                                                                                                                                                                                       |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `main`     | The engine, its tests, the source list, the hand-written stories (`feed/`) and the workflows                                                                                                |
| `gh-pages` | What the hourly run writes, served by Pages: `feed.json` and `articles/` (read by the extension), `index.html`, `stories/`, `rss.xml`, and `state/` (the engine's memory and social drafts) |

## Setup on GitHub

1. **Settings → General:** the repository must be **public**. Free Actions minutes and Pages both need it.
2. **Settings → Pages:** deploy from branch **`gh-pages`**, folder `/ (root)`.
3. **Settings → Secrets and variables → Actions → Secrets:** add `ANTHROPIC_API_KEY`. Without it, runs publish the sites' own descriptions, marked as excerpts.
4. Optional: **Variables → `FEED_MODEL`** picks the model. The default is `claude-opus-5-5`. `claude-haiku-5-5` costs far less (see Cost).
5. **Actions → Feed → Run workflow** to try it now. After that it runs every hour, at :17 past.

The extension reads `https://<owner>.github.io/<repo>/feed.json`. Set `PLASMO_PUBLIC_FEED_URL` in the extension's build to that address, without `feed.json`. The site address and the "ask to be left out" link are worked out from the repository's owner and name.

**Cost.** Actions and Pages are free for a public repository. Summaries are billed by the Claude API. With the defaults (at most 120 summaries a day, roughly 4,000 tokens in and 600 out each), `claude-opus-5-5` costs about $3 a day (around $100 a month). `claude-haiku-5-5` costs about $0.10 a day (around $3 a month). Lower `maxWritesPerDay` in `config/cloud.json` to cap it further.

**Security.** The API key is a repository secret: never print it in a workflow step. Workflows started by pull requests from forks don't receive secrets, and the CI workflow uses none.

## Settings (`config/cloud.json`)

| Setting                              | Default     | What it does                                                                                                                 |
| ------------------------------------ | ----------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `summariser`                         | `"api"`     | `"api"`: Claude API. `"claude"`: the Claude CLI (running at home). `"none"`: the sites' own descriptions, marked as excerpts |
| `model`                              | per file    | Overridden by the `FEED_MODEL` variable                                                                                      |
| `maxWritesPerRun`, `maxWritesPerDay` | `15`, `120` | Summaries per run and per day                                                                                                |
| `perSource`                          | `3`         | At most this many picks from one site per run                                                                                |
| `feedRepoDir`                        | `"site"`    | Where the gh-pages checkout is                                                                                               |
| `push`                               | `true`      | `false` commits but doesn't push                                                                                             |
| `socialTopDaily`, `socialTopWeekly`  | `5`, `10`   | Size of the social drafts                                                                                                    |

## What it fetches, skips and keeps

- **Sources:** `src/sources.json` lists 81 RSS/Atom feeds, each with a tier (A–C), a schedule (hourly, daily or weekly) and topics. Hacker News is used only as a signal: stories it ranks highly score higher.
- **Politeness:** it identifies itself as `NewTabFeedBot`, follows robots.txt, and waits 2 seconds between requests to the same site. It uses ETag and Last-Modified, caps pages at 2 MB, and backs off from failing sites.
- **Skipped:** deals, sponsored posts, job ads, webinars, podcasts, round-ups, press releases, anything older than 3 days, and paywalled pages with too little text.
- **Merged:** the same story from several sites (similar titles within 48 hours). The best source keeps it and the others are listed as "also covered by".
- **Ranked:** by source tier, freshness, coverage, Hacker News points and substance.
- **Summaries:**
  - The article text is untrusted, so the model gets no tools, and the text is fenced off in the prompt.
  - The reply must be JSON of the right shape with known topics.
  - **Every number in it must appear in the article**, or the story is dropped.
- **Pictures:** only NASA's, credited, and only when they come with a description. Everything else gets a cover the extension draws.
- **Kept:** 7 days of stories. Article text is never stored.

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
