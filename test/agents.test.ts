// What a dispatch says and runs, and which Rex session it opens: the agent CLI table and the prompt (pure), and the
// Rex side against a faux `rex` on the test's PATH-reading runner. Run with `npm test`.

import assert from "node:assert/strict";
import { afterEach, it } from "node:test";
import { agentCommand, buildDispatchPrompt, skillTrigger } from "../agents.ts";
import { dispatchToRex } from "../dispatch.ts";
import { labelOf, RexCli, sameFolder } from "../rex.ts";
import { type FakeRex, fakeRex } from "./fake-rex.ts";

const TASK = { number: 12, title: "Keep the board in step", description: "## Problem Statement\n\nThe board lags." };

it("builds the agent CLI command with its prompt: Claude Code's interactive mode, Pi, and Antigravity", () => {
	assert.deepEqual(agentCommand("claude", "do it"), {
		command: "claude",
		args: ["--permission-mode", "default", "do it"],
	});
	assert.deepEqual(agentCommand("pi", "do it"), { command: "pi", args: ["do it"] });
	assert.deepEqual(agentCommand("agy", "do it"), {
		command: "agy",
		args: ["--prompt-interactive", "do it"],
	});
	assert.equal(agentCommand("nope", "do it"), undefined);
});

it("builds the prompt: the template's skills first, then the ticket, its extra prompt and this dispatch's note", () => {
	assert.equal(skillTrigger("pstack:poteto-mode"), "/pstack:poteto-mode");
	assert.equal(skillTrigger("/pstack:poteto-mode"), "/pstack:poteto-mode");
	assert.equal(skillTrigger("  "), "");
	const prompt = buildDispatchPrompt({
		task: TASK,
		template: { skills: ["pstack:poteto-mode", "tdd"], prompt: "Run the tests." },
		note: "Keep it short",
	});
	assert.equal(
		prompt,
		[
			"/pstack:poteto-mode /tdd",
			"#12 Keep the board in step",
			"## Problem Statement\n\nThe board lags.",
			"Run the tests.",
			"Keep it short",
		].join("\n\n"),
	);
	// Everything optional left out: the ticket alone.
	assert.equal(
		buildDispatchPrompt({ task: TASK, template: { skills: [], prompt: "" } }),
		"#12 Keep the board in step\n\n## Problem Statement\n\nThe board lags.",
	);
});

it("names the ticket's mirrored file instead of pasting its description when the board wrote one", () => {
	const prompt = buildDispatchPrompt({
		task: TASK,
		template: { skills: ["tdd"], prompt: "Run the tests." },
		note: "Keep it short",
		issueFile: ".pi-roam/issues/0012-keep-the-board-in-step.md",
	});
	assert.equal(
		prompt,
		[
			"/tdd",
			"#12 Keep the board in step",
			"The full issue is in `.pi-roam/issues/0012-keep-the-board-in-step.md` in this folder. Read it before you " +
				"start.\n\nAll the board's tickets are mirrored in `.pi-roam/issues/` (see `.pi-roam/issues/INDEX.md`); " +
				'search them with `grep -rn "<keyword>" .pi-roam/issues`.',
			"Run the tests.",
			"Keep it short",
		].join("\n\n"),
	);
	assert.equal(prompt.includes("The board lags."), false, "the description stays in the file alone");
});

it("keeps a pane's label one line, cut to what Rex takes", () => {
	assert.equal(labelOf("#3   Fix\n the board "), "#3 Fix the board");
	assert.equal(labelOf("x".repeat(200)).length, 120);
});

it("compares folders without their trailing slash", () => {
	assert.ok(sameFolder("/work/app/", "/work/app"));
	assert.ok(!sameFolder("/work/app", "/work/app-2"));
});

let rex: FakeRex | undefined;
afterEach(async () => {
	await rex?.close();
	rex = undefined;
});

function runnerFor(answer: FakeRex): RexCli {
	return new RexCli({ command: answer.command, env: answer.env });
}

it("opens a new session when no Rex session works in the folder", async () => {
	rex = await fakeRex();
	const opened = await dispatchToRex(runnerFor(rex), {
		folder: "/work/app",
		label: "#12 Keep the board in step",
		argv: ["claude", "--permission-mode", "default", "/pstack:poteto-mode\n\n#12 Keep the board in step"],
	});
	assert.deepEqual(opened, {
		sessionId: "session:new",
		blockId: "block:new",
		windowId: "window:new",
		reused: false,
	});
	const calls = await rex.calls();
	assert.deepEqual(
		calls.map((args) => args.slice(0, 2)),
		[
			["session", "ls"],
			["new", "#12 Keep the board in step"],
		],
	);
	assert.deepEqual(calls[1], [
		"new",
		"#12 Keep the board in step",
		"--cwd",
		"/work/app",
		"--json",
		"--",
		"claude",
		"--permission-mode",
		"default",
		"/pstack:poteto-mode\n\n#12 Keep the board in step",
	]);
});

