// The task board on page stand-ins (`/v1/testing/page`): the page's hold walks the projects below Pi (the `Projects`
// selection) and, for a project without a Task thing, makes one there — the row the coding rail draws at the top of
// the project. Run with `npm run test:page`.
import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { type PageStandIns, pageStandIns, type StandInThing } from "@earendil-works/pi-roam/v1/testing/page";
import { waitFor } from "@testing-library/dom";
import { Projects, TaskKind } from "../contract.ts";
import workbenchWeb from "../web.tsx";

const pi = ids.workspace("pi");
const project = ids.workspace("p1");
/** A Task thing already in the project, as an earlier visit (or another page) made it. */
const task: StandInThing = { thing: ids.thing("t1", TaskKind), kind: TaskKind.name, name: "Task", ticks: ["read"] };

let page: PageStandIns;

/** Opens the page with the project below Pi holding `things`. */
async function opened(things: readonly StandInThing[] = []): Promise<PageStandIns> {
	const opened = await pageStandIns(
		{
			as: { person: ids.person("anna"), name: "Anna", owner: true },
			tree: {
				workspace: pi,
				kind: ids.kind("pi.things.pi"),
				name: "Root",
				children: [
					{ workspace: project, kind: Project.name, name: "Pi Workbench", makes: [TaskKind.name], things },
				],
			},
			kinds: [TaskKind],
			workspaceKinds: [Project],
			selections: [{ selection: Projects, workspace: pi, rows: [project] }],
			builtIns: ["things"],
			facets: [{ name: "workbench", facet: workbenchWeb }],
			address: "/",
		},
		context,
	);
	opened.render(<main />);
	return opened;
}

beforeEach(() => undefined);
afterEach(() => page.close(context));

it("makes one Task thing in a project that has none", async () => {
	page = await opened();
	await waitFor(() => assert.ok(page.log.calls.length > 0, `a make: ${JSON.stringify(page.log.calls)}`));
	const makes = page.log.calls.filter((call) => call.method === "makeThing");
	assert.equal(makes.length, 1, "one make");
	assert.deepEqual(makes[0]?.args, { kind: TaskKind.name, name: "Task", input: {} });
	assert.equal(makes[0]?.params.workspace, project, "in the project");
	assert.deepEqual(page.errors, []);
});

it("makes none where the project already has its Task thing", async () => {
	page = await opened([task]);
	// A make would be the first call the page makes: none comes.
	await new Promise((settle) => setTimeout(settle, 50));
	assert.deepEqual(
		page.log.calls.filter((call) => call.method === "makeThing"),
		[],
	);
	assert.deepEqual(page.errors, []);
});
