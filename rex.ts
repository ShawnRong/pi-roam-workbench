// The Rex side of a dispatch: the `rex` CLI read and written through `node:child_process` — the sessions Rex has,
// the panes of one and where they work (a session already working in the project folder gets a new tab there),
// opening the agent's tab (a new session when none works there), and following it afterwards: the program status
// snapshot, the event stream, and ending a block or a session.

import { execFile, spawn } from "node:child_process";
import { accessSync, constants } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const exec = promisify(execFile);

/** How long one `rex` call may take, and the most it may print back. */
const TIMEOUT_MS = 30_000;
/** How long the optional pane details (`process`, `title`, `input_mode`) may take: never slows a phase write much. */
const PANE_TIMEOUT_MS = 5_000;
const MAX_BUFFER = 4 * 1024 * 1024;

/** The longest label a pane takes: a task's `#number title`, cut when it is longer. */
const LABEL_MAX = 120;

/** A Rex session as `rex session ls` names it. */
export interface RexSession {
	readonly sessionId: string;
	readonly label: string;
}

/** A pane of a session as `rex block ls` names it. */
export interface RexBlock {
	readonly blockId: string;
	readonly windowId: string;
	/** The block's creator/flavor name (e.g. `com.superlogical.terminal`, `workbench.bridge`). */
	readonly creatorName?: string;
}

/** What opening an agent's pane answers. */
export interface RexOpened {
	readonly blockId: string;
	readonly windowId: string;
}

/** A new session with a pane running the agent. */
export interface RexNewInput {
	readonly label: string;
	readonly folder: string;
	readonly argv: readonly string[];
}

/** A pane in an existing session: split below the anchor when there is one, else a new window. */
export interface RexPaneInput extends RexNewInput {
	readonly sessionId: string;
	readonly anchorBlockId?: string;
}

/** One program status record as Rex stores it (OSC 7501; docs/rex-dispatch.md §1). */
export interface RexStatusRecord {
	readonly id?: string;
	readonly state: string;
	readonly kind?: string;
	readonly msg?: string;
	readonly title?: string;
	readonly app?: string;
	readonly effective_app?: string;
	readonly ownerPid?: number;
	readonly updated_at?: string;
}

/** The pane's own details, read for a person when a dispatch blocks or stalls; any field may be missing. */
export interface RexPaneInfo {
	readonly foreground?: string;
	readonly title?: string;
	readonly inputMode?: string;
}

/** Program status snapshots: records (possibly none), a block or session that is gone, or another failure. */
export type RexStatusSnapshot =
	| { readonly kind: "ok"; readonly records: readonly RexStatusRecord[] }
	| { readonly kind: "not_found" }
	| { readonly kind: "error"; readonly error: RexError };

/** A session's block list: listed, or not readable (missing session, Rex unavailable, unrecognized shape). */
export type RexBlockList =
	| { readonly kind: "ok"; readonly blocks: readonly RexBlock[] }
	| { readonly kind: "error"; readonly error: RexError };

/** What a running `rex events --all --json` tells: each event as parsed JSON, and its end when it stops by itself. */
export interface RexEventsHandlers {
	readonly onEvent: (event: unknown) => void;
	/** The stream ended (the process exited or never started): a fixed text, never after `stop`. */
	readonly onEnd?: (why: string) => void;
}

/** A running event stream: `stop` ends it, and nothing is told after. */
export interface RexEvents {
	stop(): void;
}

