// The board's own rules, pure TypeScript: the statuses a task moves through, how a board counts and orders its
// tasks, how a search matches one, and how a number of tokens, an elapsed run and an age read. No Pi Roam import:
// the contract, the server and the page all read this.

/** A task's status, in the order the board's columns and the list's filters run. */
export const TASK_STATUSES = ["todo", "in_progress", "pending", "in_review", "done"] as const;

export type TaskStatus = (typeof TASK_STATUSES)[number];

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

/** The status a dispatch's phase moves its task to (docs/rex-dispatch.md §3). */
export function statusForPhase(phase: DispatchPhase): TaskStatus {
	switch (phase) {
		case "starting":
		case "working":
			return "in_progress";
		case "blocked":
		case "error":
			return "pending";
		case "done":
			return "in_review";
	}
}

/** The phase of a dispatch as a card reads it: what it is doing and, when blocked, what it waits for. */
export interface BoardDispatch {
	readonly agent: string;
	readonly phase: DispatchPhase;
	readonly blockedKind?: BlockedKind;
	readonly message: string;
	readonly lastEventAt: number;
	readonly finishedAt: number;
}

/** How many characters a task's title, its agent and its description may keep: the board's bound and the form's. */
export const TITLE_MAX = 200;
export const AGENT_MAX = 200;
export const DESCRIPTION_MAX = 20_000;

/** How much a dispatch template and a dispatch keep: its id, name, agent, skills and extra prompt, and its count. */
export const TEMPLATE_ID_MAX = 64;
export const TEMPLATE_NAME_MAX = 120;
export const TEMPLATE_PROMPT_MAX = 8000;
export const TEMPLATE_SKILL_MAX = 120;
export const TEMPLATE_SKILLS_MAX = 20;
export const TEMPLATES_MAX = 40;
export const DISPATCH_NOTE_MAX = 4000;
export const DISPATCH_MESSAGE_MAX = 1000;
export const DISPATCH_CAPTURE_MAX = 16_000;
export const DISPATCH_REPLY_MAX = 4000;
export const FOLDER_MAX = 1000;

/** The keys a person may press in a dispatched Rex pane from the task sheet (`rex send-key`). */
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
 * Where in a project folder the board mirrors its tickets as Markdown for the agent CLIs a dispatch runs (relative to
 * the folder; `issues.ts` writes it, a dispatch's prompt names a ticket's file under it).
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

/** What a task of the board is, for the rules below: its row and what it keeps. */
export interface BoardTask {
	readonly number: number;
	readonly title: string;
	readonly status: TaskStatus;
	readonly description: string;
	readonly agent: string;
	readonly tokens: number;
	readonly startedAt: number;
	readonly createdAt: number;
	readonly updatedAt: number;
	/** Its dispatch, while its last run has one: the agent's phase and, blocked, what it waits for. */
	readonly dispatch?: BoardDispatch | undefined;
}

/** A task's order: its number first, then its title, then nothing else. */
export function compareTasks(a: BoardTask, b: BoardTask): number {
	return a.number - b.number || a.title.localeCompare(b.title);
}

/** The tasks of one status, in the board's order. */
export function tasksIn(tasks: readonly BoardTask[], status: TaskStatus): BoardTask[] {
	return tasks.filter((task) => task.status === status).sort(compareTasks);
}

/** How many tasks each status holds: one number for every status, zero where it has none. */
export function statusCounts(tasks: readonly BoardTask[]): Record<TaskStatus, number> {
	const counts = { todo: 0, in_progress: 0, pending: 0, in_review: 0, done: 0 } as Record<TaskStatus, number>;
	for (const task of tasks) counts[task.status]++;
	return counts;
}

/** Whether a task matches a search: an empty query matches all; `#3` and `3` match the number, anything else the title. */
export function matchesQuery(task: BoardTask, query: string): boolean {
	const wanted = query.trim().toLowerCase();
	if (wanted === "") return true;
	const digits = wanted.startsWith("#") ? wanted.slice(1).trim() : wanted;
	if (/^\d+$/.test(digits) && task.number === Number(digits)) return true;
	return task.title.toLowerCase().includes(wanted);
}

/** Whether a task is running: in progress and past the start of its run. */
export function isRunning(task: Pick<BoardTask, "status" | "startedAt">): boolean {
	return task.status === "in_progress" && task.startedAt > 0;
}

/** A token count as a card shows it: 999, 70.8k, 1.2M. */
export function formatTokens(tokens: number): string {
	const n = Math.max(0, Math.floor(tokens));
	if (n < 1000) return String(n);
	if (n < 1_000_000) return `${trimZero((n / 1000).toFixed(1))}k`;
	return `${trimZero((n / 1_000_000).toFixed(1))}M`;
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
