// The board on a real temporary Pi with real repositories and a scripted Rex: cards, a start in a git worktree, the
// dispatch prompt, the status the Rex listener folds (working, blocked, done), the interactive replies, review, request
// changes, landing and cleaning up. Run with `npm test`.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { chmod, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	type PiRoamPrincipal,
	until,
	type WorkspaceId,
	withAbortSignal,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { makeThing, makeWorkspace, OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import {
	ids,
	owner as machineOwner,
	type PagePerson,
	type TestServer,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import type { DispatchTemplate } from "../contract.ts";
import { type BoardId, BoardKind, type Card, type CardId, FIRST_CONFIG } from "../contract.ts";
import { pluginCopy, removePluginCopy } from "./plugin-copy.ts";

let t: TestServer;
let folder: string;
let owner: PagePerson;
let project: WorkspaceId;
let board: BoardId;
let rex: FakeRex;

type Root = Ctx<PiRoamPrincipal>;

function sh(command: string, cwd = folder): string {
	return execFileSync("sh", ["-c", command], { cwd, encoding: "utf8" }).trim();
}

const TEMPLATE: DispatchTemplate = {
	id: "tpl-claude",
	name: "Claude with skills",
	agent: "claude",
	skills: ["pstack:poteto-mode"],
	prompt: "Run the tests.",
};

/** A faux `rex` driven by files a test writes: answers from its folder, logs every call, tails `events.ndjson`. */
interface FakeRex {
	readonly dir: string;
	answer(name: string, value: string): Promise<void>;
	event(line: Record<string, unknown>): Promise<void>;
	calls(): Promise<string[][]>;
}

const FAKE_REX = `#!${process.execPath}
const { appendFileSync, readFileSync, writeFileSync, existsSync } = require("node:fs");
const { join } = require("node:path");
const dir = process.env.FAKE_REX_DIR;
const args = process.argv.slice(2);
appendFileSync(join(dir, "calls.log"), JSON.stringify(args) + "\\n");
const out = (name) => {
  const path = join(dir, name);
  if (existsSync(path)) process.stdout.write(readFileSync(path, "utf8"));
};
const fail = (name) => {
  const path = join(dir, "fail-" + name + ".txt");
  if (!existsSync(path)) return;
  process.stderr.write(readFileSync(path, "utf8"));
  process.exit(1);
};
if (args[0] === "session" && args[1] === "ls") out("sessions.json");
else if (args[0] === "block" && args[1] === "ls") {
  fail("blocks");
  out("blocks.json");
} else if (args[0] === "block" && args[1] === "call") {
  if (args.includes("program_status")) {
    fail("status");
    out("status.json");
  } else if (args.includes("process")) {
    fail("process");
    out("process.json");
  } else if (args.includes("title")) {
    fail("title");
    out("title.json");
  } else if (args.includes("input_mode")) {
    fail("input_mode");
    out("input_mode.json");
  } else if (args.includes("format")) {
    fail("format");
    if (existsSync(join(dir, "format.json"))) out("format.json");
    else {
      process.stderr.write("method_not_found");
      process.exit(1);
    }
  } else if (args.includes("input")) {
    fail("input");
    process.stdout.write('{"ok":true}');
  } else {
    fail("pwd");
    out("pwd.json");
  }
} else if (args[0] === "new") out("new.json");
else if (args[0] === "run") out("run.json");
else if (args[0] === "capture") out("capture.txt");
else if (args[0] === "events") {
  const countPath = join(dir, "events-starts");
  const starts = (existsSync(countPath) ? Number(readFileSync(countPath, "utf8")) : 0) + 1;
  writeFileSync(countPath, String(starts));
  const until = existsSync(join(dir, "events-exit-starts")) ? Number(readFileSync(join(dir, "events-exit-starts"), "utf8")) : 0;
  if (starts <= until) {
    // This stream exits by itself before printing anything (a Rex restart, or a server that went away).
    setTimeout(() => process.exit(0), 40);
  } else {
    // Prints the events written to events.ndjson, one by one, then stays open as Rex's stream does.
    const path = join(dir, "events.ndjson");
    let at = existsSync(path) ? readFileSync(path, "utf8").length : 0;
    writeFileSync(join(dir, "events-ready"), String(starts));
    setInterval(() => {
      if (!existsSync(path)) return;
      const all = readFileSync(path, "utf8");
      if (all.length <= at) return;
      const fresh = all.slice(at);
      const end = fresh.lastIndexOf("\\n");
      if (end < 0) return;
      process.stdout.write(fresh.slice(0, end + 1));
      at += end + 1;
    }, 20);
    setInterval(() => {}, 1000);
    process.on("SIGTERM", () => process.exit(0));
  }
} else process.exit(0);
`;

async function fakeRex(): Promise<FakeRex> {
	const dir = await mkdtemp(join(tmpdir(), "workbench-fake-rex-"));
	const script = join(dir, "rex");
	await writeFile(script, FAKE_REX, "utf8");
	await chmod(script, 0o755);
	await writeFile(join(dir, "sessions.json"), '{"sessions":[]}', "utf8");
	await writeFile(
		join(dir, "blocks.json"),
		'{"blocks":[{"block_id":"block:new","window_id":"window:new"},{"block_id":"block:run","window_id":"window:run"},{"block_id":"block:split","window_id":"window:split"}]}',
		"utf8",
	);
	await writeFile(join(dir, "status.json"), '{"records":[]}', "utf8");
	await writeFile(
		join(dir, "new.json"),
		'{"session_id":"session:new","initial_windows":[{"window_id":"window:new","block_ids":["block:new"]}]}',
		"utf8",
	);
	await writeFile(join(dir, "run.json"), '{"block_ids":["block:run"],"window_id":"window:run"}', "utf8");
	await writeFile(join(dir, "events.ndjson"), "", "utf8");
	return {
		dir,
		async answer(name, value) {
			await writeFile(join(dir, name), value, "utf8");
		},
		async event(line) {
			await writeFile(join(dir, "events.ndjson"), `${JSON.stringify(line)}\n`, { flag: "a" });
		},
		async calls() {
			try {
				return (await readFile(join(dir, "calls.log"), "utf8"))
					.split("\n")
					.filter((line) => line !== "")
					.map((line) => JSON.parse(line) as string[]);
			} catch {
				return [];
			}
		},
	};
}

/** The faux `rex` on `REX_BIN_DIR` and `PATH` for this test's server (resolved again on every call). */
function withRex(r: FakeRex): void {
	process.env.FAKE_REX_DIR = r.dir;
	process.env.REX_BIN_DIR = r.dir;
	process.env.PATH = `${r.dir}:${process.env.PATH ?? ""}`;
}

beforeEach(async () => {
	folder = await realpath(await mkdtemp(join(tmpdir(), "workbench-board-")));
	sh(
		"git init -q -b main && git config user.name T && git config user.email t@example.com && echo one > a && git add . && git commit -qm first",
	);
	rex = await fakeRex();
	withRex(rex);
	t = await testServer({ plugins: [await pluginCopy()] }, context);
	owner = await machineOwner(t, context);
	await t.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const pi = await things.pi({}, ctx);
		const machine = (await ctx.get(OneThing, { kind: ThisDevice.name })).thing.value as MachineId;
		const by = { kind: "person", person: owner.person } as const;
		const input = { folder: ids.folder(folder), machine };
		project = (await makeWorkspace(things, Project, { workspace: pi, name: "Project", input, by }, ctx)).workspace;
		board = (
			await makeThing(things, BoardKind, { workspace: project, name: "Board", input: { location: input }, by }, ctx)
		).thing as BoardId;
	}, context);
});

