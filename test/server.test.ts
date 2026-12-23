// The task board on the server: adding a task takes the next number, answers it and starts its fields; a Participant
// updates it; a Viewer reads its tasks and can change nothing; a refused write names its reason. Run with `npm test`.

import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, until } from "@earendil-works/pi-roam/v1";
import { type KindServer, kindServer, refused, within } from "@earendil-works/pi-roam/v1/testing";
import { type DispatchTemplate, TaskKind } from "../contract.ts";
import { workbenchPlugin } from "../plugin.ts";
import workbenchServer from "../server.ts";
import { type FakeRex, fakeRex } from "./fake-rex.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

let k: KindServer<typeof TaskKind>;
let rex: FakeRex | undefined;
beforeEach(async () => {
	k = await kindServer({ name: workbenchPlugin.name, root: ROOT, server: workbenchServer }, TaskKind, context);
});
afterEach(async () => {
	k.close();
	await rex?.close();
	rex = undefined;
});

it("adds tasks numbered in order and starts them in the chosen status", async () => {
	const ann = await k.person("Ann");
	const board = await k.thingIn(k.pi, "Task");
	await k.role(k.pi, board, { kind: "person", person: ann.person }, "participant");
	await k.holding(ann, k.pi, board, async (ref, ctx) => {
		await until(ref.tasks!, (tasks) => tasks.length === 0, within("the empty board", ctx));
		assert.deepEqual(
			await ref.addTask!(
				{ title: "  Build the board  ", status: "in_progress", agent: "Insighter", description: "First pass" },
				ctx,
			),
			{ number: 1 },
		);
		const [first] = await until(ref.tasks!, (tasks) => tasks.length === 1, within("the first task", ctx));
		assert.equal(first.number, 1);
		assert.equal(first.title, "Build the board");
		assert.equal(first.status, "in_progress");
		assert.equal(first.agent, "Insighter");
		assert.equal(first.description, "First pass");
		assert.equal(first.tokens, 0);
		assert.ok(first.startedAt > 0, "a running task keeps when its run started");
		await until(ref.nextNumber!, (n) => n === 2, within("the next number", ctx));

		assert.deepEqual(await ref.addTask!({ title: "Cut the release" }, ctx), { number: 2 });
		const tasks = await until(ref.tasks!, (all) => all.length === 2, within("the second task", ctx));
		assert.equal(tasks[1]?.number, 2, "a removed number is never reused");
		assert.equal(tasks[1]?.status, "todo");
		assert.equal(tasks[1]?.startedAt, 0);
	});
});

it("updates a task, starting its run when it moves into progress and clearing it when it leaves", async () => {
	const ann = await k.person("Ann");
	const board = await k.thingIn(k.pi, "Task");
	await k.role(k.pi, board, { kind: "person", person: ann.person }, "participant");
	await k.holding(ann, k.pi, board, async (ref, ctx) => {
		await ref.addTask!({ title: "Sketch columns" }, ctx);
		await until(ref.tasks!, (tasks) => tasks.length === 1, within("the task", ctx));

		await ref.updateTask!(
			{ number: 1, title: "Sketch the columns", status: "in_progress", agent: " Insighter " },
			ctx,
		);
		const running = await until(
			ref.tasks!,
			(tasks) => tasks[0]?.title === "Sketch the columns" && tasks[0]?.status === "in_progress",
			within("the updated task", ctx),
		);
		assert.equal(running[0]?.agent, "Insighter");
		assert.ok((running[0]?.startedAt ?? 0) > 0, "moving into progress starts its run");

		await ref.updateTask!({ number: 1, status: "done" }, ctx);
		const done = await until(ref.tasks!, (tasks) => tasks[0]?.status === "done", within("the done task", ctx));
		assert.equal(done[0]?.startedAt, 0, "a task that stopped running keeps no start");

		await ref.updateTask!({ number: 1, status: "in_progress" }, ctx);
		const restarted = await until(
			ref.tasks!,
			(tasks) => tasks[0]?.status === "in_progress" && (tasks[0]?.startedAt ?? 0) > 0,
			within("the restarted task", ctx),
		);
		assert.ok((restarted[0]?.startedAt ?? 0) > 0);
	});
});

