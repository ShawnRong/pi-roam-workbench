// The Rex pane prompt parser, pure: trims captured terminal output and extracts interactive numbered options.

import assert from "node:assert/strict";
import { it } from "node:test";
import { parseDispatchPrompt, trimCapture } from "../dispatch-prompt.ts";

it("parses Claude Code's permission dialog into tail text and numbered choices", () => {
	const raw = [
		"",
		"",
		"────────────────────────────────────────────",
		" Read file",
		"",
		" Read(/Users/shawnr/.claude/plugins/cache/cursor-plugins/pstack/0.15.51/docs/harness/claude-code.md)",
		"",
		" Do you want to proceed?",
		" ❯ 1. Yes",
		"   2. Yes, allow reading from /Users/shawnr/.claude/plugins/cache/cursor-plugins/pstack/0.15.51/docs/harness during this session",
		"   3. No",
		"",
		" tab to amend · ctrl+x r to report unwanted prompt · esc to cancel",
		"",
	].join("\n");

	const parsed = parseDispatchPrompt(raw);
	assert.ok(parsed.tail.startsWith("────"), "leading blank lines are trimmed");
	assert.ok(parsed.tail.endsWith("esc to cancel"), "trailing blank lines are trimmed");
	assert.deepEqual(parsed.options, [
		{ key: "1", label: "Yes", selected: true },
		{
			key: "2",
			label: "Yes, allow reading from /Users/shawnr/.claude/plugins/cache/cursor-plugins/pstack/0.15.51/docs/harness during this session",
			selected: false,
		},
		{ key: "3", label: "No", selected: false },
	]);
});

it("ignores ordinary numbered lists that carry no selection marker", () => {
	const raw = ["Steps completed:", "1. Read the file", "2. Ran the tests", "3. Committed the change"].join("\n");
	const parsed = parseDispatchPrompt(raw);
	assert.deepEqual(parsed.options, []);
	assert.equal(parsed.tail, raw);
});

it("keeps the last interactive menu when earlier output also contained one", () => {
	const raw = [" ❯ 1. Old yes", "   2. Old no", "", " Which fruit do you prefer?", "   1. Apple", " ❯ 2. Banana"].join(
		"\n",
	);
	const parsed = parseDispatchPrompt(raw);
	assert.deepEqual(parsed.options, [
		{ key: "1", label: "Apple", selected: false },
		{ key: "2", label: "Banana", selected: true },
	]);
});

it("caps captured output to its tail on a line boundary", () => {
	const lines = Array.from({ length: 20 }, (_, i) => `line-${String(i + 1).padStart(2, "0")}`);
	const trimmed = trimCapture(lines.join("\n"), 30);
	assert.ok(trimmed.length <= 30);
	assert.ok(trimmed.endsWith("line-20"));
	assert.ok(trimmed.startsWith("line-"), "cuts on a line boundary");
});
