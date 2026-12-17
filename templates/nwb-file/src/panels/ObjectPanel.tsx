import { NwbObjectInfo } from "@figlets/lib1/dandi";
import { SUBJECT } from "../subject";

/** The object this dashboard is about: its type, description, attributes and contents (or first values). */
export function ObjectPanel() {
  return <NwbObjectInfo assetId={SUBJECT.assetId} path={SUBJECT.objectPath} />;
}