afterEach(async () => {
	await t?.close(context);
	await rex?.answer("events.ndjson", "");
	await rm(folder, { recursive: true, force: true });
	await rm(rex.dir, { recursive: true, force: true });
	delete process.env.REX_BIN_DIR;
	delete process.env.FAKE_REX_DIR;
});

process.on("exit", () => void removePluginCopy());

async function as<T>(who: PagePerson, fn: (ctx: Root) => Promise<T>): Promise<T> {
	return (await t.client(who, context)).root(fn, context);
}

async function held(ctx: Root) {
	const ref = await ctx.get(BoardKind.contract, { workspace: project, thing: board });
	return {
		read: withTicks(ref, "read")!,
		write: withTicks(ref, "write")!,
		manage: withTicks(ref, "manage")!,
		settings: withTicks(ref, "settings")!,
	};
}

async function cards(): Promise<Card[]> {
	return as(owner, async (ctx) => {
		const { read } = await held(ctx);
		return until(read.cards, () => true, within("the cards", ctx));
	});
}

async function waitCard(id: CardId, test: (card: Card) => boolean, _what: string): Promise<Card> {
	return as(owner, async (ctx) => {
		const { read } = await held(ctx);
		const all = await until(
			read.cards,
			(now) => now.some((card) => card.id === id && test(card)),
			withAbortSignal(AbortSignal.timeout(30_000), ctx),
		);
		return all.find((card) => card.id === id)!;
	});
}

