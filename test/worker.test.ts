// The task board's tools as its worker facet declares them (`thingTools`, the things plugin's `KindTools`): list,
// read, add and update, in the namespace "Tasks: ..." with how to use them (the ticket's template), each installed
// under the kind's agent form (`workbench__task__add`). The tools themselves, run by an agent: `harness.test.ts`.
import assert from "node:assert/strict";
import { after, afterEach, beforeEach, it } from "node:test";
import { agentTool, BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { ids, type KindServer, kindServer } from "@earendil-works/pi-roam/v1/testing";
import { KindTools, type SessionObjects } from "@earendil-works/pi-roam/v1/worker/harness";
import { AdrKind, TaskKind } from "../contract.ts";
import { workbenchPlugin } from "../plugin.ts";
import workbenchServer from "../server.ts";
import { pluginCopy, removePluginCopy } from "./plugin-copy.ts";

const S1 = ids.session("s1");

let k: KindServer<typeof TaskKind>;
beforeEach(async () => {
	k = await kindServer(
		{ name: workbenchPlugin.name, root: await pluginCopy(), server: workbenchServer },
		TaskKind,
		context,
	);
});
afterEach(() => k.close());
after(removePluginCopy);

it("declares list, read, add, update, dispatch and cancel, with the description and how to use them", async () => {
	const contributed = (await k.worker(S1)).contributions(KindTools);
	const entry = contributed.flatMap(({ value }) => value).find(({ kind }) => kind === TaskKind.name);
	assert.ok(entry !== undefined, "the worker facet declares the task kind's tools");
	assert.match(entry.description, /^Tasks: /);
	// How to use them, on demand: what a board is and the template `add`'s description is written in.
	assert.match(entry.instructions ?? "", /Problem Statement/);
	assert.match(entry.instructions ?? "", /User Stories/);
	const names = entry.tools({} as SessionObjects).map(({ name }) => name);
	assert.deepEqual(names.sort(), ["add", "cancel", "dispatch", "list", "read", "update"]);
	// The installed names: the kind's agent form and each tool's verb.
	assert.deepEqual(names.map((name) => agentTool(TaskKind.name, name)).sort(), [
		"workbench__task__add",
		"workbench__task__cancel",
		"workbench__task__dispatch",
		"workbench__task__list",
		"workbench__task__read",
		"workbench__task__update",
	]);
});

it("declares ADR tools (list, read, add, update, delete) with the ADR guidelines", async () => {
	const contributed = (await k.worker(S1)).contributions(KindTools);
	const entry = contributed.flatMap(({ value }) => value).find(({ kind }) => kind === AdrKind.name);
	assert.ok(entry !== undefined, "the worker facet declares the ADR kind's tools");
	assert.match(entry.description, /^ADRs: /);
	assert.match(entry.instructions ?? "", /Hard to reverse/);
	const names = entry.tools({} as SessionObjects).map(({ name }) => name);
	assert.deepEqual(names.sort(), ["add", "delete", "list", "read", "update"]);
	assert.deepEqual(names.map((name) => agentTool(AdrKind.name, name)).sort(), [
		"workbench__adr__add",
		"workbench__adr__delete",
		"workbench__adr__list",
		"workbench__adr__read",
		"workbench__adr__update",
	]);
});
