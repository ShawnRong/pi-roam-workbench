// Page tests for the Eta-style Plan (DAG) view, List view, Executor/Parent filters, and Role-Enriched Rex
// dispatch template presets. Run with `pnpm run test:page`.

import assert from "node:assert/strict";
import { afterEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context, epochNow, memberNames } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { ids, targetPath } from "@earendil-works/pi-roam/v1/testing";
import {
	type PageStandIns,
	pageStandIns,
	type StandInThing,
	standIn,
	standInValue,
} from "@earendil-works/pi-roam/v1/testing/page";
import { useThing } from "@earendil-works/pi-roam/v1/web";
import { fireEvent, waitFor } from "@testing-library/dom";
import {
	type BoardId,
	type BoardInfo,
	BoardKind,
	BoardView,
	type Card,
	type CardId,
	type ChangeCount,
	type DispatchTemplate,
	FIRST_CONFIG,
	FIRST_STATUSES,
	type Note,
	type Orchestrator,
	type Run,
} from "../contract.ts";
import { TEMPLATE_PRESETS } from "../domain.ts";
import { BoardScreen } from "../web/board/board.tsx";
import type { BoardHeld } from "../web/board-hold.ts";
import { DispatchSettings } from "../web/rex/settings.tsx";
import workbenchWeb from "../web.tsx";
import { transcriptStandIn } from "./session-parts.ts";

const pi = ids.workspace("pi");
const project = ids.workspace("p1");
const board = ids.thing("board", BoardKind);
let page: PageStandIns | undefined;

afterEach(async () => {
	await page?.close(context);
	page = undefined;
});

function cardFixture(
	overrides: Partial<Card> & { readonly id: CardId; readonly number: number; readonly title: string },
): Card {
	const now = epochNow();
	return {
		excerpt: "",
		status: overrides.stage ?? "backlog",
		stage: "backlog",
		order: overrides.number * 1024,
		labels: [],
		archived: false,
		createdAt: now,
		changedAt: now,
		responsible: null,
		worker: "agent",
		blockedBy: [],
		autoStart: false,
		createdFrom: null,
		dispatch: null,
		run: "none",
		asking: false,
		progress: "",
		summary: "",
		job: null,
		problem: null,
		branch: "",
		worktree: "",
		landed: null,
		pr: "",
		cover: null,
		files: 0,
		comments: 0,
		parentId: null,
		requireDone: [],
		template: "",
		...overrides,
	};
}

async function openBoardPage(
	initialCards: Card[],
	initialTemplates: DispatchTemplate[],
	mode: "board" | "settings" = "board",
): Promise<PageStandIns> {
	const boardThing: StandInThing = {
		thing: board,
		kind: BoardKind.name,
		name: "Board",
		ticks: ["read", "write", "settings", "manage"],
	};
	const info = standInValue<BoardInfo>({
		location: null,
		config: {
			...FIRST_CONFIG,
			templates: initialTemplates,
			defaultTemplate: initialTemplates[0]?.id ?? "",
		},
		statuses: [...FIRST_STATUSES],
	});
	const cards = standInValue<Card[]>(initialCards);
	const atOnce = standInValue<number>(3);
	const orchestrator = standInValue<Orchestrator>({ session: null, by: null, guide: "" });
	const runs = standInValue<Run[]>([]);
	const changes = standInValue<ChangeCount[]>([]);
	const notes = standInValue<Note[]>([]);
	const serve = [
		standIn(BoardKind, ({ self }) => {
			const members: Record<string, unknown> = {};
			for (const name of memberNames(BoardKind.contract).methods) members[name] = async () => null;
			Object.assign(members, {
				info: () => info.watch(self),
				cards: () => cards.watch(self),
				atOnce: () => atOnce.watch(self),
				orchestrator: () => orchestrator.watch(self),
				runs: () => runs.watch(self),
				changes: () => changes.watch(self),
				notes: () => notes.watch(self),
				card: async () => ({ description: "", entries: [], files: [] }),
			});
			return members as never;
		}),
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
						makes: [BoardKind.name],
						things: [boardThing],
					},
				],
			},
			kinds: [BoardKind],
			workspaceKinds: [Project],
			serve,
			builtIns: ["things", "home"],
			facets: [
				{ name: "transcript", facet: transcriptStandIn },
				{ name: "workbench", facet: workbenchWeb },
			],
			address: targetPath(
				[pi, project],
				{ kind: "thing", workspace: project, thing: board },
				{ kind: "view", view: BoardView },
			),
		},
		context,
	);
	function Screen() {
		const hold = useThing(
			BoardKind,
			project,
			board as BoardId,
			mode === "settings" ? ["info"] : ["info", "cards", "atOnce", "runs", "changes"],
		);
		if (hold.kind !== "ready") return null;
		const held = hold.held as unknown as BoardHeld;
		if (mode === "settings") return <DispatchSettings held={held} />;
		return (
			<BoardScreen
				board={board}
				held={held}
				name="Pi Workbench"
				onOpen={() => {}}
				onOrchestrator={() => {}}
				onSettings={() => {}}
				open={undefined}
				orchestrating={false}
				workspace={project}
			/>
		);
	}
	page.render(<Screen />);
	return page;
}

