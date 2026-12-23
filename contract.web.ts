// The workbench's names on the page: its side entry's token (target §18, `SessionParts`), the project's task board as
// a view of a session's area, offered in the area's "+" menu ("Task").

import { plugin } from "@earendil-works/pi-roam/v1/web";

/** The plugin's names on the page. */
export const workbenchWeb = plugin("workbench");

/**
 * The Task pane, a side entry of `SessionParts` at the board of the project the session works in (the project's Task
 * thing, its `workbench.task` view): one tab, its piece no part of the address (`~side/workbench.pane`).
 */
export const TaskPane = workbenchWeb.sidePart<undefined>("pane");

/**
 * The ADR pane, a side entry of `SessionParts` at the ADR log of the project the session works in (the project's ADR
 * thing, its `workbench.adr` view): one tab, its piece no part of the address (`~side/workbench.adr-pane`).
 */
export const AdrPane = workbenchWeb.sidePart<undefined>("adr-pane");
