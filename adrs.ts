// The project's ADRs mirrored as Markdown files for coding agent CLIs and editors: the ADR log's value in the store
// stays the source of truth (shared, backed up, migrated), and `<folder>/.pi-roam/adr/` holds a read-only copy
// following the ADR-FORMAT convention (`0001-slug.md` + `INDEX.md`). Pure formatting and disk I/O: no Pi Roam import.

import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
	ADRS_DIR,
	type AdrRecord,
	adrFileName,
	adrFileOf,
	adrSlug,
	compareAdrsAscending,
	formatAdrNumber,
} from "./adr-domain.ts";

export { adrFileName, adrFileOf, adrSlug };

/** The ADR log's index file, beside the decision files it lists. */
export const ADR_INDEX_FILE = "INDEX.md";

/** Formats an ADR's status line as ADR-FORMAT frontmatter expects (`superseded by ADR-0005` when linked). */
export function adrStatusText(adr: Pick<AdrRecord, "status" | "supersededBy">): string {
	if (adr.status === "superseded" && adr.supersededBy !== undefined) {
		return `superseded by ${formatAdrNumber(adr.supersededBy)}`;
	}
	return adr.status;
}

/** An ADR's Markdown: YAML frontmatter (`status`, `date`), heading, mirror comment, and the prose body. */
export function adrMarkdown(adr: AdrRecord): string {
	const date = new Date(adr.createdAt).toISOString().slice(0, 10);
	const updated = new Date(adr.updatedAt).toISOString();
	const lines = [
		"---",
		`status: ${adrStatusText(adr)}`,
		`date: ${date}`,
		`updated: ${updated}`,
		"---",
		"",
		`# ${formatAdrNumber(adr.number)}: ${adr.title}`,
		"",
		"<!-- Mirror of the workbench ADR log in Pi Roam: a read-only copy; changes go in Workbench. -->",
		"",
	];
	const body = adr.body.trim();
	if (body !== "") lines.push(body, "");
	return lines.join("\n");
}

/** The ADR log's index: every decision's code, title, status, date and file link. */
export function adrIndexMarkdown(adrs: readonly AdrRecord[]): string {
	const lines = [
		"# Architecture Decision Records",
		"",
		"| # | Title | Status | Date | File |",
		"| --- | --- | --- | --- | --- |",
	];
	for (const adr of [...adrs].sort(compareAdrsAscending)) {
		const name = adrFileName(adr);
		const title = cell(adr.title);
		const status = cell(adrStatusText(adr));
		const date = new Date(adr.createdAt).toISOString().slice(0, 10);
		lines.push(`| ${formatAdrNumber(adr.number)} | ${title} | ${status} | ${date} | [${name}](${name}) |`);
	}
	return `${lines.join("\n")}\n`;
}

/** What the mirror wrote: the folder it wrote and each ADR's path relative to it. */
export interface AdrMirror {
	readonly folder: string;
	/** ADR number → its file's path relative to `folder` (`.pi-roam/adr/0001-event-sourced-orders.md`). */
	readonly files: ReadonlyMap<number, string>;
}

/**
 * Writes the project's ADRs into `folder`'s `.pi-roam/adr/`: each decision's file, `INDEX.md` and a
 * `.pi-roam/.gitignore` that ignores the whole folder; files of removed or renamed ADRs are cleaned up.
 * Throws on a folder it can't write.
 */
export async function materializeAdrs(folder: string, adrs: readonly AdrRecord[]): Promise<AdrMirror> {
	const root = join(folder, ".pi-roam");
	const dir = join(root, "adr");
	await mkdir(dir, { recursive: true });
	await writeIfChanged(join(root, ".gitignore"), "*\n");
	const files = new Map<number, string>();
	const wanted = new Set<string>([ADR_INDEX_FILE]);
	for (const adr of adrs) {
		const name = adrFileName(adr);
		files.set(adr.number, `${ADRS_DIR}/${name}`);
		wanted.add(name);
		await writeIfChanged(join(dir, name), adrMarkdown(adr));
	}
	await writeIfChanged(join(dir, ADR_INDEX_FILE), adrIndexMarkdown(adrs));
	for (const name of await readdir(dir)) {
		if (name.endsWith(".tmp") || (name.endsWith(".md") && !wanted.has(name))) {
			await rm(join(dir, name), { force: true });
		}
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
