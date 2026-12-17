import { NwbTree } from "@figlets/lib1/dandi";
import { SUBJECT } from "../subject";

/** The file's groups and datasets (click a group to expand it); starts at the object's parent when focused. */
export function ContentsPanel() {
  const parent = SUBJECT.objectPath ? SUBJECT.objectPath.replace(/\/[^/]+\/?$/, "") || "/" : "/";
  return <NwbTree assetId={SUBJECT.assetId} root={parent} />;
}
