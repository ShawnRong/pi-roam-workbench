// Pure rules about cards: new ones, their place in a column, what waits for what, and entries for their thread.

import { type EpochMs, epochNow, invalid, uuidv7 } from "@earendil-works/pi-roam/v1";
import type { Author, Card, CardId, Entry, NewCard, Problem, Someone, Stage, Status } from "../contract.ts";
import { ABANDONED, FIRST_STATUSES } from "../contract.ts";
import { messages } from "../messages.ts";
import { TaskGraph } from "./task-graph.ts";

/** The distance new cards keep: room to put others between. */
const GAP = 1024;

/** The first words of a description, on one line. */
export function excerptOf(description: string): string {
	const line = description.replace(/\s+/g, " ").trim();
	return line.length > 160 ? `${line.slice(0, 159)}…` : line;
}

/** Whether a card was given up. */
export function isAbandoned(card: Pick<Card, "status">): boolean {
	return card.status === ABANDONED;
}

/** Whether a card's work is done, not merely over. */
export function isDone(card: Pick<Card, "stage" | "status"> | undefined): boolean {
	return card !== undefined && card.stage === "done" && !isAbandoned(card);
}

/** A board's columns with the one for abandoned cards, last: boards of older versions have none stored. */
export function withAbandoned(statuses: readonly Status[]): Status[] {
	const own = statuses.find((status) => status.id === ABANDONED);
	const first = FIRST_STATUSES.find((status) => status.id === ABANDONED)!;
	return [...statuses.filter((status) => status.id !== ABANDONED), own ?? first];
}

/** A stage's first column. A card gets to the abandoned ones by being abandoned alone. */
export function statusOf(statuses: readonly Status[], stage: Stage): string {
	const found = statuses.find((status) => status.stage === stage && status.id !== ABANDONED);
	if (found === undefined) throw invalid("args", "workbench: no column", { message: messages.message("errorColumn") });
	return found.id;
}

/** The cards of a column in their order. */
export function inColumn(cards: readonly Card[], status: string): Card[] {
	return cards
		.filter((card) => card.status === status && !card.archived)
		.sort((a, b) => a.order - b.order || a.number - b.number);
}

/** The order that puts `card` before card `before` in `status` (`""`: at the end). */
export function orderFor(cards: readonly Card[], status: string, card: CardId, before: string): number {
	const others = inColumn(cards, status).filter((each) => each.id !== card);
	const at = before === "" ? -1 : others.findIndex((each) => each.id === before);
	if (at === -1) return (others.at(-1)?.order ?? 0) + GAP;
	const next = others[at]!.order;
	return at === 0 ? next - GAP : (others[at - 1]!.order + next) / 2;
}

/** The card's new column and what goes with leaving its stage. */
export function moved(card: Card, statuses: readonly Status[], stage: Stage): Partial<Card> {
	return card.stage === stage ? {} : { stage, status: statusOf(statuses, stage) };
}

export function newCard(
	input: NewCard,
	given: {
		readonly status: string;
		readonly order: number;
		readonly by: Someone | null;
		readonly createdFrom: CardId | null;
		readonly blockedBy: readonly CardId[];
		readonly requireDone?: readonly CardId[];
		readonly parentId?: CardId | null;
		readonly template?: string;
	},
): Card {
	const now = epochNow();
	return {
		id: uuidv7(),
		number: 1,
		title: input.title.trim(),
		excerpt: excerptOf(input.description ?? ""),
		status: given.status,
		stage: "backlog",
		order: given.order,
		labels: [...(input.labels ?? [])],
		archived: false,
		createdAt: now,
		changedAt: now,
		responsible: given.by,
		worker: input.mine && given.by !== null ? given.by : "agent",
		blockedBy: [...given.blockedBy],
		autoStart: input.begin !== "backlog",
		createdFrom: given.createdFrom,
		dispatch: null,
		run: "none",
		asking: false,
		progress: "",
		summary: "",
		job: null,
		problem: null,
		branch: input.branch?.trim() ?? "",
		worktree: "",
		landed: null,
		pr: "",
		cover: null,
		files: 0,
		comments: 0,
		parentId: given.parentId ?? null,
		requireDone: [...(given.requireDone ?? [])],
		template: given.template ?? "",
	};
}

/** Cached `TaskGraph` per `byId` map instance so repeated lookups in a render or tick stay O(1). */
const graphCache = new WeakMap<ReadonlyMap<CardId, Card>, TaskGraph>();

/** Returns a `TaskGraph` built from `byId`, cached for the lifetime of that map. */
export function graphOf(byId: ReadonlyMap<CardId, Card>): TaskGraph {
	let graph = graphCache.get(byId);
	if (graph === undefined) {
		graph = new TaskGraph(byId.values());
		graphCache.set(byId, graph);
	}
	return graph;
}