it("switches between Board, List, and Plan (DAG) views and filters by Executor template", async () => {
	const templates: DispatchTemplate[] = TEMPLATE_PRESETS.slice(0, 2).map((p) => ({
		id: p.id,
		name: p.name,
		agent: p.agent,
		skills: [],
		prompt: p.prompt,
		summary: p.summary,
	}));
	const p1 = cardFixture({ id: "p1", number: 40, title: "Ship API v2 Rate Limiting", stage: "working" });
	const s1 = cardFixture({
		id: "s1",
		number: 41,
		title: "Implement token bucket",
		parentId: "p1",
		stage: "review",
		template: "implementer",
	});
	const s2 = cardFixture({
		id: "s2",
		number: 42,
		title: "Review token bucket",
		parentId: "p1",
		stage: "backlog",
		blockedBy: ["s1"],
		template: "reviewer",
	});

	await openBoardPage([p1, s1, s2], templates);

	await waitFor(() => {
		assert.ok(document.querySelector("[data-board-toolbar]"));
	});

	// Switch to Plan (DAG) view
	const planBtn = [...document.querySelectorAll("button")].find((btn) => btn.textContent?.trim() === "Plan");
	assert.ok(planBtn, "Plan switcher button present");
	fireEvent.click(planBtn);

	await waitFor(() => {
		assert.ok(document.querySelector("[data-plan-view]"), "Plan view rendered");
		assert.ok(document.querySelector('[data-plan-frame="p1"]'), "Parent plan frame rendered");
		assert.ok(document.querySelector('[data-plan-node="s1"]'), "Step 1 node rendered");
		assert.ok(document.querySelector('[data-plan-node="s2"]'), "Step 2 node rendered");
		assert.ok(document.querySelector("[data-plan-view] svg path"), "DAG Bezier edge rendered");
		assert.match(document.body.textContent ?? "", /Step 1/);
		assert.match(document.body.textContent ?? "", /Step 2/);
		assert.match(document.body.textContent ?? "", /Implementer/);
		assert.match(document.body.textContent ?? "", /Reviewer/);
	});

	// Switch to List view
	const listBtn = [...document.querySelectorAll("button")].find((btn) => btn.textContent?.trim() === "List");
	assert.ok(listBtn, "List switcher button present");
	fireEvent.click(listBtn);

	await waitFor(() => {
		assert.ok(document.querySelector("[data-list-view]"), "List view rendered");
		assert.ok(document.querySelector('[data-list-row="s1"]'));
		assert.ok(document.querySelector('[data-list-row="s2"]'));
	});

	// Filter by Executor = Reviewer
	const execFilter = document.querySelector<HTMLSelectElement>("[data-filter-executor]");
	assert.ok(execFilter, "Executor filter dropdown present");
	fireEvent.change(execFilter, { target: { value: "reviewer" } });

	await waitFor(() => {
		assert.equal(document.querySelector('[data-list-row="s1"]'), null, "Implementer card filtered out");
		assert.ok(document.querySelector('[data-list-row="s2"]'), "Reviewer card remains visible");
	});
});

it("adds starter specialist role presets (Implementer, Reviewer) in DispatchSettings", async () => {
	await openBoardPage([], [], "settings");
	await waitFor(() => {
		assert.ok(document.querySelector("[data-template-presets]"));
	});
	const implPreset = document.querySelector<HTMLButtonElement>('[data-preset="implementer"]');
	assert.ok(implPreset, "Implementer starter preset chip present");
	fireEvent.click(implPreset);

	await waitFor(() => {
		assert.ok(document.querySelector('[data-template="implementer"]'));
		assert.ok(document.querySelector('[data-template-default-badge="implementer"]'));
		const summary = document.querySelector<HTMLInputElement>("[data-template-summary]");
		assert.ok(summary?.value.includes("isolated worktree"));
	});
});

it("supports keyboard-first search (/ and Escape), filtered counts, and j/k card navigation", async () => {
	const c1 = cardFixture({ id: "c1", number: 10, title: "Alpha task", stage: "backlog" });
	const c2 = cardFixture({ id: "c2", number: 11, title: "Beta task", stage: "backlog" });
	const c3 = cardFixture({ id: "c3", number: 12, title: "Gamma task", stage: "working" });

	await openBoardPage([c1, c2, c3], []);

	const boardEl = await waitFor(() => {
		const el = document.querySelector<HTMLElement>("[data-kanban-board]");
		assert.ok(el);
		return el;
	});

	// `/` focuses search input
	fireEvent.keyDown(boardEl, { key: "/" });
	const search = document.querySelector<HTMLInputElement>("[data-task-search]")!;
	assert.equal(document.activeElement, search, "/ focuses task search");

	// Typing filters the board and shows filtered count
	fireEvent.change(search, { target: { value: "Beta" } });
	await waitFor(() => {
		assert.ok(document.querySelector('[data-card="c2"]'));
		assert.equal(document.querySelector('[data-card="c1"]'), null);
		assert.match(document.body.textContent ?? "", /1 of 3/);
	});

	// Escape clears the active search query
	fireEvent.keyDown(search, { key: "Escape" });
	await waitFor(() => {
		assert.equal(search.value, "");
		assert.ok(document.querySelector('[data-card="c1"]'));
	});
	search.blur();

	// `j` selects the first card, then moves down to the next card in the column
	fireEvent.keyDown(boardEl, { key: "j" });
	assert.equal(document.activeElement, document.querySelector('[data-card="c1"]'));
	fireEvent.keyDown(document.activeElement!, { key: "j" });
	assert.equal(document.activeElement, document.querySelector('[data-card="c2"]'));
});
