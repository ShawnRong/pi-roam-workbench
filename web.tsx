// The task board on the page: its kind's look and view, and the page hold that keeps one Task thing in every project
// below Pi. A thing kind with a view of its own is its level's content in the coding rail (target §20), drawn at the
// top of the level, before its sessions, so each project shows its "Task" row there.

import { Stack, Text } from "@earendil-works/elanor-react";
import { defineFacet, PI_WORKSPACE, Translations, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	pageHold,
	TaskAltIcon,
	type ThingViewProps,
	thingPage,
	useAction,
	useMakeIn,
	useMessages,
	useSelection,
	useThings,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { useEffect, useRef } from "react";
import { Projects, TaskKind, TaskView } from "./contract.ts";
import { messages } from "./messages.ts";

export default defineFacet((_host, self) => {
	thingPage(self, TaskKind, {
		title: messages.message("taskKind"),
		icon: TaskAltIcon,
		views: [{ id: TaskView, title: messages.message("taskView"), area: "main", component: TaskScreen, read: [] }],
	});
	pageHold(self, KeepTasks);
	self.contribute(Translations, messages.translations);
});

/** What the task board reads of its project: its name. */
const INFO = ["info"] as const;

/** A project's task board: its project, and what the workbench will list here. */
function TaskScreen({ workspace }: ThingViewProps<typeof TaskKind, []>) {
	const { t } = useMessages(messages);
	const place = useWorkspace(workspace, INFO);
	const project = place.kind === "ready" ? place.held.data.info.name : "";
	return (
		<Stack data-task-screen={workspace} gap="small">
			<Text>{project}</Text>
			<Text data-task-empty="">{t("empty")}</Text>
		</Stack>
	);
}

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
