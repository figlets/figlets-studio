# How this dashboard is organised

A React + Vite + TypeScript app that shows one dandiset from the DANDI Archive. All data is read in the
browser, straight from the DANDI API and the files on S3; there is no server.

| File | What | Change it? |
|---|---|---|
| `src/dashboard.config.ts` | the dandiset id, version and an optional title | rarely |
| `src/layout.tsx` | **which panels appear, in what order and size**: `overview` (front page) and `assetPage(asset)` (one file) | yes |
| `src/panels/*.tsx` | one component per overview panel | yes: add, edit, remove |
| `src/session/*.tsx` | one component per panel of a file's page (NWB session, image, video…) | yes |
| `src/App.tsx` | shell: header, routing, grid | only for page-level changes |
| `src/styles.css` | page chrome | |

The building blocks come from the figlets library: `@figlets/lib1/dandi` (DANDI API, hooks, grid,
tables, BIDS files, file previews) and `@figlets/lib1/volume` (OME-Zarr and NIfTI images). Components
you write that other dashboards could reuse go in `src/lib/` (they may move into figlets later).

## Panels

A page is a list of `PanelSpec`s laid out on a 12-column grid:

```tsx
{ id: "subjects", title: "Subjects", span: 6, render: () => <SubjectsPanel /> }
```

`span` is columns out of 12 (12 = full width, 6 = half, 4 = a third). `height` (px) fixes the height
(needed for canvases and plots that fill their box); otherwise a panel is as tall as its content.
`flush: true` removes the padding. `actions` puts small controls in the title bar. Each panel has its
own error boundary, so a failing panel shows its error instead of breaking the page.

Write one file per panel, named `<Name>Panel.tsx`, exporting a component. Keep each panel focused on one
question about the data ("How many sessions per subject?", "What does one trial look like?").

## Data

From `@figlets/lib1/dandi` (full list with props: `node_modules/@figlets/lib1/docs/catalog.md`,
section "dandi"; how-to: `docs/recipes.md` sections 11 and 12):

- `useDandiset()`: the version's metadata (`name`, `description`, `contributor`, `assetsSummary` with
  species, approach, measurement techniques, `relatedResource`, …).
- `useAssets({ glob?, max? })`: every file (`asset_id`, `path`, `size`, `zarr` for Zarr assets), paged;
  `progress` while loading. `parsePath(path)`: BIDS entities (`subject`, `session`, `suffix`, `ext`,
  `entities` such as `sample`, `stain`). `findAsset(assets, pattern)`.
- `useAssetMeta(assetId)`: one file's DANDI metadata (subject, session, techniques, contentUrl).
- `useNwb(assetId)` / `openNwb(assetId)`: a figlets `RemoteH5` for an NWB file (range requests in
  workers): `read(path, {slice})`, `tryRead(path)`, `info(path)`, `keys(path)`, `refs(path)`.
  `useNwbValue(assetId, path)` reads one small dataset.
- Small files: `useAssetJson(id)`, `useAssetText(id)`, `parseTsv`; views `JsonView`, `TsvTable`,
  `MarkdownText`, and `BidsDatasetInfo` (dataset_description, README, participants).
- `useAsync(fn, deps)`: any other async work, as `{data, error, loading}`; `Loaded` renders a spinner,
  the error, or its children with the data.
- Components: `DashboardGrid`, `StatTiles`, `SummaryStats`, `BarList` + `tally`, `KeyValue`, `Tags`,
  `AssetTable`, `DandisetDescription`, `Contributors`, `RelatedResources`, `NwbTree`, `NwbSessionInfo`,
  `VideoPlayer`, `AssetPreview` (any file by type), `OmeZarrGallery`, `Spinner`, `Empty`.
