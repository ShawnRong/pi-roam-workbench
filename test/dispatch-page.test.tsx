// Page test for the dispatch notice: pane details read when a dispatch blocks are shown to people. Run with
// `pnpm run test:page`.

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
import { waitFor } from "@testing-library/dom";
import {
	type BoardId,
	type BoardInfo,
	BoardKind,
	BoardView,
	type Card,
	type CardId,
	type ChangeCount,
	FIRST_CONFIG,
	FIRST_STATUSES,
	type Note,
	type Orchestrator,
	type Run,
} from "../contract.ts";
import { WorkbenchIcon } from "../icon.tsx";
import type { BoardHeld } from "../web/board-hold.ts";
import { DispatchBox } from "../web/rex/dispatch.tsx";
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

function dispatchCard(id: CardId, phase: "blocked" | "error"): Card {
	const now = epochNow();
	return {
		id,
		number: 1,
		title: "Fix login",
		excerpt: "",
		status: "working",
		stage: "working",
		order: 0,
		labels: [],
		archived: false,
		createdAt: now,
		changedAt: now,
		responsible: null,
		worker: "agent",
		blockedBy: [],
		autoStart: false,
		createdFrom: null,
		dispatch: {
			agent: "claude",
			template: "tpl",
			sessionId: "session:new",
			blockId: "block:new",
			windowId: "window:new",
			phase,
			message: "approve Write: b",
			dispatchedAt: now,
			lastEventAt: now,
			finishedAt: 0,
			pane: { foreground: "claude", title: "claude", inputMode: "echo=on canonical=off signals=on", readAt: now },
		},
		run: phase === "blocked" ? "idle" : "failed",
		asking: phase === "blocked",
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
	};
}

async function opened(card: Card): Promise<PageStandIns> {
	const boardThing: StandInThing = {
		thing: board,
		kind: BoardKind.name,
		name: "Board",
		ticks: ["read", "write", "settings"],
	};
	const info = standInValue<BoardInfo>({
		location: null,
		config: {
			...FIRST_CONFIG,
			templates: [{ id: "tpl", name: "Claude", agent: "claude", skills: [], prompt: "" }],
			defaultTemplate: "tpl",
		},
		statuses: [...FIRST_STATUSES],
	});
	const cards = standInValue<Card[]>([card]);
	const atOnce = standInValue<number>(3);
	const orchestrator = standInValue<Orchestrator>({ session: null, by: null, guide: "" });
	const runs = standInValue<Run[]>([]);
	const changes = standInValue<ChangeCount[]>([]);
	const notes = standInValue<Note[]>([]);
	const serve = [
		// Only the read queries and `captureDispatch` are reached by the notice; other methods are never called.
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
				captureDispatch: async () => ({ screen: "" }),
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
		const hold = useThing(BoardKind, project, board as BoardId, ["info"]);
		if (hold.kind !== "ready") return null;
		// The notice reads only `info` and the write/settings ticks; the rest of the board hold is not drawn here.
		return <DispatchBox held={hold.held as unknown as BoardHeld} card={card} />;
	}
	page.render(<Screen />);
	return page;
}

it("shows the pane's foreground, title and input modes when a dispatch is blocked", async () => {
	await opened(dispatchCard("card-1" as CardId, "blocked"));
	await waitFor(() => assert.ok(document.querySelector("[data-dispatch-pane]")));
	assert.equal(
		document.querySelector("[data-dispatch-pane]")?.textContent,
		"claude · claude · echo=on canonical=off signals=on",
	);
});

it("shows the pane details when a dispatch failed", async () => {
	await opened(dispatchCard("card-2" as CardId, "error"));
	await waitFor(() => assert.ok(document.querySelector("[data-dispatch-pane]")));
});

it("shows no pane details on a working run", async () => {
	const base = dispatchCard("card-3" as CardId, "blocked");
	await opened({
		...base,
		dispatch: { ...base.dispatch!, phase: "working", pane: undefined },
		asking: false,
		run: "busy",
	});
	await waitFor(() => assert.ok(document.querySelector("[data-dispatch-state]")));
	assert.equal(document.querySelector("[data-dispatch-pane]"), null);
});

it("renders WorkbenchIcon in compact (<=24px) and tile (>24px) modes without leaking a style tag", async () => {
	const on = await opened(dispatchCard("card-4" as CardId, "blocked"));
	on.render(
		<>
			<WorkbenchIcon data-compact="" size={20} />
			<WorkbenchIcon aria-label="Workbench" data-tile="" size={48} />
		</>,
	);
	const compact = await waitFor(() => {
		const el = document.querySelector<SVGSVGElement>("[data-compact]");
		assert.ok(el);
		return el;
	});
	const tile = document.querySelector<SVGSVGElement>("[data-tile]")!;
	assert.equal(compact.getAttribute("viewBox"), "8 8 48 48");
	assert.equal(compact.getAttribute("aria-hidden"), "true");
	assert.equal(compact.querySelector("style"), null);
	assert.equal(tile.getAttribute("viewBox"), "0 0 64 64");
	assert.equal(tile.getAttribute("role"), "img");
	assert.equal(tile.getAttribute("aria-hidden"), null);
	assert.equal(tile.querySelector("style"), null);
});
