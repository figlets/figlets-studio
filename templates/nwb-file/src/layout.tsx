// What the dashboard shows: a list of panels on a 12-column grid. Each panel is a component in src/panels/.
import type { PanelSpec } from "@figlets/lib1/dandi";
import { DASHBOARD } from "./dashboard.config";
import { SessionPanel } from "./panels/SessionPanel";
import { ObjectPanel } from "./panels/ObjectPanel";
import { ContentsPanel } from "./panels/ContentsPanel";

const focused = !!DASHBOARD.objectPath;

export const panels: PanelSpec[] = [
  ...(focused ? [{ id: "object", title: DASHBOARD.objectPath, span: 12, render: () => <ObjectPanel /> } satisfies PanelSpec] : []),
  { id: "session", title: "Session", span: 5, render: () => <SessionPanel /> },
  { id: "contents", title: focused ? "Around it in the file" : "File contents", span: 7, render: () => <ContentsPanel /> },
];
