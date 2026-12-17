import { AssetTable, Loaded, useAssets } from "@figlets/lib1/dandi";

export function FilesPanel() {
  const assets = useAssets();
  const [n, total] = assets.progress;
  return (
    <Loaded state={assets} label={total ? `Listing files… ${n.toLocaleString()} of ${total.toLocaleString()}` : "Listing files…"}>
      {(list) => <AssetTable assets={list} />}
    </Loaded>
  );
}
