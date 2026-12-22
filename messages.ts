// The plugin's texts people read: the task kind's title and view, its tick, and what its view says.

import { workbenchPlugin } from "./plugin.ts";

export const messages = workbenchPlugin.messages({
	en: {
		tickRead: "Read",
		taskKind: "Task",
		taskView: "Tasks",
		empty: "No task yet. The workbench's tasks for this project will live here.",
	},
	de: {
		tickRead: "Lesen",
		taskKind: "Aufgabe",
		taskView: "Aufgaben",
		empty: "Noch keine Aufgabe. Hier leben die Aufgaben der Werkbank für dieses Projekt.",
	},
});
