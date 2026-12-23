// What Rex reports of a dispatch, read without a Rex: the fold of program status records into one phase, the lines
// of `rex events --json`, and where `rex` is looked for. Run with `npm test`.

import assert from "node:assert/strict";
import { it } from "node:test";
import { BlockStatus, foldRecords, INTERRUPTED_MESSAGE, readRexEvent } from "../dispatch-watch.ts";
import { resolveRex } from "../rex.ts";

const WORKING = { state: "working", updated_at: "2026-12-22T10:00:00.000Z" };
const BLOCKED = {
	state: "blocked",
	kind: "permission",
	msg: "approve Write: /tmp/hello.txt",
	updated_at: "2026-12-22T10:00:01.000Z",
};
const DONE = { state: "done", updated_at: "2026-12-22T10:00:02.000Z" };

it("folds a block's records to one phase: blocked, error, working, done, idle; ties to the latest", () => {
	assert.equal(foldRecords([WORKING])?.state, "working");
	assert.equal(foldRecords([WORKING, DONE])?.state, "working", "working outranks done");
	assert.equal(foldRecords([DONE, BLOCKED])?.state, "blocked", "blocked outranks all");
	assert.equal(foldRecords([WORKING, { state: "error", updated_at: WORKING.updated_at }])?.state, "error");
	assert.equal(foldRecords([{ state: "idle" }])?.state, "idle");
	assert.equal(foldRecords([]), undefined);
	// Two blocked records: the later one carries the message.
	const later = { ...BLOCKED, msg: "second", updated_at: "2026-12-22T10:00:05.000Z" };
	assert.equal(foldRecords([later, BLOCKED])?.record.msg, "second");
	assert.equal(foldRecords([BLOCKED, later])?.record.msg, "second");
});

/** A block's phase and message now (a call, so an assert's narrowing never sticks). */
function now(status: BlockStatus): unknown {
	return status.folded;
}

it("follows a block's status through its records and its end", () => {
	const status = new BlockStatus();
	assert.ok(status.folded === undefined, "nothing reported yet");
	status.snapshot([WORKING]);
	assert.deepEqual(now(status), { phase: "working", message: "" });
	status.apply({ kind: "status", id: "", record: BLOCKED });
	assert.deepEqual(now(status), { phase: "blocked", blockedKind: "permission", message: BLOCKED.msg });
	status.apply({ kind: "status", id: "", record: DONE });
	assert.deepEqual(now(status), { phase: "done", message: "" });
	// The pane closing after the agent's own end keeps the end.
	status.apply({ kind: "closed", reason: "exit" });
	assert.deepEqual(now(status), { phase: "done", message: "" });
});

it("reads idle after work as an interruption, and idle at a fresh start or after an end as nothing", () => {
	const fresh = new BlockStatus();
	fresh.apply({ kind: "status", id: "", record: { state: "idle", updated_at: WORKING.updated_at } });
	assert.equal(fresh.folded, undefined, "idle at the start is no phase");
	fresh.apply({ kind: "status", id: "", record: WORKING });
	assert.deepEqual(now(fresh), { phase: "working", message: "" });
	fresh.apply({
		kind: "status",
		id: "",
		record: { state: "idle", updated_at: "2026-12-22T10:00:05.000Z" },
	});
	assert.deepEqual(now(fresh), { phase: "blocked", message: INTERRUPTED_MESSAGE }, "Esc in Rex interrupts the run");
	fresh.apply({ kind: "status", id: "", record: { ...WORKING, updated_at: "2026-12-22T10:00:06.000Z" } });
	assert.deepEqual(now(fresh), { phase: "working", message: "" }, "a new message resumes the run");

	const finished = new BlockStatus();
	finished.apply({ kind: "status", id: "", record: DONE });
	finished.apply({ kind: "status", id: "", record: { state: "idle", updated_at: "2026-12-22T10:00:05.000Z" } });
	assert.equal(finished.folded, undefined, "idle after done says nothing");
});

it("fails a run whose program exits non-zero, whose pane closes while live, or whose session is gone", () => {
	const exited = new BlockStatus();
	exited.apply({ kind: "status", id: "", record: WORKING });
	exited.apply({ kind: "exited", exitCode: 2 });
	assert.deepEqual(exited.folded, { phase: "error", message: "exit code 2", exitCode: 2 });

	const clean = new BlockStatus();
	clean.apply({ kind: "status", id: "", record: WORKING });
	clean.apply({ kind: "exited", exitCode: 0 });
	assert.deepEqual(clean.folded, { phase: "done", message: "", exitCode: 0 });

	const closed = new BlockStatus();
	closed.apply({ kind: "status", id: "", record: WORKING });
	closed.apply({ kind: "closed", reason: "request" });
	assert.equal(closed.folded?.phase, "error");
	assert.equal(closed.folded?.message, "the pane closed");

	const gone = new BlockStatus();
	gone.apply({ kind: "status", id: "", record: WORKING });
	gone.apply({ kind: "session-destroyed" });
	assert.equal(gone.folded?.message, "the session is gone");
});

