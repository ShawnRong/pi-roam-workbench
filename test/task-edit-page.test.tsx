// Page tests for Eta-style task editing:
// - Inline StatusPicker in CardPanel header
// - Click-to-edit live Markdown description (MarkdownEditor)
// - Parent breadcrumb, searchable TaskSearchPicker for parent & dependencies, Waited on by (dependents)
// - Broken/abandoned prerequisite recovery (Don't wait — start now, Wait for another task)
// - Embedded Parent Plan tab inside CardPanel
// - PlanView click-to-connect/disconnect modal on right-edge handle
// - Unified TaskFormModal (create & edit modes)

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
	ABANDONED,
	type BoardId,
	type BoardInfo,
	BoardKind,
	BoardView,
	type Card,
	type CardChange,
	type CardId,
	type ChangeCount,
	type DispatchTemplate,
	FIRST_CONFIG,
	FIRST_STATUSES,
	type NewCard,
	type Note,
	type Orchestrator,
	type Run,
} from "../contract.ts";
import { TEMPLATE_PRESETS } from "../domain.ts";
import { BoardScreen } from "../web/board/board.tsx";
import type { BoardHeld } from "../web/board-hold.ts";
import { CardPanel } from "../web/card/card-panel.tsx";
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

interface CallLog {
	readonly creates: NewCard[][];
	readonly changes: { readonly card: CardId; readonly change: CardChange }[];
	readonly moves: { readonly card: CardId; readonly status: string }[];
}

