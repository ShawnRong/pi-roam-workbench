// The board's tickets mirrored as Markdown files for the agent CLIs a dispatch runs: the board's value in the store
// stays their source of truth (shared, backed up, migrated), and `<folder>/.pi-roam/issues/` holds a read-only copy
// the CLIs read and grep. Pure formatting and the files on disk: no Pi Roam import.

import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Task } from "./contract.ts";
import { ISSUES_DIR } from "./domain.ts";

/** How many characters a ticket file's slug keeps. */
const SLUG_MAX = 48;

/** The board's index file, beside the tickets it lists. */
export const INDEX_FILE = "INDEX.md";

/** A ticket's file name in the mirror: `0007-fix-login.md` (its number padded to four digits, a slug of its title). */
export function issueFileName(task: Pick<Task, "number" | "title">): string {
	return `${String(task.number).padStart(4, "0")}-${issueSlug(task.title)}.md`;
}

/** A ticket's path relative to the project folder, as the prompt names it: `.pi-roam/issues/0007-fix-login.md`. */
export function issueFileOf(task: Pick<Task, "number" | "title">): string {
	return `${ISSUES_DIR}/${issueFileName(task)}`;
}

/** A title as a file name's slug: letters and digits kept (any script), runs of the rest one `-`, lower case. */
export function issueSlug(title: string): string {
	const runs = title.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
	const slug = runs.join("-").slice(0, SLUG_MAX).replace(/-+$/, "");
	return slug === "" ? "issue" : slug;
}

/** A ticket's Markdown: its heading, its status line, then the description as the board keeps it. */
export function issueMarkdown(task: Task): string {
	const lines = [`# ${task.number} ${task.title}`, ""];
	const agent = task.agent.trim();
	lines.push(
		[
			`Status: ${task.status}`,
			`Agent: ${agent === "" ? "—" : agent}`,
			`Updated: ${new Date(task.updatedAt).toISOString()}`,
		].join(" · "),
		"",
	);
	lines.push("<!-- Mirror of the workbench board in Pi Roam: a read-only copy; changes go on the board. -->", "");
	const description = task.description.trim();
	if (description !== "") lines.push(description, "");
	return lines.join("\n");
}

/** The board's index: every ticket's number, title, status, agent and file. */
export function indexMarkdown(tasks: readonly Task[]): string {
	const lines = ["# Workbench issues", "", "| # | Title | Status | Agent | File |", "| --- | --- | --- | --- | --- |"];
	for (const task of [...tasks].sort((a, b) => a.number - b.number)) {
		const name = issueFileName(task);
		const title = cell(task.title);
		const agent = cell(task.agent);
		lines.push(`| ${task.number} | ${title} | ${task.status} | ${agent} | [${name}](${name}) |`);
	}
	return `${lines.join("\n")}\n`;
}

/** What the mirror wrote: the folder it wrote and each ticket's path relative to it (the prompt's path). */
export interface IssueMirror {
	readonly folder: string;
	/** Task number → its file's path relative to `folder` (`.pi-roam/issues/0007-fix-login.md`). */
	readonly files: ReadonlyMap<number, string>;
}

/**
 * Writes the board's tickets into `folder`'s `.pi-roam/issues/`: each ticket's file, the index and a `.pi-roam/.gitignore`
 * that ignores the whole folder; files of tasks no longer on the board are removed. Throws on a folder it can't write.
 */
export async function materializeIssues(folder: string, tasks: readonly Task[]): Promise<IssueMirror> {
	const root = join(folder, ".pi-roam");
	const dir = join(root, "issues");
	await mkdir(dir, { recursive: true });
	await writeIfChanged(join(root, ".gitignore"), "*\n");
	const files = new Map<number, string>();
	const wanted = new Set<string>([INDEX_FILE]);
	for (const task of tasks) {
		const name = issueFileName(task);
		files.set(task.number, `${ISSUES_DIR}/${name}`);
		wanted.add(name);
		await writeIfChanged(join(dir, name), issueMarkdown(task));
	}
	await writeIfChanged(join(dir, INDEX_FILE), indexMarkdown(tasks));
	// Tickets of tasks gone from the board, the file of a title renamed since, and leftovers of an interrupted write.
	for (const name of await readdir(dir)) {
		if (name.endsWith(".tmp") || (name.endsWith(".md") && !wanted.has(name)))
			await rm(join(dir, name), { force: true });
	}
	return { folder, files };
}

/** A table cell's text on one line, its bars escaped. */
function cell(text: string): string {
	return text.replace(/\s+/g, " ").trim().replace(/\|/g, "\\|");
}

/** Writes `text` atomically, leaving a file that already holds it as it is. */
async function writeIfChanged(path: string, text: string): Promise<void> {
	try {
		if ((await readFile(path, "utf8")) === text) return;
	} catch {
		// Absent: written below.
	}
	const temp = `${path}.${process.pid}.tmp`;
	await writeFile(temp, text, "utf8");
	await rename(temp, path);
}