/** Waits until `check` answers something (the listener and faux rex run in the background). */
async function eventually<T>(what: string, check: () => Promise<T | undefined> | T | undefined): Promise<T> {
	const deadline = Date.now() + 8_000;
	for (;;) {
		const found = await check();
		if (found !== undefined) return found;
		if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
		await new Promise((resolve) => setTimeout(resolve, 20));
	}
}

const delay = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

function statusLine(sessionId: string, blockId: string, record: Record<string, unknown>): Record<string, unknown> {
	return {
		type: "session_event",
		payload: {
			session_id: sessionId,
			event: {
				type: "block_event",
				payload: {
					block_id: blockId,
					creator_name: "com.superlogical.terminal",
					name: "program_status_changed",
					payload: { id: "", record, reason: "report" },
				},
			},
		},
	};
}

/** Saves the template as the board's default and makes a card to work on. */
async function withCard(title: string, description: string): Promise<CardId> {
	return as(owner, async (ctx) => {
		const { write, settings } = await held(ctx);
		await settings.configure(
			{ config: { ...FIRST_CONFIG, templates: [TEMPLATE], defaultTemplate: TEMPLATE.id } },
			ctx,
		);
		const [made] = await write.create({ cards: [{ title, description, begin: "backlog" }] }, ctx);
		return made!;
	});
}

