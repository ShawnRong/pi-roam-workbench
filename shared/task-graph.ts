// The task dependency & subtask graph (modeled on Eta's TaskGraph & Plan DAG):
// pure rules for parent/subtask derivation, dependency resolution (review unblocks next by default, or requireDone),
// cycle detection through parent/subtask inheritance, stacked worktree base derivation, and layered DAG layout.
// Shared by server, worker, and web — no Pi Roam server or DOM imports.

import type { Card, CardId, DispatchTemplate, Stage } from "../contract.ts";
import { ABANDONED } from "../contract.ts";

/** One dependency edge: `cardId` waits for `dependsOnId`. */
export interface GraphEdge {
	readonly cardId: CardId;
	readonly dependsOnId: CardId;
	readonly requireDone: boolean;
}

/** An edge a card effectively waits on: its own, or inherited from an ancestor parent task. */
export interface HeldEdge extends GraphEdge {
	readonly inherited: boolean;
	readonly viaNumber: number | null;
}

/** Where a single dependency edge stands. */
export type EdgeState = "resolved" | "waiting" | "broken";

/** Whether a card's work may start, considering its own and inherited dependencies. */
export type Gate =
	| { readonly state: "resolved" }
	| {
			readonly state: "waiting";
			readonly waitingOn: readonly Card[];
			readonly via: ReadonlyMap<CardId, number | null>;
	  }
	| {
			readonly state: "broken";
			readonly broken: readonly Card[];
			readonly waitingOn: readonly Card[];
	  };

/** Where a card's worktree starts when branching from a single unmerged upstream dependency. */
export type DerivedBase =
	| { readonly kind: "none" }
	| { readonly kind: "branch"; readonly card: Card; readonly branch: string }
	| { readonly kind: "head"; readonly card: Card };

/** A parent card's stage derived from its subtasks. */
export interface DerivedParent {
	readonly stage: Stage;
	readonly allAbandoned: boolean;
}

/** Subtask completion counts for a parent card (excluding abandoned/archived subtasks). */
export interface SubtaskCounts {
	readonly total: number;
	readonly done: number;
}

/** Whether a card was abandoned. */
function abandoned(card: Pick<Card, "status">): boolean {
	return card.status === ABANDONED;
}

/** Whether a card completed its work (stage done, not abandoned). */
function completed(card: Pick<Card, "stage" | "status"> | undefined): boolean {
	return card !== undefined && card.stage === "done" && !abandoned(card);
}

/** Whether a card is at review or done (and not abandoned). */
function reviewedOrDone(card: Pick<Card, "stage" | "status">): boolean {
	return !abandoned(card) && (card.stage === "review" || card.stage === "done");
}

/** Human-readable card name: `#12 "Title"`. */
export function cardName(card: Pick<Card, "number" | "title">): string {
	return `#${card.number} “${card.title}”`;
}

/**
 * Resolves a template reference (exact id or case-insensitive name) against `templates`.
 * Returns `""` for empty input, the canonical `template.id` on match, or `undefined` when unknown.
 */
export function resolveTemplateId(templates: readonly DispatchTemplate[], raw: string | undefined): string | undefined {
	const trimmed = (raw ?? "").trim();
	if (trimmed === "") return "";
	const byId = templates.find((template) => template.id === trimmed);
	if (byId !== undefined) return byId.id;
	const lower = trimmed.toLowerCase();
	const byName = templates.find((template) => template.name.trim().toLowerCase() === lower);
	return byName?.id;
}

const TREE_HINT =
	" (a subtask waits for what its parents wait for, and waiting for a parent is waiting for its subtasks)";

export class TaskGraph {
	readonly #cards: Map<CardId, Card>;
	readonly #out = new Map<CardId, GraphEdge[]>();
	readonly #in = new Map<CardId, GraphEdge[]>();
	readonly #children = new Map<CardId, Card[]>();