- Links: `assetHref(asset)` (a file's page, `#/asset/<id>`), `neurosiftUrl(...)`, `dandisetUrl(...)`.

Images, from `@figlets/lib1/volume`: `useOmeZarr(dandiZarrUrl(asset.zarr))` opens an OME-Zarr image
(Zarr v2/v3, NGFF 0.4–0.6); `VolumeViewer` shows it in orthogonal slice views (pass
`upAxes={["z","y"]}` for RAS anatomical images); `OmeZarrInfo` lists its pyramid; `VolumeThumbnail`;
`readNiftiHeader(url)` + `NiftiInfo` for NIfTI files (only the header can be read in place).
A complete example: `node_modules/@figlets/lib1/examples/dandiset-mri` (an MRI OME-Zarr dandiset).

Read big things lazily: list assets once (cached), open NWB files and images only on the pages that
need them, read slices of large datasets (`read(path, { slice: [0, 10000] })`), never whole recordings.

## Speed: baked data

A published dashboard should show what's on screen within about a second. Reading many files at load
(e.g. opening every NWB file to count trials) makes it slow. Compute such things once, while designing, and
ship the result as a small file:

```ts
// src/bake/sessions.ts: run with the bake_data tool; writes public/data/sessions.json
import { listAssets, mapLimit, withNwb, type BakeContext } from "@figlets/lib1/dandi";
import { DASHBOARD } from "../dashboard.config";

export default async function bake(ctx: BakeContext) {
  const files = (await listAssets(DASHBOARD.dandisetId, DASHBOARD.version)).filter((a) => a.path.endsWith(".nwb"));
  const sessions = await mapLimit(files, 6, (a) =>
    withNwb(a.asset_id, async (h5) => {
      const start = await h5.tryRead<Float64Array>("/intervals/trials/start_time");
      return { asset_id: a.asset_id, path: a.path, trials: start?.length ?? 0 };
    }),
    (done, total) => ctx.progress(done / total),
  );
  return { version: DASHBOARD.version, bakedAt: new Date().toISOString(), sessions };
}
```

```tsx
// in a panel
const baked = useBaked<{ sessions: { path: string; trials: number }[] }>("sessions");
return <Loaded state={baked}>{(b) => <BarList items={b.sessions.map((s) => ({ label: s.path, value: s.trials }))} />}</Loaded>;
```

Return compact data (summaries; `Float32Array` / `Int32Array` for numbers, which are stored as bytes).
Limits: 10 MB per file, 25 MB in all. Panels below the fold mount only when scrolled near, so put the
fastest, most important ones first. `measure_performance` reports how fast a page is and what it downloads.

## Files from other sites (videos, images, audio)

The page runs cross-origin isolated (COEP) in the builder's preview. `fetch()` of DANDI and S3 works,
but a `<video>`, `<audio>` or `<img>` whose file is on another site (such as the archive's S3 bucket) is
**blocked unless it is requested in CORS mode**: set `crossOrigin="anonymous"` (the archive allows it).
Without it the browser reports error 4 ("format not supported"), which looks like a codec problem but
isn't. `VideoPlayer` and `AssetPreview` do this for you. Also check the codec: some cameras record HEVC (H.265), which
many browsers can't decode; `VideoPlayer` says so.

## figlets (@figlets/lib1)

For richer views use the figlets library (installed): timelines with a shared playhead, canvas plots
(rasters, PSTHs, histograms, heatmaps, scatter), units tables, 3D scenes. Docs:
`node_modules/@figlets/lib1/docs/recipes.md` and `docs/catalog.md`; examples in
`node_modules/@figlets/lib1/examples/`. The theme is dark; use `var(--fg-text)`, `var(--fg-dim)`,
`var(--fg-line)`, `var(--fg-link)`, `var(--fg-accent)` and `categoricalColor(name)` from
`@figlets/lib1/core` for colours. The app is already wrapped in `<FigletsProvider>` (one shared clock).

## Publishing

The app is published as static files under an arbitrary sub-path: use relative URLs, hash routes
(`#/…`), and prefix any localStorage keys with `dd-`.