/** What the workbench asks of Rex; the tests answer it with a faux `rex` on `PATH` (or a stand-in). */
export interface RexRunner {
	listSessions(): Promise<RexSession[]>;
	listBlocks(sessionId: string): Promise<RexBlock[]>;
	/** Like `listBlocks`, telling a failure apart from a session with no blocks. */
	listWatchedBlocks(sessionId: string): Promise<RexBlockList>;
	/** The folder a terminal pane works in; none when Rex does not say. */
	blockFolder(sessionId: string, blockId: string): Promise<string | undefined>;
	createSession(input: RexNewInput): Promise<RexOpened & { readonly sessionId: string }>;
	openPane(input: RexPaneInput): Promise<RexOpened>;
	/** A block's program status records now (`program_status`), distinguishing a gone block from an empty snapshot. */
	programStatus(sessionId: string, blockId: string): Promise<RexStatusSnapshot>;
	/** Optional pane details (`process`, `title`, `input_mode`); a failed read is left out, never thrown. */
	paneInfo(sessionId: string, blockId: string): Promise<RexPaneInfo>;
	/** Follows every event of the server (`rex events --all --json`); the stream runs until `stop`. */
	events(handlers: RexEventsHandlers): RexEvents;
	/** Reads a terminal pane's active screen (Rex 1.1 `format` active viewport, falling back to `rex capture --trim`). */
	captureBlock(sessionId: string, blockId: string): Promise<string>;
	/** Sends text and/or a key atomically via Rex 1.1 `com.superlogical.terminal.input` (bracketed paste), falling back to `send`/`send-key` on Rex 1.0. */
	sendInput(
		sessionId: string,
		blockId: string,
		input: { readonly paste?: string; readonly key?: string },
	): Promise<void>;
	/** Types exact text into a terminal pane (`rex send`). */
	sendText(sessionId: string, blockId: string, text: string): Promise<void>;
	/** Presses a key in a terminal pane (`rex send-key`). */
	sendKey(sessionId: string, blockId: string, key: string): Promise<void>;
	/** Focuses a block and selects its tab in the connected Rex app (Rex 1.1 + Remote Control). */
	focusPane(sessionId: string, blockId: string, windowId?: string): Promise<void>;
	/** Calls a custom method on a Rex 1.1 Lua block (`rex block call -s <session> -b <block> <method> <json>`). */
	callBlock(sessionId: string, blockId: string, method: string, args?: Record<string, unknown>): Promise<unknown>;
	/** Closes a block, ending its program (`rex block close`). */
	closeBlock(sessionId: string, blockId: string): Promise<void>;
	/** Destroys a session and everything in it (`rex session kill`). */
	killSession(sessionId: string): Promise<void>;
}

/** A `rex` call that failed: Rex is not installed, not running, or refused. */
export class RexError extends Error {
	override name = "RexError";
}

export interface RexCliOptions {
	readonly command?: string;
	readonly timeoutMs?: number;
	readonly env?: NodeJS.ProcessEnv;
}

/** The Rex CLI, as Rex 1.0.1 measured for the workbench (docs/rex-dispatch.md §1). */
export class RexCli implements RexRunner {
	/** The command named outright; left out, `rex` is looked up where Rex puts it. */
	readonly #command: string | undefined;
	readonly #timeoutMs: number;
	readonly #env: NodeJS.ProcessEnv | undefined;

	constructor(options: RexCliOptions = {}) {
		this.#command = options.command;
		this.#timeoutMs = options.timeoutMs ?? TIMEOUT_MS;
		this.#env = options.env;
	}