it("refuses an empty title and a task that is not there", async () => {
	const ann = await k.person("Ann");
	const board = await k.thingIn(k.pi, "Task");
	await k.role(k.pi, board, { kind: "person", person: ann.person }, "participant");
	await k.holding(ann, k.pi, board, async (ref, ctx) => {
		await refused(ref.addTask!({ title: "   " }, ctx), "invalid", "titleRequired");
		await refused(ref.updateTask!({ number: 7, title: "Nothing" }, ctx), "invalid", "taskNotFound");
		await ref.addTask!({ title: "Real" }, ctx);
		await until(ref.tasks!, (tasks) => tasks.length === 1, within("the task", ctx));
		await refused(ref.updateTask!({ number: 1, title: " " }, ctx), "invalid", "titleRequired");
	});
});

it("lets a Viewer read the tasks and change nothing", async () => {
	const ann = await k.person("Ann");
	const board = await k.thingIn(k.pi, "Task");
	const other = await k.person("Sam");
	await k.role(k.pi, board, { kind: "person", person: ann.person }, "participant");
	await k.role(k.pi, board, { kind: "person", person: other.person }, "viewer");
	await k.holding(ann, k.pi, board, async (ref, ctx) => {
		await ref.addTask!({ title: "Seen by a Viewer" }, ctx);
		await until(ref.tasks!, (tasks) => tasks.length === 1, within("the task", ctx));
	});
	await k.holding(other, k.pi, board, async (ref, ctx) => {
		const tasks = await until(ref.tasks!, (all) => all.length === 1, within("the task a Viewer reads", ctx));
		assert.equal(tasks[0]?.title, "Seen by a Viewer");
		assert.equal(ref.addTask, undefined);
		assert.equal(ref.updateTask, undefined);
	});
});

const TEMPLATE: DispatchTemplate = {
	id: "tpl-pstack",
	name: "Pstack",
	agent: "claude",
	skills: ["pstack:poteto-mode"],
	prompt: "Run the tests.",
};

/** Puts the faux `rex` on `REX_BIN_DIR` and `PATH` with its answers for the duration of `work`, then restores the environment. */
async function withRex<T>(answer: FakeRex, work: () => Promise<T>): Promise<T> {
	const saved = { ...process.env };
	Object.assign(process.env, answer.env, {
		REX_BIN_DIR: answer.dir,
		PATH: `${answer.dir}:${process.env.PATH ?? ""}`,
	});
	try {
		return await work();
	} finally {
		for (const key of Object.keys(process.env)) {
			if (!(key in saved)) delete process.env[key];
		}
		Object.assign(process.env, saved);
	}
}

it("saves the dispatch templates and their default, refusing a template without an id or a name", async () => {
	const ann = await k.person("Ann");
	const board = await k.thingIn(k.pi, "Task");
	await k.role(k.pi, board, { kind: "person", person: ann.person }, "participant");
	await k.holding(ann, k.pi, board, async (ref, ctx) => {
		await until(ref.templates!, (templates) => templates.length === 0, within("the empty templates", ctx));
		await until(ref.defaultTemplate!, (value) => value === "", within("no default template", ctx));
		await ref.saveDispatchTemplates!({ templates: [TEMPLATE], defaultTemplate: TEMPLATE.id }, ctx);
		const saved = await until(ref.templates!, (templates) => templates.length === 1, within("the template", ctx));
		assert.deepEqual(saved[0], TEMPLATE);
		await until(ref.defaultTemplate!, (value) => value === TEMPLATE.id, within("the default template", ctx));

		await refused(
			ref.saveDispatchTemplates!({ templates: [{ ...TEMPLATE, name: "  " }] }, ctx),
			"invalid",
			"templateNameRequired",
		);
		await refused(
			ref.saveDispatchTemplates!({ templates: [{ ...TEMPLATE, id: "" }] }, ctx),
			"invalid",
			"templateInvalid",
		);
		await refused(
			ref.saveDispatchTemplates!({ templates: [TEMPLATE, { ...TEMPLATE }] }, ctx),
			"invalid",
			"templateInvalid",
		);
	});
});

