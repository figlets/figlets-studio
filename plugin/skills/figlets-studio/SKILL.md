---
name: figlets-studio
description: Work on a Figlets Studio dashboard (an interactive dashboard for scientific data, e.g. a DANDI dandiset, NWB file or object in one, open in the user's Figlets Studio browser tab) through the figlets-studio MCP tools. Use when the user mentions Figlets Studio, their dashboard in the tab, or asks to design, change, check or publish such a dashboard.
---

# Working on a Figlets Studio dashboard

Figlets Studio runs in the user's browser. Each dashboard is a React + Vite app in an in-browser sandbox
(WebContainer), built from figlets lib1 components, with a live preview. The figlets-studio MCP tools reach
that tab through the Figlets Studio helper running on this computer; the tab runs every call.

1. **Call `status`.** It says what is open and whether the sandbox is ready. If the helper isn't running or
   the tab isn't connected, tell the user what the tool says (start the helper and connect the tab) and stop.
   If it says the user paused outside sessions, stop and tell the user.
2. **Pick the dashboard.** Work on the open one unless the user means another: `list_dashboards` and
   `open_dashboard`, or `create_dashboard` for a new subject (a dandiset, one NWB file in it, or one object
   in that file).
3. **Call `get_guide` once per dashboard** and follow it. It is what the tab's own agent works from: the
   project layout, the figlets libraries and where their docs are, the data tools, baking, speed budgets,
   and the checks to run. If the dashboard has a chat, `get_chat` shows what was asked and done there.
4. **Work with the tools, not your own file tools.** The dashboard's files exist only in the tab's sandbox:
   use `read_file`, `write_file`, `edit_file`, `run_command`, `get_dev_server_logs`, `view_preview`,
   `interact_preview`, and the data tools (`explore`, `nwb_tree`, `nwb_read`, ...).
5. **Check before you finish:** type-check, dev-server logs, and look at the preview (the guide has the
   details). Then tell the user what changed and what could come next; `post_message` puts a short note in
   the tab's chat too.
6. **Publish only when asked** (`publish`): it makes a new public figpack URL each time.

The user can watch the tab while you work: your calls appear in its chat, and it has a Stop button that
pauses outside sessions. While the tab's own agent is working on the dashboard, only reads go through; wait
and try again.
