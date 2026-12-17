# How this dashboard is organised

A React + Vite + TypeScript app about **one NWB file on DANDI** (usually one recording session), and
optionally **one object inside it** (`objectPath`, e.g. the units table or one TimeSeries). Data is read
in the browser, straight from the file on S3 with range requests; there is no server.

| File | What | Change it? |
|---|---|---|
| `src/dashboard.config.ts` | the dandiset, the file (`assetId`, `path`), the focused object (`objectPath`) and an optional title | rarely |
| `src/subject.ts` | `SUBJECT` (that config) and `useFile()`, the opened NWB file | rarely |
| `src/layout.tsx` | **which panels appear, in what order and size** | yes |
| `src/panels/*.tsx` | one component per panel | yes: add, edit, remove |
| `src/App.tsx` | shell: header and grid | only for page-level changes |

The building blocks come from the figlets library: `@figlets/lib1/dandi` (panel grid, NWB views, file
helpers), `@figlets/lib1/nwb` (reading NWB: `NwbSession`, mappers to Resources), `@figlets/lib1/timeline`,
`@figlets/lib1/plots`, `@figlets/lib1/ephys`, `@figlets/lib1/core` (the shared clock). Components you
write that other dashboards could reuse go in `src/lib/`.

## Panels

A list of `PanelSpec`s on a 12-column grid: `{ id, title, span, height?, flush?, actions?, render }`.
`span` is columns out of 12; `height` (px) fixes the height (needed for canvases that fill their box).
Each panel has its own error boundary; panels mount when scrolled near. One file per panel, named
`<Name>Panel.tsx`, each answering one question about the data.

When the dashboard is about one object, put the views of that object first and large; show the rest
of the file only as context (what the object is aligned to, e.g. trials or the session's time base).

## Reading the file

- `useFile()` → `{data: RemoteH5}`: `read(path, {slice})`, `tryRead(path)`, `info(path)` (kind, shape,
  dtype, attrs such as `neurodata_type`, `unit`, `rate`), `keys(path)`, `refs(path)`.
- `useNwbValue(SUBJECT.assetId, path)` reads one small dataset; `useAsync(fn, deps)` anything else;
  `Loaded` renders a spinner, the error, or its children with the data.
- Views: `NwbSessionInfo`, `NwbTree` (`root` to start inside a group), `NwbObjectInfo` (an object's type,
  attributes, contents or first values), `KeyValue`, `StatTiles`, `BarList`.
- For time-based data use figlets' session model and widgets: `NwbSession` and the mappers
  (`nwbIntervals`, `nwbEvents`, `nwbTimeSeries`, `nwbChunkedSeries`, `nwbChannels`) in `@figlets/lib1/nwb`,
  the `Timeline`/`Transport` and lanes in `@figlets/lib1/timeline` (one shared clock: the app is wrapped
  in `<FigletsProvider>`), rasters and PSTHs in `@figlets/lib1/plots`, units in `@figlets/lib1/ephys`.
  Docs: `node_modules/@figlets/lib1/docs/recipes.md` and `docs/catalog.md`; examples in
  `node_modules/@figlets/lib1/examples/` (e.g. `units-dashboard` is a one-session dashboard).

Read lazily and in slices: `read(path, { slice: [0, 10000] })`, stream long signals with the chunked
mappers, never load whole recordings.

## Speed: baked data

The page should show what's on screen within a second or two. Heavy derived results (e.g. every unit's
firing rate over the session, a long signal reduced to an envelope, per-trial statistics) can be
computed once while designing and shipped as a small file: write `src/bake/<name>.ts`
(`export default async function bake(ctx: BakeContext)` returning the data; use `withNwb` or `openNwb`
from `@figlets/lib1/dandi`), run it with the `bake_data` tool, and load it with `useBaked("<name>")`.
Return compact data (`Float32Array`/`Int32Array`). Limits: 10 MB per file, 25 MB in all.

## Files from other sites (videos, images, audio)

The page runs cross-origin isolated (COEP) in the builder's preview: a `<video>`, `<audio>` or `<img>`
from another site (such as the archive's S3 bucket) needs `crossOrigin="anonymous"`, or the browser
reports a misleading "format not supported". `VideoPlayer` from `@figlets/lib1/dandi` does this.

## Publishing

The app is published as static files under an arbitrary sub-path: use relative URLs, hash routes
(`#/…`), and prefix any localStorage keys with `dd-`.
