// What Rex reports of a dispatch, read without a Rex: the fold of program status records into one phase, the lines
// of `rex events --json`, and where `rex` is looked for. Run with `npm test`.

import assert from "node:assert/strict";
import { it } from "node:test";
import { BlockStatus, foldRecords, INTERRUPTED_MESSAGE, readRexEvent } from "../dispatch-watch.ts";
import { paneLine } from "../domain.ts";
import { RexCli, resolveRex } from "../rex.ts";
import { fakeRex } from "./fake-rex.ts";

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
	assert.equal(status.folded?.stalled, true);
	status.apply({ kind: "status", id: "", record: DONE });
	assert.equal(status.folded?.phase, "done", "a late word reaches the ticket again");
	assert.equal(status.folded?.stalled, undefined, "the next word clears the stall");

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

it("reads the message of a record from msg or message, preferring msg", () => {
	const line = (record: Record<string, unknown>) => ({
		type: "session_event",
		payload: {
			session_id: "session:s",
			event: {
				type: "block_event",
				payload: {
					block_id: "block:b",
					creator_name: "com.superlogical.terminal",
					name: "program_status_changed",
					payload: { id: "", record },
				},
			},
		},
	});
	const onlyMessage = readRexEvent(line({ state: "blocked", kind: "permission", message: "waiting" }));
	assert.equal(onlyMessage?.change.kind, "status");
	assert.equal(onlyMessage?.change.kind === "status" ? onlyMessage.change.record.msg : undefined, "waiting");
	const both = readRexEvent(line({ state: "blocked", kind: "permission", msg: "first", message: "second" }));
	assert.equal(both?.change.kind === "status" ? both.change.record.msg : undefined, "first");
});

it("reads pane details tolerantly: shapes it knows, and a failed field left out", async () => {
	const rex = await fakeRex({
		process: JSON.stringify({ foreground: { name: "zsh", cwd: "/work/app" } }),
		title: JSON.stringify({ title: "claude" }),
		inputMode: JSON.stringify({ echo: true, canonical: false, signals: true }),
	});
	try {
		const cli = new RexCli({ command: rex.command, env: rex.env });
		assert.deepEqual(await cli.paneInfo("session:s", "block:b"), {
			foreground: "zsh",
			title: "claude",
			inputMode: "echo=on canonical=off signals=on",
		});
		rex.env.FAKE_REX_FAIL_TITLE = "no title";
		assert.deepEqual(await cli.paneInfo("session:s", "block:b"), {
			foreground: "zsh",
			inputMode: "echo=on canonical=off signals=on",
		});
		rex.env.FAKE_REX_TITLE = JSON.stringify({ odd: true });
		rex.env.FAKE_REX_PROCESS = JSON.stringify({ foreground: { other: 1 } });
		rex.env.FAKE_REX_INPUT_MODE = JSON.stringify({ echo: "yes" });
		delete rex.env.FAKE_REX_FAIL_TITLE;
		assert.deepEqual(await cli.paneInfo("session:s", "block:b"), {});
	} finally {
		await rex.close();
	}
});

it("formats pane details on one line for people", () => {
	assert.equal(paneLine({ foreground: "claude", title: "claude", inputMode: "echo=on" }), "claude · claude · echo=on");
	assert.equal(paneLine({ title: "claude" }), "claude");
	assert.equal(paneLine({}), "");
});

it("tells a program status snapshot apart: records, a gone block, or a failure", async () => {
	const rex = await fakeRex({
		status: JSON.stringify({ records: [{ state: "working", updated_at: "2026-01-01T00:00:00Z" }] }),
	});
	try {
		const cli = new RexCli({ command: rex.command, env: rex.env });
		assert.deepEqual(await cli.programStatus("session:s", "block:b"), {
			kind: "ok",
			records: [{ state: "working", updated_at: "2026-01-01T00:00:00Z" }],
		});
		rex.env.FAKE_REX_STATUS = '{"records":[]}';
		assert.deepEqual(await cli.programStatus("session:s", "block:b"), { kind: "ok", records: [] });
		rex.env.FAKE_REX_FAIL_STATUS = "block not found";
		assert.deepEqual(await cli.programStatus("session:s", "block:b"), { kind: "not_found" });
		delete rex.env.FAKE_REX_FAIL_STATUS;
		rex.env.FAKE_REX_STATUS = JSON.stringify({
			records: [{ state: "blocked", kind: "permission", message: "waiting" }],
		});
		assert.deepEqual(await cli.programStatus("session:s", "block:b"), {
			kind: "ok",
			records: [{ state: "blocked", kind: "permission", msg: "waiting" }],
		});
		rex.env.FAKE_REX_FAIL_STATUS = "connection refused";
		const failed = await cli.programStatus("session:s", "block:b");
		assert.equal(failed.kind, "error");
	} finally {
		await rex.close();
	}
});

it("lists watched blocks only when block ls lists them; an unknown shape is an error, not an empty list", async () => {
	const rex = await fakeRex({ blocks: JSON.stringify({ blocks: [{ block_id: "block:a", window_id: "window:1" }] }) });
	try {
		const cli = new RexCli({ command: rex.command, env: rex.env });
		assert.deepEqual(await cli.listWatchedBlocks("session:s"), {
			kind: "ok",
			blocks: [{ blockId: "block:a", windowId: "window:1" }],
		});
		rex.env.FAKE_REX_BLOCKS = JSON.stringify([{ block_id: "block:b", window_id: "window:2" }]);
		assert.deepEqual(await cli.listWatchedBlocks("session:s"), {
			kind: "ok",
			blocks: [{ blockId: "block:b", windowId: "window:2" }],
		});
		rex.env.FAKE_REX_BLOCKS = JSON.stringify({ odd: true });
		assert.equal((await cli.listWatchedBlocks("session:s")).kind, "error");
		assert.deepEqual(await cli.listBlocks("session:s"), [], "listBlocks keeps its old answer");
		rex.env.FAKE_REX_FAIL_BLOCKS = "connection refused";
		assert.equal((await cli.listWatchedBlocks("session:s")).kind, "error");
	} finally {
		await rex.close();
	}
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
