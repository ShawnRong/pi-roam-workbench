// What Rex reports of a dispatched agent, folded: the Program Status Protocol's records (OSC 7501) go into one
// phase per block, and each line of `rex events --json` is read for what it says about a block. Pure: the watcher
// and the tests read a block's phase and its message without a Rex.

import { BLOCKED_KINDS, type BlockedKind, type DispatchPhase } from "./domain.ts";

/** One program status record as Rex keeps it: `state` and, when blocked, what the agent waits for. */
export interface StatusRecord {
	readonly id?: string;
	readonly state: string;
	readonly kind?: string;
	readonly msg?: string;
	readonly title?: string;
	readonly app?: string;
	readonly effective_app?: string;
	readonly ownerPid?: number;
	/** When the record was written (an ISO time); ties in the fold go to the latest. */
	readonly updated_at?: string;
}

/** The states a block's records fold to, highest priority first (docs/rex-dispatch.md §2). */
const PRIORITY = ["blocked", "error", "working", "done", "idle"] as const;

/** What a block's `idle` record means after it was working or blocked: the person interrupted the agent in Rex. */
export const INTERRUPTED_MESSAGE = "interrupted in Rex";

type FoldState = (typeof PRIORITY)[number];

/** What a block's records say: the phase and, blocked, the kind and the message a person reads. */
export interface Folded {
	readonly phase: DispatchPhase;
	readonly blockedKind?: BlockedKind;
	readonly message: string;
	/** The program's exit status, when its exit ended the run. */
	readonly exitCode?: number;
	/** Whether the run went quiet while working (the stall rule), not an error the agent reported. */
	readonly stalled?: true;
	/** Active background tasks reported under non-root record ids (`r.id !== ""` with `state === "working"`). */
	readonly background?: readonly string[];
}

/** Optional agent process metadata collected from status records (for matching local transcripts). */
export interface BlockMeta {
	readonly ownerPid?: number;
	readonly app?: string;
	readonly updatedAt?: string;
}

/** What one line of `rex events --json` tells about a block (or its session). */
export type BlockChange =
	| { readonly kind: "status"; readonly id: string; readonly record: StatusRecord }
	| { readonly kind: "removed"; readonly ids: readonly string[] }
	| { readonly kind: "exited"; readonly exitCode: number; readonly error?: string }
	| { readonly kind: "closed"; readonly reason: string }
	| { readonly kind: "session-destroyed" };

/** One event read: the block it is about (none for a session's end), its session, and what changed. */
export interface RexEvent {
	readonly sessionId?: string;
	readonly blockId?: string;
	readonly change: BlockChange;
}

/** The fold's one state from a block's records: the highest state present, ties to the latest record. */
export function foldRecords(
	records: readonly StatusRecord[],
): { readonly state: FoldState; readonly record: StatusRecord } | undefined {
	let best:
		| { readonly state: FoldState; readonly record: StatusRecord; readonly rank: number; readonly at: number }
		| undefined;
	for (const record of records) {
		const rank = PRIORITY.indexOf(record.state as FoldState);
		if (rank < 0) continue;
		const at = timeOf(record.updated_at);
		if (best === undefined || rank < best.rank || (rank === best.rank && at >= best.at)) {
			best = { state: record.state as FoldState, record, rank, at };
		}
	}
	return best === undefined ? undefined : { state: best.state, record: best.record };
}

/** A block's status over its life: its records by id, the phase they fold to, and its end. */
export class BlockStatus {
	#records = new Map<string, StatusRecord>();
	/** The phase an end fixed (done on exit 0, error on a failure): the records no longer decide. */
	#ended: Folded | undefined;
	/** Whether the block's records last said it was working or blocked: an `idle` after that is an interruption. */
	#active = false;

