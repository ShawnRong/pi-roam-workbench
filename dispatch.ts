// Which Rex session a task's agent runs in: the one already working in the project folder gets a new pane (split
// below a pane there), else the session the board remembers for the folder, else a new session. The board keeps the
// `sessionId` of every dispatch, so a later dispatch checks those first and then looks through Rex's other sessions for
// a pane working in the same folder.

import { type RexRunner, type RexSession, sameFolder } from "./rex.ts";

/** What opening the agent's pane is asked for. */
export interface RexDispatchInput {
	/** The project folder the agent works in. */
	readonly folder: string;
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
const PROBE_LIMIT = 24;

/** Opens the agent's pane for a task: an existing session for the folder when there is one, else a new session. */
export async function dispatchToRex(rex: RexRunner, input: RexDispatchInput): Promise<RexDispatchResult> {
	const sessions = await rex.listSessions();
	const alive = new Set(sessions.flatMap((session) => (session.sessionId === "" ? [] : [session.sessionId])));
	const budget = { left: PROBE_LIMIT };
	const remembered = unique(input.remembered ?? []).filter((sessionId) => alive.has(sessionId));

	// The board's remembered sessions belong to its folder: reuse one that is still alive, splitting below a pane in
	// the folder when there is one and opening a window otherwise.
	for (const sessionId of remembered) {
		const found = await probe(rex, sessionId, input.folder, budget);
		try {
			const opened = await rex.openPane({
				sessionId,
				...(found.blockId === undefined ? {} : { anchorBlockId: found.blockId }),
				label: input.label,
				folder: input.folder,
				argv: input.argv,
			});
			return { sessionId, blockId: opened.blockId, windowId: opened.windowId, reused: true };
		} catch {
			// The session went away or refused the split: look further, then open a new session.
		}
	}

	// Any other session with a pane working in the same folder: a new pane beside it, not a new session.
	for (const session of sessions) {
		if (remembered.includes(session.sessionId)) continue;
		const found = await probe(rex, session, input.folder, budget);
		if (!found.inFolder || found.blockId === undefined) continue;
		try {
			const opened = await rex.openPane({
				sessionId: session.sessionId,
				anchorBlockId: found.blockId,
				label: input.label,
				folder: input.folder,
				argv: input.argv,
			});
			return { sessionId: session.sessionId, blockId: opened.blockId, windowId: opened.windowId, reused: true };
		} catch {
			// It refused the split: keep looking.
		}
	}

	const created = await rex.createSession({ label: input.label, folder: input.folder, argv: input.argv });
	return { sessionId: created.sessionId, blockId: created.blockId, windowId: created.windowId, reused: false };
}

/** What one session says about the folder: whether a pane works in it, and a pane to split below (preferring that one). */
async function probe(
	rex: RexRunner,
	session: RexSession | string,
	folder: string,
	budget: { left: number },
): Promise<{ readonly blockId: string | undefined; readonly inFolder: boolean }> {
	const sessionId = typeof session === "string" ? session : session.sessionId;
	let blocks: readonly { readonly blockId: string }[];
	try {
		blocks = await rex.listBlocks(sessionId);
	} catch {
		return { blockId: undefined, inFolder: false };
	}
	const first = blocks[0]?.blockId;
	for (const block of blocks) {
		if (budget.left <= 0) break;
		budget.left -= 1;
		const here = await rex.blockFolder(sessionId, block.blockId);
		if (here !== undefined && sameFolder(here, folder)) return { blockId: block.blockId, inFolder: true };
	}
	return { blockId: first, inFolder: false };
}

function unique(values: readonly string[]): string[] {
	return [...new Set(values.filter((value) => value !== ""))];
}
