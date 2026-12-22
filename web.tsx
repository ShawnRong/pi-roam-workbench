// The task board on the page: its kind's look and view, the page hold that keeps one Task thing in every project
// below Pi, and the Task pane a session's "+" menu offers. A thing kind with a view of its own is its level's content in
// the coding rail (target §20), drawn at the top of the level, before its sessions, so each project shows its "Task"
// row there; the pane shows the same board in a session's area, beside its chat.

import { defineFacet, PI_WORKSPACE, Translations, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	pageHold,
	TaskAltIcon,
	thingPage,
	useAction,
	useMakeIn,
	useSelection,
	useThings,
} from "@earendil-works/pi-roam/v1/web";
import { SessionParts, sidePart } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useRef } from "react";
import { Projects, TASK_READ, TaskKind, TaskView } from "./contract.ts";
import { TaskPane } from "./contract.web.ts";
import { messages } from "./messages.ts";
import { TaskPaneView } from "./task-pane.tsx";
import { TaskScreen } from "./task-screen.tsx";

export default defineFacet((_host, self) => {
	thingPage(self, TaskKind, {
		title: messages.message("taskKind"),
		icon: TaskAltIcon,
		views: [
			{ id: TaskView, title: messages.message("taskView"), area: "main", component: TaskScreen, read: TASK_READ },
		],
	});
	pageHold(self, KeepTasks);
	self.contribute(SessionParts, [
		sidePart({
			token: TaskPane,
			title: messages.message("taskPane"),
			icon: TaskAltIcon,
			component: TaskPaneView,
			// Drawing it again drops the board's view (List, Board, Plan), its search and its Display: kept mounted while
			// another view of the area shows.
			keepMounted: true,
		}),
	]);
	self.contribute(Translations, messages.translations);
});

/**
 * The page's hold: every project below Pi gets one `Task` thing, made for it once its things are read and it has none
 * (as the signed-in person, as the add sheet would). The make is live: a project made meanwhile gets its row too.
 */
function KeepTasks() {
	const projects = useSelection(Projects, { workspace: PI_WORKSPACE });
	if (projects.kind !== "ready") return null;
	return (
		<>
			{projects.rows.map((row) => (
				<KeepTask key={row.row} project={row.row} />
			))}
		</>
	);
}

/** One project: makes its Task thing once, when its own things are read and none is there. */
function KeepTask({ project }: { readonly project: WorkspaceId }) {
	const tasks = useThings(project, { kind: TaskKind, from: "here" });
	const make = useMakeIn();
	const action = useAction();
	const asked = useRef(false);
	const ready = tasks.kind === "ready";
	const has = ready && tasks.rows.length > 0;
	useEffect(() => {
		if (asked.current || !ready || has) return;
		asked.current = true;
		void action.run((ctx) => make(project, TaskKind, { name: "Task", input: {} }, ctx));
	}, [action, has, make, project, ready]);
	return null;
}
