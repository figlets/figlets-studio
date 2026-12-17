import { DandisetDescription, Loaded, useDandiset } from "@figlets/lib1/dandi";

export function AboutPanel() {
  const meta = useDandiset();
  return <Loaded state={meta}>{(m) => <DandisetDescription meta={m} />}</Loaded>;
}