/** Whether every dependency this card (and its parents) waits on is resolved (Review unblocks next unless requireDone). */
export function unblocked(card: Card, byId: ReadonlyMap<CardId, Card>): boolean {
	return graphOf(byId).gate(card.id).state === "resolved";
}

/**
 * Whether the card's agent takes one of the board's places: it works or is about to. Parent cards never run
 * themselves. One that waits, for a person or for other cards, gives its place to the next.
 */
export function takesPlace(card: Card, byId: ReadonlyMap<CardId, Card>): boolean {
	if (graphOf(byId).hasChildren(card.id)) return false;
	return (
		card.stage === "working" &&
		card.worker === "agent" &&
		!card.archived &&
		!card.asking &&
		card.problem === null &&
		unblocked(card, byId)
	);
}

/** The cards waiting for a place, in the order they start: as people ordered them, column by column (parents skipped). */
export function queueOf(cards: readonly Card[], statuses: readonly Status[]): Card[] {
	const column = new Map(statuses.map((status, index) => [status.id, index]));
	const graph = new TaskGraph(cards);
	return cards
		.filter(
			(card) =>
				card.stage === "backlog" &&
				card.autoStart &&
				card.worker === "agent" &&
				!card.archived &&
				card.job === null &&
				card.problem === null &&
				!graph.hasChildren(card.id),
		)
		.sort(
			(a, b) =>
				(column.get(a.status) ?? 0) - (column.get(b.status) ?? 0) || a.order - b.order || a.number - b.number,
		);
}

/** Whether any card would wait for itself, through others. */
export function hasCycle(waits: ReadonlyMap<CardId, readonly CardId[]>): boolean {
	const state = new Map<CardId, "open" | "clear">();
	const visit = (id: CardId): boolean => {
		const known = state.get(id);
		if (known !== undefined) return known === "open";
		state.set(id, "open");
		if ((waits.get(id) ?? []).some(visit)) return true;
		state.set(id, "clear");
		return false;
	};
	return [...waits.keys()].some(visit);
}

export function entry(
	author: Author,
	kind: Entry["kind"],
	text: string,
	delivery: Entry["delivery"] = "none",
	at: EpochMs = epochNow(),
): Entry {
	return { id: uuidv7(), at, author, kind, text, delivery };
}

export const BOARD: Author = { kind: "board" };

export function event(text: string, author: Author = BOARD): Entry {
	return entry(author, "event", text);
}

export function problem(kind: Problem["kind"], text: string): Problem {
	return { kind, text: text.slice(0, 8_000) };
}

/** The one state a card shows, the most urgent first. */
export type Mark =
	| "failed"
	| "asking"
	| "stalled"
	| "stopped"
	| "review"
	| "working"
	| "blocked"
	| "queued"
	| "running"
	| "none";

export function markOf(card: Card, byId: ReadonlyMap<CardId, Card>): Mark {
	if (card.archived) return "none";
	if (card.problem !== null) {
		if (card.problem.kind === "stalled" || card.problem.kind === "stopped") return card.problem.kind;
		return "failed";
	}
	if (card.asking) return "asking";
	if (card.job !== null) return "working";
	const graph = graphOf(byId);
	if (card.stage === "review") return "review";
	if (card.run === "busy") return "running";
	if (card.stage !== "done" && graph.gate(card.id).state !== "resolved") return "blocked";
	if (card.stage === "backlog" && card.autoStart && !graph.hasChildren(card.id)) return "queued";
	return "none";
}

/** What `person` has to do on a board, the most urgent first. */
export function todoOf(cards: readonly Card[], person: string): Card[] {
	const byId = new Map(cards.map((card) => [card.id, card]));
	const graph = graphOf(byId);
	const rank = (card: Card): number => {
		if (card.archived || graph.hasChildren(card.id)) return 0;
		const mark = markOf(card, byId);
		const mine = card.responsible === null || card.responsible.person === person;
		if (mine && mark === "asking") return 1;
		if (mine && mark === "review") return 2;
		if (mine && (mark === "failed" || mark === "stalled")) return 3;
		if (mine && mark === "blocked" && graph.gate(card.id).state === "broken") return 4;
		if (card.worker !== "agent" && card.worker.person === person && card.stage !== "done" && mark !== "blocked")
			return 5;
		return 0;
	};
	return cards
		.map((card) => ({ card, rank: rank(card) }))
		.filter((each) => each.rank > 0)
		.sort((a, b) => a.rank - b.rank || a.card.changedAt - b.card.changedAt)
		.map((each) => each.card);
}
