// The task board on page stand-ins (`/v1/testing/page`): the page's hold walks the projects below Pi (the
// `Projects` selection) and, for a project without a Task thing, makes one there; the Task view draws the project's
// tasks as a board, a list and a plan, searches them, adds and edits them, and moves a card dropped on another
// column. Run with `pnpm run test:page`.

import assert from "node:assert/strict";
import { afterEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { ids, targetPath } from "@earendil-works/pi-roam/v1/testing";
import {
	type PageStandIns,
	pageStandIns,
	type StandInThing,
	standIn,
	standInValue,
} from "@earendil-works/pi-roam/v1/testing/page";
import { PageView, usePageView } from "@earendil-works/pi-roam/v1/web";
import { fireEvent, waitFor } from "@testing-library/dom";
import {
	AdrKind,
	type Dispatch,
	type DispatchPhase,
	type DispatchTemplate,
	Projects,
	type Task,
	TaskKind,
	TaskView,
} from "../contract.ts";
import workbenchWeb from "../web.tsx";
import { transcriptStandIn } from "./session-parts.ts";

const pi = ids.workspace("pi");
const project = ids.workspace("p1");
/** The project's board thing: the Task the page's hold keeps in every project. */
const board = ids.thing("board", TaskKind);
/** The project's ADR log thing: the ADR the page's hold keeps in every project. */
const adrLog = ids.thing("adr-log", AdrKind);
/** A Task thing already in a project, as an earlier visit (or another page) made it. */
const taskThing: StandInThing = { thing: board, kind: TaskKind.name, name: "Task", ticks: ["read", "write"] };
/** An ADR thing already in a project, as an earlier visit (or another page) made it. */
const adrThing: StandInThing = { thing: adrLog, kind: AdrKind.name, name: "ADR", ticks: ["read", "write"] };

let page: PageStandIns | undefined;
afterEach(() => {
	page?.close(context);
	page = undefined;
});

/** The page: what its address shows, drawn by the page host. */
function Page() {
	return <PageView current page={usePageView()} />;
}

/** A drag's data as a browser hands it to the page (jsdom has neither it nor a drag): what was put on it, by type. */
function dragData(): DataTransfer {
	const carried = new Map<string, string>();
	return {
		dropEffect: "none",
		effectAllowed: "all",
		getData: (type: string) => carried.get(type) ?? "",
		setData: (type: string, value: string) => {
			carried.set(type, value);
		},
		get types() {
			return [...carried.keys()];
		},
	} as unknown as DataTransfer;
}

/** A task as the board keeps it, with everything the screenshots show. */
function task(fields: Partial<Task> & Pick<Task, "number" | "title">): Task {
	const now = Date.now();
	return {
		number: fields.number,
		title: fields.title,
		status: fields.status ?? "todo",
		description: fields.description ?? "",
		agent: fields.agent ?? "",
		tokens: fields.tokens ?? 0,
		startedAt: fields.startedAt ?? 0,
		createdAt: fields.createdAt ?? now,
		updatedAt: fields.updatedAt ?? now,
		...(fields.dispatch === undefined ? {} : { dispatch: fields.dispatch }),
	};
}

/** Opens the page for the page hold's own test: Pi > a project with `things` and no Task view. */
async function openedHold(things: readonly StandInThing[] = []): Promise<PageStandIns> {
	const opened = await pageStandIns(
		{
			tree: {
				workspace: pi,
				kind: ids.kind("pi.things.pi"),
				name: "Root",
				children: [
					{
						workspace: project,
						kind: Project.name,
						name: "Pi Workbench",
						makes: [TaskKind.name, AdrKind.name],
						things,
					},
				],
			},
			kinds: [TaskKind, AdrKind],
			workspaceKinds: [Project],
			selections: [{ selection: Projects, workspace: pi, rows: [project] }],
			builtIns: ["things"],
			facets: [
				{ name: "transcript", facet: transcriptStandIn },
				{ name: "workbench", facet: workbenchWeb },
			],
			address: "/",
		},
		context,
	);
	opened.render(<main />);
	return opened;
}

/** Opens the page at the project's Task view over a board whose tasks are `tasks`. */
async function opened(
	tasks: readonly Task[] = [],
	ticks: readonly string[] = ["read", "write"],
	preset: {
		readonly templates?: readonly DispatchTemplate[];
		readonly defaultTemplate?: string;
		readonly screen?: string;
	} = {},
): Promise<PageStandIns> {
	let current = [...tasks];
	let next = Math.max(0, ...current.map((one) => one.number)) + 1;
	const values = standInValue<Task[]>(current);
	const nextNumber = standInValue<number>(next);
	const templates = standInValue<DispatchTemplate[]>([...(preset.templates ?? [])]);
	const defaultTemplate = standInValue<string>(preset.defaultTemplate ?? "");
	const serve = [
		standIn(TaskKind, ({ self }) => ({
			tasks: () => values.watch(self),
			nextNumber: () => nextNumber.watch(self),
			templates: () => templates.watch(self),
			defaultTemplate: () => defaultTemplate.watch(self),
			saveDispatchTemplates: async (args: { templates: DispatchTemplate[]; defaultTemplate?: string }) => {
				templates.set(args.templates);
				defaultTemplate.set(args.defaultTemplate ?? defaultTemplate.value);
				return null;
			},
			dispatchTask: async (args: { number: number; template?: string; note?: string }) => {
				const at = Date.now();
				current = current.map((one) =>
					one.number !== args.number ? one : { ...one, status: "in_progress", startedAt: at, updatedAt: at },
				);
				values.set(current);
				return { sessionId: "session:s", blockId: "block:b" };
			},
			applyDispatch: async () => null,
			cancelDispatch: async (args: { number: number }) => {
				const at = Date.now();
				current = current.map((one) => {
					if (one.number !== args.number) return one;
					const { dispatch: _dropped, ...rest } = one;
					return { ...rest, status: "todo", startedAt: 0, updatedAt: at };
				});
				values.set(current);
				return null;
			},
			captureDispatch: async () => ({ screen: preset.screen ?? "" }),
			replyDispatch: async () => null,
			addTask: async (args: { title: string; status?: Task["status"]; agent?: string; description?: string }) => {
				const at = Date.now();
				const made: Task = {
					number: next,
					title: args.title.trim(),
					status: args.status ?? "todo",
					description: args.description ?? "",
					agent: (args.agent ?? "").trim(),
					tokens: 0,
					startedAt: args.status === "in_progress" ? at : 0,
					createdAt: at,
					updatedAt: at,
				};
				current = [...current, made];
				next += 1;
				values.set(current);
				nextNumber.set(next);
				return { number: made.number };
			},
			updateTask: async (args: {
				number: number;
				title?: string;
				status?: Task["status"];
				agent?: string;
				description?: string;
			}) => {
				const at = Date.now();
				current = current.map((one) =>
					one.number !== args.number
						? one
						: {
								...one,
								title: args.title === undefined ? one.title : args.title.trim(),
								status: args.status ?? one.status,
								agent: args.agent === undefined ? one.agent : args.agent.trim(),
								description: args.description === undefined ? one.description : args.description.trim(),
								startedAt:
									(args.status ?? one.status) === "in_progress"
										? one.status === "in_progress" && one.startedAt > 0
											? one.startedAt
											: at
										: 0,
								updatedAt: at,
							},
				);
				values.set(current);
				return null;
			},
		})),
	];
	page = await pageStandIns(
		{
			as: { person: ids.person("anna"), name: "Anna", owner: true },
			tree: {
				workspace: pi,
				kind: ids.kind("pi.things.pi"),
				name: "Root",
				children: [
					{
						workspace: project,
						kind: Project.name,
						name: "Pi Workbench",
						makes: [TaskKind.name],
						things: [{ ...taskThing, ticks }],
					},
				],
			},
			kinds: [TaskKind],
			workspaceKinds: [Project],
			selections: [{ selection: Projects, workspace: pi, rows: [project] }],
			serve,
			builtIns: ["things"],
			facets: [
				{ name: "transcript", facet: transcriptStandIn },
				{ name: "workbench", facet: workbenchWeb },
			],
			address: targetPath(
				[pi, project],
				{ kind: "thing", workspace: project, thing: board },
				{ kind: "view", view: TaskView },
			),
		},
		context,
	);
	page.render(<Page />);
	return page;
}

it("makes one Task and one ADR thing in a project that has none", async () => {
	page = await openedHold();
	await waitFor(() => {
		const makes = page!.log.calls.filter((call) => call.method === "makeThing");
		assert.equal(makes.length, 2, `two makes: ${JSON.stringify(makes)}`);
	});
	const makes = page.log.calls.filter((call) => call.method === "makeThing");
	assert.deepEqual(
		makes
			.map((call) => call.args)
			.sort((a, b) => String((a as { kind: string }).kind).localeCompare(String((b as { kind: string }).kind))),
		[
			{ kind: AdrKind.name, name: "ADR", input: {} },
			{ kind: TaskKind.name, name: "Task", input: {} },
		],
	);
	assert.ok(
		makes.every((call) => call.params.workspace === project),
		"in the project",
	);
	assert.deepEqual(page.errors, []);
});

it("makes none where the project already has its Task and ADR things", async () => {
	page = await openedHold([taskThing, adrThing]);
	// A make would be the first call the page makes: none comes.
	await new Promise((settle) => setTimeout(settle, 50));
	assert.deepEqual(
		page.log.calls.filter((call) => call.method === "makeThing"),
		[],
	);
	assert.deepEqual(page.errors, []);
});

it("draws the board: a column per status, cards with their number, title, run, tokens and age", async () => {
	const now = Date.now();
	const on = await opened([
		task({
			number: 1,
			title: "test",
			status: "in_progress",
			agent: "Insighter",
			tokens: 70_800,
			startedAt: now - 16_000,
			updatedAt: now,
		}),
		task({ number: 2, title: "Draft plan", status: "todo", updatedAt: now - 120_000 }),
	]);
	await waitFor(() => assert.equal(document.querySelectorAll("[data-task-column]").length, 5));
	const columns = [...document.querySelectorAll("[data-task-column]")].map((column) =>
		column.getAttribute("data-task-column"),
	);
	assert.deepEqual(columns, ["todo", "in_progress", "pending", "in_review", "done"]);
	assert.equal(document.querySelector('[data-task-count="todo"]')?.textContent, "1");
	assert.equal(document.querySelector('[data-task-count="in_progress"]')?.textContent, "1");
	assert.equal(document.querySelector('[data-task-count="done"]')?.textContent, "0");

	const progress = document.querySelector('[data-task-column="in_progress"]');
	const card = progress?.querySelector('[data-task-card="1"]');
	assert.ok(card, "the running task's card is in In progress");
	const text = card.textContent ?? "";
	assert.ok(text.includes("#1"), text);
	assert.ok(text.includes("test"), text);
	assert.match(text, /Running 1[67]s/, text);
	assert.ok(text.includes("70.8k"), text);
	assert.ok(text.includes("just now"), text);
	assert.ok(card.querySelector("[data-task-agent]"), "its agent's mark");

	const todo = document.querySelector('[data-task-column="todo"]');
	const other = todo?.querySelector('[data-task-card="2"]');
	assert.ok(other, "the todo task's card is in To do");
	assert.ok(other.textContent?.includes("Draft plan"));
	assert.equal(other.querySelector("[data-task-badge]"), null, "no redundant status pill on a To do board card");
	assert.equal(other.querySelector("[data-task-tokens]"), null, "no zero token count on a card");
	assert.ok(other.textContent?.includes("2m ago"));
	assert.deepEqual(on.errors, []);
});

it("switches to the list: filter chips with counts, a collapsible group and its row", async () => {
	const now = Date.now();
	const on = await opened([
		task({
			number: 1,
			title: "test",
			status: "in_progress",
			agent: "Insighter",
			tokens: 70_800,
			startedAt: now - 16_000,
			updatedAt: now,
		}),
	]);
	await on.user.click(await on.screen.findByRole("button", { name: "List" }));

	const all = document.querySelector('[data-task-filter="all"]');
	assert.ok(all?.textContent?.includes("All"));
	assert.ok(all?.textContent?.includes("1"));
	const inProgress = document.querySelector('[data-task-filter="in_progress"]');
	assert.ok(inProgress?.textContent?.includes("In Progress"));
	assert.ok(inProgress?.textContent?.includes("1"));
	assert.equal(document.querySelector('[data-task-filter-count="in_review"]')?.textContent, "0");

	const row = document.querySelector('[data-task-row="1"]');
	assert.ok(row, "the task has a row");
	const text = row.textContent ?? "";
	assert.ok(text.includes("#1"));
	assert.ok(text.includes("test"));
	assert.match(text, /Running 1[67]s/);
	assert.ok(text.includes("70.8k"));
	assert.ok(text.includes("Insighter"));
	assert.ok(text.includes("just now"));

	// Collapsing the group hides its rows; expanding brings them back.
	await on.user.click(document.querySelector<HTMLButtonElement>('[data-task-group-toggle="in_progress"]')!);
	await waitFor(() => assert.equal(document.querySelector('[data-task-row="1"]'), null));
	await on.user.click(document.querySelector<HTMLButtonElement>('[data-task-group-toggle="in_progress"]')!);
	await waitFor(() => assert.ok(document.querySelector('[data-task-row="1"]')));

	// Filtering by an empty status says there is no match.
	await on.user.click(document.querySelector<HTMLButtonElement>('[data-task-filter="in_review"]')!);
	await waitFor(() => assert.ok(document.querySelector("[data-task-no-matches]")));
	assert.equal(document.querySelector('[data-task-row="1"]'), null);
	assert.deepEqual(on.errors, []);
});

it("searches by number and title", async () => {
	const on = await opened([
		task({ number: 1, title: "test", status: "in_progress", startedAt: Date.now() - 5_000 }),
		task({ number: 2, title: "Draft the plan" }),
	]);
	const search = await waitFor(() => {
		const field = document.querySelector<HTMLInputElement>("[data-task-search]");
		assert.ok(field);
		return field;
	});
	await on.user.type(search, "draft");
	await waitFor(() => assert.ok(document.querySelector('[data-task-card="2"]')));
	assert.equal(document.querySelector('[data-task-card="1"]'), null);
	assert.equal(document.querySelector('[data-task-count="in_progress"]')?.textContent, "0");

	await on.user.clear(search);
	await on.user.type(search, "#1");
	await waitFor(() => assert.ok(document.querySelector('[data-task-card="1"]')));
	assert.equal(document.querySelector('[data-task-card="2"]'), null);

	await on.user.clear(search);
	await on.user.type(search, "nothing here");
	await waitFor(() => assert.ok(document.querySelector("[data-task-no-matches]")));
	assert.deepEqual(on.errors, []);
});

it("adds a task from New and from a column's +, and the board shows it", async () => {
	const on = await opened();
	await on.user.click(await on.screen.findByRole("button", { name: "New" }));
	const title = await waitFor(() => {
		const field = document.querySelector<HTMLInputElement>("[data-task-new-title]");
		assert.ok(field, "the sheet's title field");
		return field;
	});
	await on.user.type(title, "Ship the board");
	await on.user.click(document.querySelector<HTMLButtonElement>("[data-task-new-submit]")!);
	await waitFor(() => {
		const add = on.log.calls.find((call) => call.method === "addTask");
		assert.ok(add, "the board's addTask is called");
		assert.deepEqual(add.args, {
			title: "Ship the board",
			status: "todo",
			agent: "",
			description: "",
		});
	});
	await waitFor(() => assert.ok(document.querySelector('[data-task-card="1"]')));
	await waitFor(() => assert.equal(document.querySelector("[data-task-new-title]"), null));

	// A column's + starts the sheet in that column's status.
	await on.user.click(document.querySelector<HTMLButtonElement>('[data-task-column-add="pending"]')!);
	const second = await waitFor(() => {
		const field = document.querySelector<HTMLInputElement>("[data-task-new-title]");
		assert.ok(field);
		return field;
	});
	assert.ok(
		(document.querySelector("[data-task-status-pick=new]")?.textContent ?? "").includes("Pending"),
		"the sheet starts in the column's status",
	);
	await on.user.type(second, "Blocked task");
	await on.user.click(document.querySelector<HTMLButtonElement>("[data-task-new-submit]")!);
	await waitFor(() => assert.equal(on.log.calls.filter((call) => call.method === "addTask").length, 2));
	const adds = on.log.calls.filter((call) => call.method === "addTask");
	assert.equal((adds[1]?.args as { status?: string }).status, "pending");
	await waitFor(() => assert.ok(document.querySelector('[data-task-column="pending"] [data-task-card="2"]')));
	assert.deepEqual(on.errors, []);
});

it("moves a card to the column it is dropped on, and no other drag moves anything", async () => {
	const on = await opened([task({ number: 1, title: "test", status: "todo" })]);
	const card = await waitFor(() => {
		const found = document.querySelector<HTMLButtonElement>('[data-task-card="1"]');
		assert.ok(found, "the task's card");
		return found;
	});
	assert.equal(card.getAttribute("draggable"), "true", "a writer's card can be dragged");
	const review = document.querySelector<HTMLElement>('[data-task-column="in_review"]')!;

	// A drag that no card of the board started is the browser's own: the column takes no part in it.
	const foreign = dragData();
	fireEvent.dragEnter(review, { dataTransfer: foreign });
	fireEvent.dragOver(review, { dataTransfer: foreign });
	fireEvent.drop(review, { dataTransfer: foreign });
	assert.equal(review.hasAttribute("data-task-drop"), false, "no drop target for another drag");
	await new Promise((settle) => setTimeout(settle, 20));
	assert.equal(on.log.calls.filter((call) => call.method === "updateTask").length, 0, "and no write");

	// Picked up, the card fades; dragged into a column, that column is the place it would drop.
	const dataTransfer = dragData();
	fireEvent.dragStart(card, { dataTransfer });
	await waitFor(() => assert.ok(card.hasAttribute("data-task-dragging"), "the card in hand fades"));
	fireEvent.dragEnter(review, { dataTransfer });
	fireEvent.dragOver(review, { dataTransfer });
	await waitFor(() => assert.ok(review.hasAttribute("data-task-drop"), "the column under the drag marks itself"));

	// Over a part of the column (the drag enters and leaves the part, as a browser's does) the column still is.
	const head = review.querySelector<HTMLElement>('[data-task-column-add="in_review"]')!;
	fireEvent.dragEnter(head, { dataTransfer });
	fireEvent.dragLeave(review, { dataTransfer });
	assert.ok(review.hasAttribute("data-task-drop"), "still the drop target over a part of the column");
	// Carried out of the column, the mark goes; back in, it returns.
	fireEvent.dragLeave(head, { dataTransfer });
	await waitFor(() => assert.equal(review.hasAttribute("data-task-drop"), false));
	fireEvent.dragEnter(review, { dataTransfer });
	fireEvent.dragOver(review, { dataTransfer });
	await waitFor(() => assert.ok(review.hasAttribute("data-task-drop")));

	// Dropped, the task moves: only its status is written.
	fireEvent.drop(review, { dataTransfer });
	await waitFor(() => {
		const update = on.log.calls.find((call) => call.method === "updateTask");
		assert.ok(update, "the board's updateTask is called");
		assert.deepEqual(update.args, { number: 1, status: "in_review" });
	});
	await waitFor(() => assert.ok(document.querySelector('[data-task-column="in_review"] [data-task-card="1"]')));
	assert.equal(document.querySelector('[data-task-column="todo"] [data-task-card="1"]'), null);
	await waitFor(() => assert.equal(review.hasAttribute("data-task-drop"), false, "the drag is over"));

	// Dropped back on the column it is already in, nothing is written.
	const again = document.querySelector<HTMLButtonElement>('[data-task-column="in_review"] [data-task-card="1"]')!;
	const own = dragData();
	fireEvent.dragStart(again, { dataTransfer: own });
	fireEvent.dragEnter(review, { dataTransfer: own });
	fireEvent.dragOver(review, { dataTransfer: own });
	fireEvent.drop(review, { dataTransfer: own });
	await waitFor(() => assert.equal(again.hasAttribute("data-task-dragging"), false));
	assert.equal(on.log.calls.filter((call) => call.method === "updateTask").length, 1, "no second write");
	assert.ok(document.querySelector('[data-task-column="in_review"] [data-task-card="1"]'));
	assert.deepEqual(on.errors, []);
});

it("opens a task's sheet, changes its title and status and saves it", async () => {
	const on = await opened([task({ number: 1, title: "test", status: "todo" })]);
	await on.user.click(
		await waitFor(() => {
			const card = document.querySelector<HTMLButtonElement>('[data-task-card="1"]');
			assert.ok(card);
			return card;
		}),
	);
	const title = await waitFor(() => {
		const field = document.querySelector<HTMLInputElement>("[data-task-edit-title]");
		assert.ok(field);
		return field;
	});
	assert.equal(title.value, "test");
	await on.user.clear(title);
	await on.user.type(title, "renamed");

	await on.user.click(document.querySelector<HTMLButtonElement>('[data-task-status-pick="edit"]')!);
	await on.user.click(await on.screen.findByRole("option", { name: "Done" }));
	await on.user.click(document.querySelector<HTMLButtonElement>("[data-task-save]")!);
	await waitFor(() => {
		const update = on.log.calls.find((call) => call.method === "updateTask");
		assert.ok(update, "the board's updateTask is called");
		assert.deepEqual(update.args, {
			number: 1,
			title: "renamed",
			status: "done",
			agent: "",
			description: "",
		});
	});
	await waitFor(() => assert.ok(document.querySelector('[data-task-column="done"] [data-task-card="1"]')));
	assert.deepEqual(on.errors, []);
});

it("shows a Viewer the tasks plain: no New, no + and no Save", async () => {
	const on = await opened(
		[task({ number: 1, title: "test", status: "in_progress", startedAt: Date.now() - 3_000 })],
		["read"],
	);
	await on.screen.findByRole("button", { name: "List" });
	assert.equal(document.querySelector("[data-task-new]"), null);
	assert.equal(document.querySelector("[data-task-column-add]"), null);
	assert.equal(
		document.querySelector('[data-task-card="1"]')?.getAttribute("draggable"),
		null,
		"a reader drags no card",
	);
	await on.user.click(document.querySelector<HTMLButtonElement>('[data-task-card="1"]')!);
	const title = await waitFor(() => {
		const field = document.querySelector<HTMLInputElement>("[data-task-edit-title]");
		assert.ok(field);
		return field;
	});
	assert.equal(title.disabled, true);
	assert.equal(document.querySelector("[data-task-save]"), null);
	assert.deepEqual(on.errors, []);
});

it("turns columns and fields on and off with Display, and distinguishes failed dispatches in Pending", async () => {
	const now = Date.now();
	const on = await opened([
		task({
			number: 1,
			title: "test",
			status: "in_progress",
			tokens: 70_800,
			startedAt: now - 8_000,
			updatedAt: now,
		}),
		task({
			number: 2,
			title: "broken run",
			status: "pending",
			updatedAt: now,
			dispatch: {
				agent: "claude",
				template: "default",
				sessionId: "session:1",
				blockId: "block:1",
				windowId: "window:1",
				phase: "error",
				message: "exit code 1",
				dispatchedAt: now - 5_000,
				lastEventAt: now,
				finishedAt: now,
				exitCode: 1,
			},
		}),
	]);
	await waitFor(() => assert.ok(document.querySelector('[data-task-column="pending"] [data-task-card="2"]')));
	const failedBadge = document.querySelector('[data-task-card="2"] [data-task-badge="error"]');
	assert.equal(failedBadge?.textContent, "Failed");
	assert.equal(document.querySelector('[data-task-tab="plan"]'), null);

	await on.user.click(await on.screen.findByRole("button", { name: "Display" }));
	await on.user.click(
		await waitFor(() => {
			const toggle = document.querySelector<HTMLElement>('[data-task-display-column="in_progress"]');
			assert.ok(toggle);
			return toggle;
		}),
	);
	await waitFor(() => assert.equal(document.querySelector('[data-task-column="in_progress"]'), null));
	await on.user.click(document.querySelector<HTMLElement>('[data-task-display-column="in_progress"]')!);
	await waitFor(() => assert.ok(document.querySelector('[data-task-column="in_progress"]')));

	await on.user.click(document.querySelector<HTMLElement>('[data-task-display-field="tokens"]')!);
	await waitFor(() => assert.equal(document.querySelector("[data-task-tokens]"), null));
	assert.deepEqual(on.errors, []);
});

it("writes the description in Markdown and reads it rendered as the lines end", async () => {
	const on = await opened();
	await on.user.click(await on.screen.findByRole("button", { name: "New" }));
	// Nothing written yet: a placeholder that opens the description for writing.
	const description = document.querySelector<HTMLElement>("[data-task-description]");
	assert.ok(description, "the description's box");
	await on.user.click(description);
	const source = await waitFor(() => {
		const field = document.querySelector<HTMLTextAreaElement>("[data-task-new-description]");
		assert.ok(field, "the description's source");
		return field;
	});
	const written = "## Ship it\n- one\n- two";
	await on.user.type(source, written);
	assert.equal(
		document.querySelector("[data-task-description-count]")?.textContent?.trim(),
		`${written.length.toLocaleString("en-US")} / 20,000`,
	);
	// Each line Enter ended already reads rendered; the line the caret is on stays its source.
	assert.equal(document.querySelector("[data-task-description] h2")?.textContent, "Ship it");
	assert.deepEqual(
		[...document.querySelectorAll("[data-task-description] li")].map((item) => item.textContent),
		["one"],
	);
	assert.equal(document.querySelector<HTMLTextAreaElement>("[data-task-new-description]")?.value, "- two");

	// Leaving the source reads the rest rendered: a heading and a list, and no box to type in.
	await on.user.click(document.querySelector<HTMLInputElement>("[data-task-new-title]")!);
	const heading = await waitFor(() => {
		const one = document.querySelector("[data-task-description] h2");
		assert.ok(one, "the description reads rendered");
		return one;
	});
	assert.deepEqual(
		[...document.querySelectorAll("[data-task-description] li")].map((item) => item.textContent),
		["one", "two"],
	);
	assert.equal(document.querySelector("[data-task-new-description]"), null);

	// A block pressed opens as its source again, with the text it kept.
	const block = heading.closest<HTMLElement>("[data-task-md-start]");
	assert.ok(block, "the heading's block");
	await on.user.click(block);
	const again = await waitFor(() => {
		const field = document.querySelector<HTMLTextAreaElement>("[data-task-new-description]");
		assert.ok(field, "the block opened again");
		return field;
	});
	assert.ok(again.value.startsWith("## Ship it"), again.value);
	assert.deepEqual(on.errors, []);
});

it("saves the dispatch templates from Settings: agent CLI, skills, extra prompt and the default one", async () => {
	const on = await opened([task({ number: 1, title: "test" })]);
	const settings = await waitFor(() => {
		const button = document.querySelector<HTMLButtonElement>("[data-task-settings]");
		assert.ok(button, "the Settings button in the board's bar");
		return button;
	});
	await on.user.click(settings);
	const add = await waitFor(() => {
		const button = document.querySelector<HTMLButtonElement>("[data-task-template-add]");
		assert.ok(button, "Add template");
		return button;
	});
	await on.user.click(add);
	const name = await waitFor(() => {
		const field = document.querySelector<HTMLInputElement>("[data-task-template-name]");
		assert.ok(field, "the new template's name field");
		return field;
	});
	await on.user.type(name, "Pstack");
	await on.user.click(document.querySelector<HTMLButtonElement>("[data-task-template-agent]")!);
	assert.ok(await on.screen.findByRole("option", { name: "Antigravity" }));
	await on.user.click(await on.screen.findByRole("option", { name: "Pi" }));
	await on.user.type(
		document.querySelector<HTMLInputElement>("[data-task-template-skills]")!,
		"pstack:poteto-mode, tdd",
	);
	await on.user.type(document.querySelector<HTMLTextAreaElement>("[data-task-template-prompt]")!, "Run the tests.");
	await on.user.click(document.querySelector<HTMLElement>("[data-task-template-default]")!);
	await on.user.click(document.querySelector<HTMLButtonElement>("[data-task-settings-save]")!);
	await waitFor(() => {
		const saved = on.log.calls.find((call) => call.method === "saveDispatchTemplates");
		assert.ok(saved, "the board's saveDispatchTemplates is called");
		const args = saved.args as { templates: DispatchTemplate[]; defaultTemplate: string };
		assert.equal(args.templates.length, 1);
		assert.ok((args.templates[0]?.id ?? "") !== "", "the template keeps an id");
		assert.equal(args.templates[0]?.name, "Pstack");
		assert.equal(args.templates[0]?.agent, "pi");
		assert.deepEqual(args.templates[0]?.skills, ["pstack:poteto-mode", "tdd"]);
		assert.equal(args.templates[0]?.prompt, "Run the tests.");
		assert.equal(args.defaultTemplate, args.templates[0]?.id);
	});
	await waitFor(() => assert.equal(document.querySelector("[data-task-template-add]"), null, "the sheet closes"));
	assert.deepEqual(on.errors, []);
});

it("dispatches a task with the default template or one picked in the dropdown", async () => {
	const templates: DispatchTemplate[] = [
		{ id: "tpl-claude", name: "Claude default", agent: "claude", skills: ["pstack:poteto-mode"], prompt: "" },
		{ id: "tpl-pi", name: "Pi only", agent: "pi", skills: [], prompt: "" },
	];
	const on = await opened([task({ number: 1, title: "test", status: "todo" })], ["read", "write"], {
		templates,
		defaultTemplate: "tpl-claude",
	});
	await on.user.click(
		await waitFor(() => {
			const card = document.querySelector<HTMLButtonElement>('[data-task-card="1"]');
			assert.ok(card);
			return card;
		}),
	);
	const pick = await waitFor(() => {
		const trigger = document.querySelector<HTMLElement>("[data-task-dispatch-template]");
		assert.ok(trigger, "the dispatch template's dropdown");
		return trigger;
	});
	assert.ok(pick.textContent?.includes("Claude default"), "the default template is picked first");
	const summary = document.querySelector("[data-task-dispatch-summary]")?.textContent ?? "";
	assert.match(summary, /Claude Code/, summary);
	assert.match(summary, /\/pstack:poteto-mode/, summary);

	// Another template can be picked for this dispatch alone, with a note of its own.
	await on.user.click(pick);
	await on.user.click(await on.screen.findByRole("option", { name: "Pi only" }));
	const note = document.querySelector<HTMLInputElement>("[data-task-dispatch-note]");
	assert.ok(note, "the dispatch note");
	await on.user.type(note, "Keep it short");
	await on.user.click(document.querySelector<HTMLButtonElement>("[data-task-dispatch-submit]")!);
	await waitFor(() => {
		const dispatched = on.log.calls.find((call) => call.method === "dispatchTask");
		assert.ok(dispatched, "the board's dispatchTask is called");
		assert.deepEqual(dispatched.args, { number: 1, template: "tpl-pi", note: "Keep it short" });
	});
	await waitFor(() => assert.ok(document.querySelector('[data-task-column="in_progress"] [data-task-card="1"]')));
	assert.deepEqual(on.errors, []);
});

it("tells a writer there are no dispatch templates until Settings adds one", async () => {
	const on = await opened([task({ number: 1, title: "test" })]);
	const card = await waitFor(() => {
		const found = document.querySelector<HTMLButtonElement>('[data-task-card="1"]');
		assert.ok(found);
		return found;
	});
	await on.user.click(card);
	await waitFor(() => assert.ok(document.querySelector("[data-task-dispatch-empty]")));
	assert.equal(document.querySelector("[data-task-dispatch-submit]"), null, "nothing to dispatch with");
	assert.deepEqual(on.errors, []);
});

/** A dispatch record as the board keeps it, in `phase`, saying `message`. */
function dispatched(
	phase: DispatchPhase,
	fields: { readonly blockedKind?: Dispatch["blockedKind"]; readonly message?: string } = {},
): Dispatch {
	return {
		agent: "claude",
		template: "tpl-claude",
		sessionId: "session:s",
		blockId: "block:b",
		windowId: "window:w",
		phase,
		...(fields.blockedKind === undefined ? {} : { blockedKind: fields.blockedKind }),
		message: fields.message ?? "",
		dispatchedAt: 1_700_000_000_000,
		lastEventAt: 1_700_000_001_000,
		finishedAt: phase === "done" || phase === "error" ? 1_700_000_002_000 : 0,
	};
}

it("shows what a blocked dispatch waits for on its card", async () => {
	const blocked = task({
		number: 2,
		title: "Fix the board",
		status: "pending",
		dispatch: dispatched("blocked", {
			blockedKind: "permission",
			message: "approve Write: /work/app/hello.txt",
		}),
	});
	const on = await opened([blocked]);
	const note = await waitFor(() => {
		const found = document.querySelector('[data-task-card="2"] [data-task-dispatch-said="blocked"]');
		assert.ok(found, "the card says what the agent waits for");
		return found;
	});
	assert.equal(note.textContent, "approve Write: /work/app/hello.txt");
	assert.deepEqual(on.errors, []);
});

it("cancels a live dispatch from the task's sheet and puts the task back in todo", async () => {
	const templates: DispatchTemplate[] = [
		{ id: "tpl-claude", name: "Claude default", agent: "claude", skills: [], prompt: "" },
	];
	const live = task({
		number: 1,
		title: "Keep the board in step",
		status: "in_progress",
		startedAt: Date.now() - 5_000,
		dispatch: dispatched("working"),
	});
	const on = await opened([live], ["read", "write"], { templates, defaultTemplate: "tpl-claude" });
	await on.user.click(
		await waitFor(() => {
			const card = document.querySelector<HTMLButtonElement>('[data-task-card="1"]');
			assert.ok(card);
			return card;
		}),
	);
	const cancel = await waitFor(() => {
		const found = document.querySelector<HTMLButtonElement>("[data-task-dispatch-cancel]");
		assert.ok(found, "a live dispatch offers Cancel");
		return found;
	});
	assert.equal(document.querySelector("[data-task-dispatch-submit]"), null, "no second dispatch while it runs");
	assert.match(document.querySelector("[data-task-dispatch-state]")?.textContent ?? "", /Working/);
	await on.user.click(cancel);
	await waitFor(() => {
		const cancelled = on.log.calls.find((call) => call.method === "cancelDispatch");
		assert.ok(cancelled, "the board's cancelDispatch is called");
		assert.deepEqual(cancelled.args, { number: 1 });
	});
	await waitFor(() => assert.ok(document.querySelector('[data-task-column="todo"] [data-task-card="1"]')));
	assert.deepEqual(on.errors, []);
});

it("renders a blocked Rex prompt in the task sheet and sends option, text and Esc replies", async () => {
	const templates: DispatchTemplate[] = [
		{ id: "tpl-claude", name: "Claude default", agent: "claude", skills: [], prompt: "" },
	];
	const screen = [
		" Read file",
		" Read(/work/app/README.md)",
		" Do you want to proceed?",
		" ❯ 1. Yes",
		"   2. Yes, allow reading from /work/app during this session",
		"   3. No",
	].join("\n");
	const blocked = task({
		number: 1,
		title: "Approve prompt",
		status: "pending",
		dispatch: dispatched("blocked", {
			blockedKind: "permission",
			message: "approve Read: /work/app/README.md",
		}),
	});
	const on = await opened([blocked], ["read", "write"], {
		templates,
		defaultTemplate: "tpl-claude",
		screen,
	});
	await on.user.click(
		await waitFor(() => {
			const card = document.querySelector<HTMLButtonElement>('[data-task-card="1"]');
			assert.ok(card);
			return card;
		}),
	);
	const option2 = await waitFor(() => {
		const btn = document.querySelector<HTMLButtonElement>('[data-task-dispatch-option="2"]');
		assert.ok(btn, "the parsed option button is rendered");
		return btn;
	});
	assert.equal(option2.textContent, "2. Yes, allow reading from /work/app during this session");
	// Does not keep re-capturing in a loop once settled (React StrictMode may run the mount effect twice).
	const capturesBefore = on.log.calls.filter((one) => one.method === "captureDispatch").length;
	await new Promise((settle) => setTimeout(settle, 40));
	assert.equal(
		on.log.calls.filter((one) => one.method === "captureDispatch").length,
		capturesBefore,
		"does not loop captureDispatch after settling",
	);

	await on.user.click(option2);
	await waitFor(() => {
		const call = on.log.calls.find((one) => one.method === "replyDispatch");
		assert.ok(call);
		assert.deepEqual(call.args, { number: 1, key: "2" });
	});

	const input = document.querySelector<HTMLInputElement>("[data-task-dispatch-reply]")!;
	await on.user.type(input, "proceed with caution");
	await on.user.click(document.querySelector<HTMLButtonElement>("[data-task-dispatch-send]")!);
	await waitFor(() => {
		const calls = on.log.calls.filter((one) => one.method === "replyDispatch");
		assert.equal(calls.length, 2);
		assert.deepEqual(calls[1]?.args, { number: 1, text: "proceed with caution", key: "enter" });
	});

	await on.user.click(document.querySelector<HTMLButtonElement>("[data-task-dispatch-esc]")!);
	await waitFor(() => {
		const calls = on.log.calls.filter((one) => one.method === "replyDispatch");
		assert.equal(calls.length, 3);
		assert.deepEqual(calls[2]?.args, { number: 1, key: "escape" });
	});
	assert.deepEqual(on.errors, []);
});