	constructor(cards: Iterable<Card>) {
		const all = [...cards].sort((a, b) => a.number - b.number || a.id.localeCompare(b.id));
		this.#cards = new Map(all.map((card) => [card.id, card]));
		for (const card of all) {
			if (card.parentId !== null && !card.archived && this.#cards.has(card.parentId)) {
				push(this.#children, card.parentId, card);
			}
		}
		for (const card of all) {
			const strict = new Set(card.requireDone ?? []);
			const seen = new Set<CardId>();
			for (const depId of card.blockedBy) {
				if (seen.has(depId) || !this.#cards.has(depId)) continue;
				seen.add(depId);
				const edge: GraphEdge = {
					cardId: card.id,
					dependsOnId: depId,
					requireDone: strict.has(depId),
				};
				push(this.#out, card.id, edge);
				push(this.#in, depId, edge);
			}
		}
	}

	card(id: CardId): Card | undefined {
		return this.#cards.get(id);
	}

	// ---------------------------------------------------------------- tree

	/** Direct non-archived subtasks of `id`, oldest (lowest number) first. */
	childrenOf(id: CardId): readonly Card[] {
		return this.#children.get(id) ?? [];
	}

	/** Whether `id` is a parent task (derives its stage from subtasks and does not run itself). */
	hasChildren(id: CardId): boolean {
		return this.childrenOf(id).length > 0;
	}

	/** Its parent, parent's parent, and so on up (cycle-guarded). */
	ancestorsOf(id: CardId): Card[] {
		const out: Card[] = [];
		const seen = new Set<CardId>([id]);
		let parent = this.#cards.get(id)?.parentId ?? null;
		while (parent !== null && !seen.has(parent)) {
			const card = this.#cards.get(parent);
			if (card === undefined) break;
			out.push(card);
			seen.add(parent);
			parent = card.parentId;
		}
		return out;
	}

	/** Every non-archived descendant under `id`, at any depth. */
	descendantsOf(id: CardId): Card[] {
		const out: Card[] = [];
		const seen = new Set<CardId>([id]);
		const walk = (at: CardId): void => {
			for (const child of this.childrenOf(at)) {
				if (seen.has(child.id)) continue;
				seen.add(child.id);
				out.push(child);
				walk(child.id);
			}
		};
		walk(id);
		return out;
	}

	/** Every non-archived leaf descendant under `id` (the tasks that actually execute). */
	leafDescendantsOf(id: CardId): Card[] {
		return this.descendantsOf(id).filter((card) => !this.hasChildren(card.id));
	}

	/** Non-abandoned subtask counts, or `null` for a leaf task. */
	subtaskCounts(id: CardId): SubtaskCounts | null {
		const children = this.childrenOf(id);
		if (children.length === 0) return null;
		const live = children.filter((child) => !abandoned(child));
		return {
			total: live.length,
			done: live.filter((child) => completed(child)).length,
		};
	}

	/**
	 * Derives a parent card's stage from its live subtasks (exact Eta rule):
	 * all done -> done; all review/done -> review; any working or partial review/done -> working; else backlog.
	 * Returns `undefined` for leaf cards.
	 */
	deriveStage(id: CardId): DerivedParent | undefined {
		const children = this.childrenOf(id);
		if (children.length === 0) return undefined;
		const live = children.filter((child) => !abandoned(child));
		if (live.length === 0) return { stage: "backlog", allAbandoned: true };
		if (live.every((child) => completed(child))) return { stage: "done", allAbandoned: false };
		if (live.every((child) => reviewedOrDone(child))) return { stage: "review", allAbandoned: false };
		if (live.some((child) => child.stage === "working")) return { stage: "working", allAbandoned: false };
		if (live.some((child) => reviewedOrDone(child))) return { stage: "working", allAbandoned: false };
		return { stage: "backlog", allAbandoned: false };
	}

	// ---------------------------------------------------------------- edges & gates

	/** Direct dependencies of `id`. */
	dependenciesOf(id: CardId): readonly GraphEdge[] {
		return this.#out.get(id) ?? [];
	}

	/** Direct dependents waiting on `id`. */
	dependentsOf(id: CardId): readonly GraphEdge[] {
		return this.#in.get(id) ?? [];
	}

	/** Non-done, non-archived dependents waiting on `id` (how many downstream tasks this card unlocks). */
	activeDependentsOf(id: CardId): Card[] {
		const out: Card[] = [];
		for (const edge of this.dependentsOf(id)) {
			const dep = this.#cards.get(edge.cardId);
			if (dep !== undefined && !dep.archived && !abandoned(dep) && dep.stage !== "done") {
				out.push(dep);
			}
		}
		return out;
	}

	/** All edges `id` effectively waits on: its own edges plus its ancestors' edges (strictness OR'd if duplicated). */
	heldBy(id: CardId): HeldEdge[] {
		const byTarget = new Map<CardId, HeldEdge>();
		const owners: readonly (readonly [CardId, boolean, number | null])[] = [
			[id, false, null] as const,
			...this.ancestorsOf(id).map((ancestor) => [ancestor.id, true, ancestor.number] as const),
		];
		for (const [owner, inherited, viaNumber] of owners) {
			for (const edge of this.dependenciesOf(owner)) {
				const existing = byTarget.get(edge.dependsOnId);
				if (existing === undefined) {
					byTarget.set(edge.dependsOnId, { ...edge, inherited, viaNumber });
				} else if (edge.requireDone && !existing.requireDone) {
					byTarget.set(edge.dependsOnId, { ...existing, requireDone: true });
				}
			}
		}
		return [...byTarget.values()];
	}

	/** Resolution state of one dependency edge (parents reflect their subtasks via stage derivation). */
	stateOf(edge: GraphEdge): EdgeState {
		const target = this.#cards.get(edge.dependsOnId);
		if (target === undefined || abandoned(target) || (target.archived && !completed(target))) return "broken";
		if (completed(target)) return "resolved";
		const derived = this.deriveStage(target.id);
		if (derived !== undefined) {
			if (derived.allAbandoned) return "broken";
			if (derived.stage === "done") return "resolved";
			if (derived.stage === "review" && !edge.requireDone) return "resolved";
			return "waiting";
		}
		if (target.stage === "review" && !edge.requireDone) return "resolved";
		return "waiting";
	}

	/** Whether `id` may start, or which prerequisites hold it back. */
	gate(id: CardId): Gate {
		const waitingOn: Card[] = [];
		const broken: Card[] = [];
		const via = new Map<CardId, number | null>();
		for (const edge of this.heldBy(id)) {
			const state = this.stateOf(edge);
			const target = this.#cards.get(edge.dependsOnId);
			if (target === undefined) continue;
			if (state === "waiting") {
				waitingOn.push(target);
				via.set(target.id, edge.viaNumber);
			} else if (state === "broken") {
				broken.push(target);
			}
		}
		if (broken.length > 0) return { state: "broken", broken, waitingOn };
		if (waitingOn.length > 0) return { state: "waiting", waitingOn, via };
		return { state: "resolved" };
	}

	/**
	 * Derives a stacked starting branch when a leaf card has exactly one direct non-parent dependency
	 * whose worktree branch is live (e.g. sitting in Review, not yet landed to base).
	 */
	derivedBase(id: CardId): DerivedBase {
		const card = this.#cards.get(id);
		const edges = this.dependenciesOf(id);
		if (card === undefined || edges.length !== 1 || this.hasChildren(id)) return { kind: "none" };
		const target = this.#cards.get(edges[0]!.dependsOnId);
		if (target === undefined || this.hasChildren(target.id)) return { kind: "none" };
		if (completed(target)) return { kind: "head", card: target };
		const branch = target.branch.trim();
		return branch === "" ? { kind: "none" } : { kind: "branch", card: target, branch };
	}

	// ---------------------------------------------------------------- validation

	/**
	 * Validates all parent links and dependency edges across the graph (or focused on `focusIds`).
	 * Returns a human-readable error message on the first violation, or `undefined` when valid.
	 */
	validate(focusIds?: readonly CardId[]): string | undefined {
		const targets = focusIds ?? [...this.#cards.keys()];
		for (const id of targets) {
			const card = this.#cards.get(id);
			if (card === undefined) continue;
			// Parent cycle / self-parent check
			if (card.parentId !== null) {
				if (card.parentId === id) return `${cardName(card)} cannot be its own parent.`;
				const parent = this.#cards.get(card.parentId);
				if (parent === undefined) return `Parent task ${card.parentId} does not exist.`;
				const seen = new Set<CardId>([id]);
				let cur: CardId | null = card.parentId;
				while (cur !== null) {
					if (seen.has(cur)) return `${cardName(parent)} cannot be the parent of ${cardName(card)}: parent cycle.`;
					seen.add(cur);
					cur = this.#cards.get(cur)?.parentId ?? null;
				}
			}
			// Edge checks
			const ancestors = new Set(this.ancestorsOf(id).map((a) => a.id));
			const descendants = new Set(this.descendantsOf(id).map((d) => d.id));
			for (const depId of card.blockedBy) {
				if (depId === id) return `${cardName(card)} cannot wait for itself.`;
				const dep = this.#cards.get(depId);
				if (dep === undefined) return `Dependency ${depId} does not exist.`;
				if (abandoned(dep)) return `${cardName(dep)} is abandoned, so ${cardName(card)} cannot wait for it.`;
				if (ancestors.has(depId)) {
					return `${cardName(card)} cannot wait for ${cardName(dep)}: it is a subtask of it${TREE_HINT}.`;
				}
				if (descendants.has(depId)) {
					return `${cardName(card)} cannot wait for ${cardName(dep)}, its own subtask${TREE_HINT}.`;
				}
			}
		}
		const cycle = this.findCycle(targets[0]);
		if (cycle !== undefined) {
			const hasTree = [...this.#cards.values()].some((card) => card.parentId !== null);
			return `Dependency cycle detected: ${cycle}${hasTree ? TREE_HINT : ""}.`;
		}
		return undefined;
	}

	/** Effective wait targets for cycle detection: expands waiting-on-parent to its leaf subtasks. */
	#waitsFor(id: CardId): CardId[] {
		const out = new Set<CardId>();
		for (const edge of this.heldBy(id)) {
			const leaves = this.leafDescendantsOf(edge.dependsOnId);
			if (leaves.length === 0) out.add(edge.dependsOnId);
			else for (const leaf of leaves) out.add(leaf.id);
		}
		return [...out];
	}

	/** Finds a dependency cycle (e.g. `#1 → #2 → #1`) if one exists, searching from `from` first. */
	findCycle(from?: CardId): string | undefined {
		const done = new Set<CardId>();
		const path: CardId[] = [];
		const onPath = new Set<CardId>();
		const walk = (id: CardId): CardId[] | undefined => {
			if (onPath.has(id)) return [...path.slice(path.indexOf(id)), id];
			if (done.has(id)) return undefined;
			path.push(id);
			onPath.add(id);
			for (const next of this.#waitsFor(id)) {
				const found = walk(next);
				if (found !== undefined) return found;
			}
			path.pop();
			onPath.delete(id);
			done.add(id);
			return undefined;
		};
		const order =
			from !== undefined && this.#cards.has(from) ? [from, ...this.#cards.keys()] : [...this.#cards.keys()];
		for (const id of order) {
			const found = walk(id);
			if (found !== undefined) return found.map((at) => `#${this.#cards.get(at)?.number ?? "?"}`).join(" → ");
		}
		return undefined;
	}
}

// ---------------------------------------------------------------- Plan DAG layout (Eta-style)

export interface PlanGraph {
	readonly columns: readonly (readonly Card[])[];
	readonly critical: ReadonlySet<CardId>;
	readonly parents: ReadonlyMap<CardId, CardId>;
	readonly shape: string;
}

/**
 * Computes topological step levels for a set of cards: each card sits one column after its furthest prerequisite.
 * Cycles (if any) are safely cut.
 */
export function planLevels(cards: readonly Pick<Card, "id" | "blockedBy">[]): {
	readonly levels: Map<CardId, number>;
	readonly parents: Map<CardId, CardId>;
} {
	const ids = new Set(cards.map((card) => card.id));
	const byId = new Map(cards.map((card) => [card.id, card]));
	const levels = new Map<CardId, number>();
	const parents = new Map<CardId, CardId>();
	const inStack = new Set<CardId>();

	function level(id: CardId): number {
		const known = levels.get(id);
		if (known !== undefined) return known;
		if (inStack.has(id)) return 0;
		inStack.add(id);
		let next = 0;
		for (const depId of byId.get(id)?.blockedBy ?? []) {
			if (!ids.has(depId)) continue;
			const depth = level(depId) + 1;
			if (depth > next) {
				next = depth;
				parents.set(id, depId);
			}
		}
		inStack.delete(id);
		levels.set(id, next);
		return next;
	}

	for (const card of cards) level(card.id);
	return { levels, parents };
}

/** Builds a layered Step-column DAG from non-abandoned cards ordered by card number. */
export function buildPlanGraph(all: readonly Card[]): PlanGraph {
	const cards = all
		.filter((card) => !abandoned(card) && !card.archived)
		.sort((a, b) => a.number - b.number || a.id.localeCompare(b.id));
	const { levels, parents } = planLevels(cards);
	const columns: Card[][] = [];
	for (const card of cards) {
		const col = levels.get(card.id) ?? 0;
		while (columns.length <= col) columns.push([]);
		columns[col]!.push(card);
	}
	const critical = new Set<CardId>();
	let last = columns.at(-1)?.[0]?.id;
	while (last !== undefined && !critical.has(last)) {
		critical.add(last);
		last = parents.get(last);
	}
	const shape = columns
		.map((column) => column.map((card) => `${card.id}:${card.stage}:${card.blockedBy.join(",")}`).join(" "))
		.join("|");
	return { columns, critical, parents, shape };
}

/** Card IDs sitting in the final step column (for appending a sequential next step). */
export function lastPlanStepIds(graph: PlanGraph): CardId[] {
	return (graph.columns.at(-1) ?? []).map((card) => card.id);
}

/** Count of step columns that still contain unfinished work. */
export function planStepsRemaining(graph: PlanGraph): number {
	return graph.columns.filter((column) => column.some((card) => !completed(card) && !abandoned(card))).length;
}

export interface ParentPlanGroup {
	readonly parent: Card;
	readonly subtasks: readonly Card[];
	readonly graph: PlanGraph;
	readonly remainingSteps: number;
	readonly active: boolean;
}

export interface StandalonePlanChain {
	readonly key: CardId;
	readonly terminal: Card;
	readonly cards: readonly Card[];
	readonly graph: PlanGraph;
	readonly remainingSteps: number;
	readonly active: boolean;
}

export interface GroupedPlanData {
	readonly activeParents: readonly ParentPlanGroup[];
	readonly completedParents: readonly ParentPlanGroup[];
	readonly activeChains: readonly StandalonePlanChain[];
	readonly completedChains: readonly StandalonePlanChain[];
	readonly unlinked: readonly Card[];
}

/** Groups visible cards into parent-task DAGs, standalone dependency chains (size >= 2), and unlinked cards. */
export function groupPlanCards(allCards: readonly Card[]): GroupedPlanData {
	const visible = allCards.filter((card) => !card.archived && !abandoned(card));
	const presentIds = new Set(visible.map((card) => card.id));
	const byParent = new Map<CardId, Card[]>();
	const parentIds = new Set<CardId>();
	for (const card of visible) {
		if (card.parentId === null || !presentIds.has(card.parentId)) continue;
		parentIds.add(card.parentId);
		push(byParent, card.parentId, card);
	}

	const topParents = visible
		.filter((card) => parentIds.has(card.id) && (card.parentId === null || !presentIds.has(card.parentId)))
		.sort((a, b) => b.number - a.number || a.id.localeCompare(b.id));

	const collectDescendants = (rootId: CardId): Card[] => {
		const out: Card[] = [];
		const seen = new Set<CardId>([rootId]);
		const queue: CardId[] = [rootId];
		for (let i = 0; i < queue.length; i++) {
			for (const child of byParent.get(queue[i]!) ?? []) {
				if (seen.has(child.id)) continue;
				seen.add(child.id);
				out.push(child);
				queue.push(child.id);
			}
		}
		return out.sort((a, b) => a.number - b.number || a.id.localeCompare(b.id));
	};

	const activeParents: ParentPlanGroup[] = [];
	const completedParents: ParentPlanGroup[] = [];
	for (const parent of topParents) {
		const subtasks = collectDescendants(parent.id);
		const graph = buildPlanGraph(subtasks);
		const remainingSteps = planStepsRemaining(graph);
		const active = !completed(parent) || subtasks.some((card) => !completed(card));
		const entry: ParentPlanGroup = { parent, subtasks, graph, remainingSteps, active };
		if (active) activeParents.push(entry);
		else completedParents.push(entry);
	}

	// Standalone top-level cards (neither parents nor subtasks of present parents)
	const standalone = visible.filter(
		(card) => !parentIds.has(card.id) && !(card.parentId !== null && presentIds.has(card.parentId)),
	);
	const byId = new Map(standalone.map((card) => [card.id, card]));
	const neighbors = new Map<CardId, Set<CardId>>();
	for (const card of standalone) neighbors.set(card.id, new Set());
	for (const card of standalone) {
		for (const depId of card.blockedBy) {
			if (depId === card.id || !byId.has(depId)) continue;
			neighbors.get(card.id)!.add(depId);
			neighbors.get(depId)!.add(card.id);
		}
	}

	const visited = new Set<CardId>();
	const activeChains: StandalonePlanChain[] = [];
	const completedChains: StandalonePlanChain[] = [];
	const unlinked: Card[] = [];

	for (const root of standalone) {
		if (visited.has(root.id)) continue;
		const queue: CardId[] = [root.id];
		visited.add(root.id);
		const component: Card[] = [];
		for (let i = 0; i < queue.length; i++) {
			const id = queue[i]!;
			const card = byId.get(id);
			if (card !== undefined) component.push(card);
			for (const next of neighbors.get(id) ?? []) {
				if (!visited.has(next)) {
					visited.add(next);
					queue.push(next);
				}
			}
		}
		if (component.length < 2) {
			unlinked.push(...component);
			continue;
		}
		component.sort((a, b) => a.number - b.number || a.id.localeCompare(b.id));
		const graph = buildPlanGraph(component);
		const { levels } = planLevels(component);
		let terminal = component[0]!;
		let bestLevel = -1;
		for (const card of component) {
			const lvl = levels.get(card.id) ?? 0;
			if (lvl > bestLevel || (lvl === bestLevel && card.number >= terminal.number)) {
				bestLevel = lvl;
				terminal = card;
			}
		}
		const active = component.some((card) => !completed(card));
		const chain: StandalonePlanChain = {
			key: terminal.id,
			terminal,
			cards: component,
			graph,
			remainingSteps: planStepsRemaining(graph),
			active,
		};
		if (active) activeChains.push(chain);
		else completedChains.push(chain);
	}

	const byNewest = (a: StandalonePlanChain, b: StandalonePlanChain) => {
		const maxA = Math.max(...a.cards.map((card) => card.number));
		const maxB = Math.max(...b.cards.map((card) => card.number));
		return maxB - maxA || a.key.localeCompare(b.key);
	};
	activeChains.sort(byNewest);
	completedChains.sort(byNewest);
	unlinked.sort((a, b) => b.number - a.number);

	return { activeParents, completedParents, activeChains, completedChains, unlinked };
}

export interface PlanLayoutSpec {
	readonly left: number;
	readonly cardsTop: number;
	readonly cardWidth: number;
	readonly cardHeight: number;
	readonly columnGap: number;
	readonly rowGap: number;
	readonly tileHeight: number;
}

export interface PlanNodePlacement {
	readonly card: Card;
	readonly columnIndex: number;
	readonly rowIndex: number;
	readonly x: number;
	readonly y: number;
	readonly width: number;
	readonly height: number;
	readonly critical: boolean;
}

export interface PlanEdgeGeometry {
	readonly fromId: CardId;
	readonly toId: CardId;
	readonly fromStage: Stage;
	readonly requireDone: boolean;
	readonly critical: boolean;
	readonly sx: number;
	readonly sy: number;
	readonly tx: number;
	readonly ty: number;
	readonly d: string;
}

export interface PlanGeometry {
	readonly width: number;
	readonly height: number;
	readonly columnXs: readonly number[];
	readonly nodes: readonly PlanNodePlacement[];
	readonly nodeById: ReadonlyMap<CardId, PlanNodePlacement>;
	readonly edges: readonly PlanEdgeGeometry[];
	readonly addStepTile?: {
		readonly columnIndex: number;
		readonly x: number;
		readonly y: number;
		readonly width: number;
		readonly height: number;
	};
}

/** Computes deterministic 2D node placements and cubic Bezier dependency edges for a `PlanGraph`. */
export function computePlanGeometry(
	graph: PlanGraph,
	layout: PlanLayoutSpec,
	options?: { readonly includeAddStepTile?: boolean },
): PlanGeometry {
	const pitch = layout.cardHeight + layout.rowGap;
	const xAt = (column: number) => layout.left + column * (layout.cardWidth + layout.columnGap);
	const yAt = (index: number) => layout.cardsTop + index * pitch;

	const nodes: PlanNodePlacement[] = [];
	const nodeById = new Map<CardId, PlanNodePlacement>();
	const columnXs: number[] = [];

	graph.columns.forEach((column, colIdx) => {
		const colX = xAt(colIdx);
		columnXs.push(colX);
		column.forEach((card, rowIdx) => {
			const node: PlanNodePlacement = {
				card,
				columnIndex: colIdx,
				rowIndex: rowIdx,
				x: colX,
				y: yAt(rowIdx),
				width: layout.cardWidth,
				height: layout.cardHeight,
				critical: graph.critical.has(card.id),
			};
			nodes.push(node);
			nodeById.set(card.id, node);
		});
	});

	const rowsHeight = Math.max(
		layout.cardHeight,
		...graph.columns.map((col) => Math.max(0, col.length * pitch - layout.rowGap)),
	);
	const lastColCount = graph.columns.at(-1)?.length ?? 0;
	const lastColIdx = Math.max(0, graph.columns.length - 1);
	const tileY = yAt(lastColCount);
	const tileHeight = options?.includeAddStepTile ? lastColCount * pitch + layout.tileHeight : 0;
	const height = layout.cardsTop + Math.max(rowsHeight, tileHeight);
	const width = xAt(Math.max(1, graph.columns.length)) - layout.columnGap + layout.left;

	const edges: PlanEdgeGeometry[] = [];
	for (const column of graph.columns) {
		for (const card of column) {
			const to = nodeById.get(card.id);
			if (to === undefined) continue;
			const strict = new Set(card.requireDone ?? []);
			for (const depId of card.blockedBy) {
				const from = nodeById.get(depId);
				if (from === undefined || to.x <= from.x) continue;
				const sx = from.x + from.width;
				const sy = from.y + from.height / 2;
				const tx = to.x;
				const ty = to.y + to.height / 2;
				const middle = (sx + tx) / 2;
				edges.push({
					fromId: depId,
					toId: card.id,
					fromStage: from.card.stage,
					requireDone: strict.has(depId),
					critical: graph.critical.has(depId) && graph.critical.has(card.id),
					sx,
					sy,
					tx,
					ty,
					d: `M ${sx} ${sy} C ${middle} ${sy}, ${middle} ${ty}, ${tx} ${ty}`,
				});
			}
		}
	}

	return {
		width,
		height,
		columnXs,
		nodes,
		nodeById,
		edges,
		...(options?.includeAddStepTile
			? {
					addStepTile: {
						columnIndex: lastColIdx,
						x: xAt(lastColIdx),
						y: tileY,
						width: layout.cardWidth,
						height: layout.tileHeight,
					},
				}
			: {}),
	};
}

function push<K, V>(map: Map<K, V[]>, key: K, value: V): void {
	const list = map.get(key);
	if (list === undefined) map.set(key, [value]);
	else list.push(value);
}
