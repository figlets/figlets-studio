import { BarList, Loaded, SummaryStats, tally, useAssets, useDandiset, parsePath } from "@figlets/lib1/dandi";

/** Headline numbers, plus how the files split by type. */
export function GlancePanel() {
  const meta = useDandiset();
  const assets = useAssets();
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <Loaded state={meta}>{(m) => <SummaryStats meta={m} />}</Loaded>
      <Loaded state={assets} label={`Listing files… ${assets.progress[0] || ""}`}>
        {(list) => <BarList items={tally(list, (a) => parsePath(a.path).suffix ?? parsePath(a.path).ext)} />}
      </Loaded>
    </div>
  );
}
