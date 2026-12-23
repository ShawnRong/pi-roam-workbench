// Unit tests for ADR domain helpers (`adr-domain.ts`) and Markdown mirroring (`adrs.ts`).

import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, it } from "node:test";
import {
	type AdrRecord,
	adrExcerpt,
	adrStatusCounts,
	formatAdrNumber,
	matchesAdrQuery,
	supersedesOf,
} from "../adr-domain.ts";
import { ADR_INDEX_FILE, adrFileName, adrFileOf, adrIndexMarkdown, adrMarkdown, materializeAdrs } from "../adrs.ts";

let dir: string | undefined;
afterEach(async () => {
	if (dir !== undefined) await rm(dir, { recursive: true, force: true });
	dir = undefined;
});

function adr(overrides: Partial<AdrRecord> & Pick<AdrRecord, "number" | "title">): AdrRecord {
	return {
		status: "accepted",
		body: "We chose Postgres for the write model because transactional integrity matters.",
		createdAt: Date.UTC(2026, 11, 23, 8, 0, 0),
		updatedAt: Date.UTC(2026, 11, 23, 9, 30, 0),
		...overrides,
	};
}

it("formats ADR numbers, filenames, slugs and excerpts", () => {
	assert.equal(formatAdrNumber(1), "ADR-0001");
	assert.equal(formatAdrNumber(42), "ADR-0042");
	assert.equal(adrFileName({ number: 1, title: "Event-sourced orders!" }), "0001-event-sourced-orders.md");
	assert.equal(
		adrFileOf({ number: 2, title: "Postgres for write model" }),
		".pi-roam/adr/0002-postgres-for-write-model.md",
	);
	assert.equal(adrFileName({ number: 3, title: "---" }), "0003-decision.md");
	assert.equal(
		adrExcerpt("## Context\n\nWe use **Postgres** for [orders](https://example.com) and `events`."),
		"Context We use Postgres for orders and events.",
	);
});

it("matches queries by ADR code, number, title, and body, and computes counts & supersedes", () => {
	const a1 = adr({ number: 1, title: "Use REST API", status: "superseded", supersededBy: 2, body: "Simple HTTP." });
	const a2 = adr({ number: 2, title: "Adopt GraphQL", status: "accepted", body: "Flexible client queries." });
	assert.ok(matchesAdrQuery(a1, "ADR-0001"));
	assert.ok(matchesAdrQuery(a1, "#1"));
	assert.ok(matchesAdrQuery(a1, "1"));
	assert.ok(matchesAdrQuery(a1, "rest"));
	assert.ok(matchesAdrQuery(a2, "flexible"));
	assert.ok(!matchesAdrQuery(a1, "graphql"));
	assert.deepEqual(adrStatusCounts([a1, a2]), { accepted: 1, proposed: 0, deprecated: 0, superseded: 1 });
	assert.deepEqual(
		supersedesOf([a1, a2], 2).map((one) => one.number),
		[1],
	);
});

it("renders ADR Markdown with YAML frontmatter and superseded status", () => {
	const text = adrMarkdown(
		adr({
			number: 1,
			title: "Use REST API",
			status: "superseded",
			supersededBy: 3,
			body: "We started with REST for simplicity.",
		}),
	);
	assert.match(text, /^---\nstatus: superseded by ADR-0003\ndate: 2026-12-23\n/);
	assert.match(text, /# ADR-0001: Use REST API/);
	assert.match(text, /We started with REST for simplicity\./);
});

it("renders INDEX.md in ascending number order with escaped bars", () => {
	const index = adrIndexMarkdown([
		adr({ number: 2, title: "A | B choice", status: "proposed" }),
		adr({ number: 1, title: "First decision", status: "accepted" }),
	]);
	const lines = index.trim().split("\n");
	assert.match(lines[4] ?? "", /^\| ADR-0001 \| First decision \| accepted \|/);
	assert.match(lines[5] ?? "", /^\| ADR-0002 \| A \\\| B choice \| proposed \|/);
});

it("mirrors ADRs to .pi-roam/adr with .gitignore and cleans up stale or renamed files", async () => {
	dir = await mkdtemp(join(tmpdir(), "workbench-adr-mirror-"));
	const a1 = adr({ number: 1, title: "Event sourced orders" });
	const a2 = adr({ number: 2, title: "Postgres write model" });
	const first = await materializeAdrs(dir, [a1, a2]);
	assert.equal(first.files.get(1), ".pi-roam/adr/0001-event-sourced-orders.md");
	assert.equal(await readFile(join(dir, ".pi-roam", ".gitignore"), "utf8"), "*\n");
	const adrDir = join(dir, ".pi-roam", "adr");
	assert.deepEqual((await readdir(adrDir)).sort(), [
		"0001-event-sourced-orders.md",
		"0002-postgres-write-model.md",
		ADR_INDEX_FILE,
	]);

	// Rename ADR #1, remove ADR #2, and leave a stray .tmp file: cleanup removes old files.
	await writeFile(join(adrDir, "stale.tmp"), "leftover", "utf8");
	await materializeAdrs(dir, [adr({ number: 1, title: "Event sourcing" })]);
	assert.deepEqual((await readdir(adrDir)).sort(), ["0001-event-sourcing.md", ADR_INDEX_FILE]);
});
