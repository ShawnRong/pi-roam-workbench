// The task board on the page: its kind's look and view, the page hold that keeps one Task thing in every project
// below Pi, and the Task pane a session's "+" menu offers. A thing kind with a view of its own is its level's content in
// the coding rail (target §20), drawn at the top of the level, before its sessions, so each project shows its "Task"
// row there; the pane shows the same board in a session's area, beside its chat.

import { defineFacet, PI_WORKSPACE, Translations, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	MenuBookIcon,
	pageHold,
	TaskAltIcon,
	thingPage,
	useAction,
	useHost,
	useMakeIn,
	useSelection,
	useThings,
} from "@earendil-works/pi-roam/v1/web";
import { SessionParts, sidePart } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect } from "react";
import { AdrPaneView } from "./adr-pane.tsx";
import { AdrScreen } from "./adr-screen.tsx";
import { ADR_READ, AdrKind, AdrView, Projects, TASK_READ, TaskKind, TaskView } from "./contract.ts";
import { AdrPane, TaskPane } from "./contract.web.ts";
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
	thingPage(self, AdrKind, {
		title: messages.message("adrKind"),
		icon: MenuBookIcon,
		views: [{ id: AdrView, title: messages.message("adrView"), area: "main", component: AdrScreen, read: ADR_READ }],
	});
	pageHold(self, KeepWorkbenchThings);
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
		sidePart({
			token: AdrPane,
			title: messages.message("adrPane"),
			icon: MenuBookIcon,
			component: AdrPaneView,
			keepMounted: true,
		}),
	]);
	self.contribute(Translations, messages.translations);
});

/**
 * The page's hold: every project below Pi gets one `Task` thing and one `ADR` thing, made once its things are read
 * and it has none (as the signed-in person, as the add sheet would). The make is live: a project made meanwhile gets
 * its rows too.
 */
function KeepWorkbenchThings() {
	const projects = useSelection(Projects, { workspace: PI_WORKSPACE });
	if (projects.kind !== "ready") return null;
	return (
		<>
			{projects.rows.map((row) => (
				<KeepProjectThings key={row.row} project={row.row} />
			))}
		</>
	);
}

/** One project: keeps its Task board and ADR log present. */
function KeepProjectThings({ project }: { readonly project: WorkspaceId }) {
	return (
		<>
			<KeepTask project={project} />
			<KeepAdr project={project} />
		</>
	);
}

/**
 * Tracks `(project, kind)` pairs for which this host has already initiated a `makeThing` call,
 * preventing duplicate creation across React StrictMode double-mounts or hold remounts while
 * the first RPC is still in flight. Scoped per `host` so separate test hosts stay isolated.
 */
const askedByHost = new WeakMap<object, Set<string>>();

function claimMake(host: object, key: string): boolean {
	let asked = askedByHost.get(host);
	if (asked === undefined) {
		asked = new Set();
		askedByHost.set(host, asked);
	}
	if (asked.has(key)) return false;
	asked.add(key);
	return true;
}

/** One project: makes its Task thing once, when its own things are read and none is there. */
function KeepTask({ project }: { readonly project: WorkspaceId }) {
	const host = useHost();
	const tasks = useThings(project, { kind: TaskKind, from: "here" });
	const make = useMakeIn();
	const action = useAction();
	const ready = tasks.kind === "ready";
	const has = ready && tasks.rows.length > 0;
	useEffect(() => {
		if (!ready || has) return;
		if (!claimMake(host, `${project}:${TaskKind.name}`)) return;
		void action.run((ctx) => make(project, TaskKind, { name: "Task", input: {} }, ctx));
	}, [action, has, host, make, project, ready]);
	return null;
}

/** One project: makes its ADR thing once, when its own things are read and none is there. */
function KeepAdr({ project }: { readonly project: WorkspaceId }) {
	const host = useHost();
	const adrs = useThings(project, { kind: AdrKind, from: "here" });
	const make = useMakeIn();
	const action = useAction();
	const ready = adrs.kind === "ready";
	const has = ready && adrs.rows.length > 0;
	useEffect(() => {
		if (!ready || has) return;
		if (!claimMake(host, `${project}:${AdrKind.name}`)) return;
		void action.run((ctx) => make(project, AdrKind, { name: "ADR", input: {} }, ctx));
	}, [action, has, host, make, project, ready]);
	return null;
}
