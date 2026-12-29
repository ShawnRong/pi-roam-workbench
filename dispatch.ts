// Which Rex session a task's agent runs in: first a remembered session of the board that is still alive, else any Rex
// session already working in the project folder, opening a new tab (window) in it; only when no session works in the
// folder does a dispatch create a new Rex session.

import { type RexRunner, type RexSession, sameFolder } from "./rex.ts";

/** What opening the agent's pane is asked for. */
export interface RexDispatchInput {
	/** The folder the agent works in (its worktree, or the project folder when it has none). */
	readonly folder: string;
	/** The project's folder: a session already working here (or in the worktree) takes the new pane. */
	readonly project?: string | undefined;
	readonly label: string;
	readonly argv: readonly string[];
	/** Sessions earlier dispatches opened: checked for one still alive before Rex's other sessions are looked at. */
	readonly remembered?: readonly string[];
}

/** Where the agent now runs: the session, its new pane, and whether an existing session was reused. */
export interface RexDispatchResult {
	readonly sessionId: string;
	readonly blockId: string;
	readonly windowId: string;
	readonly reused: boolean;
}

/** How many panes one dispatch may ask Rex about when looking for one working in the folder. */
const PROBE_LIMIT = 64;

/** Opens a new tab for the agent in an existing session for the folder when there is one, else creates a new session. */
export async function dispatchToRex(rex: RexRunner, input: RexDispatchInput): Promise<RexDispatchResult> {
	const sessions = await rex.listSessions();
	const alive = new Set(sessions.flatMap((session) => (session.sessionId === "" ? [] : [session.sessionId])));
	const budget = { left: PROBE_LIMIT };
	const remembered = unique(input.remembered ?? []).filter((sessionId) => alive.has(sessionId));

	// The board's remembered sessions belong to its folder: reuse one that is still alive with a new tab.
	for (const sessionId of remembered) {
		try {
			const opened = await rex.openPane({
				sessionId,
				label: input.label,
				folder: input.folder,
				argv: input.argv,
			});
			return { sessionId, blockId: opened.blockId, windowId: opened.windowId, reused: true };
		} catch {
			// The session went away or refused the new tab: look further, then open a new session.
		}
	}

	// Any other session with a pane working in the project (or in this card's worktree): open a new tab in it, not a
	// new session. A card's worktree lies inside or beside the project folder, so both are looked for.
	for (const session of sessions) {
		if (remembered.includes(session.sessionId)) continue;
		if (!(await sessionInFolder(rex, session, input.folder, input.project, budget))) continue;
		try {
			const opened = await rex.openPane({
				sessionId: session.sessionId,
				label: input.label,
				folder: input.folder,
				argv: input.argv,
			});
			return { sessionId: session.sessionId, blockId: opened.blockId, windowId: opened.windowId, reused: true };
		} catch {
			// It refused the new tab: keep looking.
		}
	}

	const created = await rex.createSession({ label: input.label, folder: input.folder, argv: input.argv });
	return { sessionId: created.sessionId, blockId: created.blockId, windowId: created.windowId, reused: false };
}

/** Whether any pane in `session` is currently working in `folder` (or in `project`, the folder it belongs to). */
async function sessionInFolder(
	rex: RexRunner,
	session: RexSession,
	folder: string,
	project: string | undefined,
	budget: { left: number },
): Promise<boolean> {
	let blocks: readonly { readonly blockId: string }[];
	try {
		blocks = await rex.listBlocks(session.sessionId);
	} catch {
		return false;
	}
	for (const block of blocks) {
		if (budget.left <= 0) break;
		budget.left -= 1;
		const here = await rex.blockFolder(session.sessionId, block.blockId);
		if (here === undefined) continue;
		if (sameFolder(here, folder)) return true;
		if (project !== undefined && project !== "" && sameFolder(here, project)) return true;
	}
	return false;
}

function unique(values: readonly string[]): string[] {
	return [...new Set(values.filter((value) => value !== ""))];
}
