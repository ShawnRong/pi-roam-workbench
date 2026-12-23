// The board's ticket mirror: file names, the ticket's Markdown, the index, and the files `materializeIssues` writes
// (with the folder's own `.gitignore`, renamed titles and tickets gone from the board). Run with `npm test`.

import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, it } from "node:test";
import type { Task } from "../contract.ts";
import { indexMarkdown, issueFileName, issueFileOf, issueMarkdown, issueSlug, materializeIssues } from "../issues.ts";

const TASK: Task = {
	number: 7,
	title: "Fix login",
	status: "in_progress",
	description: "## Problem Statement\n\nUsers can't log in.",
	agent: "claude",
	tokens: 0,
	startedAt: 1_700_000_000_000,
	createdAt: 1_700_000_000_000,
	updatedAt: 1_700_000_000_000,
};

const OTHER: Task = {
	...TASK,
	number: 8,
	title: "Add | export",
	status: "todo",
	description: "",
	agent: "",
};

it("names a ticket's file by its padded number and a slug of its title", () => {
	assert.equal(issueSlug("Fix login"), "fix-login");
	assert.equal(issueSlug("  Fix: login?!  "), "fix-login");
	assert.equal(issueSlug("修复 登录"), "修复-登录");
	assert.equal(issueSlug("???"), "issue");
	assert.equal(issueFileName(TASK), "0007-fix-login.md");
	assert.equal(issueFileName({ ...TASK, number: 12345 }), "12345-fix-login.md");
	assert.equal(issueFileOf(TASK), ".pi-roam/issues/0007-fix-login.md");
});

it("writes a ticket's Markdown: its heading, its status line and its description", () => {
	const text = issueMarkdown(TASK);
	assert.ok(text.startsWith("# 7 Fix login\n"));
	assert.match(text, /Status: in_progress · Agent: claude · Updated: 2023-11-14T22:13:20\.000Z/);
	assert.match(text, /## Problem Statement\n\nUsers can't log in\./);
	assert.equal(issueMarkdown({ ...TASK, description: "  " }).includes("Problem Statement"), false);
});

it("lists every ticket in the index, in number order, its bars escaped", () => {
	const text = indexMarkdown([OTHER, TASK]);
	assert.ok(text.indexOf("| 7 |") < text.indexOf("| 8 |"));
	assert.match(text, /\| 8 \| Add \\\| export \| todo \| {2}\| \[0008-add-export\.md\]\(0008-add-export\.md\) \|/);
});

let folder: string | undefined;
afterEach(async () => {
	if (folder !== undefined) await rm(folder, { recursive: true, force: true });
	folder = undefined;
});

it("mirrors the board in .pi-roam/issues, with a .gitignore that ignores the folder", async () => {
	folder = await mkdtemp(join(tmpdir(), "workbench-issues-"));
	const mirror = await materializeIssues(folder, [TASK, OTHER]);
	assert.equal(await readFile(join(folder, ".pi-roam", ".gitignore"), "utf8"), "*\n");
	assert.deepEqual([...(await readdir(join(folder, ".pi-roam", "issues")))].sort(), [
		"0007-fix-login.md",
		"0008-add-export.md",
		"INDEX.md",
	]);
	assert.deepEqual(
		[...mirror.files],
		[
			[7, ".pi-roam/issues/0007-fix-login.md"],
			[8, ".pi-roam/issues/0008-add-export.md"],
		],
	);
	const issue = await readFile(join(folder, ".pi-roam", "issues", "0007-fix-login.md"), "utf8");
	assert.match(issue, /Users can't log in\./);
	const index = await readFile(join(folder, ".pi-roam", "issues", "INDEX.md"), "utf8");
	assert.match(index, /\[0008-add-export\.md\]\(0008-add-export\.md\)/);
});

it("removes the tickets gone from the board, the files titles renamed since, and leftovers of an interrupted write", async () => {
	folder = await mkdtemp(join(tmpdir(), "workbench-issues-"));
	await materializeIssues(folder, [TASK, OTHER]);
	const issues = join(folder, ".pi-roam", "issues");
	await writeFile(join(issues, "stale.md"), "old\n", "utf8");
	await writeFile(join(issues, "0007-fix-login.md.123.tmp"), "half\n", "utf8");
	// Ticket 7's title changed; ticket 8 left the board.
	const renamed = await materializeIssues(folder, [{ ...TASK, title: "Fix the login" }]);
	assert.deepEqual([...(await readdir(issues))].sort(), ["0007-fix-the-login.md", "INDEX.md"]);
	assert.match(await readFile(join(issues, "0007-fix-the-login.md"), "utf8"), /# 7 Fix the login/);
	assert.deepEqual([...renamed.files], [[7, ".pi-roam/issues/0007-fix-the-login.md"]]);
});
