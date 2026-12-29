// The board's cards mirrored as Markdown files for the agent CLIs a dispatch runs: the board's store stays their
// source of truth (shared, backed up), and `<folder>/.pi-roam/issues/` holds a read-only copy the CLIs read and grep.
// Pure formatting and the files on disk: no Pi Roam import.

import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { ISSUES_DIR } from "./domain.ts";

/** How many characters a ticket file's slug keeps. */
const SLUG_MAX = 48;

/** The board's index file, beside the tickets it lists. */
export const INDEX_FILE = "INDEX.md";

/** What a mirrored card needs: its number, title, where it stands, its description, executor, and DAG links. */
export interface MirrorCard {
	readonly number: number;
	readonly title: string;
	readonly stage: string;
	readonly status: string;
	readonly description: string;
	/** Who works on it: the assigned Rex template / agent CLI's name, or a person's. */
	readonly agent: string;
	readonly updatedAt: number;
	/** Parent task number when this card is a subtask. */
	readonly parentNumber?: number | undefined;
	/** Prerequisite card numbers this card waits for. */
	readonly blockedByNumbers?: readonly number[] | undefined;
}

/** A ticket's file name in the mirror: `0007-fix-login.md` (its number padded to four digits, a slug of its title). */
export function issueFileName(task: Pick<MirrorCard, "number" | "title">): string {
	return `${String(task.number).padStart(4, "0")}-${issueSlug(task.title)}.md`;
}

/** A ticket's path relative to the project folder, as the prompt names it: `.pi-roam/issues/0007-fix-login.md`. */
export function issueFileOf(task: Pick<MirrorCard, "number" | "title">): string {
	return `${ISSUES_DIR}/${issueFileName(task)}`;
}

/** A title as a file name's slug: letters and digits kept (any script), runs of the rest one `-`, lower case. */
export function issueSlug(title: string): string {
	const runs = title.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
	const slug = runs.join("-").slice(0, SLUG_MAX).replace(/-+$/, "");
	return slug === "" ? "issue" : slug;
}

/** A ticket's Markdown: its heading, its status line, then the description as the board keeps it. */
export function issueMarkdown(task: MirrorCard): string {
	const lines = [`# ${task.number} ${task.title}`, ""];
	const agent = task.agent.trim();
	const meta = [
		`Stage: ${task.stage}`,
		`Column: ${task.status}`,
		`Agent: ${agent === "" ? "—" : agent}`,
		...(task.parentNumber === undefined ? [] : [`Part of: #${task.parentNumber}`]),
		...(task.blockedByNumbers !== undefined && task.blockedByNumbers.length > 0
			? [`Waits for: ${task.blockedByNumbers.map((n) => `#${n}`).join(", ")}`]
			: []),
		`Updated: ${new Date(task.updatedAt).toISOString()}`,
	];
	lines.push(meta.join(" · "), "");
	lines.push("<!-- Mirror of the workbench board in Pi Roam: a read-only copy; changes go on the board. -->", "");
	const description = task.description.trim();
	if (description !== "") lines.push(description, "");
	return lines.join("\n");
}

/** The board's index: every ticket's number, title, stage, agent and file. */
export function indexMarkdown(cards: readonly MirrorCard[]): string {
	const lines = ["# Workbench cards", "", "| # | Title | Stage | Agent | File |", "| --- | --- | --- | --- | --- |"];
	for (const card of [...cards].sort((a, b) => a.number - b.number)) {
		const name = issueFileName(card);
		lines.push(
			`| ${card.number} | ${cell(card.title)} | ${cell(card.stage)} | ${cell(card.agent)} | [${name}](${name}) |`,
		);
	}
	return `${lines.join("\n")}\n`;
}

/** What the mirror wrote: the folder it wrote and each card's path relative to it (the prompt's path). */
export interface IssueMirror {
	readonly folder: string;
	/** Card number → its file's path relative to `folder` (`.pi-roam/issues/0007-fix-login.md`). */
	readonly files: ReadonlyMap<number, string>;
}

/**
 * Writes the board's cards into `folder`'s `.pi-roam/issues/`: each ticket's file, the index and a `.pi-roam/.gitignore`
 * that ignores the whole folder; files of cards no longer on the board are removed. Throws on a folder it can't write.
 */
export async function materializeIssues(folder: string, cards: readonly MirrorCard[]): Promise<IssueMirror> {
	const root = join(folder, ".pi-roam");
	const dir = join(root, "issues");
	await mkdir(dir, { recursive: true });
	await writeIfChanged(join(root, ".gitignore"), "*\n");
	const files = new Map<number, string>();
	const wanted = new Set<string>([INDEX_FILE]);
	for (const card of cards) {
		const name = issueFileName(card);
		files.set(card.number, `${ISSUES_DIR}/${name}`);
		wanted.add(name);
		await writeIfChanged(join(dir, name), issueMarkdown(card));
	}
	await writeIfChanged(join(dir, INDEX_FILE), indexMarkdown(cards));
	// Cards gone from the board, the file of a title renamed since, and leftovers of an interrupted write.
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