	/** Where `rex` is for this call: the named command, or Rex's own place (looked up each time: a test moves PATH). */
	#rex(): string {
		return this.#command ?? resolveRex({ env: this.#env ?? process.env });
	}

	async listSessions(): Promise<RexSession[]> {
		const payload = parseJson(await this.#cli(["session", "ls", "--json"]), "session ls");
		const sessions = record(payload)?.sessions;
		if (!Array.isArray(sessions)) return [];
		const result: RexSession[] = [];
		for (const item of sessions) {
			const one = record(item);
			const id = one === undefined ? undefined : stringField(one, "session_id");
			if (id === undefined || id === "") continue;
			result.push({ sessionId: id, label: stringField(one ?? {}, "label") ?? "" });
		}
		return result;
	}

	async listBlocks(sessionId: string): Promise<RexBlock[]> {
		const payload = parseJson(await this.#cli(["block", "ls", "-s", sessionId, "--json"]), "block ls");
		return blocksOf(payload) ?? [];
	}

	async listWatchedBlocks(sessionId: string): Promise<RexBlockList> {
		try {
			const payload = parseJson(await this.#cli(["block", "ls", "-s", sessionId, "--json"]), "block ls");
			const blocks = blocksOf(payload);
			if (blocks === undefined) return { kind: "error", error: new RexError("rex block ls printed no block list") };
			return { kind: "ok", blocks };
		} catch (error) {
			if (error instanceof RexError) return { kind: "error", error };
			return { kind: "error", error: new RexError(`rex block ls failed: ${describe(error)}`, { cause: error }) };
		}
	}

	async blockFolder(sessionId: string, blockId: string): Promise<string | undefined> {
		try {
			const stdout = await this.#cli(["block", "call", "-s", sessionId, "-b", blockId, "process"]);
			const found = folderFromProcess(stdout);
			if (found !== undefined) return found;
		} catch {
			// Not a terminal pane, or `process` is unavailable: fall through to `pwd`.
		}
		try {
			const stdout = await this.#cli(["block", "call", "-s", sessionId, "-b", blockId, "pwd"]);
			return folderFromOutput(stdout);
		} catch {
			// Not a terminal pane, or the pane is gone: it just works nowhere we can read.
			return undefined;
		}
	}

	async createSession(input: RexNewInput): Promise<RexOpened & { readonly sessionId: string }> {
		const stdout = await this.#cli([
			"new",
			labelOf(input.label),
			"--cwd",
			input.folder,
			"--json",
			"--",
			...input.argv,
		]);
		const payload = parseJson(stdout, "new");
		const value = record(payload);
		const sessionId = value === undefined ? undefined : stringField(value, "session_id");
		if (sessionId === undefined || sessionId === "") throw new RexError("rex new printed no session_id");
		const firstWindow = arrayOf(record(value)?.initial_windows)[0];
		const window = record(firstWindow);
		let blockId = window === undefined ? undefined : firstString(window.block_ids);
		const windowId = window === undefined ? "" : (stringField(window, "window_id") ?? "");
		if (blockId === undefined) blockId = firstString(value?.block_ids);
		if (blockId === undefined) blockId = (await this.listBlocks(sessionId))[0]?.blockId;
		if (blockId === undefined) throw new RexError("rex new printed no block_id");
		return { sessionId, blockId, windowId };
	}

	async openPane(input: RexPaneInput): Promise<RexOpened> {
		const args =
			input.anchorBlockId === undefined
				? [
						"run",
						"-s",
						input.sessionId,
						"--cwd",
						input.folder,
						"--label",
						labelOf(input.label),
						"--focus=false",
						"--json",
						"--",
						...input.argv,
					]
				: [
						"split",
						"-s",
						input.sessionId,
						"-b",
						input.anchorBlockId,
						"--split=below",
						"--cwd",
						input.folder,
						"--label",
						labelOf(input.label),
						"--focus=false",
						"--json",
						"--",
						...input.argv,
					];
		const payload = record(parseJson(await this.#cli(args), input.anchorBlockId === undefined ? "run" : "split"));
		const blockId = payload === undefined ? undefined : firstString(payload.block_ids);
		if (blockId === undefined) throw new RexError("rex printed no block_id");
		return { blockId, windowId: payload === undefined ? "" : (stringField(payload, "window_id") ?? "") };
	}

	async programStatus(sessionId: string, blockId: string): Promise<RexStatusSnapshot> {
		try {
			const stdout = await this.#cli(["block", "call", "-s", sessionId, "-b", blockId, "program_status"]);
			const payload = record(parseJson(stdout, "block call program_status"));
			const records = payload === undefined ? undefined : payload.records;
			if (!Array.isArray(records)) return { kind: "ok", records: [] };
			const result: RexStatusRecord[] = [];
			for (const item of records) {
				const one = record(item);
				const state = one === undefined ? undefined : stringField(one, "state");
				if (one === undefined || state === undefined || state === "") continue;
				const id = stringField(one, "id");
				const kind = stringField(one, "kind");
				const msg = stringField(one, "msg") ?? stringField(one, "message");
				const title = stringField(one, "title");
				const app = stringField(one, "app");
				const effectiveApp = stringField(one, "effective_app");
				const owner = record(one.owner);
				const ownerPid = typeof owner?.pid === "number" && owner.pid > 0 ? owner.pid : undefined;
				const updatedAt = stringField(one, "updated_at");
				result.push({
					...(id === undefined ? {} : { id }),
					state,
					...(kind === undefined ? {} : { kind }),
					...(msg === undefined ? {} : { msg }),
					...(title === undefined ? {} : { title }),
					...(app === undefined ? {} : { app }),
					...(effectiveApp === undefined ? {} : { effective_app: effectiveApp }),
					...(ownerPid === undefined ? {} : { ownerPid }),
					...(updatedAt === undefined ? {} : { updated_at: updatedAt }),
				});
			}
			return { kind: "ok", records: result };
		} catch (error) {
			if (error instanceof RexError) {
				if (/not found/i.test(error.message)) return { kind: "not_found" };
				return { kind: "error", error };
			}
			return {
				kind: "error",
				error: new RexError(`rex block call program_status failed: ${describe(error)}`, { cause: error }),
			};
		}
	}

	async paneInfo(sessionId: string, blockId: string): Promise<RexPaneInfo> {
		const timeoutMs = Math.min(this.#timeoutMs, PANE_TIMEOUT_MS);
		const read = async (what: string): Promise<string | undefined> => {
			try {
				return await this.#cli(["block", "call", "-s", sessionId, "-b", blockId, what], timeoutMs);
			} catch {
				return undefined;
			}
		};
		const [processOut, titleOut, inputOut] = await Promise.all([read("process"), read("title"), read("input_mode")]);
		const foreground = processOut === undefined ? undefined : foregroundOf(processOut);
		const title = titleOut === undefined ? undefined : titleOf(titleOut);
		const inputMode = inputOut === undefined ? undefined : inputModeOf(inputOut);
		return {
			...(foreground === undefined ? {} : { foreground }),
			...(title === undefined ? {} : { title }),
			...(inputMode === undefined ? {} : { inputMode }),
		};
	}

	events(handlers: RexEventsHandlers): RexEvents {
		const child = spawn(this.#rex(), ["events", "--all", "--json"], {
			stdio: ["ignore", "pipe", "ignore"],
			windowsHide: true,
			...(this.#env === undefined ? {} : { env: this.#env }),
		});
		let stopped = false;
		let ended = false;
		const end = (why: string) => {
			if (stopped || ended) return;
			ended = true;
			handlers.onEnd?.(why);
		};
		let buffer = "";
		const eat = (chunk: Buffer) => {
			buffer += chunk.toString("utf8");
			let at = buffer.indexOf("\n");
			while (at >= 0) {
				const line = buffer.slice(0, at).trim();
				buffer = buffer.slice(at + 1);
				if (line !== "") {
					try {
						handlers.onEvent(JSON.parse(line));
					} catch {
						// A line that is not JSON: nothing of an event.
					}
				}
				at = buffer.indexOf("\n");
			}
		};
		child.stdout?.on("data", eat);
		child.on("error", (error) => end(`rex could not start: ${describe(error)}`));
		child.on("exit", (code, signal) => end(`rex events ended (${signal ?? `exit ${code ?? 0}`})`));
		return {
			stop: () => {
				if (stopped) return;
				stopped = true;
				child.kill();
			},
		};
	}

	async captureBlock(sessionId: string, blockId: string): Promise<string> {
		// Rex 1.1 Public Preview: `format` with `area.from.tag = "active"` captures only the visible viewport without
		// stale scrollback menus. Fall back to `rex capture --trim` on Rex 1.0 or when unavailable.
		try {
			const argsJson = JSON.stringify({ trim: true, area: { from: { tag: "active", x: 0, y: 0 } } });
			const stdout = await this.#cli(["block", "call", "-s", sessionId, "-b", blockId, "format", argsJson]);
			const payload = record(parseMaybeJson(stdout));
			const content = payload === undefined ? undefined : stringField(payload, "content");
			if (content !== undefined) return content;
		} catch {
			// Fall back to `rex capture --trim`.
		}
		return await this.#cli(["capture", "-s", sessionId, "-b", blockId, "--trim"]);
	}

	async sendInput(
		sessionId: string,
		blockId: string,
		input: { readonly paste?: string; readonly key?: string },
	): Promise<void> {
		const parts: Record<string, string>[] = [];
		if (input.paste !== undefined && input.paste !== "") parts.push({ paste: input.paste });
		if (input.key !== undefined && input.key !== "") parts.push({ key: input.key });
		if (parts.length === 0) return;
		try {
			await this.#cli(["block", "call", "-s", sessionId, "-b", blockId, "input", JSON.stringify({ parts })]);
			return;
		} catch (error) {
			// Only fall back to Rex 1.0 `send`/`send-key` when `input` does not exist; on any other error the text may
			// already have arrived, and resending would deliver it twice.
			const text = error instanceof Error ? error.message : String(error);
			if (!/method_not_found|unknown method|not found|invalid/i.test(text)) throw error;
		}
		if (input.paste !== undefined && input.paste !== "") await this.sendText(sessionId, blockId, input.paste);
		if (input.key !== undefined && input.key !== "") await this.sendKey(sessionId, blockId, input.key);
	}

	async sendText(sessionId: string, blockId: string, text: string): Promise<void> {
		await this.#cli(["send", "-s", sessionId, "-b", blockId, "--", text]);
	}

	async sendKey(sessionId: string, blockId: string, key: string): Promise<void> {
		await this.#cli(["send-key", "-s", sessionId, "-b", blockId, key]);
	}

	async focusPane(sessionId: string, blockId: string, windowId = ""): Promise<void> {
		// Focuses the block and asks the connected Rex app client to switch to its tab (requires Remote Control).
		const lua = [
			`local sid = ${JSON.stringify(sessionId)}`,
			`local bid = ${JSON.stringify(blockId)}`,
			`local wid = ${JSON.stringify(windowId)}`,
			`rex.call("session.attach", { session_id = sid })`,
			`local ok, err = rex.call("session.focus_block", { session_id = sid, block_id = bid })`,
			`if not ok then error(tostring(err or "focus_block failed"), 0) end`,
			`local clients = (rex.call("client.list", {}) or {}).clients or {}`,
			`for _, c in ipairs(clients) do`,
			`  if c.info and c.info.kind == "app" then`,
			`    local args = { session_id = sid }`,
			`    if wid ~= "" then args.window_id = wid end`,
			`    rex.call("client.perform", { client_id = c.client_id, action = "session.select", args = args })`,
			`  end`,
			`end`,
		].join("\n");
		await this.#cli(["do", "-e", lua]);
	}

	async callBlock(
		sessionId: string,
		blockId: string,
		method: string,
		args: Record<string, unknown> = {},
	): Promise<unknown> {
		const stdout = await this.#cli(["block", "call", "-s", sessionId, "-b", blockId, method, JSON.stringify(args)]);
		return parseMaybeJson(stdout);
	}

	async closeBlock(sessionId: string, blockId: string): Promise<void> {
		await this.#cli(["block", "close", "-s", sessionId, blockId]);
	}

	async killSession(sessionId: string): Promise<void> {
		await this.#cli(["session", "kill", sessionId]);
	}

	async #cli(args: readonly string[], timeoutMs = this.#timeoutMs): Promise<string> {
		try {
			const result = await exec(this.#rex(), [...args], {
				timeout: timeoutMs,
				maxBuffer: MAX_BUFFER,
				encoding: "utf8",
				...(this.#env === undefined ? {} : { env: this.#env }),
			});
			return result.stdout;
		} catch (error) {
			throw new RexError(`rex ${args.slice(0, 2).join(" ")} failed: ${describe(error)}`, { cause: error });
		}
	}
}

/**
 * Where the `rex` CLI is, as the docs' PATH section tells it (rex/docs/automate/cli#path): the server's own directory
 * is `REX_BIN_DIR` in a terminal Rex opens, and a terminal's startup files can push it off `PATH`; the Pi server is
 * no Rex terminal, so neither is set for it and the app's copy is the fallback. The `rex` a call answers when none
 * is found lets the spawn fail with Rex's own words.
 */
export function resolveRex(
	options: { readonly env?: NodeJS.ProcessEnv; readonly exists?: (path: string) => boolean } = {},
): string {
	const env = options.env ?? process.env;
	const exists = options.exists ?? isExecutable;
	const dir = (env.REX_BIN_DIR ?? "").trim();
	if (dir !== "") {
		const candidate = join(dir, "rex");
		if (exists(candidate)) return candidate;
	}
	for (const folder of (env.PATH ?? "").split(delimiter)) {
		if (folder === "") continue;
		const candidate = join(folder, "rex");
		if (exists(candidate)) return candidate;
	}
	for (const candidate of appRexPaths(env)) if (exists(candidate)) return candidate;
	return "rex";
}

/** The copies of `rex` the Rex app installs: Rex 1.1 Public Preview's Current server first, then the app bundle. */
function appRexPaths(env: NodeJS.ProcessEnv): string[] {
	const home = env.HOME ?? homedir();
	const helper = "Contents/Helpers/Rex Server.rex/Contents/MacOS/rex";
	return [
		join(
			home,
			"Library",
			"Application Support",
			"com.superlogical.rex",
			"RexServer",
			"Versions",
			"Current",
			"Rex Server.app",
			"Contents",
			"MacOS",
			"rex",
		),
		join("/Applications", "Rex.app", helper),
		join(home, "Applications", "Rex.app", helper),
	];
}

/** Whether `path` is a file this user may run. */
function isExecutable(path: string): boolean {
	try {
		accessSync(path, constants.X_OK);
		return true;
	} catch {
		return false;
	}
}

/** A pane label from a task's words: one line, cut to what Rex takes. */
export function labelOf(label: string): string {
	const line = label.replace(/\s+/g, " ").trim();
	return line.length <= LABEL_MAX ? line : line.slice(0, LABEL_MAX).trimEnd();
}

/** A folder as paths compare: no trailing slash (the root keeps its own). */
export function sameFolder(a: string, b: string): boolean {
	return normalizeFolder(a) === normalizeFolder(b);
}

function normalizeFolder(path: string): string {
	const trimmed = path.trim();
	if (trimmed.length > 1 && trimmed.endsWith("/")) return trimmed.replace(/\/+$/, "") || "/";
	return trimmed;
}

/** The foreground program's name or command in `block call … process`, when Rex names one. */
function foregroundOf(stdout: string): string | undefined {
	const one = record(parseMaybeJson(stdout));
	if (one === undefined) return undefined;
	const foreground = one.foreground;
	if (typeof foreground === "string") return clipped(foreground, 200);
	const fields = record(foreground);
	if (fields === undefined) return undefined;
	for (const key of ["name", "comm", "command", "exe", "path"]) {
		const found = clipped(stringField(fields, key), 200);
		if (found !== undefined) return found;
	}
	const argv = fields.argv;
	if (Array.isArray(argv) && typeof argv[0] === "string") return clipped(argv[0], 200);
	return undefined;
}

/** The pane's title in `block call … title`: an object with `title`, or plain text. */
function titleOf(stdout: string): string | undefined {
	const value = parseMaybeJson(stdout);
	if (typeof value === "string") return clipped(value, 200);
	const one = record(value);
	return one === undefined ? undefined : clipped(stringField(one, "title"), 200);
}

/** The pane's input modes as people read them: `echo=on canonical=off signals=on`. */
function inputModeOf(stdout: string): string | undefined {
	const one = record(parseMaybeJson(stdout));
	if (one === undefined) return undefined;
	const parts: string[] = [];
	for (const key of ["echo", "canonical", "signals"] as const) {
		const found = one[key];
		if (typeof found === "boolean") parts.push(`${key}=${found ? "on" : "off"}`);
	}
	if (parts.length > 0) return clipped(parts.join(" "), 80);
	return clipped(stringField(one, "mode") ?? stringField(one, "input_mode"), 80);
}

function parseMaybeJson(stdout: string): unknown {
	try {
		return JSON.parse(stdout.trim()) as unknown;
	} catch {
		return undefined;
	}
}

function clipped(text: string | undefined, max: number): string | undefined {
	const single = (text ?? "").replace(/\s+/g, " ").trim();
	if (single === "") return undefined;
	return single.length <= max ? single : single.slice(0, max);
}

/** The working directory in what `block call … process` printed: foreground, then nearest ancestor, then child. */
function folderFromProcess(stdout: string): string | undefined {
	const text = stdout.trim();
	if (text === "") return undefined;
	let value: unknown;
	try {
		value = JSON.parse(text) as unknown;
	} catch {
		return undefined;
	}
	const one = record(value);
	if (one === undefined) return undefined;
	for (const proc of [one.foreground, ...arrayOf(one.ancestors), one.child]) {
		const fields = record(proc);
		const cwd = fields === undefined ? undefined : stringField(fields, "cwd");
		const path = cwd === undefined ? undefined : pathText(cwd);
		if (path !== undefined) return normalizeFolder(path);
	}
	return undefined;
}

/** The working directory in what `block call … pwd` printed: plain text, a JSON string, or an object. */
function folderFromOutput(stdout: string): string | undefined {
	const text = stdout.trim();
	if (text === "") return undefined;
	let value: unknown = text;
	try {
		value = JSON.parse(text) as unknown;
	} catch {
		// Plain text: the path itself.
	}
	const path = pathIn(value);
	return path === undefined ? undefined : normalizeFolder(path);
}

function pathIn(value: unknown): string | undefined {
	if (typeof value === "string") return pathText(value);
	const one = record(value);
	if (one === undefined) {
		if (Array.isArray(value)) {
			for (const item of value) {
				const found = pathIn(item);
				if (found !== undefined) return found;
			}
		}
		return undefined;
	}
	for (const key of ["pwd", "path", "cwd", "directory"]) {
		const found = one[key];
		if (typeof found === "string" && found.trim() !== "") return pathText(found);
	}
	for (const found of Object.values(one)) {
		const path = pathIn(found);
		if (path !== undefined) return path;
	}
	return undefined;
}

/** A path as it reads: a `file://` URL decoded, anything else as it is. */
function pathText(text: string): string | undefined {
	const trimmed = text.trim();
	if (trimmed === "") return undefined;
	if (trimmed.startsWith("file://")) {
		try {
			return fileURLToPath(trimmed);
		} catch {
			return undefined;
		}
	}
	return trimmed;
}

function parseJson(stdout: string, command: string): unknown {
	const text = stdout.trim();
	try {
		return JSON.parse(text) as unknown;
	} catch (cause) {
		throw new RexError(`rex ${command} printed invalid JSON: ${brief(text)}`, { cause });
	}
}

/** The blocks in `rex block ls --json`: a bare array, or an object with a `blocks` array; none for an unknown shape. */
function blocksOf(payload: unknown): RexBlock[] | undefined {
	const blocks = Array.isArray(payload) ? payload : record(payload)?.blocks;
	if (!Array.isArray(blocks)) return undefined;
	const result: RexBlock[] = [];
	for (const item of blocks) {
		const one = record(item);
		const id = one === undefined ? undefined : stringField(one, "block_id");
		if (id === undefined || id === "") continue;
		const creatorName = stringField(one ?? {}, "creator_name");
		result.push({
			blockId: id,
			windowId: stringField(one ?? {}, "window_id") ?? "",
			...(creatorName === undefined ? {} : { creatorName }),
		});
	}
	return result;
}

function record(value: unknown): Record<string, unknown> | undefined {
	if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
	return value as Record<string, unknown>;
}

function arrayOf(value: unknown): readonly unknown[] {
	return Array.isArray(value) ? value : [];
}

function stringField(value: Record<string, unknown>, key: string): string | undefined {
	const found = value[key];
	return typeof found === "string" ? found : undefined;
}

function firstString(value: unknown): string | undefined {
	if (!Array.isArray(value)) return undefined;
	const first = value[0];
	return typeof first === "string" && first !== "" ? first : undefined;
}

function describe(error: unknown): string {
	if (typeof error !== "object" || error === null) return String(error);
	const fields = error as { message?: unknown; code?: unknown; stderr?: unknown; killed?: unknown };
	const message = typeof fields.message === "string" ? fields.message : String(error);
	const stderr = typeof fields.stderr === "string" ? fields.stderr.trim() : "";
	if (fields.killed === true) return `${message} (timed out)`;
	return stderr === "" ? brief(message) : brief(stderr);
}

function brief(text: string): string {
	const single = text.replace(/\s+/g, " ").trim();
	return single.length <= 300 ? single : `${single.slice(0, 297)}…`;
}