it("marks a working block stalled after silence, and lets its next word override that", () => {
	const status = new BlockStatus();
	status.apply({ kind: "status", id: "", record: WORKING });
	status.stalled("no word from the agent for 10m");
	assert.equal(status.folded?.phase, "error");
	assert.equal(status.folded?.message, "no word from the agent for 10m");
	status.apply({ kind: "status", id: "", record: DONE });
	assert.equal(status.folded?.phase, "done", "a late word reaches the ticket again");

	const blocked = new BlockStatus();
	blocked.apply({ kind: "status", id: "", record: BLOCKED });
	blocked.stalled("no word from the agent for 10m");
	assert.equal(blocked.folded?.phase, "blocked", "a block waiting on a person is not a hang");
});

it("reads the lines rex events --json prints: status, exit, close and a session's end", () => {
	const statusLine = {
		type: "session_event",
		payload: {
			session_id: "session:s",
			event: {
				type: "block_event",
				payload: {
					block_id: "block:b",
					creator_name: "com.superlogical.terminal",
					name: "program_status_changed",
					payload: { id: "", record: BLOCKED, reason: "report" },
				},
			},
		},
	};
	assert.deepEqual(readRexEvent(statusLine), {
		sessionId: "session:s",
		blockId: "block:b",
		change: {
			kind: "status",
			id: "",
			record: { state: "blocked", kind: "permission", msg: BLOCKED.msg, updated_at: BLOCKED.updated_at },
		},
	});
	const exitLine = {
		type: "session_event",
		payload: {
			session_id: "session:s",
			event: {
				type: "block_event",
				payload: {
					block_id: "block:b",
					creator_name: "com.superlogical.terminal",
					name: "child_exited",
					payload: { exit_code: 2, error: "exit status 2" },
				},
			},
		},
	};
	assert.deepEqual(readRexEvent(exitLine)?.change, { kind: "exited", exitCode: 2, error: "exit status 2" });
	const closedLine = {
		type: "session_event",
		payload: {
			session_id: "session:s",
			event: { type: "block_closed", payload: { block_id: "block:b", reason: "request" } },
		},
	};
	assert.deepEqual(readRexEvent(closedLine), {
		sessionId: "session:s",
		blockId: "block:b",
		change: { kind: "closed", reason: "request" },
	});
	assert.deepEqual(readRexEvent({ type: "session_destroyed", payload: { session_id: "session:s" } }), {
		sessionId: "session:s",
		change: { kind: "session-destroyed" },
	});
	// Another block kind's events, and events that say nothing of a block, are ignored.
	assert.equal(
		readRexEvent({
			type: "session_event",
			payload: {
				session_id: "session:s",
				event: {
					type: "block_event",
					payload: { block_id: "block:b", creator_name: "com.example.other", name: "child_exited", payload: {} },
				},
			},
		}),
		undefined,
	);
	assert.equal(readRexEvent({ type: "client_joined", payload: {} }), undefined);
});

it("finds rex where Rex puts it: REX_BIN_DIR, then PATH, then the app's own copy", () => {
	const none = () => false;
	const only =
		(...paths: string[]) =>
		(path: string) =>
			paths.includes(path);
	assert.equal(
		resolveRex({ env: { REX_BIN_DIR: "/opt/rex/bin", PATH: "/usr/bin" }, exists: only("/opt/rex/bin/rex") }),
		"/opt/rex/bin/rex",
	);
	assert.equal(
		resolveRex({
			env: { REX_BIN_DIR: "/opt/rex/bin", PATH: "/usr/bin:/usr/local/bin" },
			exists: only("/usr/local/bin/rex"),
		}),
		"/usr/local/bin/rex",
		"a REX_BIN_DIR that is not there falls through to PATH",
	);
	const app = "/Applications/Rex.app/Contents/Helpers/Rex Server.rex/Contents/MacOS/rex";
	assert.equal(resolveRex({ env: { PATH: "/usr/bin", HOME: "/Users/ann" }, exists: only(app) }), app);
	assert.equal(resolveRex({ env: { PATH: "/usr/bin", HOME: "/Users/ann" }, exists: none }), "rex");
});
