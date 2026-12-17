import { AssetPreview } from "@figlets/lib1/dandi";
import type { AssetRef } from "../layout";

/**
 * The file itself, shown the best way its type allows: an NWB file's contents tree, an OME-Zarr image in
 * a slice viewer, a NIfTI header, a video, JSON/TSV/Markdown text.
 */
export function FileContentsPanel({ asset }: { asset: AssetRef }) {
  return <AssetPreview assetId={asset.assetId} path={asset.path} />;
}
