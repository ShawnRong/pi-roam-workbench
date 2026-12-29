import assert from "node:assert/strict";
import { it } from "node:test";
import { epochNow } from "@earendil-works/pi-roam/v1";
import { buildDispatchPrompt } from "../agents.ts";
import { parseBridgeDrain, parseBridgeReport } from "../bridge.ts";
import type { BoardId, Card, CardId, Run } from "../contract.ts";
import { parseDispatchPrompt } from "../dispatch-prompt.ts";
import { BlockStatus } from "../dispatch-watch.ts";
import { orchestratorSection, runNews } from "../shared/orchestrator.ts";

it("parses Rex 1.1 workbench.bridge reports and ignores malformed entries", () => {
	const drained = parseBridgeDrain({
		reports: [
			{ seq: 1, kind: "progress", card: "c1", text: "Running unit tests" },
			{ seq: 2, kind: "ready", card: "c1", summary: "Added OAuth flow", screenshots: ["shot.png"] },
			{ seq: 3, kind: "finish", card: "c2", summary: "No code changes needed" },
			{ seq: 4, kind: "block", card: "c3", on: ["c1", "c2"] },
			{ seq: 5, kind: "attach", card: "c1", paths: ["out.log"], text: "Test log" },
			{ seq: 6, kind: "approve", card: "c1" },
			{ seq: 7, kind: "progress", card: "", text: "ignored" },
			{ seq: 8, kind: "unknown", card: "c1" },
		],
	});
	assert.equal(drained.length, 6);
	assert.deepEqual(drained[0], { seq: 1, kind: "progress", card: "c1", text: "Running unit tests" });
	assert.deepEqual(drained[1], {
		seq: 2,
		kind: "ready",
		card: "c1",
		summary: "Added OAuth flow",
		screenshots: ["shot.png"],
	});
	assert.deepEqual(drained[5], { seq: 6, kind: "approve", card: "c1" });
	assert.equal(parseBridgeReport({ kind: "block", card: "c1", on: [] }), undefined);
});

it("includes completed prerequisites, materialized attachments, and Rex bridge instructions in dispatch prompts", () => {
	const prompt = buildDispatchPrompt({
		task: { number: 7, title: "Add SSO", description: "Support OIDC." },
		template: { skills: [], prompt: "" },
		before: [{ number: 3, title: "Auth table", summary: "Added sessions schema." }],
		attachments: [
			{ name: "wireframe.png", path: ".pi-roam/attachments/7/abcd1234-wireframe.png", mime: "image/png" },
		],
		bridge: { sessionId: "session:1", blockId: "block:bridge", card: "card-7" },
	});
	assert.match(prompt, /Completed prerequisite cards:\n- #3 Auth table: Added sessions schema\./);
	assert.match(
		prompt,
		/Attachments on this card \(read them before starting\):\n- wireframe\.png \(image\/png\): `\.pi-roam\/attachments\/7\/abcd1234-wireframe\.png`/,
	);
	assert.match(prompt, /rex block call -s session:1 -b block:bridge ready/);
});

it("flags truncated, multi-select, and custom-input options in interactive prompt parsing", () => {
	const truncated = parseDispatchPrompt("Bash command\n… +12 more lines\n❯ 1. Yes\n  2. No");
	assert.equal(truncated.truncated, true);
	assert.deepEqual(truncated.options, []);

	const multi = parseDispatchPrompt("Pick features:\n❯ 1. [x] Dark mode\n  2. [ ] Compact\nspace to toggle");
	assert.equal(multi.multiSelect, true);
	assert.deepEqual(multi.options, []);

	const withOwn = parseDispatchPrompt("Which option?\n❯ 1. Option A\n  2. Type something else");
	assert.equal(withOwn.truncated, false);
	assert.equal(withOwn.options.length, 2);
	assert.equal(withOwn.options[1]?.own, true);
});

it("folds background subagent tasks and ownerPid on BlockStatus", () => {
	const status = new BlockStatus();
	status.snapshot([
		{ state: "done", app: "claude-code", ownerPid: 999, updated_at: "2026-12-29T10:00:00Z" },
		{ id: "sub-1", state: "working", title: "Running test suite", updated_at: "2026-12-29T10:00:01Z" },
	]);
	const folded = status.folded;
	assert.equal(folded?.phase, "working");
	assert.deepEqual(folded?.background, ["Running test suite"]);
	assert.equal(status.meta.ownerPid, 999);
	assert.equal(status.meta.app, "claude-code");
});

it("uses workbench__board tool names in orchestrator section and includes blocked details in runNews", () => {
	const section = orchestratorSection({
		board: "b1" as BoardId,
		guide: "Be thorough.",
		runs: [],
		cards: [],
		mayLand: true,
	});
	assert.match(section, /workbench__board__cards/);
	assert.match(section, /workbench__board__land-card/);
	assert.doesNotMatch(section, /mitsuhiko__kanbanestrator/);

	const now = epochNow();
	const card: Card = {
		id: "c1" as CardId,
		number: 4,
		title: "Deploy script",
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
			sessionId: "s1",
			blockId: "b1",
			windowId: "w1",
			phase: "blocked",
			blockedKind: "permission",
			message: "approve Bash: rm -rf dist",
			dispatchedAt: now,
			lastEventAt: now,
			finishedAt: 0,
		},
		run: "idle",
		asking: true,
		progress: "",
		summary: "",
		job: null,
		problem: null,
		branch: "card/4-deploy",
		worktree: "/tmp/wt",
		landed: null,
		pr: "",
		cover: null,
		files: 0,
		comments: 0,
		parentId: null,
		requireDone: [],
		template: "",
	};
	const run: Run = { id: "r1", title: "Ship", goal: "Ship it", cards: [card.id], state: "active", startedAt: now };
	const news = runNews(run, [card.id], new Map([[card.id, card]]), false);
	assert.match(news, /permission: approve Bash: rm -rf dist/);
	assert.match(news, /workbench__board__answer/);
});
