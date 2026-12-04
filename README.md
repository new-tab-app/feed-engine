# New Tab News feed

The published news feed for the [New Tab](https://github.com/iAmSauravSharan/new-tab) browser extension, and the public news site, served by GitHub Pages at <https://iamsauravsharan.github.io/new-tab-feed/>.

**Everything here is generated.** The feed engine (`scripts/engine/` in the New Tab repository) rewrites it on every run. Don't edit it by hand.

| Path                  | What                                        |
| --------------------- | ------------------------------------------- |
| `feed.json`           | Index the extension reads                   |
| `articles/<id>.json`  | One story's full summary                    |
| `index.html`          | News site front page                        |
| `stories/<id>.html`   | One page per story, with share previews     |
| `rss.xml`             | RSS feed of the latest 50 stories           |

Each story is a short summary that links to the original article. Publishers who'd rather not be included can [open an issue](https://github.com/iAmSauravSharan/new-tab-feed/issues).
