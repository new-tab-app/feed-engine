# Feed engine

Runs on your own computer, at no cost. Every hour it checks the news sources that are due. It picks the best new articles and has the Claude CLI summarise them. Then it publishes the result to the **new-tab-feed** repository, which GitHub Pages serves for free:

- `feed.json` and `articles/<id>.json`: what the extension reads
- `index.html`, `stories/<id>.html`, `rss.xml`: the public news site
- social post drafts (daily top 5, weekly top 10): kept on your computer only

```
sources.json ─► fetch (http.mjs) ─► parse (parse.mjs) ─► filter + rank (filter.mjs)
     ─► page text (parse.mjs) ─► Claude CLI (summarise.mjs) ─► checks
     ─► state (store.mjs) ─► feed + site (publish.mjs, site.mjs) ─► git push
                         └─► social drafts (social.mjs)
```

## Running in the cloud (GitHub Actions, recommended)

The engine can run hourly on GitHub Actions in the **new-tab-feed** repository itself. Actions minutes are free on public repositories, so you don't need to keep a computer on. Summaries use the Claude API, because there's no CLI login in the cloud.

The engine code lives here, in the New Tab repository. Copy it into the feed repository whenever it changes:

```bash
npm run feed:sync-engine -- ../new-tab-feed
```

This writes `engine/` (the engine, the hand-written stories, and its one dependency, the Anthropic SDK), `.github/workflows/feed.yml` (the hourly run) and, the first time, `state/config.json`. Commit and push the feed repository afterwards. Each run commits `state/state.json` (what's been seen, the last 7 days of stories) and the social drafts in `state/social/`, so nothing is lost between runs.

In the feed repository on GitHub:

1. **Settings → General:** make the repository **public**. Free minutes and Pages both need it.
2. **Settings → Pages:** deploy from branch `main`, folder `/ (root)`.
3. **Settings → Secrets and variables → Actions → Secrets:** add `ANTHROPIC_API_KEY`. Without it, runs publish the sites' own descriptions, marked as excerpts.
4. Optional, **Variables:** `FEED_MODEL` picks the model. The default is `claude-opus-5-5`; `claude-haiku-5-5` costs far less (see below).
5. **Actions → Feed → Run workflow** to try it straight away. After that it runs hourly, at :17 past.

The site address and the "ask to be left out" link come from the repository's owner and name. Moving the repository to another account updates them automatically. Remember to point the extension's `PLASMO_PUBLIC_FEED_URL` at the new address too.

**Cost of summaries.** With the defaults (at most 120 summaries a day, roughly 4,000 tokens in and 600 out each), `claude-opus-5-5` costs about $3 a day (around $100 a month), and `claude-haiku-5-5` about $0.10 a day (around $3 a month). Lower `maxWritesPerDay` in `state/config.json` to cap it further.

## Running on your own Windows computer

### One-time setup

1. Install **Node.js 20+** and **Git**, and sign in to the **Claude CLI** (`claude` in a terminal should work).
2. Clone both repositories:
   ```bash
   git clone https://github.com/iAmSauravSharan/new-tab.git
   ```
   ```bash
   git clone https://github.com/iAmSauravSharan/new-tab-feed.git
   ```
   Make sure `git push` works in `new-tab-feed`, with no password prompt. Git Credential Manager handles this after the first push.
3. Do a first test run from the `new-tab` folder. It creates the settings file:
   ```bash
   node scripts/engine/run.mjs --dry-run
   ```
4. Edit `%LOCALAPPDATA%\NewTabFeed\config.json` and set `feedRepoDir` to your clone. Use forward slashes, for example `"C:/Users/you/new-tab-feed"`.
5. Run it once for real, then install the hourly task:
   ```bash
   node scripts/engine/run.mjs --limit 3
   ```
   ```bash
   powershell -ExecutionPolicy Bypass -File scripts\engine\windows\install-task.ps1
   ```

The task runs every hour and when you sign in. If the computer was off or asleep, it runs as soon as it can. It only runs when there's a network, and never twice at once. Each source keeps its own schedule (hourly, daily or weekly), so most runs touch only a few sites. To remove the task, run `scripts\engine\windows\uninstall-task.ps1`.

## Settings (`config.json`)

| Setting                             | Default                                          | What it does                                                       |
| ----------------------------------- | ------------------------------------------------ | ------------------------------------------------------------------ |
| `feedRepoDir`                       | `""`                                             | Your new-tab-feed clone. Nothing is published until this is set    |
| `summariser`                        | `"claude"`                                       | `"none"` publishes the sites' own descriptions, marked as excerpts |
| `claudeCommand`                     | `"claude"`                                       | Path to the CLI if it isn't on PATH                                |
| `model`                             | `"haiku"`                                        | Any model name the CLI accepts                                     |
| `maxWritesPerRun`                   | `15`                                             | Summaries per run                                                  |
| `maxWritesPerDay`                   | `120`                                            | Summaries per day                                                  |
| `perSource`                         | `3`                                              | At most this many picks from one site per run                      |
| `push`                              | `true`                                           | `false` commits but doesn't push                                   |
| `siteUrl`                           | `https://iamsauravsharan.github.io/new-tab-feed` | Used in links, RSS and share previews                              |
| `socialTopDaily`, `socialTopWeekly` | `5`, `10`                                        | Size of the social drafts                                          |

Also in that folder: `state.json` (what's been seen, the last 7 days of stories), `engine.log`, `task-output.log` and `social\`.

## Flags

```
--dry-run        fetch and rank, print the picks, change nothing
--no-summarise   use the sites' descriptions instead of the Claude CLI
--no-publish     update state only
--limit N        at most N summaries this run
--sources a,b    only these source ids, whatever their schedule
```

## What it fetches, skips and keeps

- **Sources:** `sources.json` lists 81 RSS/Atom feeds with a tier (A–C), a schedule and topics. Hacker News is used only as a signal: stories it ranks highly score higher.
- **Politeness:** it identifies itself as `NewTabFeedBot`, follows robots.txt, and waits 2 seconds between requests to the same site. It uses ETag and Last-Modified, caps pages at 2 MB, and backs off from failing sites.
- **Skipped:** deals, sponsored posts, job ads, webinars, podcasts, round-ups, press releases, anything older than 3 days, and paywalled pages with too little text.
- **Merged:** the same story from several sites (similar titles within 48 hours). The best source keeps it and the others are listed as "also covered by".
- **Ranked:** by source tier, freshness, coverage, Hacker News points and substance.
- **Summaries:** the article text is untrusted, so the CLI runs with no tools, no MCP servers, no saved session and an empty working folder. The reply must be valid JSON of the right shape with known topics. **Every number in it must appear in the article**, or the story is dropped.
- **Pictures:** only NASA's, credited, and only when they come with a description. Everything else gets a drawn cover.
- **Kept:** 7 days of stories. Article text is never stored.

## Social drafts

Once a day there are enough stories, `social\<date>-daily-top-5.md` is written. Once a week, `…-weekly-top-10.md` is written. Each holds an opening post listing the stories, then one post per story sized for X, Bluesky and LinkedIn, each linking to its page on the site. Read them before posting. Posting automatically would need each network's API keys, which belong on your computer and never in a repository.

## Before relying on it

Check that your Claude plan's terms allow unattended, automated use for content you publish. If they don't, use the API with a key kept in your environment. At this volume (about 120 short summaries a day with a small model), it costs roughly $1–3 a month.
