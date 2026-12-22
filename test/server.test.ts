// The task board on the server: adding a task takes the next number, answers it and starts its fields; a Participant
// updates it; a Viewer reads its tasks and can change nothing; a refused write names its reason. Run with `npm test`.

import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, until } from "@earendil-works/pi-roam/v1";
import { type KindServer, kindServer, refused, within } from "@earendil-works/pi-roam/v1/testing";
import { TaskKind } from "../contract.ts";
import { workbenchPlugin } from "../plugin.ts";
import workbenchServer from "../server.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

let k: KindServer<typeof TaskKind>;
beforeEach(async () => {
	k = await kindServer({ name: workbenchPlugin.name, root: ROOT, server: workbenchServer }, TaskKind, context);
});
afterEach(() => k.close());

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

		await ref.updateTask!({ number: 1, status: "stuck" }, ctx);
		const stuck = await until(ref.tasks!, (tasks) => tasks[0]?.status === "stuck", within("the stuck task", ctx));
		assert.equal(stuck[0]?.startedAt, 0, "a task that stopped running keeps no start");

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