it("reuses the session whose pane works in the same folder (from process.foreground.cwd): opens a new tab", async () => {
	rex = await fakeRex({
		sessions: JSON.stringify({ sessions: [{ session_id: "session:a", label: "app" }] }),
		blocks: JSON.stringify({ blocks: [{ block_id: "block:z", window_id: "window:1" }] }),
		process: JSON.stringify({
			child: { pid: 1, name: "login", path: "/usr/bin/login" },
			foreground: { pid: 2, name: "zsh", path: "/bin/zsh", cwd: "/work/app" },
		}),
	});
	const opened = await dispatchToRex(runnerFor(rex), {
		folder: "/work/app",
		label: "#12 Keep the board in step",
		argv: ["pi", "hello"],
	});
	assert.deepEqual(opened, {
		sessionId: "session:a",
		blockId: "block:run",
		windowId: "window:run",
		reused: true,
	});
	const calls = await rex.calls();
	const run = calls.find((args) => args[0] === "run");
	assert.ok(run, `a new tab via run: ${JSON.stringify(calls)}`);
	assert.deepEqual(run.slice(0, 4), ["run", "-s", "session:a", "--cwd"]);
	assert.ok(run.includes("/work/app"), run.join(" "));
	assert.deepEqual(run.slice(run.indexOf("--json")), ["--json", "--", "pi", "hello"]);
	assert.equal(calls.filter((args) => args[0] === "split").length, 0, "no pane split is made");
	assert.equal(calls.filter((args) => args[0] === "new").length, 0, "no session is made");
});

it("falls back to ancestor cwd, then block pwd, when matching a workspace session", async () => {
	rex = await fakeRex({
		sessions: JSON.stringify({ sessions: [{ session_id: "session:a", label: "app" }] }),
		blocks: JSON.stringify({ blocks: [{ block_id: "block:z", window_id: "window:1" }] }),
		process: JSON.stringify({
			child: { pid: 1, name: "login", path: "/usr/bin/login" },
			foreground: { pid: 3, name: "sudo", path: "/usr/bin/sudo" },
			ancestors: [{ pid: 2, name: "zsh", path: "/bin/zsh", cwd: "/work/app" }],
		}),
	});
	const fromAncestor = await dispatchToRex(runnerFor(rex), {
		folder: "/work/app",
		label: "#12 Ancestor",
		argv: ["pi", "hello"],
	});
	assert.equal(fromAncestor.reused, true);
	assert.equal(fromAncestor.sessionId, "session:a");
	await rex.close();

	rex = await fakeRex({
		sessions: JSON.stringify({ sessions: [{ session_id: "session:a", label: "app" }] }),
		blocks: JSON.stringify({ blocks: [{ block_id: "block:z", window_id: "window:1" }] }),
		pwd: JSON.stringify({ pwd: "file:///work/app" }),
	});
	const fromPwd = await dispatchToRex(runnerFor(rex), {
		folder: "/work/app",
		label: "#12 Pwd fallback",
		argv: ["pi", "hello"],
	});
	assert.equal(fromPwd.reused, true);
	assert.equal(fromPwd.sessionId, "session:a");
	const calls = await rex.calls();
	assert.ok(
		calls.some((args) => args[0] === "block" && args[1] === "call" && args.at(-1) === "pwd"),
		`falls back to block call pwd: ${JSON.stringify(calls)}`,
	);
});

it("leaves a session working in another folder alone and makes a new session", async () => {
	rex = await fakeRex({
		sessions: JSON.stringify({ sessions: [{ session_id: "session:a", label: "other" }] }),
		blocks: JSON.stringify({ blocks: [{ block_id: "block:z", window_id: "window:1" }] }),
		process: JSON.stringify({
			child: { pid: 1, name: "login", path: "/work/app" },
			foreground: { pid: 2, name: "zsh", path: "/bin/zsh", cwd: "/work/other" },
		}),
		pwd: JSON.stringify({ pwd: "/work/other" }),
	});
	const opened = await dispatchToRex(runnerFor(rex), { folder: "/work/app", label: "#1 App", argv: ["pi", "hi"] });
	assert.equal(opened.reused, false);
	assert.equal(opened.sessionId, "session:new");
	assert.ok((await rex.calls()).some((args) => args[0] === "new"));
});

it("checks the sessions the board remembers first, opening a new tab in them", async () => {
	rex = await fakeRex({
		sessions: JSON.stringify({
			sessions: [
				{ session_id: "session:other", label: "other" },
				{ session_id: "session:old", label: "app" },
			],
		}),
		blocks: JSON.stringify({ blocks: [{ block_id: "block:z", window_id: "window:1" }] }),
		pwd: JSON.stringify({ pwd: "/elsewhere" }),
	});
	const opened = await dispatchToRex(runnerFor(rex), {
		folder: "/work/app",
		label: "#2 Next",
		argv: ["pi", "hi"],
		remembered: ["session:old", "session:gone"],
	});
	assert.equal(opened.reused, true);
	assert.equal(opened.sessionId, "session:old");
	assert.equal(opened.blockId, "block:run");
	const calls = await rex.calls();
	assert.equal(
		calls.some((args) => args[0] === "run" && args.includes("session:old")),
		true,
	);
	assert.equal(calls.filter((args) => args[0] === "run").length, 1, "no other session is tried");
	assert.equal(calls.filter((args) => args[0] === "split").length, 0, "no split is made");
});

it("opens a new tab in a remembered session that has no panes left", async () => {
	rex = await fakeRex({
		sessions: JSON.stringify({ sessions: [{ session_id: "session:old", label: "app" }] }),
		blocks: JSON.stringify({ blocks: [] }),
	});
	const opened = await dispatchToRex(runnerFor(rex), {
		folder: "/work/app",
		label: "#3 Third",
		argv: ["pi", "hi"],
		remembered: ["session:old"],
	});
	assert.deepEqual(opened, {
		sessionId: "session:old",
		blockId: "block:run",
		windowId: "window:run",
		reused: true,
	});
	const calls = await rex.calls();
	const run = calls.find((args) => args[0] === "run");
	assert.ok(run, `a run: ${JSON.stringify(calls)}`);
	assert.deepEqual(run.slice(0, 4), ["run", "-s", "session:old", "--cwd"]);
});