it("starts a card in its worktree, dispatches the template's agent CLI and prompt, and follows Rex to review and landing", async () => {
	const id = await withCard("Fix login", "## Problem Statement\n\nUsers can't log in.");
	await as(owner, async (ctx) => (await held(ctx)).write.start({ card: id }, ctx));
	const running = await waitCard(id, (card) => card.dispatch !== null && card.job === null, "the dispatch");
	assert.equal(running.stage, "working");
	assert.equal(running.run, "busy");
	assert.equal(running.problem, null);
	assert.ok(running.worktree.startsWith(join(folder, ".worktrees/1-fix-login")), running.worktree);
	assert.ok(existsSync(running.worktree), "the worktree is on disk");
	const d = running.dispatch!;
	assert.equal(d.agent, "claude");
	assert.equal(d.template, TEMPLATE.id);
	assert.equal(d.sessionId, "session:new");
	assert.equal(d.blockId, "block:new");
	assert.equal(d.phase, "starting");

	// The command: the CLI in the worktree, with the prompt built from the template, skills, ticket and worktree.
	const made = (await rex.calls()).find((args) => args[0] === "new");
	assert.ok(made, `a new Rex session: ${JSON.stringify(await rex.calls())}`);
	assert.ok(made.includes(running.worktree), "the pane's folder is the worktree");
	const command = made.slice(made.indexOf("--") + 1);
	assert.deepEqual(command.slice(0, 3), ["claude", "--permission-mode", "default"]);
	const prompt = command[3] ?? "";
	assert.ok(prompt.startsWith("/pstack:poteto-mode\n\n#1 Fix login"), prompt);
	assert.match(prompt, /\.pi-roam\/issues\/0001-fix-login\.md/);
	assert.match(prompt, /You work in a git worktree of your own/);
	assert.match(prompt, /card\/1-fix-login/);
	assert.match(prompt, /Run the tests\./);
	assert.equal(prompt.includes("Users can't log in."), false, "the prompt names the mirror file instead of pasting");

	// The mirror was written in the worktree the agent works in.
	const mirror = await readFile(join(running.worktree, ".pi-roam/issues/0001-fix-login.md"), "utf8");
	assert.match(mirror, /Users can't log in\./);

	// The listener follows `rex events`: working, then a permission prompt (asking + the message), then done (Review).
	await eventually("the listener's stream", async () =>
		(await rex.calls()).some((args) => args[0] === "events") ? true : undefined,
	);
	await rex.event(statusLine("session:new", "block:new", { state: "working", updated_at: "2026-01-01T00:00:00Z" }));
	const working = await waitCard(id, (card) => card.dispatch?.phase === "working", "working");
	assert.equal(working.run, "busy");
	await rex.event(
		statusLine("session:new", "block:new", {
			state: "blocked",
			kind: "permission",
			msg: "approve Write: b",
			updated_at: "2026-01-01T00:00:01Z",
		}),
	);
	const blocked = await waitCard(id, (card) => card.asking, "the permission prompt");
	assert.equal(blocked.dispatch?.phase, "blocked");
	assert.equal(blocked.dispatch?.blockedKind, "permission");
	assert.equal(blocked.dispatch?.message, "approve Write: b");
	assert.equal(blocked.run, "idle");

	// The pane's screen is captured; a person answers from the sheet (a key) and types a reply (Rex 1.1 `input`).
	await rex.answer("capture.txt", "Do you want to proceed?\n❯ 1. Yes\n  2. No\n");
	const screen = await as(owner, async (ctx) => (await held(ctx)).read.captureDispatch({ card: id }, ctx));
	assert.match(screen.screen, /Do you want to proceed\?/);
	// TOCTOU protection: a choice sent against a stale screen is refused before reaching the pane.
	await rex.answer(
		"status.json",
		JSON.stringify({
			records: [
				{ state: "blocked", kind: "permission", msg: "approve Write: b", updated_at: "2026-01-01T00:00:01Z" },
			],
		}),
	);
	await assert.rejects(
		() =>
			as(owner, async (ctx) =>
				(await held(ctx)).write.replyDispatch({ card: id, key: "1", expectedScreen: "Some older prompt" }, ctx),
			),
		/screen changed/i,
	);
	// Matching screen passes TOCTOU verification and sends via Rex 1.1 `com.superlogical.terminal.input`.
	await as(owner, async (ctx) =>
		(await held(ctx)).write.replyDispatch({ card: id, key: "1", expectedScreen: screen.screen }, ctx),
	);
	await as(owner, async (ctx) => (await held(ctx)).write.replyDispatch({ card: id, text: "yes", key: "enter" }, ctx));
	await as(owner, async (ctx) => (await held(ctx)).write.focusDispatch({ card: id }, ctx));
	const sends = await eventually("the reply in the pane", async () => {
		const calls = await rex.calls();
		return calls.some((args) => args[0] === "block" && args[1] === "call" && args.includes("input"))
			? calls
			: undefined;
	});
	assert.ok(
		sends.some((args) => args.includes("input") && args.some((arg) => arg.includes('"key":"1"'))),
		JSON.stringify(sends),
	);
	assert.ok(
		sends.some((args) => args.includes("input") && args.some((arg) => arg.includes('"paste":"yes"'))),
		JSON.stringify(sends),
	);
	assert.ok(
		sends.some(
			(args) => args[0] === "do" && args[1] === "-e" && args.some((arg) => arg.includes("session.focus_block")),
		),
		JSON.stringify(sends),
	);

	// The agent finishes: the card is offered for review.
	await rex.event(statusLine("session:new", "block:new", { state: "done", updated_at: "2026-01-01T00:00:02Z" }));
	const review = await waitCard(id, (card) => card.stage === "review", "the review");
	assert.equal(review.asking, false);
	assert.equal(review.run, "idle");
	assert.equal(review.dispatch?.phase, "done");

	// The agent committed its work in the worktree; a person asks for a change first, which reaches the pane via paste.
	sh("echo two > b && git add b && git commit -qm work", review.worktree);
	await as(owner, async (ctx) =>
		(await held(ctx)).write.requestChanges({ card: id, text: "Also make b three." }, ctx),
	);
	const sent = await eventually("the change request in the pane", async () => {
		const calls = await rex.calls();
		return calls.some((args) => args.includes("input") && args.some((arg) => arg.includes("Also make b three.")))
			? calls
			: undefined;
	});
	assert.ok(
		sent.some(
			(args) =>
				args.includes("input") &&
				args.some((arg) => arg.includes("Also make b three.") && arg.includes('"key":"enter"')),
		),
	);
	await waitCard(id, (card) => card.stage === "working", "the agent back at work");
	await rex.event(statusLine("session:new", "block:new", { state: "working", updated_at: "2026-01-01T00:00:03Z" }));
	await waitCard(id, (card) => card.run === "busy", "the agent working again");
	await rex.event(statusLine("session:new", "block:new", { state: "done", updated_at: "2026-01-01T00:00:04Z" }));
	await waitCard(id, (card) => card.stage === "review" && card.run === "idle", "the offer again");

	// Landing merges the worktree's branch, cleans the worktree up and closes the pane.
	await as(owner, async (ctx) => (await held(ctx)).manage.land({ card: id }, ctx));
	const done = await waitCard(id, (card) => card.stage === "done" && card.job === null, "the landing");
	assert.equal(done.problem, null);
	assert.equal(done.dispatch, null);
	sh("git log --format=%s", folder);
	assert.equal(sh("git log --format=%s").split("\n")[0], "Fix login");
	assert.equal(sh("cat b"), "two");
	assert.equal(sh("git branch --list 'card/*'"), "");
	assert.ok(!existsSync(review.worktree), "the worktree is gone");
	assert.ok(
		(await rex.calls()).some((args) => (args[0] === "block" && args[1] === "close") || args.includes("close")),
	);
});

it("fails a card whose pane closes, stops it on a person's stop, and starts it again", async () => {
	const id = await withCard("Fix login", "Do it");
	await as(owner, async (ctx) => (await held(ctx)).write.start({ card: id }, ctx));
	const running = await waitCard(id, (card) => card.dispatch !== null && card.job === null, "the dispatch");
	const d = running.dispatch!;
	await eventually("the listener's stream", async () =>
		(await rex.calls()).some((args) => args[0] === "events") ? true : undefined,
	);
	await rex.event({
		type: "session_event",
		payload: {
			session_id: d.sessionId,
			event: { type: "block_closed", payload: { block_id: d.blockId, reason: "request" } },
		},
	});
	const failed = await waitCard(id, (card) => card.problem?.kind === "agent", "the closed pane");
	assert.equal(failed.run, "failed");
	assert.match(failed.problem!.text, /pane closed/);

	// Again: the card is dispatched anew, in the same worktree.
	await as(owner, async (ctx) => (await held(ctx)).write.again({ card: id }, ctx));
	const again = await waitCard(
		id,
		(card) => card.dispatch !== null && card.problem === null && card.run === "busy",
		"the retry",
	);
	assert.equal(again.problem, null);
	assert.equal(again.worktree, running.worktree);

	// A person stops the agent: its pane is closed, the card says so, and it can be started again.
	await as(owner, async (ctx) => (await held(ctx)).write.stop({ card: id }, ctx));
	const stopped = await waitCard(id, (card) => card.problem?.kind === "stopped", "the stop");
	assert.equal(stopped.dispatch, null);
	assert.equal(stopped.run, "stopped");
	assert.equal(stopped.stage, "working");
	assert.ok(existsSync(running.worktree), "the worktree stays for the retry");
});

it("reads pane details when a dispatch blocks, leaves out a failed field, and drops them once it works again", async () => {
	await rex.answer("process.json", JSON.stringify({ foreground: { name: "claude", cwd: "/work/app" } }));
	await rex.answer("title.json", JSON.stringify({ title: "claude" }));
	await rex.answer("input_mode.json", JSON.stringify({ echo: true, canonical: false, signals: true }));
	const id = await withCard("Fix login", "Do it");
	await as(owner, async (ctx) => (await held(ctx)).write.start({ card: id }, ctx));
	await waitCard(id, (card) => card.dispatch !== null && card.job === null, "the dispatch");
	await eventually("the listener's stream", async () =>
		(await rex.calls()).some((args) => args[0] === "events") ? true : undefined,
	);

	// Working: the pane is not read.
	await rex.event(statusLine("session:new", "block:new", { state: "working", updated_at: "2026-01-01T00:00:00Z" }));
	await waitCard(id, (card) => card.dispatch?.phase === "working", "working");
	const before = await rex.calls();
	assert.equal(
		before.some(
			(args) => args[0] === "block" && args[1] === "call" && (args.includes("title") || args.includes("input_mode")),
		),
		false,
		"no pane read while working",
	);

	// Blocked: process, title and input_mode are read and kept beside the message.
	await rex.event(
		statusLine("session:new", "block:new", {
			state: "blocked",
			kind: "permission",
			msg: "approve Write: b",
			updated_at: "2026-01-01T00:00:01Z",
		}),
	);
	const blocked = await waitCard(
		id,
		(card) => card.dispatch?.phase === "blocked" && card.dispatch.pane !== undefined,
		"the blocked pane details",
	);
	assert.equal(blocked.dispatch?.pane?.foreground, "claude");
	assert.equal(blocked.dispatch?.pane?.title, "claude");
	assert.equal(blocked.dispatch?.pane?.inputMode, "echo=on canonical=off signals=on");
	assert.ok((blocked.dispatch?.pane?.readAt ?? 0) > 0);
	const after = await rex.calls();
	assert.ok(after.some((args) => args.includes("title")) && after.some((args) => args.includes("input_mode")));

	// A blocked read whose title fails omits only that field.
	await rex.answer("fail-title.txt", "title failed");
	await rex.event(
		statusLine("session:new", "block:new", {
			state: "blocked",
			kind: "question",
			msg: "answer: which one?",
			updated_at: "2026-01-01T00:00:02Z",
		}),
	);
	const partial = await waitCard(
		id,
		(card) => card.dispatch?.message === "answer: which one?" && card.dispatch.pane?.title === undefined,
		"the partial pane details",
	);
	assert.equal(partial.dispatch?.pane?.foreground, "claude");
	assert.equal(partial.dispatch?.pane?.inputMode, "echo=on canonical=off signals=on");

	// Working again: the old pane details go.
	await rex.event(statusLine("session:new", "block:new", { state: "working", updated_at: "2026-01-01T00:00:03Z" }));
	const working = await waitCard(
		id,
		(card) => card.dispatch?.phase === "working" && card.dispatch.pane === undefined,
		"working without pane details",
	);
	assert.equal(working.dispatch?.pane, undefined);
});

it("restarts the Rex event stream after it exits by itself, and stops when nothing is watched", async () => {
	const id = await withCard("Fix login", "Do it");
	await rex.answer("events-exit-starts", "1");
	await as(owner, async (ctx) => (await held(ctx)).write.start({ card: id }, ctx));
	await waitCard(id, (card) => card.dispatch !== null && card.job === null, "the dispatch");
	// The first stream exits on its own; about two seconds later the listener starts another one.
	await eventually("the restarted stream", async () => {
		const starts = (await rex.calls()).filter((args) => args[0] === "events").length;
		if (starts < 2) return undefined;
		try {
			return Number(await readFile(join(rex.dir, "events-ready"), "utf8")) >= 2 ? true : undefined;
		} catch {
			return undefined;
		}
	});
	await rex.event(
		statusLine("session:new", "block:new", {
			state: "blocked",
			kind: "permission",
			msg: "approve",
			updated_at: "2026-01-01T00:00:01Z",
		}),
	);
	const blocked = await waitCard(id, (card) => card.dispatch?.phase === "blocked", "the event after the restart");
	assert.equal(blocked.asking, true);

	// A person stops the agent: nothing watched, no new stream.
	await as(owner, async (ctx) => (await held(ctx)).write.stop({ card: id }, ctx));
	await waitCard(id, (card) => card.problem?.kind === "stopped" && card.job === null, "the stop");
	await delay(500);
	const before = (await rex.calls()).filter((args) => args[0] === "events").length;
	await delay(3_200);
	const after = (await rex.calls()).filter((args) => args[0] === "events").length;
	assert.equal(after, before, "no stream once nothing is watched");
});

it("closes a watched block missing from its session's block list, and lets the card be dispatched again", async () => {
	await rex.answer("blocks.json", '{"blocks":[]}');
	const id = await withCard("Fix login", "Do it");
	await as(owner, async (ctx) => (await held(ctx)).write.start({ card: id }, ctx));
	const failed = await waitCard(
		id,
		(card) => card.dispatch?.phase === "error" && card.problem !== null && card.job === null,
		"the gone block",
	);
	assert.equal(failed.problem?.text, "the pane closed");
	assert.equal(failed.run, "failed");

	// The block is there again: the card dispatches anew (its old watch row is gone).
	await rex.answer("blocks.json", '{"blocks":[{"block_id":"block:new","window_id":"window:new"}]}');
	await as(owner, async (ctx) => (await held(ctx)).write.again({ card: id }, ctx));
	const again = await waitCard(
		id,
		(card) => card.dispatch?.phase === "starting" && card.problem === null,
		"the retry",
	);
	assert.equal(again.run, "busy");
});

it("closes a watched block whose program_status says not found", async () => {
	await rex.answer("fail-status.txt", "block not found");
	const id = await withCard("Fix login", "Do it");
	await as(owner, async (ctx) => (await held(ctx)).write.start({ card: id }, ctx));
	const failed = await waitCard(
		id,
		(card) => card.dispatch?.phase === "error" && card.problem !== null,
		"the gone block",
	);
	assert.equal(failed.problem?.text, "the pane closed");
});

it("keeps a finished block done when it vanished while the listener was away", async () => {
	await rex.answer("blocks.json", '{"blocks":[]}');
	await rex.answer("status.json", '{"records":[{"state":"done","updated_at":"2026-01-01T00:00:00Z"}]}');
	const id = await withCard("Fix login", "Do it");
	await as(owner, async (ctx) => (await held(ctx)).write.start({ card: id }, ctx));
	const done = await waitCard(
		id,
		(card) => card.stage === "review" && card.dispatch?.phase === "done",
		"the finished block",
	);
	assert.equal(done.run, "idle");
	assert.equal(done.problem, null);
});

it("keeps a block that exists with no records, and one Rex could not read at all", async () => {
	const id = await withCard("Fix login", "Do it");
	await as(owner, async (ctx) => (await held(ctx)).write.start({ card: id }, ctx));
	await waitCard(id, (card) => card.dispatch !== null && card.job === null, "the dispatch");
	await delay(600);
	let card = await waitCard(id, () => true, "the card");
	assert.equal(card.dispatch?.phase, "starting", "an empty snapshot is not a closed pane");
	assert.equal(card.problem, null);

	// Rex is down: both the block list and the snapshot fail; the watch keeps what it had.
	await as(owner, async (ctx) => (await held(ctx)).write.stop({ card: id }, ctx));
	await waitCard(id, (one) => one.job === null, "the stop");
	await rex.answer("fail-blocks.txt", "connection refused");
	await rex.answer("fail-status.txt", "connection refused");
	await as(owner, async (ctx) => (await held(ctx)).write.again({ card: id }, ctx));
	await waitCard(id, (one) => one.dispatch !== null && one.job === null, "the dispatch with Rex down");
	await delay(800);
	card = await waitCard(id, () => true, "the card with Rex down");
	assert.equal(card.dispatch?.phase, "starting");
	assert.equal(card.problem, null);
});

it("queues cards over the board's limit and starts the next as room frees up", async () => {
	const ids = await as(owner, async (ctx) => {
		const { write, settings } = await held(ctx);
		await settings.configure(
			{ config: { ...FIRST_CONFIG, templates: [TEMPLATE], defaultTemplate: TEMPLATE.id } },
			ctx,
		);
		await settings.setAtOnce({ atOnce: 1 }, ctx);
		const [a, b] = await write.create(
			{
				cards: [
					{ title: "One", begin: "now" },
					{ title: "Two", begin: "now" },
				],
			},
			ctx,
		);
		return [a!, b!] as const;
	});
	const one = await waitCard(ids[0], (card) => card.dispatch !== null, "the first dispatch");
	const two = await waitCard(ids[1], (card) => card.autoStart, "the queued card");
	assert.equal(two.stage, "backlog");
	assert.equal(one.stage, "working");
	void (await cards());
});

it("composes parent/subtask DAG with Implementer -> Reviewer templates, unblocks at Review, and stacks branches", async () => {
	const implTpl: DispatchTemplate = {
		id: "implementer",
		name: "Implementer",
		agent: "claude",
		summary: "Implements scoped changes with tests.",
		owns: ["Writing code and tests"],
		doesNotOwn: ["Merging branches"],
		skills: [],
		prompt: "Implement the feature cleanly.",
	};
	const revTpl: DispatchTemplate = {
		id: "reviewer",
		name: "Reviewer",
		agent: "pi",
		summary: "Reviews upstream diffs and tests.",
		owns: ["Auditing the upstream branch"],
		doesNotOwn: ["Rewriting the feature"],
		skills: [],
		prompt: "Audit every edge case.",
	};
	const [parentId, implId, revId] = await as(owner, async (ctx) => {
		const { write, settings } = await held(ctx);
		await settings.configure(
			{ config: { ...FIRST_CONFIG, templates: [implTpl, revTpl], defaultTemplate: implTpl.id } },
			ctx,
		);
		const created = await write.create(
			{
				cards: [
					{ title: "Ship rate limiting", description: "Parent plan", begin: "backlog" },
					{
						title: "Build token bucket",
						description: "Add bucket.txt",
						parent: "#1",
						template: "Implementer",
						begin: "now",
					},
					{
						title: "Review token bucket",
						description: "Check bucket.txt",
						parent: "#1",
						blockedBy: ["#2"],
						template: "Reviewer",
						begin: "when-unblocked",
					},
				],
			},
			ctx,
		);
		return [created[0]!, created[1]!, created[2]!] as const;
	});

	// Implementer starts immediately; Reviewer stays queued/blocked; Parent derives to working.
	const impl = await waitCard(implId, (card) => card.dispatch !== null && card.job === null, "implementer dispatch");
	assert.equal(impl.template, "implementer");
	assert.equal(impl.dispatch?.agent, "claude");
	const parentWorking = await waitCard(parentId, (card) => card.stage === "working", "parent derived working");
	assert.equal(parentWorking.dispatch, null, "parent never dispatches itself");
	const revBlocked = await waitCard(revId, (card) => card.stage === "backlog", "reviewer waiting");
	assert.equal(revBlocked.template, "reviewer");
	assert.equal(revBlocked.autoStart, true);

	// Commit work in the Implementer's worktree so the Reviewer can inherit it when stacked!
	await writeFile(join(impl.worktree, "bucket.txt"), "token-bucket-v1\n", "utf8");
	sh('git add bucket.txt && git commit -m "add token bucket"', impl.worktree);

	// Implementer finishes -> moves to Review -> Reviewer automatically unblocks & branches from Implementer!
	await rex.answer("status.json", '{"records":[{"state":"done","updated_at":"2026-01-01T00:00:01Z"}]}');
	await rex.event({
		type: "program.status",
		session_id: impl.dispatch!.sessionId,
		block_id: impl.dispatch!.blockId,
		data: { state: "done", updated_at: "2026-01-01T00:00:01Z" },
	});
	await waitCard(implId, (card) => card.stage === "review", "implementer in review");

	// Reset status snapshot before Reviewer starts so its fresh dispatch stays running.
	await rex.answer("status.json", '{"records":[]}');
	const rev = await waitCard(
		revId,
		(card) => card.stage === "working" && card.dispatch !== null && card.job === null,
		"reviewer auto-unblocked at review",
	);
	assert.equal(rev.dispatch?.agent, "pi", "Reviewer ran with its assigned template CLI");
	assert.equal(rev.dispatch?.template, "reviewer");
	// Verify stacked worktree inherited the unmerged Implementer commit!
	const inherited = await readFile(join(rev.worktree, "bucket.txt"), "utf8");
	assert.equal(inherited, "token-bucket-v1\n");

	// Verify the Reviewer's dispatched prompt included role boundaries, parent plan, and stacked upstream branch!
	const calls = await rex.calls();
	const piCall = calls.find((args) => args.includes("pi"));
	assert.ok(piCall, `expected pi dispatch call: ${JSON.stringify(calls)}`);
	const prompt = piCall.at(-1) ?? "";
	assert.match(prompt, /Reviewer \(executor of task #3\)/);
	assert.match(prompt, /## Part of #1 Ship rate limiting/);
	assert.match(prompt, /in review, branched from `card\/2-build-token-bucket`/);
	assert.match(prompt, /## Verification & reporting/);
});

it("supports custom semantic branch on create and backlog edit, and locks it once started", async () => {
	// Invalid branch names are rejected on create
	await assert.rejects(
		() =>
			as(owner, async (ctx) => {
				const { write } = await held(ctx);
				await write.create({ cards: [{ title: "Bad branch", branch: "feat..invalid", begin: "backlog" }] }, ctx);
			}),
		/errorInvalidBranch|valid git branch/i,
	);

	const cardId = await as(owner, async (ctx) => {
		const { write } = await held(ctx);
		const [id] = await write.create(
			{ cards: [{ title: "Custom branch task", branch: "feat/initial-branch", begin: "backlog" }] },
			ctx,
		);
		return id!;
	});

	const before = await waitCard(cardId, (card) => card.branch === "feat/initial-branch", "initial custom branch");
	assert.equal(before.worktree, "");

	// Editable while in backlog before worktree exists
	await as(owner, async (ctx) => {
		const { write } = await held(ctx);
		await write.change({ card: cardId, change: { branch: "feat/custom-semantic" } }, ctx);
	});
	const edited = await waitCard(cardId, (card) => card.branch === "feat/custom-semantic", "updated custom branch");
	assert.equal(edited.branch, "feat/custom-semantic");

	// Starting creates the worktree using the custom semantic branch
	await as(owner, async (ctx) => {
		const { write } = await held(ctx);
		await write.start({ card: cardId }, ctx);
	});
	const started = await waitCard(
		cardId,
		(card) => card.stage === "working" && card.worktree !== "" && card.job === null,
		"started custom branch worktree",
	);
	assert.equal(started.branch, "feat/custom-semantic");
	assert.equal(sh("git rev-parse --abbrev-ref HEAD", started.worktree), "feat/custom-semantic");

	// Once worktree exists, changing the branch is refused
	await assert.rejects(
		() =>
			as(owner, async (ctx) => {
				const { write } = await held(ctx);
				await write.change({ card: cardId, change: { branch: "feat/too-late" } }, ctx);
			}),
		/errorBranchLocked|cannot be changed/i,
	);
});
