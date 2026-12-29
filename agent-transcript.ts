// Reads an external coding agent CLI's own local session transcript (Claude Code, Pi) to recover a review summary
// (recap or last assistant message) and detect when an agent ended its turn on a natural-language question instead of
// finishing. Inspired by `asilachev/rex-wip` (`collect.sh`, `pi.sh`, `asks.lua`, `message.lua`).
//
// Nothing is guessed: if a session cannot be matched unambiguously by PID or cwd + timestamp, returns `undefined`.

import { open, readdir, readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

/** How many bytes from the tail of a transcript file we read when looking for recaps and final replies. */
const TAIL_BYTES = 2 * 1024 * 1024;
const SUMMARY_MAX = 4_000;
const QUESTION_MAX = 600;

export interface AgentTranscript {
	/** Short summary of what was done (Claude Code's `away_summary` recap, or the last assistant text). */
	readonly summary?: string;
	/** The assistant's final text message. */
	readonly lastMessage?: string;
	/** Non-empty when the agent ended on a question or explicit request for a person's decision. */
	readonly question?: string;
}

export interface TranscriptQuery {
	readonly agent?: string;
	readonly pid?: number;
	readonly cwd?: string;
	readonly updatedAt?: string;
	/** Overrides for tests (`CLAUDE_CONFIG_DIR` / `PI_CODING_AGENT_DIR` defaults). */
	readonly claudeDir?: string;
	readonly piDir?: string;
}

/**
 * Best-effort read of the agent's local transcript to extract its recap/summary and any implicit question it ended on.
 * Never throws; returns `undefined` when the agent has no readable local session or cannot be matched with certainty.
 */
export async function readAgentTranscript(query: TranscriptQuery): Promise<AgentTranscript | undefined> {
	const app = (query.agent ?? "").toLowerCase();
	try {
		if (app === "claude" || app === "claude-code") {
			return await readClaudeTranscript(query);
		}
		if (app === "pi") {
			return await readPiTranscript(query);
		}
		return undefined;
	} catch {
		return undefined;
	}
}

async function readClaudeTranscript(query: TranscriptQuery): Promise<AgentTranscript | undefined> {
	if (query.pid === undefined || query.pid <= 0) return undefined;
	const root = query.claudeDir ?? process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude");
	const metaPath = join(root, "sessions", `${query.pid}.json`);
	let meta: Record<string, unknown>;
	try {
		meta = JSON.parse(await readFile(metaPath, "utf8")) as Record<string, unknown>;
	} catch {
		return undefined;
	}
	const sessionId = typeof meta.sessionId === "string" ? meta.sessionId : "";
	if (!/^[0-9A-Za-z-]+$/.test(sessionId)) return undefined;
	const projectsDir = join(root, "projects");
	let dirs: string[];
	try {
		dirs = await readdir(projectsDir);
	} catch {
		return undefined;
	}
	let transcriptPath: string | undefined;
	for (const dir of dirs) {
		const candidate = join(projectsDir, dir, `${sessionId}.jsonl`);
		try {
			await stat(candidate);
			transcriptPath = candidate;
			break;
		} catch {
			// Try next project folder.
		}
	}
	if (transcriptPath === undefined) return undefined;
	const tail = await readTail(transcriptPath, TAIL_BYTES);
	const lines = tail.split("\n");
	let recapText = "";
	let lastAssistant = "";
	for (const raw of lines) {
		if (raw === "" || (!raw.includes('"away_summary"') && !raw.includes('"assistant"'))) continue;
		let parsed: Record<string, unknown>;
		try {
			parsed = JSON.parse(raw) as Record<string, unknown>;
		} catch {
			continue;
		}
		if (parsed.subtype === "away_summary" && typeof parsed.content === "string") {
			recapText = parsed.content.trim();
		} else if (parsed.type === "assistant") {
			const text = extractMessageText(parsed.message);
			if (text !== "") lastAssistant = text;
		}
	}
	if (recapText === "" && lastAssistant === "") return undefined;
	const recap = recapText === "" ? undefined : parseRecap(recapText);
	const question = detectImplicitQuestion(lastAssistant) ?? recap?.ask;
	const summary = clip(recap?.what || lastAssistant, SUMMARY_MAX);
	return {
		...(summary === "" ? {} : { summary }),
		...(lastAssistant === "" ? {} : { lastMessage: clip(lastAssistant, SUMMARY_MAX) }),
		...(question === undefined ? {} : { question: clip(question, QUESTION_MAX) }),
	};
}

async function readPiTranscript(query: TranscriptQuery): Promise<AgentTranscript | undefined> {
	const cwd = (query.cwd ?? "").trim();
	if (cwd === "") return undefined;
	const root = query.piDir ?? process.env.PI_CODING_AGENT_DIR ?? join(homedir(), ".pi", "agent");
	const sessionsDir = join(root, "sessions");
	let folders: string[];
	try {
		folders = await readdir(sessionsDir);
	} catch {
		return undefined;
	}
	const candidates: { path: string; mtimeMs: number }[] = [];
	for (const sub of folders) {
		const subPath = join(sessionsDir, sub);
		let entries: string[];
		try {
			entries = await readdir(subPath);
		} catch {
			continue;
		}
		for (const file of entries) {
			if (!file.endsWith(".jsonl")) continue;
			const full = join(subPath, file);
			try {
				const info = await stat(full);
				candidates.push({ path: full, mtimeMs: info.mtimeMs });
			} catch {
				// Ignore vanished file.
			}
		}
	}
	candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
	const targetAt = query.updatedAt === undefined ? Number.NaN : Date.parse(query.updatedAt);
	const matches: string[] = [];
	for (const candidate of candidates.slice(0, 20)) {
		const firstLine = await readFirstLine(candidate.path);
		if (firstLine === undefined) continue;
		try {
			const header = JSON.parse(firstLine) as Record<string, unknown>;
			if (header.type !== "session" || header.cwd !== cwd) continue;
		} catch {
			continue;
		}
		if (!Number.isNaN(targetAt)) {
			// When we have a status timestamp, verify the session wrote within ±2s of it (same rule as `rex-wip/wip/pi.sh`).
			const near = Math.abs(candidate.mtimeMs - targetAt) <= 5_000;
			if (!near) continue;
		}
		matches.push(candidate.path);
	}
	// Never guess when multiple sessions match simultaneously.
	if (matches.length !== 1) return undefined;
	const tail = await readTail(matches[0]!, TAIL_BYTES);
	let lastAssistant = "";
	for (const raw of tail.split("\n")) {
		if (!raw.includes('"assistant"')) continue;
		try {
			const parsed = JSON.parse(raw) as Record<string, unknown>;
			if (parsed.type !== "message") continue;
			const msg = parsed.message as Record<string, unknown> | undefined;
			if (msg?.role !== "assistant") continue;
			const text = extractMessageText(msg);
			if (text !== "") lastAssistant = text;
		} catch {
			// Ignore malformed line.
		}
	}
	if (lastAssistant === "") return undefined;
	const question = detectImplicitQuestion(lastAssistant);
	return {
		summary: clip(lastAssistant, SUMMARY_MAX),
		lastMessage: clip(lastAssistant, SUMMARY_MAX),
		...(question === undefined ? {} : { question: clip(question, QUESTION_MAX) }),
	};
}

/** Extracts text parts from an Anthropic/Pi `message.content` array or string. */
function extractMessageText(message: unknown): string {
	if (typeof message !== "object" || message === null) return "";
	const content = (message as { content?: unknown }).content;
	if (typeof content === "string") return content.trim();
	if (!Array.isArray(content)) return "";
	const parts: string[] = [];
	for (const part of content) {
		if (
			typeof part === "object" &&
			part !== null &&
			(part as { type?: unknown }).type === "text" &&
			typeof (part as { text?: unknown }).text === "string"
		) {
			parts.push((part as { text: string }).text);
		}
	}
	return parts.join("\n").trim();
}

/** Splits a Claude Code `away_summary` recap into its summary body and an optional user-facing next step. */
export function parseRecap(content: string): { readonly what: string; readonly ask?: string } {
	const trimmed = content.trim();
	const nextMatch = /(?:^|\n)\s*Next:\s*(.+)$/i.exec(trimmed);
	const what = nextMatch === null ? trimmed : trimmed.slice(0, nextMatch.index).trim();
	const nextStep = nextMatch?.[1]?.trim();
	if (nextStep !== undefined && isYourStep(nextStep)) {
		return { what, ask: nextStep };
	}
	const implicit = detectImplicitQuestion(what);
	return implicit === undefined ? { what } : { what, ask: implicit };
}

function isYourStep(step: string): boolean {
	const lower = plainText(step).toLowerCase();
	if (lower === "") return false;
	if (
		/^(?:i |i'|wait|nothing|none|the agent|claude )/.test(lower) ||
		(/^it /.test(lower) && !/^it needs/.test(lower))
	) {
		return false;
	}
	return true;
}

const WHAT_WORD = /^(?:when|once|which|what|whether|how|where|who)\b/;

/**
 * Tells whether an agent's final message ends on a question or request that requires a person's answer
 * (e.g. `"Which option do you prefer?"`, `"Tell me which one you want."`, `"Waiting for your approval."`,
 * or a `! command` snippet). Rules ported from `asilachev/rex-wip` (`wip/asks.lua` + `wip/message.lua`).
 */
export function detectImplicitQuestion(message: string): string | undefined {
	const raw = message.trim();
	if (raw === "") return undefined;
	const lines: string[] = [];
	const commands: string[] = [];
	let inCode = false;
	for (const line of raw.split("\n")) {
		if (/^\s*```/.test(line)) {
			inCode = !inCode;
			continue;
		}
		if (inCode) {
			const cmd = /^\s*(! .+)/.exec(line);
			if (cmd?.[1] !== undefined) commands.push(cmd[1].trim());
			continue;
		}
		const cleaned = line.trim();
		if (cleaned !== "" && !/^---+$/.test(cleaned)) lines.push(cleaned);
	}
	// Check the last 4 prose lines: a real question mark beats a soft request.
	const tail = lines.slice(-4);
	let found: string | undefined;
	let hasMark = false;
	for (const line of tail) {
		for (const sentence of splitSentences(line)) {
			const plain = plainText(sentence);
			if (plain === "") continue;
			const mark = /\?["')]*$/.test(plain);
			if (mark || (!hasMark && sentenceAsks(plain))) {
				found = plain.replace(/^[•\-*\d.)\s]+/, "").trim();
				hasMark = mark;
			}
		}
	}
	if (found !== undefined && found !== "") return found;
	const lastCmd = commands.at(-1);
	if (lastCmd !== undefined) return `Run \`${lastCmd}\``;
	return undefined;
}

function sentenceAsks(plain: string): boolean {
	const s = plain
		.toLowerCase()
		.replaceAll("’", "'")
		.replace(/^[\s•\-*]+/, "");
	if (/\?["')]*$/.test(s)) return true;
	if (wantsWord(s)) return true;
	if (/^if you agree|^if you're happy with/.test(s)) return true;
	if (/(?:^|\b(?:still|is|are|\w+'s)\s+)waiting (?:on|for) your?\b/.test(s)) return true;
	if (/questions? .*\b(?:still open|still stands?)\b/.test(s)) return true;
	return false;
}

function wantsWord(s: string): boolean {
	if (/^if | if you tell me| will tell me/.test(s)) return false;
	for (const verb of ["tell me", "let me know", "reply", "say"]) {
		const match = new RegExp(`\\b${verb} (.*)`).exec(s);
		const rest = match?.[1];
		if (rest === undefined) continue;
		const first = /^([a-z]+)/.exec(rest)?.[1];
		if (first === undefined || first === "if") continue;
		if (rest.includes("and i'll ")) return true;
		if (verb !== "reply" && verb !== "say" && WHAT_WORD.test(rest)) return true;
	}
	return false;
}

function splitSentences(line: string): string[] {
	return line
		.split(/(?<=[.!?])\s+/)
		.map((part) => part.trim())
		.filter((part) => part !== "");
}

function plainText(text: string): string {
	return text
		.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
		.replace(/[*`_~]+/g, "")
		.replace(/\s+/g, " ")
		.trim();
}

function clip(text: string, max: number): string {
	const trimmed = text.trim();
	return trimmed.length <= max ? trimmed : `${trimmed.slice(0, max - 1)}…`;
}

async function readFirstLine(path: string): Promise<string | undefined> {
	try {
		const handle = await open(path, "r");
		try {
			const buf = Buffer.alloc(4096);
			const { bytesRead } = await handle.read(buf, 0, buf.length, 0);
			const text = buf.subarray(0, bytesRead).toString("utf8");
			const nl = text.indexOf("\n");
			return (nl >= 0 ? text.slice(0, nl) : text).trim();
		} finally {
			await handle.close();
		}
	} catch {
		return undefined;
	}
}

async function readTail(path: string, maxBytes: number): Promise<string> {
	const info = await stat(path);
	const size = info.size;
	const length = Math.min(size, maxBytes);
	const offset = size - length;
	const handle = await open(path, "r");
	try {
		const buf = Buffer.alloc(length);
		const { bytesRead } = await handle.read(buf, 0, length, offset);
		const text = buf.subarray(0, bytesRead).toString("utf8");
		// Drop a partial first line when reading from mid-file.
		if (offset > 0) {
			const nl = text.indexOf("\n");
			return nl >= 0 ? text.slice(nl + 1) : text;
		}
		return text;
	} finally {
		await handle.close();
	}
}
