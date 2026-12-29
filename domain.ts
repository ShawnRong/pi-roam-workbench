// The board's own rules, pure TypeScript: the dispatch phases a card's Rex run moves through, the agent CLIs a
// dispatch template can run, and how an elapsed run, a token count and an age read. No Pi Roam import: the contract,
// the server and the page all read this.

/** Where a dispatch is in its run: what its agent's program status folds to (docs/rex-dispatch.md §4). */
export const DISPATCH_PHASES = ["starting", "working", "blocked", "done", "error"] as const;

export type DispatchPhase = (typeof DISPATCH_PHASES)[number];

/** Why a blocked agent waits: a permission prompt, a question, or a sign-in. */
export const BLOCKED_KINDS = ["permission", "question", "auth"] as const;

export type BlockedKind = (typeof BLOCKED_KINDS)[number];

/** How long a working dispatch may go without a word before it counts as stalled, in ms (docs/rex-dispatch.md §2). */
export const DISPATCH_STALL_MS = 10 * 60_000;

/** Whether a dispatch in `phase` is still going: a second dispatch waits for this one to end. */
export function isLivePhase(phase: DispatchPhase): boolean {
	return phase === "starting" || phase === "working" || phase === "blocked";
}

/** How many characters a title, an agent, a description and a custom branch name may keep. */
export const TITLE_MAX = 200;
export const AGENT_MAX = 200;
export const DESCRIPTION_MAX = 50_000;
export const BRANCH_MAX = 120;

/**
 * Checks whether `raw` is empty (auto-generated branch) or a safe git branch name (no whitespace, control chars,
 * `..`, `@{`, glob/ref metacharacters, leading/trailing `/` or `.`, `//`, or `.lock` suffix).
 */
