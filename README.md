# Figlets Studio

Interactive dashboards for scientific data, designed by an AI agent and refined by chatting with it,
built from [figlets](https://github.com/figlets/lib1) components. Everything runs in the browser.

This project continues [Dandiset Dashboard](https://github.com/figlets/dandiset-dashboard) (forked with
its history; that repository is kept as a snapshot) and widens it from whole dandisets to dashboards about
any subject.

1. **Pick what the dashboard is about.** Today, from the [DANDI Archive](https://dandiarchive.org):
   - **a whole dandiset**: an overview of everything, with a page per file;
   - **one NWB file**, usually one recording session;
   - **something in an NWB file**: one table, time series or other object (browse the file to pick it).

   Optionally say what to focus on. (Data at any URL is next.)
2. **The agent designs a starting dashboard.** It explores the subject (metadata, file structures, the
   object's values; remotely, without downloading files), then writes a React app from
   [figlets](https://github.com/figlets/lib1) components. It is built and shown live in an in-browser
   sandbox ([WebContainers](https://webcontainers.io)).
3. **Chat to change it**: add panels, change layouts, add views of the data.
4. **Publish to figpack**: one click builds it and uploads it as a figure on figures.figpack.org (needs a
   figpack API key). The source is embedded too, so "Import from figpack" can open it again later.

Dashboards (files and chat) are saved in this browser's IndexedDB.

## Examples

The landing page offers ready-made starting points for trying the studio on varied data: whole dandisets,
single sessions and single objects inside NWB files, across species (mouse, rat, macaque, human,
zebrafish), techniques (single units, Neuropixels, ECoG, calcium imaging, pupil, behaviour, MRI,
light-sheet microscopy, video) and formats (NWB, OME-Zarr, NIfTI, BIDS). Each pins a dandiset version and
suggests a focus for the agent's first design. They live in [`src/lib/examples.ts`](src/lib/examples.ts):
to add one, append an entry (for a file or an object, take the asset id and path from the dandiset's file
listing, and the object path from the file's structure, e.g. in the New dashboard dialog).

## AI: two ways

**OpenRouter API key.** Paste a key or use "Connect with OpenRouter". Any tool-capable model; the agent
loop runs in the page and usage is billed to your OpenRouter account.

**Claude Code on your computer (your Claude subscription).** Run the helper in a terminal:

```bash
npx -y https://figlets.github.io/figlets-studio/helper/figlets-studio-helper.tgz
```

It prints a pairing code and a link. Open the link (or paste the code in Settings → AI). From then on the
page starts each agent turn on your own `claude` CLI, logged in with your own account. Needs Node 18+ and
Claude Code installed and logged in.

How it works: the page sends the helper the prompt, the system prompt and its list of tools. The helper
runs the unmodified `claude` CLI headless (`claude -p --output-format stream-json`) with **every built-in
tool switched off** (`--tools ""`), no user settings, hooks or other MCP servers (`--setting-sources ""`,
`--strict-mcp-config`), and one MCP server: the helper itself, at a random local path. That server lists
the page's tools; each call is relayed over the WebSocket to the page, which runs it in its sandbox or
against the DANDI API and sends the result back. Claude streams its reply to the page as it works. Each
dashboard keeps its own Claude session (`--resume`), so later chat turns continue the same conversation.

```
browser tab ──ws://127.0.0.1:<port>──▶ helper ──spawns──▶ claude -p (your login)
     ▲                                   │ ▲
     └──── tool calls run in the tab ◀───┘ └── MCP: http://127.0.0.1:<port>/mcp/<secret>
```

Security: the helper listens on 127.0.0.1 only. WebSocket connections must come from an allowed origin
(`https://figlets.github.io`, `http://localhost:5337`/`5338`) and present the pairing code. The MCP
endpoint is at a random per-process path and refuses browser requests. The helper never reads or forwards
your Claude credentials: the CLI uses its own stored login. `ANTHROPIC_API_KEY` is removed from the CLI's
environment so your subscription is used (pass `--use-api-key` to keep it).

Terms: this path is meant for **personal use**: you, running your own Claude Code with your own login.
Anthropic's terms don't allow apps that route other people's Claude subscription usage on their behalf;
see [Legal and compliance](https://code.claude.com/docs/en/legal-and-compliance.md). Don't run the
helper so that other people can use your subscription through it.

Helper options (flags or environment variables):

| Flag | Env var | Default |
| --- | --- | --- |
| `--port N` | `FIGLETS_STUDIO_HELPER_PORT` | 51755; if taken, the next free port up to 51764, then any free port |
| `--token SECRET` | `FIGLETS_STUDIO_HELPER_TOKEN` | random per run (fix it to keep one pairing code; it must start with a letter) |
| `--allow-origin URL` | `FIGLETS_STUDIO_ORIGINS` (comma-separated) | extra page origins, e.g. a self-hosted copy |
| `--claude PATH` | `FIGLETS_STUDIO_CLAUDE` | `claude` on your PATH |
| `--use-api-key` | | removes `ANTHROPIC_API_KEY` from the CLI's environment unless set |

Browsers: Chrome and Firefox allow `https://figlets.github.io` to open `ws://127.0.0.1` after a one-time
local-network permission prompt. Safari blocks it from https pages: run the builder locally instead.

### Optional: work on a dashboard from your own Claude Code sessions

With the helper running and the tab connected, any `claude` session you start yourself (in a terminal, an
editor, the desktop app) can work on the dashboard open in the tab. Install the plugin once (needs Node 18+
on your `PATH`; this repository is also a Claude Code plugin marketplace):

```bash
claude plugin marketplace add figlets/figlets-studio
```

```bash
claude plugin install figlets-studio@figlets-studio
```

Then start a new session (or run `/reload-plugins`) and ask, e.g., "use figlets-studio to add a raster of
each unit to the file page". The session gets the in-page agent's tools (files, shell, preview, DANDI data)
plus `status`, `list_dashboards`, `open_dashboard`, `create_dashboard`, `get_guide` (the in-page agent's
instructions for this dashboard), `get_chat`, `post_message` and `publish`, and a skill that tells it how to
use them. The tab runs each call, so changes show up live in its preview, and the calls appear in its chat
(marked "Claude Code · outside the browser").

In the tab: while an outside session works, a bar above the chat box says so, with **Stop**: it answers
the session's calls at once ("paused by the user": the session is told to stop and ask you) and refuses
the next ones until you press **Resume**. Settings → AI has a switch to turn outside sessions off. While the
tab's own agent is working, outside calls can only read. The in-page chat sees what outside sessions did as
context for its next turn.

```
claude (yours) ──stdio──▶ plugin's MCP server ──http://127.0.0.1:<port>/ext/<token>──▶ helper ──ws──▶ tab
```

The plugin's MCP server (`plugin/figlets-studio-mcp.mjs`, no dependencies) relays to whichever helper is
running: the helper records its port in `~/.figlets-studio-helper/helper.json`, and the endpoint's token is
created once and kept in `~/.figlets-studio-helper/ext-token` (delete it to revoke it). Without a helper the
tools still list (from the helper's cache) and each call says how to start it; when the tab connects,
Claude Code is told the tool list changed. The endpoint refuses browser requests. Only one tab is connected
at a time: the last one paired.

Without the plugin, add the endpoint yourself (Settings → AI shows the command; it stops working if the
helper starts on another port): `claude mcp add --scope user --transport http figlets-studio http://127.0.0.1:51755/ext/<token>`.

To try a change to the plugin before pushing: `claude --plugin-dir plugin`. Users get a new version only
when the version in `plugin/.claude-plugin/plugin.json` and `.claude-plugin/marketplace.json` changes
(`claude plugin update figlets-studio@figlets-studio`).

## The dashboards

Each dashboard is a Vite + React + TypeScript app made from one of the [`templates/`](templates/), chosen by
its subject. Each template is a working app on its own (`cd templates/<name> && npm install && npm run dev`
shows the starter dashboard for the subject in its `src/dashboard.config.ts`), with a `DASHBOARD.md` that the
agent reads too.

- [`templates/dandiset/`](templates/dandiset/): a whole dandiset. `src/layout.tsx` lists the panels of the
  overview and of each file's page; `src/panels/`, `src/session/` hold one component per panel.
- [`templates/nwb-file/`](templates/nwb-file/): one NWB file, optionally focused on one object
  (`objectPath`). One page; `src/layout.tsx` lists its panels; `src/subject.ts` gives every panel the file.

Subjects are defined in `src/lib/subject.ts` (the kinds, their template, names and labels); the agent's
instructions for each are in `src/lib/prompt.ts`, and `explore` (in `src/lib/dandi.ts`) gathers what the agent
needs to start on each kind.
- The building blocks are in the figlets library: `@figlets/lib1/dandi` (DANDI API client and hooks,
  panel grid, stat tiles, asset table, NWB views, video player, BIDS files, `AssetPreview` for any file)
  and `@figlets/lib1/volume` (OME-Zarr images in an orthogonal slice viewer, NIfTI headers). See
  [lib1's catalog](https://github.com/figlets/lib1/blob/main/docs/catalog.md) and the example
  dashboard `examples/dandiset-mri` there.

## Speed

Published dashboards should show what's on screen within about a second, and designing one should be quick.

- **Baked data.** Anything that reads many files (a survey of every session, per-unit statistics) is
  computed once while designing: the agent writes `src/bake/<name>.ts`, runs it with `bake_data` (in the
  app's own page, so it uses the same figlets code as the panels), and the result is saved as
  `public/data/<name>.json` (typed arrays stored as bytes; 10 MB per file, 25 MB in all), which panels load
  with `useBaked("<name>")` and which publishes with the app. Example: DANDI:000232's survey of 179 NWB
  files bakes in about 25 s to 10 kB; the overview then needs 3 data requests (65 kB) and is ready in 0.5 s.
- **Measured, with budgets.** `measure_performance` loads a page fresh (dev server, or the production
  build) and reports when each on-screen panel got its content, what was downloaded, the slowest requests
  and main-thread blocking, against budgets (overview ready in 1.5 s, a file's page in 3 s, < 5 MB and 60
  data requests). It uses figlets' per-panel timing marks and download counters.
- **figlets does the rest** (lib1 0.3.0): panels mount when scrolled near; the asset list loads its pages in
  parallel; hovering a file starts opening it; OME-Zarr reads merge nearby byte ranges and keep them in the
  browser's Cache Storage.
- **A faster design loop.** Installed `node_modules` are kept per set of dependencies in IndexedDB (a
  compressed WebContainer snapshot), so reopening a dashboard, or creating another from the same template,
  is ready in ~3 s instead of running `npm install` (20 s to 2 min). `explore` gathers what the subject needs (for a dandiset:
  metadata, file summary, a few NWB structures, images and docs) in one call (1–3 s). With OpenRouter, read-only tool
  calls run in parallel.

## The agent's tools

Shared by both backends ([`src/lib/tools.ts`](src/lib/tools.ts)):

- Sandbox: `list_files`, `read_file`, `write_file`, `edit_file`, `delete_file`, `run_command`,
  `get_dev_server_logs`, `view_preview` (text outline + screenshot), `interact_preview`.
- Speed: `explore` (everything to start designing, for the dashboard's subject, in one call), `bake_data`,
  `measure_performance`.
- Data (run in the page): `dandi_dandiset_info`, `dandi_list_assets`, `dandi_asset_info`, `nwb_tree`
  (an NWB file's structure via figlets' `RemoteH5`), `nwb_read` (a few values of a dataset), `zarr_info`
  (an OME-Zarr image's pyramid, axes, channels and intensities), `nifti_header`, `dandi_read_text`
  (sidecars, README, TSVs).

## Run

```bash
npm install
npm run dev        # http://localhost:5337
```

For the helper from a clone: `cd helper && npm install && node figlets-studio-helper.mjs`.
`node helper/test-client.mjs` starts the helper and runs one toy turn on Claude Code, without the page.
`node helper/test-ext.mjs <ext url> [tool] [json args]` calls the outside-sessions endpoint like `claude` would.

## How it works

| Piece | File |
| --- | --- |
| App shell: dashboards, chat, publish | `src/App.tsx` |
| Dandiset picker | `src/components/NewDashboardModal.tsx` |
| System prompt and the first "design a dashboard" request | `src/lib/prompt.ts` |
| Tools (both backends) | `src/lib/tools.ts` |
| DANDI search and the data tools (metadata, files, NWB structure) | `src/lib/dandi.ts` |
| OpenRouter agent loop | `src/lib/agent.ts` |
| Claude Code: helper connection, stream-json → chat | `src/lib/helper.ts` |
| Claude Code helper (local) | `helper/figlets-studio-helper.mjs` |
| Your own Claude Code sessions working on the open dashboard | `src/lib/remote.ts`; plugin: `plugin/`, `.claude-plugin/marketplace.json` |
| WebContainer: boot, install, dev server, files, shell | `src/lib/runtime.ts` (from App Builder) |
| Preview probe: outline, screenshot, interactions | `src/lib/preview.ts`, `src/lib/preview-probe.js` (from App Builder) |
| figpack publish and import | `src/lib/figpack.ts` (from App Builder) |
| What a dashboard is about (kinds, templates, names) | `src/lib/subject.ts` |
| Starting projects of the dashboards | `templates/<name>/`, embedded by `src/lib/template.ts` |

## Deploying

Pushing to `main` deploys to GitHub Pages (`.github/workflows/deploy-pages.yml`): it checks that the
template builds, bundles and packs the helper into `public/helper/` (served for `npx`), and builds the site.
`public/coi-sw.js` adds the COOP/COEP headers WebContainers need, since GitHub Pages can't send headers.

WebContainers is free for personal, open-source and prototype use; commercial production use requires a
license from StackBlitz.
