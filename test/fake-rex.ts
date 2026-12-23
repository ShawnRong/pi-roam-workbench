// A faux `rex` for the dispatch tests: a Node script that records each call's arguments as JSON lines and answers from
// environment variables, so the tests read the exact `rex` command line a dispatch sends.

import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** What the faux `rex` answers, as the JSON each command prints. */
export interface FakeRexAnswers {
	/** `rex session ls --json`. */
	readonly sessions?: string;
	/** `rex block ls --json`. */
	readonly blocks?: string;
	/** `rex block call … process`. */
	readonly process?: string;
	/** `rex block call … pwd`. */
	readonly pwd?: string;
	/** `rex block call … program_status`. */
	readonly status?: string;
	/** `rex new … --json`. */
	readonly created?: string;
	/** `rex split … --json`. */
	readonly split?: string;
	/** `rex run … --json`. */
	readonly run?: string;
	/** `rex capture … --trim`. */
	readonly capture?: string;
	/** The lines `rex events --all --json` prints, one event each (then it stays open, as Rex's does). */
	readonly events?: readonly string[];
	/** How long the faux stream waits between events, in ms (40 when left out). */
	readonly eventsMs?: number;
}

/** The faux `rex`: its folder (put on `PATH`), its log, and the environment the answers come from. */
export interface FakeRex {
	readonly dir: string;
	readonly command: string;
	readonly log: string;
	readonly env: NodeJS.ProcessEnv;
	/** Every call the script ran: each argument as it was passed. */
	calls(): Promise<string[][]>;
	close(): Promise<void>;
}

const SCRIPT = `#!${process.execPath}
const { appendFileSync } = require("node:fs");
const args = process.argv.slice(2);
if (process.env.FAKE_REX_LOG) appendFileSync(process.env.FAKE_REX_LOG, JSON.stringify(args) + "\\n");
const say = (value) => process.stdout.write(process.env[value] ?? "");
if (args[0] === "session" && args[1] === "ls") say("FAKE_REX_SESSIONS");
else if (args[0] === "block" && args[1] === "ls") say("FAKE_REX_BLOCKS");
else if (args[0] === "block" && args[1] === "call") {
  if (args.includes("program_status")) say("FAKE_REX_STATUS");
  else if (args.includes("process")) say("FAKE_REX_PROCESS");
  else say("FAKE_REX_PWD");
}
else if (args[0] === "new") say("FAKE_REX_NEW");
else if (args[0] === "split") say("FAKE_REX_SPLIT");
else if (args[0] === "run") say("FAKE_REX_RUN");
else if (args[0] === "capture") say("FAKE_REX_CAPTURE");
if (args[0] === "events") {
  // The stream: the events one by one, then open until stopped.
  const lines = (process.env.FAKE_REX_EVENTS ?? "").split("\\n").filter((line) => line !== "");
  let at = 0;
  const timer = setInterval(() => {
    if (at < lines.length) process.stdout.write(lines[at++] + "\\n");
  }, Number(process.env.FAKE_REX_EVENTS_MS ?? "40"));
  setInterval(() => {}, 1000);
  process.on("SIGTERM", () => process.exit(0));
} else process.exit(0);
`;

/** Makes a faux `rex` in a temporary folder; `answers` set what its commands print. */
export async function fakeRex(answers: FakeRexAnswers = {}): Promise<FakeRex> {
	const dir = await mkdtemp(join(tmpdir(), "workbench-rex-"));
	const command = join(dir, "rex");
	const log = join(dir, "calls.log");
	await writeFile(command, SCRIPT, "utf8");
	await chmod(command, 0o755);
	const env: NodeJS.ProcessEnv = {
		FAKE_REX_LOG: log,
		FAKE_REX_SESSIONS: answers.sessions ?? '{"sessions":[]}',
		FAKE_REX_BLOCKS: answers.blocks ?? '{"blocks":[]}',
		FAKE_REX_PROCESS: answers.process ?? "{}",
		FAKE_REX_PWD: answers.pwd ?? "",
		FAKE_REX_STATUS: answers.status ?? '{"records":[]}',
		FAKE_REX_EVENTS: (answers.events ?? []).join("\n"),
		FAKE_REX_EVENTS_MS: String(answers.eventsMs ?? 40),
		FAKE_REX_NEW:
			answers.created ??
			'{"session_id":"session:new","initial_windows":[{"window_id":"window:new","block_ids":["block:new"]}]}',
		FAKE_REX_SPLIT: answers.split ?? '{"block_ids":["block:split"],"window_id":"window:split"}',
		FAKE_REX_RUN: answers.run ?? '{"block_ids":["block:run"],"window_id":"window:run"}',
		FAKE_REX_CAPTURE: answers.capture ?? "",
	};
	return {
		dir,
		command,
		log,
		env,
		async calls() {
			let text = "";
			try {
				text = await readFile(log, "utf8");
			} catch {
				return [];
			}
			return text
				.split("\n")
				.filter((line) => line !== "")
				.map((line) => JSON.parse(line) as string[]);
		},
		async close() {
			await rm(dir, { recursive: true, force: true });
		},
	};
}