async function mountTestApp(options: {
	readonly cards: Card[];
	readonly descriptions?: Record<string, string>;
	readonly mode: "board" | "panel";
	readonly openCardId?: CardId;
}): Promise<{ readonly page: PageStandIns; readonly log: CallLog; readonly opened: CardId[] }> {
	const templates: DispatchTemplate[] = TEMPLATE_PRESETS.slice(0, 2).map((p) => ({
		id: p.id,
		name: p.name,
		agent: p.agent,
		skills: [],
		prompt: p.prompt,
		summary: p.summary,
	}));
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
			templates,
			defaultTemplate: templates[0]?.id ?? "",
		},
		statuses: [...FIRST_STATUSES],
	});
	const cardsVal = standInValue<Card[]>(options.cards);
	const descriptions = new Map<string, string>(Object.entries(options.descriptions ?? {}));
	const atOnce = standInValue<number>(3);
	const orchestrator = standInValue<Orchestrator>({ session: null, by: null, guide: "" });
	const runs = standInValue<Run[]>([]);
	const changes = standInValue<ChangeCount[]>([]);
	const notes = standInValue<Note[]>([]);
	const log: CallLog = { creates: [], changes: [], moves: [] };
	const opened: CardId[] = [];
	let currentCards = [...options.cards];

	const serve = [
		standIn(BoardKind, ({ self }) => {
			const members: Record<string, unknown> = {};
			for (const name of memberNames(BoardKind.contract).methods) members[name] = async () => null;
			Object.assign(members, {
				info: () => info.watch(self),
				cards: () => cardsVal.watch(self),
				atOnce: () => atOnce.watch(self),
				orchestrator: () => orchestrator.watch(self),
				runs: () => runs.watch(self),
				changes: () => changes.watch(self),
				notes: () => notes.watch(self),
				card: async ({ card }: { card: CardId }) => ({
					description: descriptions.get(card) ?? "",
					entries: [],
					files: [],
				}),
				create: async ({ cards }: { cards: NewCard[] }) => {
					log.creates.push(cards);
					const madeIds: CardId[] = [];
					for (const input of cards) {
						const id = `new-${currentCards.length + 1}` as CardId;
						const next = cardFixture({
							id,
							number: currentCards.length + 100,
							title: input.title,
							parentId: input.parent ?? null,
							blockedBy: [...(input.blockedBy ?? [])],
							requireDone: [...(input.requireDone ?? [])],
							template: input.template ?? "",
							branch: input.branch ?? "",
							labels: [...(input.labels ?? [])],
						});
						descriptions.set(id, input.description ?? "");
						currentCards = [...currentCards, next];
						madeIds.push(id);
					}
					cardsVal.set(currentCards);
					return madeIds;
				},
				change: async ({ card, change }: { card: CardId; change: CardChange }) => {
					log.changes.push({ card, change });
					if (change.description !== undefined) descriptions.set(card, change.description);
					currentCards = currentCards.map((each) =>
						each.id !== card
							? each
							: {
									...each,
									...(change.title === undefined ? {} : { title: change.title }),
									...(change.labels === undefined ? {} : { labels: [...change.labels] }),
									...(change.parentId === undefined ? {} : { parentId: change.parentId }),
									...(change.blockedBy === undefined ? {} : { blockedBy: [...change.blockedBy] }),
									...(change.requireDone === undefined ? {} : { requireDone: [...change.requireDone] }),
									...(change.template === undefined ? {} : { template: change.template }),
									...(change.branch === undefined ? {} : { branch: change.branch }),
									changedAt: epochNow(),
								},
					);
					cardsVal.set(currentCards);
					return null;
				},
				move: async ({ card, status }: { card: CardId; status: string }) => {
					log.moves.push({ card, status });
					const col = FIRST_STATUSES.find((s) => s.id === status);
					currentCards = currentCards.map((each) =>
						each.id !== card
							? each
							: {
									...each,
									status,
									stage: col?.stage ?? each.stage,
									changedAt: epochNow(),
								},
					);
					cardsVal.set(currentCards);
					return null;
				},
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
		const hold = useThing(BoardKind, project, board as BoardId, [
			"info",
			"cards",
			"atOnce",
			"orchestrator",
			"runs",
			"changes",
			"notes",
		]);
		if (hold.kind !== "ready") return null;
		const held = hold.held as unknown as BoardHeld;
		if (options.mode === "panel") {
			return (
				<CardPanel
					board={board}
					card={options.openCardId ?? options.cards[0]!.id}
					held={held}
					onOpen={(id) => opened.push(id)}
					workspace={project}
				/>
			);
		}
		return (
			<BoardScreen
				board={board}
				held={held}
				name="Pi Workbench"
				onOpen={(id) => {
					if (id !== undefined) opened.push(id);
				}}
				onOrchestrator={() => {}}
				onSettings={() => {}}
				open={undefined}
				orchestrating={false}
				workspace={project}
			/>
		);
	}
	page.render(<Screen />);
	return { page, log, opened };
}

it("edits status inline, clicks description to edit live Markdown, shows dependents & parent breadcrumb, and edits via TaskFormModal", async () => {
	const parent = cardFixture({ id: "p1", number: 10, title: "Auth overhaul", stage: "working" });
	const card = cardFixture({
		id: "c1",
		number: 11,
		title: "Implement JWT middleware",
		parentId: "p1",
		stage: "backlog",
		template: "implementer",
	});
	const dependent = cardFixture({
		id: "c2",
		number: 12,
		title: "Add JWT integration tests",
		parentId: "p1",
		blockedBy: ["c1"],
		stage: "backlog",
	});
	const candidate = cardFixture({
		id: "c3",
		number: 13,
		title: "Prepare signing keys",
		stage: "backlog",
	});

	const { log } = await mountTestApp({
		cards: [parent, card, dependent, candidate],
		descriptions: { c1: "Validate **RS256** signatures." },
		mode: "panel",
		openCardId: "c1",
	});

	// Parent breadcrumb, inline status picker, and Waited on by (dependents) render immediately
	await waitFor(() => {
		assert.ok(document.querySelector("[data-parent-breadcrumb]"), "parent breadcrumb shown");
		assert.ok(document.querySelector("[data-status-picker]"), "inline status picker shown");
		assert.ok(document.querySelector("[data-card-dependents]"), "Waited on by section shown");
		assert.match(document.querySelector("[data-card-dependents]")?.textContent ?? "", /Add JWT integration tests/);
		assert.ok(document.querySelector("[data-card-description]"), "rendered description loaded");
	});

	// 1. Change status inline via StatusPicker
	fireEvent.click(document.querySelector("[data-status-picker]")!);
	await waitFor(() => {
		assert.ok(document.querySelector('[data-status-option="working"]'), "Working status option visible");
	});
	fireEvent.click(document.querySelector('[data-status-option="working"]')!);
	await waitFor(() => {
		assert.equal(log.moves.at(-1)?.status, "working");
	});

	// 2. Click directly on description prose to open inline Typora MarkdownEditor & save
	fireEvent.click(document.querySelector("[data-card-description]")!);
	const descInput = await waitFor(() => {
		const el = document.querySelector<HTMLTextAreaElement>("[data-card-description-input]");
		assert.ok(el, "inline MarkdownEditor textarea opened");
		return el;
	});
	fireEvent.change(descInput, { target: { value: "Validate **RS256** and **EdDSA** signatures." } });
	fireEvent.click(document.querySelector("[data-save-description]")!);
	await waitFor(() => {
		assert.ok(
			log.changes.some((entry) => entry.change.description === "Validate **RS256** and **EdDSA** signatures."),
			"description change submitted",
		);
	});

	// 3. Add a dependency using the searchable TaskSearchPicker
	fireEvent.click(document.querySelector("[data-card-add-dep]")!);
	const searchInput = await waitFor(() => {
		const el = document.querySelector<HTMLInputElement>("[data-task-picker-search]");
		assert.ok(el, "searchable picker opened");
		return el;
	});
	fireEvent.change(searchInput, { target: { value: "signing" } });
	await waitFor(() => {
		assert.ok(document.querySelector('[data-task-picker-option="c3"]'), "filtered option c3 shown");
	});
	fireEvent.click(document.querySelector('[data-task-picker-option="c3"]')!);
	await waitFor(() => {
		assert.ok(log.changes.some((entry) => entry.change.blockedBy?.includes("c3")));
	});

	// 4. Open unified Edit Task modal, update title + labels, and save
	fireEvent.click(document.querySelector("[data-card-edit]")!);
	const modalTitle = await waitFor(() => {
		const el = document.querySelector<HTMLInputElement>("[data-task-modal-title]");
		assert.ok(el, "Edit Task modal opened");
		return el;
	});
	fireEvent.change(modalTitle, { target: { value: "Implement JWT & EdDSA middleware" } });
	const modalLabels = document.querySelector<HTMLInputElement>("[data-task-modal-labels]")!;
	fireEvent.change(modalLabels, { target: { value: "security, auth" } });
	fireEvent.click(document.querySelector("[data-task-modal-submit]")!);
	await waitFor(() => {
		assert.ok(
			log.changes.some(
				(entry) =>
					entry.change.title === "Implement JWT & EdDSA middleware" && entry.change.labels?.includes("security"),
			),
		);
	});
});

it("recovers from an abandoned prerequisite with Don't wait — start now", async () => {
	const abandoned = cardFixture({
		id: "dead",
		number: 20,
		title: "Old migration",
		status: ABANDONED,
		stage: "done",
	});
	const blocked = cardFixture({
		id: "stuck",
		number: 21,
		title: "Run backfill",
		blockedBy: ["dead"],
		stage: "backlog",
	});
	const alt = cardFixture({
		id: "alt",
		number: 22,
		title: "New migration",
		stage: "backlog",
	});

	const { log } = await mountTestApp({
		cards: [abandoned, blocked, alt],
		mode: "panel",
		openCardId: "stuck",
	});

	await waitFor(() => {
		assert.ok(document.querySelector("[data-broken-deps]"), "broken dependency banner shown");
		assert.ok(document.querySelector("[data-unblock-start]"), "Don't wait — start now button shown");
		assert.ok(document.querySelector("[data-replace-blocker]"), "Wait for another task picker shown");
	});

	fireEvent.click(document.querySelector("[data-unblock-start]")!);
	await waitFor(() => {
		assert.deepEqual(log.changes.at(-1)?.change.blockedBy, []);
	});
});

it("renders an embedded Plan tab on parent cards and toggles dependencies via PlanConnectModal", async () => {
	const parent = cardFixture({ id: "p1", number: 30, title: "Launch v2", stage: "working" });
	const s1 = cardFixture({ id: "s1", number: 31, title: "Build backend", parentId: "p1", stage: "review" });
	const s2 = cardFixture({
		id: "s2",
		number: 32,
		title: "Build frontend",
		parentId: "p1",
		blockedBy: ["s1"],
		stage: "backlog",
	});

	const { log } = await mountTestApp({
		cards: [parent, s1, s2],
		mode: "panel",
		openCardId: "p1",
	});

	// Switch parent CardPanel to embedded Plan tab
	const planTabBtn = await waitFor(() => {
		const btn = [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Plan");
		assert.ok(btn, "Parent Plan tab button rendered");
		return btn;
	});
	fireEvent.click(planTabBtn);

	await waitFor(() => {
		assert.ok(document.querySelector("[data-parent-plan-tab]"), "Embedded parent Plan tab rendered");
		assert.ok(document.querySelector('[data-plan-handle="s1"]'), "Connector handle on s1 rendered");
	});

	// Click s1's right-edge connector handle to open PlanConnectModal and toggle s2 off
	fireEvent.click(document.querySelector('[data-plan-handle="s1"]')!);
	await waitFor(() => {
		assert.ok(document.querySelector("[data-plan-connect-modal]"), "PlanConnectModal opened");
		assert.ok(document.querySelector('[data-plan-connect-toggle="s2"]'), "Candidate s2 shown");
	});
	fireEvent.click(document.querySelector('[data-plan-connect-toggle="s2"]')!);
	await waitFor(() => {
		assert.deepEqual(log.changes.at(-1), { card: "s2", change: { blockedBy: [] } });
	});
});

it("creates a rich task with custom branch via the BoardScreen + New task modal", async () => {
	const existing = cardFixture({ id: "c1", number: 1, title: "Setup repo", stage: "backlog" });
	const { log, opened } = await mountTestApp({
		cards: [existing],
		mode: "board",
	});

	const newBtn = await waitFor(() => {
		const btn = document.querySelector<HTMLButtonElement>("[data-new-task-btn]");
		assert.ok(btn, "+ New task button present");
		return btn;
	});
	fireEvent.click(newBtn);

	const titleInput = await waitFor(() => {
		const el = document.querySelector<HTMLInputElement>("[data-task-modal-title]");
		assert.ok(el, "Create Task modal opened");
		return el;
	});
	fireEvent.change(titleInput, { target: { value: "Ship semantic branch UI" } });
	fireEvent.change(document.querySelector<HTMLInputElement>("[data-task-modal-branch]")!, {
		target: { value: "feat/semantic-branch" },
	});
	fireEvent.click(document.querySelector("[data-task-modal-submit]")!);

	await waitFor(() => {
		assert.equal(log.creates.length, 1);
		assert.equal(log.creates[0]?.[0]?.title, "Ship semantic branch UI");
		assert.equal(log.creates[0]?.[0]?.branch, "feat/semantic-branch");
		assert.equal(opened.length, 1);
	});
});
