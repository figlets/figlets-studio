import { KeyValue, Loaded, downloadUrl, fmtBytes, neurosiftUrl, useAssetMeta, useDandisetRef } from "@figlets/lib1/dandi";
import type { AssetRef } from "../layout";

/** What DANDI knows about one file: path, size, subject, session, techniques, and where to open it. */
export function FileInfoPanel({ asset }: { asset: AssetRef }) {
  const { dandisetId, version } = useDandisetRef();
  const meta = useAssetMeta(asset.assetId);
  return (
    <Loaded state={meta} label="Reading the file's metadata…">
      {(m) => {
        const path = m.path ?? asset.path ?? "";
        const subj = m.wasAttributedTo?.[0];
        const sess = m.wasGeneratedBy?.find((g) => g.schemaKey === "Session"); // (others are e.g. DANDI's metadata generation)
        const names = (xs?: { name?: string }[]) => (xs ?? []).map((x) => x.name).filter(Boolean).join(", ");
        return (
          <KeyValue
            rows={[
              ["File", path],
              ["Size", m.contentSize ? fmtBytes(m.contentSize) : undefined],
              ["Subject", subj ? [subj.identifier, subj.species?.name, subj.sex?.name, subj.age?.value].filter(Boolean).join(" · ") : undefined],
              ["Session", sess ? [sess.name, sess.startDate ? new Date(sess.startDate).toLocaleString() : undefined].filter(Boolean).join(" · ") : undefined],
              ["Techniques", names(m.measurementTechnique) || undefined],
              ["Variables", (m.variableMeasured ?? []).map((v) => v.value).filter(Boolean).join(", ") || undefined],
              [
                "Open",
                <>
                  {path.endsWith(".nwb") && (
                    <>
                      <a href={neurosiftUrl(dandisetId, version, asset.assetId)} target="_blank" rel="noreferrer">Neurosift ↗</a>{" · "}
                    </>
                  )}
                  <a href={downloadUrl(asset.assetId)} target="_blank" rel="noreferrer">Download ↗</a>
                </>,
              ],
            ]}
          />
        );
      }}
    </Loaded>
  );
}
