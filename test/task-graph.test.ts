// Pure tests for Eta-style TaskGraph (parent/subtask derivation, in-review unblocking vs requireDone,
// inherited waits, cycle checks, stacked derivedBase), Plan DAG layout, role-enriched delegation prompts,
// and orchestrator template roster. Run with `pnpm test`.

import assert from "node:assert/strict";
import { it } from "node:test";
import { epochNow } from "@earendil-works/pi-roam/v1";
import { buildDispatchPrompt } from "../agents.ts";
import { ABANDONED, type BoardId, type Card, type CardId, type DispatchTemplate } from "../contract.ts";
import { TEMPLATE_PRESETS } from "../domain.ts";
import { orchestratorSection } from "../shared/orchestrator.ts";
import {
	buildPlanGraph,
	computePlanGeometry,
	groupPlanCards,
	lastPlanStepIds,
	resolveTemplateId,
	TaskGraph,
} from "../shared/task-graph.ts";

function makeCard(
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

it("unblocks downstream at Review by default, and waits for Done when requireDone is set", () => {
	const impl = makeCard({
		id: "c1",
		number: 1,
		title: "Implement rate limiter",
		stage: "review",
		branch: "card/1-rate",
	});
	const review = makeCard({ id: "c2", number: 2, title: "Review rate limiter", blockedBy: ["c1"] });
	const release = makeCard({
		id: "c3",
		number: 3,
		title: "Cut release",
		blockedBy: ["c1"],
		requireDone: ["c1"],
	});
	const graph = new TaskGraph([impl, review, release]);

	assert.equal(graph.gate("c2").state, "resolved", "in_review unblocks normal dependency");
	const releaseGate = graph.gate("c3");
	assert.equal(releaseGate.state, "waiting", "requireDone waits until done");
	assert.deepEqual(
		releaseGate.waitingOn.map((c) => c.id),
		["c1"],
	);

	// Once c1 lands (done), c3 unblocks too.
	const graphAfter = new TaskGraph([{ ...impl, stage: "done" }, review, release]);
	assert.equal(graphAfter.gate("c3").state, "resolved");
});

it("derives parent stage from subtasks and propagates parent waits to subtasks", () => {
	const stage1 = makeCard({ id: "p1", number: 1, title: "Stage 1: Core" });
	const s1a = makeCard({ id: "s1a", number: 2, title: "Redis Lua bucket", parentId: "p1", stage: "done" });
	const s1b = makeCard({ id: "s1b", number: 3, title: "Middleware", parentId: "p1", stage: "review" });
	const stage2 = makeCard({ id: "p2", number: 4, title: "Stage 2: Verify", blockedBy: ["p1"] });
	const s2a = makeCard({ id: "s2a", number: 5, title: "Chaos tests", parentId: "p2", stage: "backlog" });

	const graph = new TaskGraph([stage1, s1a, s1b, stage2, s2a]);
	assert.equal(graph.hasChildren("p1"), true);
	assert.deepEqual(graph.subtaskCounts("p1"), { total: 2, done: 1 });
	assert.deepEqual(graph.deriveStage("p1"), { stage: "review", allAbandoned: false });
	// Stage 1 is effectively in review (all subtasks review/done), so Stage 2's subtask inherits & resolves!
	assert.equal(graph.gate("s2a").state, "resolved");

	// If s1b is still working, Stage 1 derives to working, holding s2a back via #4.
	const busyGraph = new TaskGraph([stage1, s1a, { ...s1b, stage: "working" }, stage2, s2a]);
	assert.deepEqual(busyGraph.deriveStage("p1"), { stage: "working", allAbandoned: false });
	const gate = busyGraph.gate("s2a");
	assert.equal(gate.state, "waiting");
	assert.equal(gate.via.get("p1"), 4);
});

it("detects cycles through parent/subtask inheritance and rejects abandoned blockers", () => {
	const p1 = makeCard({ id: "p1", number: 1, title: "Parent 1" });
	const c1 = makeCard({ id: "c1", number: 2, title: "Child 1", parentId: "p1" });
	const p2 = makeCard({ id: "p2", number: 3, title: "Parent 2", blockedBy: ["p1"] });
	const c2 = makeCard({ id: "c2", number: 4, title: "Child 2", parentId: "p2" });
	// Making c1 wait on c2 closes a cycle because c2 inherits waiting on p1 (which waits on c1).
	const cycleGraph = new TaskGraph([p1, { ...c1, blockedBy: ["c2"] }, p2, c2]);
	const err = cycleGraph.validate(["c1"]);
	assert.ok(err !== undefined && /cycle/i.test(err), `expected cycle error, got: ${err}`);

	const dropped = makeCard({ id: "x1", number: 10, title: "Dropped", stage: "done", status: ABANDONED });
	const waiter = makeCard({ id: "x2", number: 11, title: "Waiter", blockedBy: ["x1"] });
	const brokenGraph = new TaskGraph([dropped, waiter]);
	assert.equal(brokenGraph.gate("x2").state, "broken");
	const abErr = brokenGraph.validate(["x2"]);
	assert.ok(abErr !== undefined && /abandoned/i.test(abErr), `expected abandoned error, got: ${abErr}`);
});

it("derives stacked branch from a single unmerged upstream dependency", () => {
	const impl = makeCard({
		id: "c1",
		number: 1,
		title: "Implement auth",
		stage: "review",
		branch: "card/1-implement-auth",
	});
	const rev = makeCard({ id: "c2", number: 2, title: "Review auth", blockedBy: ["c1"] });
	const multi = makeCard({ id: "c3", number: 3, title: "Merge both", blockedBy: ["c1", "c2"] });
	const graph = new TaskGraph([impl, rev, multi]);

	assert.deepEqual(graph.derivedBase("c2"), { kind: "branch", card: impl, branch: "card/1-implement-auth" });
	assert.deepEqual(graph.derivedBase("c3"), { kind: "none" });

	const doneGraph = new TaskGraph([{ ...impl, stage: "done" }, rev]);
	assert.equal(doneGraph.derivedBase("c2").kind, "head");
});

it("groups parent plans and standalone chains and computes DAG Step columns, critical path, and Bezier edges", () => {
	const parent = makeCard({ id: "p1", number: 40, title: "Ship API v2 Rate Limiting", stage: "working" });
	const t1 = makeCard({ id: "t1", number: 41, title: "Design Lua bucket", parentId: "p1", stage: "done" });
	const t2 = makeCard({ id: "t2", number: 42, title: "Implement middleware", parentId: "p1", stage: "review" });
	const t3 = makeCard({
		id: "t3",
		number: 43,
		title: "Add chaos tests",
		parentId: "p1",
		stage: "working",
		blockedBy: ["t1", "t2"],
	});
	const t4 = makeCard({
		id: "t4",
		number: 44,
		title: "Cut release",
		parentId: "p1",
		stage: "backlog",
		blockedBy: ["t3"],
	});
	const solo = makeCard({ id: "s1", number: 50, title: "Solo chore", stage: "backlog" });

	const grouped = groupPlanCards([parent, t1, t2, t3, t4, solo]);
	assert.equal(grouped.activeParents.length, 1);
	assert.equal(grouped.unlinked.length, 1);

	const plan = buildPlanGraph([t1, t2, t3, t4]);
	assert.equal(plan.columns.length, 3);
	assert.deepEqual(
		plan.columns.map((col) => col.map((c) => c.number)),
		[[41, 42], [43], [44]],
	);
	assert.deepEqual(lastPlanStepIds(plan), ["t4"]);
	assert.ok(plan.critical.has("t4") && plan.critical.has("t3"));

	const geom = computePlanGeometry(
		plan,
		{ left: 12, cardsTop: 36, cardWidth: 260, cardHeight: 56, columnGap: 32, rowGap: 10, tileHeight: 32 },
		{ includeAddStepTile: true },
	);
	assert.equal(geom.nodes.length, 4);
	assert.equal(geom.edges.length, 3);
	assert.ok(geom.edges.every((edge) => edge.d.startsWith("M ") && edge.d.includes(" C ")));
	assert.ok(geom.addStepTile !== undefined);
});

it("resolves template ids by exact id or case-insensitive name", () => {
	const templates: DispatchTemplate[] = TEMPLATE_PRESETS.map((preset) => ({
		id: preset.id,
		name: preset.name,
		agent: preset.agent,
		skills: [...preset.skills],
		prompt: preset.prompt,
		summary: preset.summary,
		owns: [...preset.owns],
		doesNotOwn: [...preset.doesNotOwn],
		needsApproval: [...preset.needsApproval],
	}));
	assert.equal(resolveTemplateId(templates, "reviewer"), "reviewer");
	assert.equal(resolveTemplateId(templates, "Reviewer"), "reviewer");
	assert.equal(resolveTemplateId(templates, "IMPLEMENTER"), "implementer");
	assert.equal(resolveTemplateId(templates, ""), "");
	assert.equal(resolveTemplateId(templates, "unknown-role"), undefined);
});

it("builds Eta-style delegation prompts with role boundaries, parent plan, stacked review upstream, and carry-on mode", () => {
	const reviewer = TEMPLATE_PRESETS.find((p) => p.id === "reviewer")!;
	const prompt = buildDispatchPrompt({
		task: { number: 44, title: "Audit clock-skew & failover", description: "Inspect edge cases." },
		template: {
			name: reviewer.name,
			summary: reviewer.summary,
			owns: reviewer.owns,
			doesNotOwn: reviewer.doesNotOwn,
			needsApproval: reviewer.needsApproval,
			skills: ["code-review"],
			prompt: reviewer.prompt,
		},
		parent: {
			number: 40,
			title: "Ship API v2 Rate Limiting",
			siblings: [{ number: 42, title: "Implement middleware", stage: "review" }],
		},
		before: [
			{
				number: 42,
				title: "Implement middleware",
				summary: "Added token bucket middleware and unit tests.",
				stage: "review",
				branch: "card/42-implement-middleware",
				branchedFrom: true,
			},
		],
		worktree: {
			branch: "card/44-audit",
			project: "/repo",
			fromBranch: "card/42-implement-middleware",
		},
		includeReportingInvariants: true,
	});
	assert.ok(prompt.startsWith("/code-review\n\n"));
	assert.match(prompt, /Reviewer \(executor of task #44\)/);
	assert.match(prompt, /\*\*Owns:\*\*/);
	assert.match(prompt, /\*\*Does not own:\*\*/);
	assert.match(prompt, /## Part of #40 Ship API v2 Rate Limiting/);
	assert.match(prompt, /in review, branched from `card\/42-implement-middleware`/);
	assert.match(prompt, /This branch started from upstream branch `card\/42-implement-middleware`/);
	assert.match(prompt, /## Verification & reporting/);

	const carryOnPrompt = buildDispatchPrompt({
		task: { number: 44, title: "Audit clock-skew & failover", description: "Inspect edge cases." },
		template: { name: "Reviewer", skills: [], prompt: "" },
		carryOn: true,
	});
	assert.match(carryOnPrompt, /resuming “Audit clock-skew & failover”/);
});

it("lists configured Rex templates as a specialist roster in the orchestrator section", () => {
	const templates: DispatchTemplate[] = TEMPLATE_PRESETS.slice(0, 2).map((p) => ({
		id: p.id,
		name: p.name,
		agent: p.agent,
		skills: [...p.skills],
		prompt: p.prompt,
		summary: p.summary,
		owns: [...p.owns],
		doesNotOwn: [...p.doesNotOwn],
	}));
	const section = orchestratorSection({
		board: "b1" as BoardId,
		guide: "Keep PRs small.",
		runs: [],
		cards: [],
		mayLand: false,
		templates,
		defaultTemplate: "implementer",
	});
	assert.match(section, /Available executor templates/);
	assert.match(section, /`implementer` — \*\*Implementer\*\* \(Claude Code, default\)/);
	assert.match(section, /`reviewer` — \*\*Reviewer\*\* \(Claude Code\)/);
	assert.match(section, /Implementer → Reviewer/);
});