export function isValidBranchName(raw: string): boolean {
	const name = raw.trim();
	if (name === "") return true;
	if (name.length > BRANCH_MAX) return false;
	if (name.startsWith("/") || name.endsWith("/") || name.startsWith(".") || name.endsWith(".")) return false;
	if (name.startsWith("-") || name.includes("//") || name.includes("..") || name.includes("@{")) return false;
	if (name === "@" || name.endsWith(".lock")) return false;
	if (/[\s~^:?*[\\]/.test(name)) return false;
	for (let i = 0; i < name.length; i++) {
		const code = name.charCodeAt(i);
		if (code < 0x20 || code === 0x7f) return false;
	}
	return !name.split("/").some((segment) => segment === "" || segment.startsWith(".") || segment.endsWith(".lock"));
}

/** How much a dispatch template and a dispatch keep: its id, name, agent, skills, role boundaries and extra prompt. */
export const TEMPLATE_ID_MAX = 64;
export const TEMPLATE_NAME_MAX = 120;
export const TEMPLATE_SUMMARY_MAX = 400;
export const TEMPLATE_RULE_MAX = 300;
export const TEMPLATE_RULES_MAX = 12;
export const TEMPLATE_PROMPT_MAX = 8000;
export const TEMPLATE_SKILL_MAX = 120;
export const TEMPLATE_SKILLS_MAX = 20;
export const TEMPLATES_MAX = 40;
export const DISPATCH_NOTE_MAX = 4000;
export const DISPATCH_MESSAGE_MAX = 1000;
export const DISPATCH_CAPTURE_MAX = 16_000;
export const DISPATCH_REPLY_MAX = 4000;
export const FOLDER_MAX = 1000;

/** A built-in starter role card (Eta-style specialist template) people can add to a board in one click. */
export interface TemplatePreset {
	readonly id: string;
	readonly name: string;
	readonly agent: AgentCli;
	readonly summary: string;
	readonly owns: readonly string[];
	readonly doesNotOwn: readonly string[];
	readonly needsApproval: readonly string[];
	readonly skills: readonly string[];
	readonly prompt: string;
}

/** Starter specialist roles for composing multi-agent DAG workflows (Implementer -> Reviewer, Architect, QA). */
export const TEMPLATE_PRESETS: readonly TemplatePreset[] = [
	{
		id: "implementer",
		name: "Implementer",
		agent: "claude",
		summary: "Builds features and fixes in an isolated worktree, writes tests, and commits clean changes for review.",
		owns: [
			"Implementing the task specification in the card's worktree branch.",
			"Writing and running unit/integration tests covering the change.",
			"Committing changes cleanly and summarizing what changed and how it was verified.",
		],
		doesNotOwn: [
			"Merging into the base branch, pushing to remotes, or removing the worktree.",
			"Unrelated refactors outside the card's scope.",
		],
		needsApproval: ["Breaking public interfaces, schema migrations with data loss, or product behavior ambiguities."],
		skills: [],
		prompt:
			"Implement the task end-to-end with tests. Keep commits focused on the card's scope, run the project's verification checks before finishing, and report concrete evidence for every acceptance criterion.",
	},
	{
		id: "reviewer",
		name: "Reviewer",
		agent: "claude",
		summary:
			"Reviews an upstream branch/diff for correctness, edge cases, tests, and regressions without taking over implementation.",
		owns: [
			"Inspecting the upstream branch diff, code quality, edge cases, and test coverage.",
			"Running checks and verification commands against the branch.",
			"Reporting every provable issue in one pass with PASS, ISSUES, BLOCKED, or GAP verdicts.",
		],
		doesNotOwn: [
			"Rewriting the feature from scratch unless explicitly asked to fix issues in place.",
			"Merging or pushing branches.",
		],
		needsApproval: ["Approving changes that skip required verification or leave failing tests."],
		skills: [],
		prompt:
			"Inspect the upstream diff and tests carefully. List every provable issue in one pass (file, line, impact, and concrete fix) instead of stopping at the first defect. Explicitly mark anything you could not verify as a GAP (a GAP never counts as PASS). Finish with a structured verdict (PASS / ISSUES / BLOCKED).",
	},
	{
		id: "architect",
		name: "Architect",
		agent: "claude",
		summary: "Designs interfaces, technical plans, and ADRs before implementation tasks fan out.",
		owns: [
			"Analyzing codebase constraints, trade-offs, and integration boundaries.",
			"Writing clear specifications, interfaces, or ADR drafts that downstream implementers build against.",
		],
		doesNotOwn: ["Full production implementation of downstream feature tasks."],
		needsApproval: ["Irreversible architectural changes or new external dependencies."],
		skills: [],
		prompt:
			"Focus on clear contracts, file-level boundaries, edge cases, and verification criteria so downstream implementer tasks can execute independently in parallel.",
	},
	{
		id: "qa-verifier",
		name: "QA / Verifier",
		agent: "claude",
		summary: "Runs end-to-end checks, edge-case probes, and regression verification on completed work.",
		owns: [
			"Exercising the built feature or fix against every acceptance criterion.",
			"Capturing concrete reproduction steps, logs, or screenshots for any failure.",
		],
		doesNotOwn: ["Silently masking failures or loosening assertions to make tests pass."],
		needsApproval: ["Modifying production code beyond minimal test fixtures."],
		skills: [],
		prompt:
			"Verify each acceptance criterion with concrete commands or tests. Report PASS, ISSUES, or BLOCKED with observed output, and explicitly flag any unverified area as a GAP.",
	},
];

/** The keys a person may press in a dispatched Rex pane from the card's sheet (`rex send-key`). */
export const DISPATCH_KEYS = [
	"enter",
	"escape",
	"tab",
	"up",
	"down",
	"ctrl+c",
	"1",
	"2",
	"3",
	"4",
	"5",
	"6",
	"7",
	"8",
	"9",
] as const;

export type DispatchKey = (typeof DISPATCH_KEYS)[number];

/**
 * Where in a project folder (or worktree) the board mirrors its tickets as Markdown for the agent CLIs a dispatch runs
 * (relative to the folder; `issues.ts` writes it, a dispatch's prompt names a ticket's file under it).
 */
export const ISSUES_DIR = ".pi-roam/issues";

/** The agent CLIs a dispatch template can run, as the template's picker offers them. */
export const AGENT_CLIS = [
	{ id: "claude", label: "Claude Code" },
	{ id: "pi", label: "Pi" },
	{ id: "agy", label: "Antigravity" },
] as const;

/** The id of an agent CLI a template names (see `AGENT_CLIS`). */
export type AgentCli = (typeof AGENT_CLIS)[number]["id"];

/** The label of an agent CLI as people read it; an unknown id reads as itself. */
export function agentCliLabel(id: string): string {
	return AGENT_CLIS.find((cli) => cli.id === id)?.label ?? id;
}

/** The skills a template's field shows: comma separated, in the order kept. */
export function formatSkills(skills: readonly string[]): string {
	return skills.join(", ");
}

/** The skills a template's field holds: split on commas and lines, trimmed, the empty ones gone. */
export function parseSkills(text: string): string[] {
	return text
		.split(/[,\n]/)
		.map((skill) => skill.trim())
		.filter((skill) => skill !== "");
}

/** Multi-line role list (`owns`, `doesNotOwn`, `needsApproval`) formatted for editing: one entry per line. */
export function formatLines(lines: readonly string[] | undefined): string {
	return (lines ?? []).join("\n");
}

/** Multi-line role list parsed from a text area: trimmed, leading bullet markers stripped, empty lines dropped. */
export function parseLines(text: string): string[] {
	return text
		.split("\n")
		.map((line) => line.replace(/^\s*[-*•]\s+/, "").trim())
		.filter((line) => line !== "");
}

/** A token count as a card shows it: 999, 70.8k, 1.2M. */
export function formatTokens(tokens: number): string {
	const n = Math.max(0, Math.floor(tokens));
	if (n < 1000) return String(n);
	if (n < 1_000_000) return `${trimZero((n / 1000).toFixed(1))}k`;
	return `${trimZero((n / 1_000_000).toFixed(1))}M`;
}

/** The pane details read when an agent blocked or stalled, on one line for a person; empty when none. */
export function paneLine(pane: {
	readonly foreground?: string;
	readonly title?: string;
	readonly inputMode?: string;
}): string {
	return [pane.foreground, pane.title, pane.inputMode]
		.map((part) => (part ?? "").trim())
		.filter((part) => part !== "")
		.join(" · ");
}

/** How long a run has been going: 16s, 2m 5s, 1h 2m. */
export function formatElapsed(ms: number): string {
	const seconds = Math.max(0, Math.floor(ms / 1000));
	if (seconds < 60) return `${seconds}s`;
	const minutes = Math.floor(seconds / 60);
	if (minutes < 60) return seconds % 60 === 0 ? `${minutes}m` : `${minutes}m ${seconds % 60}s`;
	const hours = Math.floor(minutes / 60);
	return minutes % 60 === 0 ? `${hours}h` : `${hours}h ${minutes % 60}m`;
}

/** An age as a word: just now, then a whole number of minutes, hours or days. */
export type Age =
	| { readonly unit: "now"; readonly n: 0 }
	| { readonly unit: "minute" | "hour" | "day"; readonly n: number };

/** How old a time is at `now`: now under a minute, then minutes, hours and days. */
export function ageOf(at: number, now: number): Age {
	const diff = Math.max(0, now - at);
	if (diff < 60_000) return { unit: "now", n: 0 };
	const minutes = Math.floor(diff / 60_000);
	if (minutes < 60) return { unit: "minute", n: minutes };
	const hours = Math.floor(minutes / 60);
	if (hours < 24) return { unit: "hour", n: hours };
	return { unit: "day", n: Math.floor(hours / 24) };
}

function trimZero(value: string): string {
	return value.endsWith(".0") ? value.slice(0, -2) : value;
}
