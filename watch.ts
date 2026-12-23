// The Rex side listener of the board's dispatches: one `rex events --all --json` stream and, per watched block, the
// fold of its program status records (dispatch-watch.ts). A phase that moves changes its task on the board through
// `applyDispatch` — in progress while the agent works, pending with what it waits for while it is blocked, in review
// when it is done, or pending on a failure or when it goes quiet while working. The blocks watched live in a table of
// their own, so a restart of the server (or a reload of this plugin) reads each block's `program_status` snapshot
// and carries on.

import {
	type Ctx,
	type FacetHost,
	int,
	method,
	obj,
	type PiRoamPrincipal,
	queries,
	query,
	type Reference,
	reportError,
	type Static,
	str,
	ThingId,
	until,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { TaskKind } from "./contract.ts";
import { BlockStatus, type Folded, readRexEvent } from "./dispatch-watch.ts";
import { DISPATCH_MESSAGE_MAX, DISPATCH_STALL_MS, formatElapsed } from "./domain.ts";
import { workbenchPlugin } from "./plugin.ts";
import type { RexRunner } from "./rex.ts";

/** One block a dispatch runs in, and the task whose sheet reads it. */
const WatchedBoard = obj({
	board: ThingId,
	workspace: WorkspaceId,
	number: int({ min: 1 }),
	sessionId: str({ max: 200 }),
	blockId: str({ max: 200 }),
});

/** One watched block (see `WatchedBoard`). */
type WatchedBoard = Static<typeof WatchedBoard>;

/** The blocks being followed: added when a task is dispatched, removed when its dispatch is cancelled or ends. */
const Watched = workbenchPlugin.table("watched", {
	version: 1,
	columns: {
		board: str<ThingId>(),
		workspace: str<WorkspaceId>(),
		number: int(),
		sessionId: str(),
		blockId: str(),
	},
	key: ["board", "number"],
});

/** The list of watched blocks and the two writes on it: the board's dispatch methods keep it. */
export const DispatchWatch = workbenchPlugin.local("watch", {
	version: 1,
	params: {},
	members: {
		watched: queries(WatchedBoard, { all: obj({}) }),
		add: method(
			obj({
				board: ThingId,
				workspace: WorkspaceId,
				number: int({ min: 1 }),
				sessionId: str({ max: 200 }),
				blockId: str({ max: 200 }),
			}),
		),
		remove: method(obj({ board: ThingId, number: int({ min: 1 }) })),
	},
});

/** How often the stall rule looks at the clock, in ms. */
const STALL_CHECK_MS = 30_000;

/** How long the stream waits before it starts again after `rex events` ended by itself, in ms. */
const EVENTS_RETRY_MS = 2_000;

/** What the listener keeps of one block: its fold, and the phase it last wrote to the board. */
interface Target {
	readonly row: WatchedBoard;
	readonly status: BlockStatus;
	wrote: Folded | undefined;
	/** The writes to the board, one after another. */
	queue: Promise<void>;
}

/** Serves the listener on `host`, with `rex` to run: it is live for the plugin's life. */
export function serveDispatchWatch(host: FacetHost<PiRoamPrincipal>, rex: RexRunner): void {
	host.serve(DispatchWatch, (_params, self) => {
		const watched = self.table(Watched);
		/** Bumped whenever the watched list changes: the listener takes the new list. */
		const bumped = self.writable(0);
		const bump = () => bumped.set(bumped.value + 1);
		/** Each block's fold, kept across the stream's restarts. */
		const statuses = new Map<string, BlockStatus>();
		/** A block that ended (its pane closed, its session gone): no more will be said of it, so it leaves the table. */
		const drop = async (row: WatchedBoard, ctx: Ctx<PiRoamPrincipal>) => {
			try {
				await self.tx(async (tx) => {
					tx.delete(watched, { board: row.board, number: row.number });
					return null;
				}, ctx);
			} catch (error) {
				// The plugin is ending: the table goes with it.
				reportError(`workbench: could not drop ${row.blockId} from the watch`, error, ctx);
				return;
			}
			bump();
		};

		self.onLive(async (ctx) => {
			for (;;) {
				const rows: WatchedBoard[] = [];
				for await (const row of watched.rows(query(Watched), ctx)) rows.push(row);
				const seen = bumped.value;
				// A changed list (or this loop starting again) is the list the stream follows; nothing watched, no stream.
				if (rows.length > 0) {
					const stop = new AbortController();
					const running = follow(rex, rows, statuses, (row) => drop(row, ctx), stop.signal, ctx);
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
			watched: self.queries(
				watched,
				{ map: (row) => row },
				{ all: (_args: Record<never, never>) => query(Watched) },
			),
			add: async (row, ctx) => {
				await self.tx(async (tx) => {
					tx.put(watched, row);
					return null;
				}, ctx);
				bump();
				return null;
			},
			remove: async ({ board, number }, ctx) => {
				await self.tx(async (tx) => {
					tx.delete(watched, { board, number });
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
	rows: readonly WatchedBoard[],
	statuses: Map<string, BlockStatus>,
	drop: (row: WatchedBoard) => void,
	signal: AbortSignal,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<void> {
	const byBlock = new Map<string, Target>();
	const refs = new Map<string, Reference<typeof TaskKind.contract>>();
	const heard = new Map<string, number>();
	// A block no longer watched keeps no fold (a re-dispatched task has a new one).
	const live = new Set(rows.map((row) => row.blockId));
	for (const blockId of [...statuses.keys()]) if (!live.has(blockId)) statuses.delete(blockId);

	/** The board's reference: held for this stretch of the listener, one per board (`ctx.get` is the server's own). */
	const boardOf = async (row: WatchedBoard): Promise<Reference<typeof TaskKind.contract>> => {
		const key = `${row.workspace}|${row.board}`;
		const held = refs.get(key);
		if (held !== undefined) return held;
		const params = { workspace: row.workspace, thing: row.board } as never;
		const ref = (await ctx.get(TaskKind.contract, params)) as Reference<typeof TaskKind.contract>;
		refs.set(key, ref);
		return ref;
	};

	/** Writes `target`'s phase to its task, when it moved; one write at a time per block. */
	const push = (target: Target) => {
		target.queue = target.queue.then(async () => {
			// A restarted stretch of the listener still owes the board what it saw; only the plugin's own end stops a write.
			if (ctx.abortSignal?.aborted === true) return;
			const folded = target.status.folded;
			if (folded === undefined || sameFolded(target.wrote, folded)) return;
			target.wrote = folded;
			try {
				const ref = await boardOf(target.row);
				await ref.applyDispatch!(
					{
						number: target.row.number,
						phase: folded.phase,
						...(folded.blockedKind === undefined ? {} : { blockedKind: folded.blockedKind }),
						message: folded.message.slice(0, DISPATCH_MESSAGE_MAX),
						...(folded.exitCode === undefined ? {} : { exitCode: folded.exitCode }),
					},
					ctx,
				);
			} catch (error) {
				// The board went (or refused the write): nothing more to tell it.
				reportError(`workbench: could not apply ${folded.phase} to task #${target.row.number}`, error, ctx);
			}
		});
	};

	// The snapshots first: what each block last reported, for dispatches that a restart found still running.
	await Promise.all(
		rows.map(async (row) => {
			const status = statuses.get(row.blockId) ?? new BlockStatus();
			statuses.set(row.blockId, status);
			const target: Target = { row, status, wrote: undefined, queue: Promise.resolve() };
			byBlock.set(row.blockId, target);
			heard.set(row.blockId, Date.now());
			try {
				status.snapshot(await rex.programStatus(row.sessionId, row.blockId));
			} catch (error) {
				if (!signal.aborted) reportError(`workbench: could not read ${row.blockId}'s status`, error, ctx);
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
					drop(target.row);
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
			if (event.change.kind === "closed") drop(target.row);
		},
		onEnd: (why) => {
			if (signal.aborted) return;
			reportError("workbench: rex events stopped", why, ctx);
			retry = setTimeout(() => finished.resolve(), EVENTS_RETRY_MS);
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
		wrote.exitCode === folded.exitCode
	);
}
