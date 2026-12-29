// The project's ADR log in a session's area: the view behind the "ADR" entry of the area's "+" menu. Mirrors
// `task-pane.tsx`: resolves the session's parent project and hosts that project's ADR thing in its `workbench.adr` view.

import { EmptyState, Skeleton } from "@earendil-works/elanor-react";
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
import { AdrKind, AdrView } from "./contract.ts";
import { messages } from "./messages.ts";

/** What the pane reads of a workspace: its info (kind and parent). */
const INFO = ["info"] as const;

/** The ADR view's piece is no part of the address: selection and search live in the page. */
const NO_PIECE = (): void => undefined;

/** The ADR log of the project session `session` works in, drawn in the session's area. */
export function AdrPaneView({ session }: { readonly session: SessionId }) {
	const here = useWorkspace(session, INFO);
	if (here.kind === "failed") return <ErrorLine text={here.error} />;
	if (here.kind === "unavailable") return <NotAvailable />;
	if (here.kind === "loading") return <Skeleton data-adr-pane-loading="" />;
	return <InProject parent={here.held.data.info.parent} />;
}

/** The ADR log of `parent`: a project's only, none for a session at Global. */
function InProject({ parent }: { readonly parent: WorkspaceId | null }) {
	const { t } = useMessages(messages);
	const place = useWorkspace(parent ?? undefined, INFO);
	if (parent === null) return <Note text={t("adrNoProject")} />;
	if (place.kind === "failed") return <ErrorLine text={place.error} />;
	if (place.kind === "unavailable") return <NotAvailable />;
	if (place.kind === "loading") return <Skeleton data-adr-pane-loading="" />;
	const info = place.held.data.info;
	if (info.kind !== Project.name) return <Note text={t("adrNoProject")} />;
	return <AdrLog project={info.workspace} />;
}

/** `project`'s ADR thing drawn by its kind's view. */
function AdrLog({ project }: { readonly project: WorkspaceId }) {
	const { t } = useMessages(messages);
	const things = useThings(project, { kind: AdrKind, from: "here" });
	if (things.kind === "failed") return <ErrorLine text={things.error} />;
	if (things.kind === "unavailable") return <NotAvailable />;
	if (things.kind === "loading") return <Skeleton data-adr-pane-loading="" />;
	const log = things.rows.find((row) => row.kind === AdrKind.name);
	if (log === undefined) return <Note text={t("adrNoLog")} />;
	return (
		<HostedView
			onPiece={NO_PIECE}
			piece={[]}
			target={{ kind: "thing", workspace: project, thing: log.thing }}
			view={AdrView}
		/>
	);
}

/** A note in the ADR log's place, where there is no ADR log to draw. */
function Note({ text }: { readonly text: string }) {
	return (
		<EmptyState.Root data-adr-pane-note="">
			<EmptyState.Body>
				<EmptyState.Copy>
					<EmptyState.Title level={2}>{text}</EmptyState.Title>
				</EmptyState.Copy>
			</EmptyState.Body>
		</EmptyState.Root>
	);
}
