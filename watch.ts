// The Rex side listener of the board's dispatches: one `rex events --all --json` stream and, per watched block, the
// fold of its program status records (dispatch-watch.ts). A phase that moves is handed to the engine (`onChange`),
// which writes it onto its card — working while the agent works, blocked (asking) while it waits for a person, done
// when it is done, error on a failure or when it goes quiet while working. The blocks watched live in a table of their
// own, so a restart of the server (or a reload of this plugin) reads each block's `program_status` snapshot and carries
// on.

import {
	type Ctx,
	type FacetHost,
	method,
	nullable,
	obj,
	type PiRoamPrincipal,
	query,
	reportError,
	type Static,
	str,
	until,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { BoardId, CardId } from "./contract.ts";
import { type BlockMeta, BlockStatus, type Folded, readRexEvent } from "./dispatch-watch.ts";
import { DISPATCH_STALL_MS, formatElapsed } from "./domain.ts";
import { workbenchPlugin } from "./plugin.ts";
import type { RexPaneInfo, RexRunner } from "./rex.ts";

/** One block a dispatch runs in, and the card whose sheet reads it. */
const WatchedRun = obj({
	board: BoardId,
	workspace: WorkspaceId,
	card: CardId,
	sessionId: str({ max: 200 }),
	blockId: str({ max: 200 }),
});

/** One watched block (see `WatchedRun`). */
export type WatchedRun = Static<typeof WatchedRun>;

/** The blocks being followed: added when a card is dispatched, removed when its dispatch is cancelled or ends. */
const Watched = workbenchPlugin.table("dispatch-watched", {
	version: 1,
	columns: {
		board: str<BoardId>(),
		workspace: str<WorkspaceId>(),
		card: str<CardId>(),
		sessionId: str(),
		blockId: str(),
	},
	key: ["board", "card"],
});

/** The list of watched blocks and the two writes on it: the board's dispatch methods keep it. */
export const DispatchWatch = workbenchPlugin.local("dispatch-watch", {
	version: 1,
	params: {},
	members: {
		of: method(obj({ board: BoardId, card: CardId }), nullable(WatchedRun)),
		add: method(
			obj({
				board: BoardId,
				workspace: WorkspaceId,
				card: CardId,
				sessionId: str({ max: 200 }),
				blockId: str({ max: 200 }),
			}),
		),
		remove: method(obj({ board: BoardId, card: CardId })),
	},
});

/** How often the stall rule looks at the clock, in ms. */
const STALL_CHECK_MS = 30_000;

/** How long the stream waits before it starts again after `rex events` ended by itself, in ms. */
const EVENTS_RETRY_MS = 2_000;

/** What the listener keeps of one block: its fold, and the phase it last wrote to the board. */
interface Target {
	readonly row: WatchedRun;
	readonly status: BlockStatus;
	wrote: Folded | undefined;
	/** The writes to the board, one after another. */
	queue: Promise<void>;
}

/** What the listener tells the engine: which block moved, what it says now, optional pane details, and process meta. */
export type DispatchChange = (row: WatchedRun, folded: Folded, pane?: RexPaneInfo, meta?: BlockMeta) => void;

/** Serves the listener on `host`, with `rex` to run: it is live for the plugin's life. */
export function serveDispatchWatch(host: FacetHost<PiRoamPrincipal>, rex: RexRunner, onChange: DispatchChange): void {
	host.serve(DispatchWatch, (_params, self) => {
		const watched = self.table(Watched);
		/** Bumped whenever the watched list changes: the listener takes the new list. */
		const bumped = self.writable(0);
		const bump = () => bumped.set(bumped.value + 1);
		/** Each block's fold, kept across the stream's restarts. */
		const statuses = new Map<string, BlockStatus>();
		/** A block that ended (its pane closed, its session gone): no more will be said of it, so it leaves the table. */
		const drop = async (row: WatchedRun, ctx: Ctx<PiRoamPrincipal>) => {
			let removed = false;
			try {
				await self.tx(async (tx) => {
					// A card dispatched again has a new row under the same key: an old stretch's drop leaves it.
					const current = await tx.get(watched, { board: row.board, card: row.card });
					if (current === undefined || current === null || current.blockId !== row.blockId) return null;
					tx.delete(watched, { board: row.board, card: row.card });
					removed = true;
					return null;
				}, ctx);
			} catch (error) {
				// The plugin is ending: the table goes with it.
				reportError(`workbench: could not drop ${row.blockId} from the watch`, error, ctx);
				return;
			}
			if (removed) bump();
		};

		self.onLive(async (ctx) => {
			for (;;) {
				const rows: WatchedRun[] = [];
				for await (const row of watched.rows(query(Watched), ctx)) rows.push(row);
				const seen = bumped.value;
				// A changed list (or this loop starting again) is the list the stream follows; nothing watched, no stream.
				if (rows.length > 0) {
					const stop = new AbortController();
					const running = follow(rex, rows, statuses, onChange, (row) => drop(row, ctx), stop.signal, ctx, bump);
					try {
						await until(bumped, (value) => value !== seen, ctx);
					} finally {
						stop.abort();
						await running;
					}
				} else {
					await until(bumped, (value) => value !== seen, ctx);
				}
			}
		});

		return {
			of: (key, ctx) => self.tx(async (tx) => (await tx.get(watched, key)) ?? null, ctx),
			add: async (row, ctx) => {
				await self.tx(async (tx) => {
					tx.put(watched, row);
					return null;
				}, ctx);
				bump();
				return null;
			},
			remove: async ({ board, card }, ctx) => {
				await self.tx(async (tx) => {
					tx.delete(watched, { board, card });
					return null;
				}, ctx);
				bump();
				return null;
			},
		};
	});
}

/** Follows `rows` until `signal` aborts: the snapshots first, then the events, and the stall rule on a clock. */
async function follow(
	rex: RexRunner,
	rows: readonly WatchedRun[],
	statuses: Map<string, BlockStatus>,
	onChange: DispatchChange,
	drop: (row: WatchedRun) => Promise<void>,
	signal: AbortSignal,
	ctx: Ctx<PiRoamPrincipal>,
	restart: () => void,
): Promise<void> {
	const byBlock = new Map<string, Target>();
	const heard = new Map<string, number>();
	// A block no longer watched keeps no fold (a re-dispatched card has a new one).
	const live = new Set(rows.map((row) => row.blockId));
	for (const blockId of [...statuses.keys()]) if (!live.has(blockId)) statuses.delete(blockId);

	/** Tells the engine `target`'s phase, when it moved; one tell at a time per block. */
	const push = (target: Target) => {
		const isAborted = () => ctx.abortSignal?.aborted === true;
		target.queue = target.queue.then(async () => {
			// A restarted stretch of the listener still owes the board what it saw; only the plugin's own end stops a write.
			if (isAborted()) return;
			const folded = target.status.folded;
			if (folded === undefined || sameFolded(target.wrote, folded)) return;
			// A blocked or stalled run gets its pane's details read for a person; it never changes the phase.
			let pane: RexPaneInfo | undefined;
			if (folded.phase === "blocked" || folded.stalled === true) {
				const info = await rex.paneInfo(target.row.sessionId, target.row.blockId);
				if (isAborted()) return;
				const now = target.status.folded;
				if (now !== undefined && sameFolded(now, folded) && Object.keys(info).length > 0) pane = info;
			}
			target.wrote = folded;
			try {
				onChange(target.row, folded, pane, target.status.meta);
			} catch (error) {
				reportError(`workbench: could not apply ${folded.phase} to card ${target.row.card}`, error, ctx);
			}
		});
	};

	// Reconcile each session's watched blocks with `rex block ls`: a block that vanished while the server or the
	// stream was down is closed. A list that cannot be read decides nothing (Rex may just be away).
	const gone = new Map<string, "closed" | "session-destroyed">();
	const bySession = new Map<string, WatchedRun[]>();
	for (const row of rows) {
		const list = bySession.get(row.sessionId) ?? [];
		list.push(row);
		bySession.set(row.sessionId, list);
	}
	await Promise.all(
		[...bySession].map(async ([sessionId, sessionRows]) => {
			const list = await rex.listWatchedBlocks(sessionId);
			if (list.kind === "error") {
				if (!signal.aborted) reportError(`workbench: could not list ${sessionId}'s blocks`, list.error, ctx);
				return;
			}
			const listed = new Set(list.blocks.map((block) => block.blockId));
			for (const row of sessionRows) if (!listed.has(row.blockId)) gone.set(row.blockId, "closed");
		}),
	);

	// The snapshots first: what each block last reported, for dispatches that a restart found still running.
	await Promise.all(
		rows.map(async (row) => {
			const status = statuses.get(row.blockId) ?? new BlockStatus();
			statuses.set(row.blockId, status);
			const target: Target = { row, status, wrote: undefined, queue: Promise.resolve() };
			byBlock.set(row.blockId, target);
			heard.set(row.blockId, Date.now());
			let disappeared = gone.get(row.blockId);
			try {
				const snap = await rex.programStatus(row.sessionId, row.blockId);
				if (snap.kind === "ok") status.snapshot(snap.records);
				else if (snap.kind === "not_found") disappeared = disappeared ?? "closed";
				else if (!signal.aborted && disappeared === undefined)
					reportError(`workbench: could not read ${row.blockId}'s status`, snap.error, ctx);
			} catch (error) {
				if (!signal.aborted && disappeared === undefined)
					reportError(`workbench: could not read ${row.blockId}'s status`, error, ctx);
			}
			if (disappeared !== undefined) {
				status.apply(disappeared === "closed" ? { kind: "closed", reason: "" } : { kind: "session-destroyed" });
				push(target);
				await drop(target.row);
				return;
			}
			push(target);
		}),
	);

	// The stream: only this stretch's blocks are ours (other sessions on the machine emit the same events).
	const finished = Promise.withResolvers<void>();
	let retry: ReturnType<typeof setTimeout> | undefined;
	const stream = rex.events({
		onEvent: (value) => {
			const event = readRexEvent(value);
			if (event === undefined) return;
			if (event.change.kind === "session-destroyed") {
				for (const target of byBlock.values()) {
					if (target.row.sessionId !== event.sessionId) continue;
					target.status.apply(event.change);
					push(target);
					void drop(target.row);
				}
				return;
			}
			const target = event.blockId === undefined ? undefined : byBlock.get(event.blockId);
			if (target === undefined) return;
			heard.set(target.row.blockId, Date.now());
			target.status.apply(event.change);
			push(target);
			// The pane is gone: its last word is sent, then the block leaves the table (the list's change restarts this
			// stretch of the listener).
			if (event.change.kind === "closed") void drop(target.row);
		},
		onEnd: (why) => {
			if (signal.aborted) return;
			reportError("workbench: rex events stopped", why, ctx);
			// Wakes the outer loop: this stretch of the listener ends, and the next one reconciles and starts a new stream.
			retry = setTimeout(() => {
				if (signal.aborted) return;
				restart();
			}, EVENTS_RETRY_MS);
		},
	});
	const stall = setInterval(() => {
		const at = Date.now();
		for (const target of byBlock.values()) {
			const last = heard.get(target.row.blockId) ?? at;
			if (at - last <= DISPATCH_STALL_MS) continue;
			target.status.stalled(`no word from the agent for ${formatElapsed(DISPATCH_STALL_MS)}`);
			push(target);
		}
	}, STALL_CHECK_MS);
	const abort = () => finished.resolve();
	if (signal.aborted) finished.resolve();
	else signal.addEventListener("abort", abort, { once: true });
	try {
		await finished.promise;
	} finally {
		signal.removeEventListener("abort", abort);
		clearInterval(stall);
		if (retry !== undefined) clearTimeout(retry);
		stream.stop();
		await Promise.all([...byBlock.values()].map((target) => target.queue));
	}
}

/** Whether `wrote` already says what `folded` says. */
function sameFolded(wrote: Folded | undefined, folded: Folded): boolean {
	return (
		wrote !== undefined &&
		wrote.phase === folded.phase &&
		wrote.blockedKind === folded.blockedKind &&
		wrote.message === folded.message &&
		wrote.exitCode === folded.exitCode &&
		wrote.stalled === folded.stalled &&
		(wrote.background?.join("\0") ?? "") === (folded.background?.join("\0") ?? "")
	);
}
