// The project's task board in a session's area: the view behind the "Task" entry of the area's "+" menu. A session's
// parent is its project (`pi.coding.project`) or Global; the board is that project's Task thing, drawn by its kind's
// own view (`workbench.task`), so the session shows the same board the rail's Task row opens.

import { Skeleton, Text } from "@earendil-works/elanor-react";
import type { SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import {
	ErrorLine,
	HostedView,
	NotAvailable,
	useMessages,
	useThings,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { TaskKind, TaskView } from "./contract.ts";
import { messages } from "./messages.ts";
import styles from "./task.module.css";

/** What the pane reads of a workspace: its info (the kind and the parent that say whose board it is). */
const INFO = ["info"] as const;

/** The board's piece is no part of the address: its view (List, Board, Plan), search and display live in the page. */
const NO_PIECE = (): void => undefined;

/** The task board of the project session `session` works in, drawn in the session's area. */
export function TaskPaneView({ session }: { readonly session: SessionId }) {
	const here = useWorkspace(session, INFO);
	if (here.kind === "failed") return <ErrorLine text={here.error} />;
	if (here.kind === "unavailable") return <NotAvailable />;
	if (here.kind === "loading") return <Skeleton data-task-pane-loading="" />;
	return <InProject parent={here.held.data.info.parent} />;
}

/** The board of `parent`: a project's only, none for a session at Global (its parent is not a project). */
function InProject({ parent }: { readonly parent: WorkspaceId | null }) {
	const { t } = useMessages(messages);
	const place = useWorkspace(parent ?? undefined, INFO);
	if (parent === null) return <Note text={t("noProject")} />;
	if (place.kind === "failed") return <ErrorLine text={place.error} />;
	if (place.kind === "unavailable") return <NotAvailable />;
	if (place.kind === "loading") return <Skeleton data-task-pane-loading="" />;
	const info = place.held.data.info;
	if (info.kind !== Project.name) return <Note text={t("noProject")} />;
	return <Board project={info.workspace} />;
}

/** `project`'s Task thing drawn by its kind's view: it says "Not available" where the reader may not see the thing. */
function Board({ project }: { readonly project: WorkspaceId }) {
	const { t } = useMessages(messages);
	const things = useThings(project, { kind: TaskKind, from: "here" });
	if (things.kind === "failed") return <ErrorLine text={things.error} />;
	if (things.kind === "unavailable") return <NotAvailable />;
	if (things.kind === "loading") return <Skeleton data-task-pane-loading="" />;
	const board = things.rows.find((row) => row.kind === TaskKind.name);
	if (board === undefined) return <Note text={t("noBoard")} />;
	return (
		<HostedView
			onPiece={NO_PIECE}
			piece={[]}
			target={{ kind: "thing", workspace: project, thing: board.thing }}
			view={TaskView}
		/>
	);
}

/** A line in the board's place, where there is no board to draw. */
function Note({ text }: { readonly text: string }) {
	return (
		<Text className={styles.empty} data-task-pane-note="">
			{text}
		</Text>
	);
}
