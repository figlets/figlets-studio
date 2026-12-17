// What the dashboard shows. `overview` is the front page (the whole dandiset); `assetPage` is the page
// for one file (usually one NWB session), opened from the files table or any link to #/asset/<asset_id>.
// Each panel is a component in src/panels/ (overview) or src/session/ (one file).
import type { PanelSpec } from "@figlets/lib1/dandi";
import { AboutPanel } from "./panels/AboutPanel";
import { GlancePanel } from "./panels/GlancePanel";
import { FilesPanel } from "./panels/FilesPanel";
import { PeoplePanel } from "./panels/PeoplePanel";
import { ResourcesPanel } from "./panels/ResourcesPanel";
import { FileInfoPanel } from "./session/FileInfoPanel";
import { FileContentsPanel } from "./session/FileContentsPanel";

export const overview: PanelSpec[] = [
  { id: "about", title: "About this dandiset", span: 8, render: () => <AboutPanel /> },
  { id: "glance", title: "At a glance", span: 4, render: () => <GlancePanel /> },
  { id: "files", title: "Files", span: 12, render: () => <FilesPanel /> },
  { id: "people", title: "Contributors", span: 6, render: () => <PeoplePanel /> },
  { id: "resources", title: "Related resources", span: 6, render: () => <ResourcesPanel /> },
];

export type AssetRef = { assetId: string; path?: string };

export function assetPage(asset: AssetRef): PanelSpec[] {
  return [
    { id: "file", title: "File", span: 12, render: () => <FileInfoPanel asset={asset} /> },
    { id: "contents", title: "Contents", span: 12, render: () => <FileContentsPanel asset={asset} /> },
  ];
}
