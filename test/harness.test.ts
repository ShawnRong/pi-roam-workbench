// The task board's tools with an agent on a faux model (`testHarness`, as a third party tests it: only `/v1*`
// imports): a script on the board coming down from Pi adds a task written from what the person said, reads it by its
// number, moves it to progress and lists the board; once the agents may only read there, a write is refused.
import assert from "node:assert/strict";
import { after, afterEach, beforeEach, it } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	sessionOf,
	type ThingId,
	Workspace,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { makeThing, Things } from "@earendil-works/pi-roam/v1/server";
import {
	owner,
	TEST_MODEL_PROVIDER,
	type TestHarness,
	type TestServer,
	testHarness,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { TaskKind } from "../contract.ts";
import { pluginCopy, removePluginCopy } from "./plugin-copy.ts";

let t: TestServer;
let h: TestHarness;
/** The `Task` board made at Pi: it comes down to the harness's session, as a project's board does. */
let board: ThingId;

beforeEach(async () => {
	const plugin = await pluginCopy();
	// The test model provider gives the agent its faux model; the harness's worker loads the workbench's worker facet.
	t = await testServer({ plugins: [plugin, TEST_MODEL_PROVIDER] }, context);
	h = await testHarness(t, { plugins: [plugin] }, context);
	const maker = await owner(t, context);
	board = await t.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const pi = await things.pi({}, ctx);
		const { thing } = await makeThing(
			things,
			TaskKind,
			{ workspace: pi, name: "Task", input: {}, by: { kind: "person", person: maker.person } },
			ctx,
		);
		return thing;
	}, context);
});
afterEach(async () => {
	// The server closes also when the harness's close throws (that failure still fails the case).
	try {
		await h?.close(context);
	} finally {
		await t?.close(context);
	}
});
after(removePluginCopy);

it("adds a task from the conversation on the board coming down from Pi, reads, lists and moves it", async () => {
	h.respond([
		fauxAssistantMessage(
			[
				fauxToolCall("codemode", {
					code:
						'const added = await tools.workbench__task__add({ title: "Keep the board in step", ' +
						'description: "## Problem Statement\\n\\nThe board falls behind the work.", ' +
						'status: "pending", agent: "Insighter" }); ' +
						"const one = await tools.workbench__task__read({ number: added.number }); " +
						'await tools.workbench__task__update({ number: added.number, status: "in_progress" }); ' +
						"const listed = await tools.workbench__task__list({}); " +
						"return { added, one, listed };",
				}),
			],
			{ stopReason: "toolUse" },
		),
		fauxAssistantMessage([fauxText("Added it as a task.")]),
	]);
	assert.equal((await h.ask("Keep the board in step with the work.", context)).status, "done");
	const text = h.results()[0]!.text;
	const value = JSON.parse(text.slice(text.indexOf("{")));
	assert.deepEqual(value.added, { number: 1 });
	assert.equal(value.one.task.title, "Keep the board in step", "read answers the task added, by its number");
	assert.equal(value.one.task.description, "## Problem Statement\n\nThe board falls behind the work.");
	assert.equal(value.one.task.status, "pending");
	assert.equal(value.one.task.agent, "Insighter");
	assert.deepEqual(
		value.listed.tasks.map((task: { number: number; status: string }) => [task.number, task.status]),
		[[1, "in_progress"]],
		"list answers the board as it is now: the task moved to progress",
	);
	assert.equal(value.listed.tasks[0].description, undefined, "list answers the summary fields alone");
});

it("lets the agents read the board with Viewer alone and refuses a write, naming the fix", async () => {
	const maker = await owner(t, context);
	// The session's agents Viewers in their own session: the board, opened through it, comes down with Read alone.
	await t.host.root(
		async (ctx) => {
			const here = await ctx.get(Workspace, { workspace: h.workspace });
			await withTicks(here, "share")!.setRole(
				{ party: { kind: "agent", session: sessionOf(h.workspace) }, role: "viewer" },
				ctx,
			);
		},
		context,
		{ principal: maker },
	);
	h.respond([
		fauxAssistantMessage([fauxToolCall("codemode", { code: "return await tools.workbench__task__list({});" })], {
			stopReason: "toolUse",
		}),
		fauxAssistantMessage([fauxText("The board is empty.")]),
	]);
	await h.ask("What is on the board?", context);
	assert.match(h.results()[0]!.text, /"tasks":\[\]/);

	h.respond([
		fauxAssistantMessage(
			[
				fauxToolCall("codemode", {
					code: 'return await tools.workbench__task__add({ title: "Not mine to add" });',
				}),
			],
			{ stopReason: "toolUse" },
		),
		fauxAssistantMessage([fauxText("I can't add that.")]),
	]);
	await h.ask("Add it.", context);
	assert.match(h.results().at(-1)!.text, new RegExp(`you may read ${board} but not write it`));
});