	/** Replaces the records with Rex's snapshot: program_status leaves ids out on the root record. */
	snapshot(records: readonly StatusRecord[]): void {
		this.#records = new Map(
			records.map((record, at) => {
				const key = record.id !== undefined ? record.id : at === 0 ? "" : `#${at}`;
				return [key, record];
			}),
		);
		this.#ended = undefined;
		this.#active = active(foldRecords(records)?.state);
	}

	/** Applies one change: the records change, or the block ended. */
	apply(change: BlockChange): void {
		switch (change.kind) {
			case "status":
				this.#records.set(change.id, change.record);
				this.#ended = undefined;
				this.#track();
				return;
			case "removed":
				if (change.ids.length === 0) this.#records.clear();
				for (const id of change.ids) this.#records.delete(id);
				this.#track();
				return;
			case "exited":
				this.#ended =
					change.exitCode === 0
						? { phase: "done", message: "", exitCode: 0 }
						: { phase: "error", message: `exit code ${change.exitCode}`, exitCode: change.exitCode };
				return;
			case "closed": {
				// A program that ended first (its exit, or its own done or error) keeps what it said.
				if (ended(this.folded)) return;
				const reason = change.reason === "" || change.reason === "request" ? "" : ` (${change.reason})`;
				this.#ended = { phase: "error", message: `the pane closed${reason}` };
				return;
			}
			case "session-destroyed":
				if (ended(this.folded)) return;
				this.#ended = { phase: "error", message: "the session is gone" };
				return;
		}
	}

	/** No word for long while working: an error the block's next word overrides (docs/rex-dispatch.md §5.6). */
	stalled(message: string): void {
		if (this.#ended !== undefined) return;
		if (this.folded?.phase !== "working") return;
		this.#ended = { phase: "error", message, stalled: true };
	}

	/** Keeps `#active`: the last non-idle state was working or blocked, and idle may follow. */
	#track(): void {
		const state = foldRecords([...this.#records.values()])?.state;
		if (state === "working" || state === "blocked") this.#active = true;
		else if (state !== "idle") this.#active = false;
	}

	/**
	 * What the block says now: its end when it ended, else its records folded. An `idle` record is no phase of its own:
	 * at a fresh start or after a finished turn it says nothing, but after the block was working or blocked it is the
	 * person interrupting the agent in Rex, and the run waits on them (blocked, with `INTERRUPTED_MESSAGE`).
	 */
	get folded(): Folded | undefined {
		if (this.#ended !== undefined) return this.#ended;
		const folded = foldRecords([...this.#records.values()]);
		if (folded === undefined) return undefined;
		if (folded.state === "idle") {
			return this.#active ? { phase: "blocked", message: INTERRUPTED_MESSAGE } : undefined;
		}
		const record = folded.record;
		const blockedKind = folded.state === "blocked" ? blockedKindOf(record.kind) : undefined;
		const background: string[] = [];
		for (const [id, item] of this.#records) {
			if (id !== "" && item.state === "working") {
				const label = (item.title ?? item.msg ?? "").trim();
				if (label !== "") background.push(label);
			}
		}
		return {
			phase: folded.state,
			...(blockedKind === undefined ? {} : { blockedKind }),
			message: (record.msg ?? "").trim(),
			...(background.length === 0 ? {} : { background }),
		};
	}

	/** Owning process metadata from the block's records (PID, app name, latest timestamp). */
	get meta(): BlockMeta {
		const folded = foldRecords([...this.#records.values()]);
		let ownerPid = folded?.record.ownerPid;
		let app = folded?.record.effective_app ?? folded?.record.app;
		const updatedAt = folded?.record.updated_at;
		for (const item of this.#records.values()) {
			if (ownerPid === undefined && item.ownerPid !== undefined) ownerPid = item.ownerPid;
			if (app === undefined) app = item.effective_app ?? item.app;
		}
		return {
			...(ownerPid === undefined ? {} : { ownerPid }),
			...(app === undefined ? {} : { app }),
			...(updatedAt === undefined ? {} : { updatedAt }),
		};
	}
}

/** Reads one line of `rex events --json` (docs/rex-dispatch.md §1): what it says, if anything about a block. */
export function readRexEvent(value: unknown): RexEvent | undefined {
	const top = record(value);
	const type = stringOf(top?.type);
	const payload = record(top?.payload);
	if (type === "session_destroyed") {
		const sessionId = stringOf(payload?.session_id);
		return sessionId === undefined ? undefined : { sessionId, change: { kind: "session-destroyed" } };
	}
	if (type !== "session_event") return undefined;
	const sessionId = stringOf(payload?.session_id);
	const inner = record(payload?.event);
	const innerType = stringOf(inner?.type);
	const innerPayload = record(inner?.payload);
	if (innerType === "block_closed") {
		const blockId = stringOf(innerPayload?.block_id);
		if (blockId === undefined) return undefined;
		const reason = stringOf(innerPayload?.reason) ?? "";
		return withSession(sessionId, { blockId, change: { kind: "closed", reason } });
	}
	if (innerType !== "block_event") return undefined;
	// Only a terminal's own block events are a program's status (and its exit).
	if (stringOf(innerPayload?.creator_name) !== "com.superlogical.terminal") return undefined;
	const blockId = stringOf(innerPayload?.block_id);
	const name = stringOf(innerPayload?.name);
	const body = record(innerPayload?.payload);
	if (blockId === undefined || name === undefined) return undefined;
	switch (name) {
		case "program_status_changed": {
			const status = statusRecord(body?.record);
			if (status === undefined) return undefined;
			const id = stringOf(body?.id) ?? "";
			return withSession(sessionId, { blockId, change: { kind: "status", id, record: status } });
		}
		case "program_status_removed": {
			const ids = Array.isArray(body?.ids) ? body.ids.filter((one): one is string => typeof one === "string") : [];
			return withSession(sessionId, { blockId, change: { kind: "removed", ids } });
		}
		case "child_exited": {
			const exitCode = typeof body?.exit_code === "number" ? body.exit_code : 0;
			const error = stringOf(body?.error);
			return withSession(sessionId, {
				blockId,
				change: { kind: "exited", exitCode, ...(error === undefined ? {} : { error }) },
			});
		}
		default:
			return undefined;
	}
}

/** Whether a phase is an end a later close leaves alone. */
function ended(folded: Folded | undefined): boolean {
	return folded !== undefined && (folded.phase === "done" || folded.phase === "error");
}

/** Whether a folded state is an agent at work (or waiting on a person): idle after it is an interruption. */
function active(state: FoldState | undefined): boolean {
	return state === "working" || state === "blocked";
}

/** How a status record's kind reads, when the protocol knows it. */
export function blockedKindOf(kind: string | undefined): BlockedKind | undefined {
	return (BLOCKED_KINDS as readonly string[]).includes(kind ?? "") ? (kind as BlockedKind) : undefined;
}

function withSession(sessionId: string | undefined, event: Omit<RexEvent, "sessionId">): RexEvent {
	return sessionId === undefined ? event : { ...event, sessionId };
}

function statusRecord(value: unknown): StatusRecord | undefined {
	const one = record(value);
	const state = stringOf(one?.state);
	if (one === undefined || state === undefined || state === "") return undefined;
	const kind = stringOf(one.kind);
	// Rex's snapshots and events have used both names for the message; the fold keeps `msg` either way.
	const msg = stringOf(one.msg) ?? stringOf(one.message);
	const title = stringOf(one.title);
	const app = stringOf(one.app);
	const effectiveApp = stringOf(one.effective_app);
	const owner = record(one.owner);
	const ownerPid = typeof owner?.pid === "number" && owner.pid > 0 ? owner.pid : undefined;
	const updatedAt = stringOf(one.updated_at);
	return {
		state,
		...(kind === undefined ? {} : { kind }),
		...(msg === undefined ? {} : { msg }),
		...(title === undefined ? {} : { title }),
		...(app === undefined ? {} : { app }),
		...(effectiveApp === undefined ? {} : { effective_app: effectiveApp }),
		...(ownerPid === undefined ? {} : { ownerPid }),
		...(updatedAt === undefined ? {} : { updated_at: updatedAt }),
	};
}

function timeOf(text: string | undefined): number {
	if (text === undefined) return 0;
	const at = Date.parse(text);
	return Number.isNaN(at) ? 0 : at;
}

function record(value: unknown): Record<string, unknown> | undefined {
	if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
	return value as Record<string, unknown>;
}

function stringOf(value: unknown): string | undefined {
	return typeof value === "string" ? value : undefined;
}
