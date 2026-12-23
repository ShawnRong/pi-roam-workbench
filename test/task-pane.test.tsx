// The Task pane on page stand-ins (`/v1/testing/page`): the side entry the session area's "+" menu offers ("Task"),
// and the board it draws, the task board of the project the session works in. Run with `pnpm run test:page`.

import assert from "node:assert/strict";
import { afterEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { ids, targetPath } from "@earendil-works/pi-roam/v1/testing";
import {
	type PageStandIns,
	pageStandIns,
	type StandInPlace,
	standIn,
	standInValue,
} from "@earendil-works/pi-roam/v1/testing/page";
import { useMessageText, useRegistry } from "@earendil-works/pi-roam/v1/web";
import { SessionParts } from "@earendil-works/pi-roam/v1/web/transcript";
import { waitFor } from "@testing-library/dom";
import { type DispatchTemplate, type Task, TaskKind } from "../contract.ts";
import { TaskPaneView } from "../task-pane.tsx";
import workbenchWeb from "../web.tsx";
import { transcriptStandIn } from "./session-parts.ts";

const pi = ids.workspace("pi");
const project = ids.workspace("p1");
const session = ids.session("s1");
/** The project's board thing: the Task the page's hold keeps in every project. */
const board = ids.thing("board", TaskKind);

const TASKS: readonly Task[] = [
	{
		number: 1,
		title: "Draft the plan",
		status: "todo",
		description: "",
		agent: "",
		tokens: 0,
		startedAt: 0,
		createdAt: 1_700_000_000_000,
		updatedAt: 1_700_000_000_000,
	},
];

let page: PageStandIns | undefined;
afterEach(() => {
	page?.close(context);
	page = undefined;
});

/** The transcript's parts as the page's registries hold them: each side entry by its part, its title and where it opens. */
function Parts() {
	const parts = useRegistry(SessionParts) ?? [];
	const text = useMessageText();
	return (
		<ul>
			{parts.map((part) => (
				<li data-session-part={part.part} key={part.part}>
					{part.slot === "side" ? `${text(part.title)} · ${part.opens}` : part.slot}
				</li>
			))}
		</ul>
	);
}

/** Opens a page of Pi > a project with `things` > session `session`, the board's tasks `TASKS` served. */
async function opened(at: { readonly thing?: boolean } = {}): Promise<PageStandIns> {
	const tasks = standInValue<Task[]>([...TASKS]);
	const nextNumber = standInValue<number>(TASKS.length + 1);
	const templates = standInValue<DispatchTemplate[]>([]);
	const defaultTemplate = standInValue<string>("");
	const serve = [
		standIn(TaskKind, ({ self }) => ({
			tasks: () => tasks.watch(self),
			nextNumber: () => nextNumber.watch(self),
			templates: () => templates.watch(self),
			defaultTemplate: () => defaultTemplate.watch(self),
			addTask: async () => ({ number: nextNumber.value }),
			updateTask: async () => null,
			saveDispatchTemplates: async () => null,
			dispatchTask: async () => ({ sessionId: "session:s", blockId: "block:b" }),
			applyDispatch: async () => null,
			cancelDispatch: async () => null,
			captureDispatch: async () => ({ screen: "" }),
			replyDispatch: async () => null,
		})),
	];
	const place: StandInPlace = {
		workspace: project,
		kind: Project.name,
		name: "Pi Workbench",
		makes: [TaskKind.name],
		things: at.thing === false ? [] : [{ thing: board, kind: TaskKind.name, name: "Task", ticks: ["read", "write"] }],
		children: [{ workspace: session, kind: SessionWorkspace.name, name: "S1" }],
	};
	page = await pageStandIns(
		{
			as: { person: ids.person("anna"), name: "Anna", owner: true },
			tree: { workspace: pi, kind: ids.kind("pi.things.pi"), name: "Root", children: [place] },
			kinds: [TaskKind],
			workspaceKinds: [Project],
			selections: [],
			serve,
			builtIns: ["things"],
			facets: [
				{ name: "transcript", facet: transcriptStandIn },
				{ name: "workbench", facet: workbenchWeb },
			],
			address: targetPath([pi, project, session], { kind: "workspace", workspace: session }),
		},
		context,
	);
	return page;
}

it('offers Task in the session area\'s "+" menu', async () => {
	const on = await opened();
	on.render(<Parts />);
	const entry = await waitFor(() => {
		const found = document.querySelector('[data-session-part="workbench.pane"]');
		assert.ok(found, "the pane is contributed");
		return found;
	});
	assert.equal(entry.textContent, "Task · menu");
	assert.deepEqual(on.errors, []);
});

it("draws the board of the project the session works in", async () => {
	const on = await opened();
	on.render(<TaskPaneView session={session} />);
	await waitFor(() => assert.ok(document.querySelector("[data-task-screen]"), "the board draws"));
	await waitFor(() => assert.ok(document.querySelector('[data-task-card="1"]'), "with the project's tasks"));
	assert.ok(document.querySelector('[data-task-card="1"]')?.textContent?.includes("Draft the plan"));
	assert.equal(document.querySelector("[data-task-pane-note]"), null);
	assert.deepEqual(on.errors, []);
});

it("says so where the project has no board", async () => {
	const on = await opened({ thing: false });
	on.render(<TaskPaneView session={session} />);
	const note = await waitFor(() => {
		const found = document.querySelector("[data-task-pane-note]");
		assert.ok(found, "a line in the board's place");
		return found;
	});
	assert.equal(note.textContent, "This project has no task board.");
	assert.deepEqual(on.errors, []);
});

it("says so where the session is in no project", async () => {
	page = await pageStandIns(
		{
			as: { person: ids.person("anna"), name: "Anna", owner: true },
			tree: {
				workspace: pi,
				kind: ids.kind("pi.things.pi"),
				name: "Root",
				children: [{ workspace: session, kind: SessionWorkspace.name, name: "S1" }],
			},
			kinds: [TaskKind],
			workspaceKinds: [Project],
			builtIns: ["things"],
			facets: [
				{ name: "transcript", facet: transcriptStandIn },
				{ name: "workbench", facet: workbenchWeb },
			],
			address: targetPath([pi, session], { kind: "workspace", workspace: session }),
		},
		context,
	);
	page.render(<TaskPaneView session={session} />);
	const note = await waitFor(() => {
		const found = document.querySelector("[data-task-pane-note]");
		assert.ok(found, "a line in the board's place");
		return found;
	});
	assert.equal(note.textContent, "This session isn't in a project, so it has no task board.");
	assert.deepEqual(page.errors, []);
});
