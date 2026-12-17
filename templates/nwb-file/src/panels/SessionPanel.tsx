import { NwbSessionInfo } from "@figlets/lib1/dandi";
import { SUBJECT } from "../subject";

/** Session and subject metadata, read from the file. */
export function SessionPanel() {
  return <NwbSessionInfo assetId={SUBJECT.assetId} />;
}
