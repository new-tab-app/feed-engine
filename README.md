# New Tab News feed

The published news feed for the [New Tab](https://github.com/iAmSauravSharan/new-tab) browser extension, and the public news site, served by GitHub Pages at <https://iamsauravsharan.github.io/new-tab-feed/>.

**Everything here is generated or copied in.** An hourly GitHub Actions run (`.github/workflows/feed.yml`) runs the engine in `engine/` and commits the result. The engine is copied from the New Tab repository with `npm run feed:sync-engine`, so change it there, not here. The run's memory is in `state/`. Its settings are in `state/config.json`, and the social post drafts are in `state/social/`.

| Path                  | What                                        |
| --------------------- | ------------------------------------------- |
| `feed.json`           | Index the extension reads                   |
| `articles/<id>.json`  | One story's full summary                    |
| `index.html`          | News site front page                        |
| `stories/<id>.html`   | One page per story, with share previews     |
| `rss.xml`             | RSS feed of the latest 50 stories           |
| `engine/`             | The feed engine (copied, don't edit)        |
| `state/`              | Engine settings, memory and social drafts   |

Each story is a short summary that links to the original article. Publishers who'd rather not be included can [open an issue](https://github.com/iAmSauravSharan/new-tab-feed/issues).

## Setup

1. Settings → General: make the repository public.
2. Settings → Pages: deploy from `main`, folder `/ (root)`.
3. Settings → Secrets and variables → Actions: add the secret `ANTHROPIC_API_KEY`. Optionally, add the variable `FEED_MODEL`.
4. Actions → Feed → Run workflow.
