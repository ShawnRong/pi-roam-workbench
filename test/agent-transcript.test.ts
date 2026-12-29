import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { detectImplicitQuestion, parseRecap, readAgentTranscript } from "../agent-transcript.ts";

it("detects explicit questions, imperative asks, and ! command prompts while ignoring polite offers", () => {
	assert.equal(
		detectImplicitQuestion("Implemented the fix.\n\nWhich branch should I target?"),
		"Which branch should I target?",
	);
	assert.equal(detectImplicitQuestion("Ready to proceed. Tell me which one you want."), "Tell me which one you want.");
	assert.equal(
		detectImplicitQuestion("Still waiting on your approval before merging."),
		"Still waiting on your approval before merging.",
	);
	assert.equal(detectImplicitQuestion("Run this locally:\n```sh\n! npm run migrate\n```"), "Run `! npm run migrate`");
	// Polite offers and completed summaries are not blocking questions.
	assert.equal(
		detectImplicitQuestion("Done. All 42 tests pass. Let me know if you'd rather use another name."),
		undefined,
	);
	assert.equal(detectImplicitQuestion("If you meant the other file, tell me."), undefined);
});

it("splits Claude Code away_summary recaps into summary and user-facing next steps", () => {
	const withUserStep = parseRecap(
		"Fixed the OAuth callback and added tests.\nNext: Merge PR #42 after verifying staging.",
	);
	assert.equal(withUserStep.what, "Fixed the OAuth callback and added tests.");
	assert.equal(withUserStep.ask, "Merge PR #42 after verifying staging.");

	const withAgentStep = parseRecap("Refactored the store.\nNext: I will run the integration tests.");
	assert.equal(withAgentStep.what, "Refactored the store.");
	assert.equal(withAgentStep.ask, undefined);
});

it("reads Claude Code session transcripts by PID to extract recap summary and implicit questions", async () => {
	const root = await mkdtemp(join(tmpdir(), "workbench-claude-"));
	try {
		await mkdir(join(root, "sessions"), { recursive: true });
		await mkdir(join(root, "projects", "demo"), { recursive: true });
		await writeFile(
			join(root, "sessions", "4242.json"),
			JSON.stringify({ sessionId: "sess-abc-123", cwd: "/tmp/repo" }),
		);
		const lines = [
			JSON.stringify({
				type: "assistant",
				message: { content: [{ type: "text", text: "Updated the board header and added tests." }] },
			}),
			JSON.stringify({
				subtype: "away_summary",
				content: "Updated the board header and verified responsive layout at 760px.",
			}),
		];
		await writeFile(join(root, "projects", "demo", "sess-abc-123.jsonl"), `${lines.join("\n")}\n`);
		const result = await readAgentTranscript({ agent: "claude-code", pid: 4242, claudeDir: root });
		assert.ok(result !== undefined);
		assert.equal(result.summary, "Updated the board header and verified responsive layout at 760px.");
		assert.equal(result.question, undefined);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});

it("reads Pi session transcripts matched unambiguously by cwd and timestamp", async () => {
	const root = await mkdtemp(join(tmpdir(), "workbench-pi-"));
	try {
		await mkdir(join(root, "sessions", "proj"), { recursive: true });
		const file = join(root, "sessions", "proj", "2026_abc.jsonl");
		const lines = [
			JSON.stringify({ type: "session", cwd: "/tmp/worktree-7" }),
			JSON.stringify({
				type: "message",
				message: {
					role: "assistant",
					content: [{ type: "text", text: "Should we keep the legacy route or remove it?" }],
				},
			}),
		];
		await writeFile(file, `${lines.join("\n")}\n`);
		const result = await readAgentTranscript({
			agent: "pi",
			cwd: "/tmp/worktree-7",
			updatedAt: new Date().toISOString(),
			piDir: root,
		});
		assert.ok(result !== undefined);
		assert.equal(result.question, "Should we keep the legacy route or remove it?");
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});
