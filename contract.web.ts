// The workbench's names on the page: its side entry's token (target §18, `SessionParts`), the project's ADR log as a
// view of a session's area, offered in the area's "+" menu ("ADR").

import { plugin } from "@earendil-works/pi-roam/v1/web";

/** The plugin's names on the page. */
export const workbenchWeb = plugin("workbench");

/**
 * The ADR pane, a side entry of `SessionParts` at the ADR log of the project the session works in (the project's ADR
 * thing, its `workbench.adr` view): one tab, its piece no part of the address (`~side/workbench.adr-pane`).
 */
export const AdrPane = workbenchWeb.sidePart<undefined>("adr-pane");