it("dispatches a task: opens the agent in Rex with the template's prompt, and moves the task to progress", async () => {
	rex = await fakeRex({
		sessions: JSON.stringify({ sessions: [{ session_id: "session:a", label: "app" }] }),
		blocks: JSON.stringify({ blocks: [{ block_id: "block:z", window_id: "window:1" }] }),
		pwd: JSON.stringify({ pwd: "/work/app" }),
	});
	const ann = await k.person("Ann");
	const board = await k.thingIn(k.pi, "Task");
	await k.role(k.pi, board, { kind: "person", person: ann.person }, "participant");
	await k.holding(ann, k.pi, board, async (ref, ctx) => {
		await ref.addTask!(
			{ title: "Keep the board in step", description: "## Problem Statement\n\nThe board lags." },
			ctx,
		);
		await until(ref.tasks!, (tasks) => tasks.length === 1, within("the task", ctx));
		// No template and no default yet: a dispatch says which one to pick.
		await refused(ref.dispatchTask!({ number: 1, folder: "/work/app" }, ctx), "invalid", "templateRequired");
		await ref.saveDispatchTemplates!({ templates: [TEMPLATE], defaultTemplate: TEMPLATE.id }, ctx);
		await until(ref.templates!, (templates) => templates.length === 1, within("the template", ctx));
		await refused(
			ref.dispatchTask!({ number: 1, template: "gone", folder: "/work/app" }, ctx),
			"invalid",
			"templateNotFound",
		);

		const answer = await withRex(rex!, async () => {
			const started = await ref.dispatchTask!({ number: 1, note: "Keep it short", folder: "/work/app" }, ctx);
			// The listener takes the new block while the faux rex is still the one on PATH.
			await eventually("the listener starts following", async () =>
				(await rex!.calls()).some((args) => args[0] === "events") ? true : undefined,
			);
			return started;
		});
		assert.deepEqual(answer, { sessionId: "session:a", blockId: "block:run" });
		const [task] = await until(
			ref.tasks!,
			(tasks) => tasks[0]?.dispatch !== undefined,
			within("the dispatched task", ctx),
		);
		assert.equal(task?.status, "in_progress");
		assert.ok((task?.startedAt ?? 0) > 0, "a dispatch starts the task's run");
		assert.equal(task?.dispatch?.agent, "claude");
		assert.equal(task?.dispatch?.template, TEMPLATE.id);
		assert.equal(task?.dispatch?.sessionId, "session:a");
		assert.equal(task?.dispatch?.blockId, "block:run");
		assert.equal(task?.dispatch?.windowId, "window:run");
		assert.equal(task?.dispatch?.phase, "starting");
		assert.ok((task?.dispatch?.dispatchedAt ?? 0) > 0);
		assert.equal(task?.dispatch?.finishedAt, 0);

		const calls = await rex!.calls();
		const run = calls.find((args) => args[0] === "run");
		assert.ok(run, `a new tab in the session working in the folder: ${JSON.stringify(calls)}`);
		assert.deepEqual(run.slice(0, 4), ["run", "-s", "session:a", "--cwd"]);
		assert.ok(run.includes("/work/app"));
		const command = run.slice(run.indexOf("--") + 1);
		assert.deepEqual(command.slice(0, 3), ["claude", "--permission-mode", "default"]);
		const prompt = command[3] ?? "";
		assert.ok(prompt.startsWith("/pstack:poteto-mode\n\n#1 Keep the board in step"), prompt);
		assert.match(prompt, /## Problem Statement/);
		assert.match(prompt, /Run the tests\./);
		assert.match(prompt, /Keep it short/);

		await refused(ref.dispatchTask!({ number: 7, folder: "/work/app" }, ctx), "invalid", "taskNotFound");
		await refused(ref.dispatchTask!({ number: 1, folder: "/work/app" }, ctx), "invalid", "dispatchBusy");
	});
});

it("mirrors the board's tickets in the project folder and points the prompt at the task's file", async () => {
	rex = await fakeRex();
	const folder = await mkdtemp(join(tmpdir(), "workbench-issues-"));
	try {
		const ann = await k.person("Ann");
		const board = await k.thingIn(k.pi, "Task");
		await k.role(k.pi, board, { kind: "person", person: ann.person }, "participant");
		await k.holding(ann, k.pi, board, async (ref, ctx) => {
			await ref.addTask!({ title: "Fix login", description: "## Problem Statement\n\nUsers can't log in." }, ctx);
			await ref.addTask!({ title: "Add export" }, ctx);
			await ref.saveDispatchTemplates!({ templates: [TEMPLATE], defaultTemplate: TEMPLATE.id }, ctx);
			await until(ref.tasks!, (tasks) => tasks.length === 2, within("the tasks", ctx));
			await withRex(rex!, async () => {
				await ref.dispatchTask!({ number: 1, folder }, ctx);
				await eventually("the listener starts following", async () =>
					(await rex!.calls()).some((args) => args[0] === "events") ? true : undefined,
				);
			});
		});
		const root = join(folder, ".pi-roam");
		assert.equal(await readFile(join(root, ".gitignore"), "utf8"), "*\n", "the folder ignores itself in git");
		const issues = join(root, "issues");
		assert.deepEqual([...(await readdir(issues))].sort(), ["0001-fix-login.md", "0002-add-export.md", "INDEX.md"]);
		const issue = await readFile(join(issues, "0001-fix-login.md"), "utf8");
		assert.match(issue, /^# 1 Fix login/);
		assert.match(issue, /Status: in_progress/);
		assert.match(issue, /Users can't log in\./);
		const index = await readFile(join(issues, "INDEX.md"), "utf8");
		assert.match(index, /\[0002-add-export\.md\]\(0002-add-export\.md\)/);
		const made = (await rex!.calls()).find((args) => args[0] === "new");
		assert.ok(made, "a new Rex session for the folder");
		const prompt = made.at(-1) ?? "";
		assert.match(prompt, /\.pi-roam\/issues\/0001-fix-login\.md/);
		assert.equal(prompt.includes("Users can't log in."), false, "the prompt names the file instead of pasting it");
	} finally {
		await rm(folder, { recursive: true, force: true });
	}
});

/** Waits until `check` answers something (a few seconds at most): the listener and the faux rex run in the background. */
async function eventually<T>(what: string, check: () => Promise<T | undefined> | T | undefined): Promise<T> {
	const deadline = Date.now() + 8_000;
	for (;;) {
		const found = await check();
		if (found !== undefined) return found;
		if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
		await sleep(20);
	}
}

/** One `program_status_changed` line as `rex events --json` prints it. */
function statusLine(sessionId: string, blockId: string, record: Record<string, unknown>): string {
	return JSON.stringify({
		type: "session_event",
		payload: {
			session_id: sessionId,
			event: {
				type: "block_event",
				payload: {
					block_id: blockId,
					creator_name: "com.superlogical.terminal",
					name: "program_status_changed",
					payload: { id: "", record, reason: "report" },
				},
			},
		},
	});
}

/** A faux rex whose stream reports the given lines, with a session that the dispatch opens a tab in. */
function rexReporting(events: readonly string[], status = '{"records":[]}'): Promise<FakeRex> {
	return fakeRex({
		sessions: JSON.stringify({ sessions: [{ session_id: "session:a", label: "app" }] }),
		blocks: JSON.stringify({ blocks: [{ block_id: "block:z", window_id: "window:1" }] }),
		pwd: JSON.stringify({ pwd: "/work/app" }),
		status,
		events,
		eventsMs: 60,
	});
}

it("follows the agent's program status: blocked is pending with its message, done is in review", async () => {
	rex = await rexReporting(
		[
			statusLine("session:a", "block:run", { state: "working", app: "claude-code" }),
			statusLine("session:a", "block:run", {
				state: "blocked",
				kind: "permission",
				msg: "approve Write: /work/app/hello.txt",
				app: "claude-code",
			}),
			statusLine("session:a", "block:run", { state: "done", app: "claude-code" }),
		],
		JSON.stringify({ records: [{ state: "working", app: "claude-code" }] }),
	);
	const ann = await k.person("Ann");
	const board = await k.thingIn(k.pi, "Task");
	await k.role(k.pi, board, { kind: "person", person: ann.person }, "participant");
	await k.holding(ann, k.pi, board, async (ref, ctx) => {
		await ref.addTask!({ title: "Keep the board in step" }, ctx);
		await ref.saveDispatchTemplates!({ templates: [TEMPLATE], defaultTemplate: TEMPLATE.id }, ctx);
		await until(ref.tasks!, (tasks) => tasks.length === 1, within("the task", ctx));
		await withRex(rex!, async () => {
			await ref.dispatchTask!({ number: 1, folder: "/work/app" }, ctx);
			const blocked = await until(
				ref.tasks!,
				(tasks) => tasks[0]?.status === "pending",
				within("the blocked task", ctx),
			);
			assert.equal(blocked[0]?.dispatch?.phase, "blocked");
			assert.equal(blocked[0]?.dispatch?.blockedKind, "permission");
			assert.equal(blocked[0]?.dispatch?.message, "approve Write: /work/app/hello.txt");
			const reviewed = await until(
				ref.tasks!,
				(tasks) => tasks[0]?.status === "in_review",
				within("the finished task", ctx),
			);
			assert.equal(reviewed[0]?.dispatch?.phase, "done");
			assert.equal(reviewed[0]?.dispatch?.message, "");
			assert.ok((reviewed[0]?.dispatch?.finishedAt ?? 0) > 0, "the end keeps its time");
		});
	});
});

it("follows a person interrupting the agent in Rex: pending as interrupted, then back to progress on a new message", async () => {
	rex = await rexReporting(
		[
			statusLine("session:a", "block:run", { state: "working", app: "claude-code" }),
			statusLine("session:a", "block:run", { state: "idle", app: "claude-code" }),
			statusLine("session:a", "block:run", { state: "working", app: "claude-code" }),
			statusLine("session:a", "block:run", { state: "done", app: "claude-code" }),
		],
		JSON.stringify({ records: [{ state: "working", app: "claude-code" }] }),
	);
	const ann = await k.person("Ann");
	const board = await k.thingIn(k.pi, "Task");
	await k.role(k.pi, board, { kind: "person", person: ann.person }, "participant");
	await k.holding(ann, k.pi, board, async (ref, ctx) => {
		await ref.addTask!({ title: "Keep the board in step" }, ctx);
		await ref.saveDispatchTemplates!({ templates: [TEMPLATE], defaultTemplate: TEMPLATE.id }, ctx);
		await until(ref.tasks!, (tasks) => tasks.length === 1, within("the task", ctx));
		await withRex(rex!, async () => {
			await ref.dispatchTask!({ number: 1, folder: "/work/app" }, ctx);
			const interrupted = await until(
				ref.tasks!,
				(tasks) => tasks[0]?.status === "pending",
				within("the interrupted task", ctx),
			);
			assert.equal(interrupted[0]?.dispatch?.phase, "blocked");
			assert.equal(interrupted[0]?.dispatch?.message, "interrupted in Rex");
			const reviewed = await until(
				ref.tasks!,
				(tasks) => tasks[0]?.status === "in_review",
				within("the resumed and finished task", ctx),
			);
			assert.equal(reviewed[0]?.dispatch?.phase, "done");
		});
	});
});

it("fails a dispatch when its program exits non-zero: pending with the exit code", async () => {
	rex = await rexReporting([
		statusLine("session:a", "block:run", { state: "working" }),
		JSON.stringify({
			type: "session_event",
			payload: {
				session_id: "session:a",
				event: {
					type: "block_event",
					payload: {
						block_id: "block:run",
						creator_name: "com.superlogical.terminal",
						name: "child_exited",
						payload: { exit_code: 3, error: "exit status 3" },
					},
				},
			},
		}),
	]);
	const ann = await k.person("Ann");
	const board = await k.thingIn(k.pi, "Task");
	await k.role(k.pi, board, { kind: "person", person: ann.person }, "participant");
	await k.holding(ann, k.pi, board, async (ref, ctx) => {
		await ref.addTask!({ title: "Keep the board in step" }, ctx);
		await ref.saveDispatchTemplates!({ templates: [TEMPLATE], defaultTemplate: TEMPLATE.id }, ctx);
		await until(ref.tasks!, (tasks) => tasks.length === 1, within("the task", ctx));
		await withRex(rex!, async () => {
			await ref.dispatchTask!({ number: 1, folder: "/work/app" }, ctx);
			const failed = await until(
				ref.tasks!,
				(tasks) => tasks[0]?.status === "pending" && tasks[0]?.dispatch?.phase === "error",
				within("the failed task", ctx),
			);
			assert.equal(failed[0]?.dispatch?.phase, "error");
			assert.equal(failed[0]?.dispatch?.message, "exit code 3");
			assert.equal(failed[0]?.dispatch?.exitCode, 3);
		});
	});
});

it("fails a dispatch whose pane closes while the agent works, and lets the task be dispatched again", async () => {
	rex = await rexReporting([
		statusLine("session:a", "block:run", { state: "working" }),
		JSON.stringify({
			type: "session_event",
			payload: {
				session_id: "session:a",
				event: { type: "block_closed", payload: { block_id: "block:run", reason: "request" } },
			},
		}),
	]);
	const ann = await k.person("Ann");
	const board = await k.thingIn(k.pi, "Task");
	await k.role(k.pi, board, { kind: "person", person: ann.person }, "participant");
	await k.holding(ann, k.pi, board, async (ref, ctx) => {
		await ref.addTask!({ title: "Keep the board in step" }, ctx);
		await ref.saveDispatchTemplates!({ templates: [TEMPLATE], defaultTemplate: TEMPLATE.id }, ctx);
		await until(ref.tasks!, (tasks) => tasks.length === 1, within("the task", ctx));
		await withRex(rex!, async () => {
			await ref.dispatchTask!({ number: 1, folder: "/work/app" }, ctx);
			const failed = await until(
				ref.tasks!,
				(tasks) => tasks[0]?.status === "pending" && tasks[0]?.dispatch?.phase === "error",
				within("the closed task", ctx),
			);
			assert.equal(failed[0]?.dispatch?.phase, "error");
			assert.equal(failed[0]?.dispatch?.message, "the pane closed");
			// The block is no longer watched: the task can be dispatched again.
			const again = await ref.dispatchTask!({ number: 1, folder: "/work/app" }, ctx);
			assert.equal(again.sessionId, "session:a");
			const running = await until(
				ref.tasks!,
				(tasks) => tasks[0]?.status === "in_progress",
				within("the dispatched task", ctx),
			);
			assert.equal(running[0]?.dispatch?.phase, "starting", "a new dispatch starts over");
		});
	});
});

it("cancels a dispatch: closes the block, drops the record and puts the task back in todo", async () => {
	rex = await rexReporting([]);
	const ann = await k.person("Ann");
	const board = await k.thingIn(k.pi, "Task");
	await k.role(k.pi, board, { kind: "person", person: ann.person }, "participant");
	await k.holding(ann, k.pi, board, async (ref, ctx) => {
		await ref.addTask!({ title: "Keep the board in step" }, ctx);
		await ref.saveDispatchTemplates!({ templates: [TEMPLATE], defaultTemplate: TEMPLATE.id }, ctx);
		await until(ref.tasks!, (tasks) => tasks.length === 1, within("the task", ctx));
		await refused(ref.cancelDispatch!({ number: 1 }, ctx), "invalid", "noDispatch");
		await withRex(rex!, async () => {
			await ref.dispatchTask!({ number: 1, folder: "/work/app" }, ctx);
			const dispatched = await until(
				ref.tasks!,
				(tasks) => tasks[0]?.dispatch !== undefined,
				within("the dispatched task", ctx),
			);
			assert.equal(dispatched[0]?.status, "in_progress");
			await eventually("the listener starts following", async () =>
				(await rex!.calls()).some((args) => args[0] === "events") ? true : undefined,
			);
			await ref.cancelDispatch!({ number: 1 }, ctx);
			const back = await until(
				ref.tasks!,
				(tasks) => tasks[0]?.status === "todo",
				within("the cancelled task", ctx),
			);
			assert.equal(back[0]?.dispatch, undefined, "the dispatch record goes");
			assert.equal(back[0]?.startedAt, 0);
			const closed = (await rex!.calls()).find((args) => args[0] === "block" && args[1] === "close");
			assert.ok(closed, "the pane is closed");
			assert.ok(closed.includes("block:run"), "the dispatch's own pane");
		});
	});
});

it("captures a dispatched Rex pane and sends keys or text replies back to it", async () => {
	const prompt = [
		" Read file",
		" Do you want to proceed?",
		" ❯ 1. Yes",
		"   2. Yes, allow during this session",
		"   3. No",
	].join("\n");
	rex = await fakeRex({
		sessions: JSON.stringify({ sessions: [{ session_id: "session:a", label: "app" }] }),
		blocks: JSON.stringify({ blocks: [{ block_id: "block:z", window_id: "window:1" }] }),
		pwd: JSON.stringify({ pwd: "/work/app" }),
		capture: `\n\n${prompt}\n\n`,
	});
	const ann = await k.person("Ann");
	const board = await k.thingIn(k.pi, "Task");
	await k.role(k.pi, board, { kind: "person", person: ann.person }, "participant");
	await k.holding(ann, k.pi, board, async (ref, ctx) => {
		await ref.addTask!({ title: "Approve prompt" }, ctx);
		await ref.saveDispatchTemplates!({ templates: [TEMPLATE], defaultTemplate: TEMPLATE.id }, ctx);
		await until(ref.tasks!, (tasks) => tasks.length === 1, within("the task", ctx));
		await refused(ref.captureDispatch!({ number: 1 }, ctx), "invalid", "noDispatchToRead");
		await refused(ref.replyDispatch!({ number: 1 }, ctx), "invalid", "dispatchReplyRequired");
		await withRex(rex!, async () => {
			await ref.dispatchTask!({ number: 1, folder: "/work/app" }, ctx);
			await until(ref.tasks!, (tasks) => tasks[0]?.dispatch !== undefined, within("the dispatched task", ctx));
			const captured = await ref.captureDispatch!({ number: 1 }, ctx);
			assert.equal(captured.screen, prompt);
			await ref.replyDispatch!({ number: 1, key: "2" }, ctx);
			await ref.replyDispatch!({ number: 1, text: "use option B", key: "enter" }, ctx);
			const calls = await rex!.calls();
			assert.deepEqual(
				calls.find((args) => args[0] === "capture"),
				["capture", "-s", "session:a", "-b", "block:run", "--trim"],
			);
			const keys = calls.filter((args) => args[0] === "send-key");
			assert.deepEqual(keys, [
				["send-key", "-s", "session:a", "-b", "block:run", "2"],
				["send-key", "-s", "session:a", "-b", "block:run", "enter"],
			]);
			assert.deepEqual(
				calls.find((args) => args[0] === "send"),
				["send", "-s", "session:a", "-b", "block:run", "--", "use option B"],
			);
		});
	});
});
