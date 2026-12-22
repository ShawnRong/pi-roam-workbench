// The workbench's task board: the thing kind `workbench.task`, one thing in each project workspace (its row draws at
// the top of the project in the coding rail: a thing kind with a view of its own is a level's content, drawn before
// the level's sessions), and the selection of projects (every `pi.coding.project` below Pi) that the page walks to
// keep one there.

import { editor, viewer } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { messages } from "./messages.ts";
import { workbenchPlugin } from "./plugin.ts";

/** A task board's view (`workbench.task`). */
export const TaskView = workbenchPlugin.view("task");

/** A project's task board: a thing living in the project workspace, named "Task" in the rail. */
export const TaskKind = workbenchPlugin.thing("task", {
	version: 1,
	make: { atLeast: editor },
	state: {},
	ticks: {
		read: { label: messages.message("tickRead"), gives: [], atLeast: viewer },
	},
});

/** Every project below Pi, by name: the page keeps a Task thing in each (a project's `Task` row). */
export const Projects = workbenchPlugin.selection("projects", {
	kinds: [Project],
	depth: "below",
	sort: [{ by: "name", dir: "asc" }],
});
