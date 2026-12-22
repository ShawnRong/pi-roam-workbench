// The board's own rules, pure TypeScript: the statuses a task moves through, how a board counts and orders its
// tasks, how a search matches one, and how a number of tokens, an elapsed run and an age read. No Pi Roam import:
// the contract, the server and the page all read this.

/** A task's status, in the order the board's columns and the list's filters run. */
export const TASK_STATUSES = ["todo", "in_progress", "in_review", "stuck", "pending"] as const;

export type TaskStatus = (typeof TASK_STATUSES)[number];

/** How many characters a task's title, its agent and its description may keep: the board's bound and the form's. */
export const TITLE_MAX = 200;
export const AGENT_MAX = 200;
export const DESCRIPTION_MAX = 20_000;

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
	const counts = { todo: 0, in_progress: 0, in_review: 0, stuck: 0, pending: 0 } as Record<TaskStatus, number>;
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
