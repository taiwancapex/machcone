# Machcone

**Which packages build on your merged pull requests, what waits for you on GitHub, and which open issue to take next.** Enter a username at **[machcone.taiwancapex.com](https://machcone.taiwancapex.com)**. Public data, no sign-in, no score.

<a href="https://machcone.taiwancapex.com"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/map-dark.svg"><img alt="A map of an invented account: the projects that merged its work around it, and a cloud of dots for the packages that depend on each" src="docs/map-light.svg" width="560"></picture></a>

The account is in the middle, with the projects that merged its work around it. Each cloud of dots is the packages that depend on one of them, and a diamond is an open issue that asks for help. This one is invented; [here is a real one](https://machcone.taiwancapex.com/u/simonw).

A map shows:

- **Downstream:** how many npm, PyPI, Cargo and Maven packages depend on the projects that merged your work, from [deps.dev](https://deps.dev).
- **Next:** your pull requests with requested changes, conflicts or failed checks, reviews asked of you, and open issues that ask for help in projects you know or use.
- **Over time:** on the page of a project, how those counts have moved since they were first recorded here, week by week, as CSV and JSON too.
- **Elsewhere:** what you publish on crates.io, and on npm, Hugging Face and GitLab if your GitHub profile links there.

On any GitHub page, replace `github.com` with `machcone.taiwancapex.com` in the address to open the map of that person or project.

## Cards for a README

For a profile, with your username in both places:

```md
[![Where my code went](https://machcone.taiwancapex.com/card/USERNAME.svg)](https://machcone.taiwancapex.com/u/USERNAME)
```

For a project:

```md
[![Who builds this](https://machcone.taiwancapex.com/card/OWNER/PROJECT.svg)](https://machcone.taiwancapex.com/r/OWNER/PROJECT)
```

For a project, as a small badge in one line:

```md
[![Who builds this](https://machcone.taiwancapex.com/badge/OWNER/PROJECT.svg)](https://machcone.taiwancapex.com/r/OWNER/PROJECT)
```

Open the map or the project page once before you add its card or badge: neither starts new work by itself. A card follows light and dark mode, or takes `?theme=light` and `?theme=dark`. An example of an invented account:

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/card-dark.svg"><img alt="Example card of an invented account" src="docs/card-light.svg" width="480"></picture>

You do not want a map of yourself? [Opt out](https://machcone.taiwancapex.com/privacy) with a public gist, without signing in.

## Browser extension (trial)

`extension/` adds a Machcone link to public projects and personal profiles on GitHub. It asks for no permission beyond github.com, sends nothing until you click, and leaves private projects alone. It is not in a store yet: open `chrome://extensions` or `edge://extensions`, turn on developer mode, choose "Load unpacked" and pick the folder.

## Contributing

A wrong or missing count is the most useful report: [open an issue](https://github.com/taiwancapex/machcone/issues) with the project and the package. Code has no dependencies except wrangler. `npm test` runs everything against a fake GitHub.

## How it works

Logo in `public/brand/`: `logo.svg` (the original), `logo-dark.svg`, `icon.svg` for 32 px and below, with one wave in place of two, and `tab.svg` with `icon-64.png` and `icon-180.png`, the same on the dark blue of the Nullcline icon, for browser tabs.

- Run with real data: `npm run dev` (port 8846; needs `gh` signed in and wrangler). Test: `npm test` (a real `wrangler dev` with a fake GitHub and deps.dev, about a minute).
- `src/core.js`: collecting and rules. `src/index.js`: API, queue, limits and opt-out, in one Durable Object. A map is made in pieces: every answer is stored, and the next alarm runs `collect()` again from the start and skips what is stored. So its requests must come in the same words every time.
- `src/uses.js`: the packages that an account's own repositories name in their top folder. `wantedIn()` in `core.js` looks up their GitHub repositories on deps.dev and lists issues that ask for help, so an account without a merged pull request gets suggestions too. A package whose registry page names no repository is left out (onnxruntime, for example). GitHub's own dependency graph was empty for all eight repositories tried on 2026-12-26.
- `src/maven.js`: Maven names. The group comes from `pom.xml` or Gradle files, the artifacts from what deps.dev lists for the repository; a group that no file names must carry the owner's name or hold most of that list. The registry must link back as for the others, so Apache projects that link to gitbox.apache.org have no count. Maven dependents name exact versions, so more versions are asked (`goBack`), and the counts are still low. Files of Gradle builds that hide their group in code, and Android apps, may give nothing.
- `src/record.js`: the record, which counts packages again about once a week (`recount()` in `core.js` and `index.js`) and keeps every entry. It is the one thing here that cannot be made again, so never drop or rewrite its table `history`. Pages show it under "Dependents over time", and `/api/history?r=OWNER/PROJECT` gives it as JSON, or as CSV with `&format=csv`. It starts at ten dependents and holds no person. A step of 20 requests runs every five minutes while nobody waits for a map, the most used packages first. The weekly count also asks for the version that was counted last time; a page does not, so a lower number at another version is not taken from a page. A missing answer is never written as a zero. deps.dev also publishes snapshots on BigQuery; none of them are read here.
- `src/now.js`: what waits for the account (`waiting`: its open pull requests that need a change, reviews asked of it, pull requests to its own projects without a review) and where else it publishes (`places`). All of it is an extra: a question asked with `"soft"` or through `net.site` gives null when the other side fails, and the map is made without it. crates.io counts as the same person only if its picture carries the number of the GitHub account; npm, Hugging Face and GitLab only if the GitHub profile links there. Never match people by an equal username. A new site needs a reader here, a line in `public/privacy.html`, and a proof of that kind.
- Order of a map's page: graph, what to do next, Nullcline's problems, streams, elsewhere. The links under the title (`jump` in `public/app.js`) say what is in the parts below.
- `EXAMPLES` in `wrangler.jsonc`: the accounts and projects on the front page, which the Worker reads again every week. If one opts out, take it off the page too. "Random example" picks from these only: never from the finished maps, which would show whom others looked up.
- A map is made again after a day at the earliest (`fresh`). `POST /api/renew` lets anybody update it sooner, but only if GitHub counts other merged work than the map does: one small query, at most every ten minutes per account (`renew`). Only the number of merged pull requests is compared, so new downstream counts still wait for the day.
- `/r/<owner>/<project>`: who had pull requests merged there (the latest 1,000), latest merge first, and its packages. `src/project.js` collects it, `public/project.js` draws it; it shares the queue, limits and opt-out of maps, where its key is the one with a slash. An opted-out person is taken off stored pages (`forget()`), and pages of their own projects go. Never sort people by how much they did.
- `/<login>` leads to `/u/<login>` and `/<owner>/<project>` to `/r/<owner>/<project>`, so `github.com` in an address can be replaced with this site's name. Longer addresses (`/<owner>/<project>/pull/3`, `/orgs/<name>`) and a whole address after this site's name work too; `pathFrom` in `src/core.js` holds the rules. Pages of GitHub itself, such as `/topics/rust`, and unknown third parts stay 404, so that scanners start no maps.
- `public/graph.js`: the graph, first on the page, and the picture people share. `public/app.js`: the rest, with Rivers as the detail below. `public/privacy.html` says what is stored: keep it true.
- `since` in `RULES`: moving it makes every earlier map an old one. Pages go on showing it, marked `old`, and ask for a new one in the background, which does not count against the visitor's limits while fewer than `cardQueue` wait.
- `src/card.js`: the README card, `/card/<login>.svg`; `/u/<login>` is the page with its own link preview. Both read finished maps only and never start one for a new name. A card that is looked at has its map made again after a week. `public/words.js` holds the sentences that page, preview and card share.
- `/card/<owner>/<project>.svg`: the card of a project (`projectCard`), and `/badge/<owner>/<project>.svg`: the same in one line (`badge`: packages of the most used one, else people). Both are offered on `/r/` pages. They read the finished page only, like the other card.
- `src/png.js`: `/card/<login>.png`, the picture of a shared `/u/<login>` link. Its letters and logo are in `src/card-font.bin`, written by `tools/card_font.py`: run that again when the logo changes. Names in letters that the font lacks show the username.
- `src/count.js` and `count()` in `src/index.js`: daily totals, public at `/api/days` (front page and maps opened by browsers, the kind of site they came from, maps asked for and made, cards and pictures, limits reached, GitHub addresses that led here as `address`, links followed to our other sites as `to-…`, sent by `public/left.js`). With the secret `HOME_COUNTRY` (two letters), visits and followed links from other countries are counted once more as `abroad-…`. Never add a username, an address or a time of day.
- The picture "How to read a map" on the front page is an invented account, drawn by `node tools/legend.mjs` between two marks in `public/index.html`: no real person stands there as the example.
- `/u/` and `/r/` pages are the front page with the introduction hidden and "Reading <name>" in its place (`pageReply`), and `main` is at least a screen high, so nothing jumps while a map loads (layout shift 1.4 before, 0.02 after, measured 2026-12-27). When a map cannot be made, the page offers the ready examples. Unknown addresses get `404.html` in a browser and JSON elsewhere.
- Up to three maps are made side by side (`together`), sharing the 40 calls of one alarm.
- The footers name the maker's GitHub account, TaiwanCapex, Nullcline and Hindcast. Their links send this site's name as referrer, never the map's address.
- `public/problems.js`: the problems at Nullcline that a page suggests, by registry, under "Nobody has to merge these" and while a new map is made. They are ours, so the page says so and keeps them apart from the issues of others. The links open pages and sections there (`#warmups`, `#join`, `#run`): look at both sites when one changes.
- First deploy: `DEPLOY.md`.
- A package counts only if the repository's manifest names it and the registry links back (moved repositories are followed). Never add downstream counts up: they overlap.
- Which version is counted: deps.dev puts nearly all dependents of a release line on one version, and often not on the newest (serde 1.0.230 had 0 and 1.0.210 had 72,510 on 2026-12-26; fastapi 0.168.1 to 0.168.5 had no answer at all). `measure()` asks for the newest version of six lines, and goes back from a silent default version: up to 30 versions when another line shows use, else past missing answers only, 8 at most. That comes after everything else is counted, and stops at `spare` requests.
- GitHub gives up on a search after about ten seconds. Line counts (`additions deletions`) are the slow part, so a page that fails is asked again without them, and the tooltip then leaves them out.
- Always keep `is:public` / `privacy:PUBLIC` in the queries: a token may also see its owner's private repositories.

## What others do (read 2026-12-26)

- GitScore, DevImpact and GitCheck give one score from stars, activity and merged pull requests. None describes a README card or counts dependents. Machcone gives no score on purpose.
- github-readme-stats and star-history spread through pictures in READMEs. The first one's shared server is known to fail at GitHub's rate limit, so our card never asks GitHub while it is being loaded.
- OSS Insight says that it shut down on 2026-12-04 and is an archive now.

## Search engines

`/`, `/guide`, the pages in `public/guide/` and `/privacy` are in `sitemap.xml` and may be indexed; change `lastmod` there with the text. The pages in `public/guide/` name counts with the day they were read: read them again before you change that day. `/u/<login>` and `/r/<owner>/<project>` stay `noindex`: people did not ask to be in search results. The `<hex>.txt` in `public/` is the public IndexNow key.

## License and name

The code is under the [MIT license](LICENSE): use it, change it, and run your own copy. The letters in `src/card-font.bin` come from Inter, under the SIL Open Font License (`src/card-font-OFL.txt`).

The name Machcone and its logos and icons are not offered under the MIT license. That covers `public/brand/`, the icons in `extension/` and the logo shapes in `src/card.js` and `src/card-font.bin`. You may use them to refer to this project. Please give a copy of your own another name and logo, and do not present it as this one.
