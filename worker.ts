// The task board on a session's worker: the `workbench.task` kind's tools for the agents (`list`, `read`, `add`,
// `update`), behind code mode, each opening the board it acts on for its call, as the agents, and checking its tick
// then (`getThingWith`): Read lists and reads a task, Write adds and changes one. `task` names the board (a row's
// `thing` from `pi__things__workspace__things`); left out, the nearest `Task` thing coming down to the session
// (`ThingsList`: its project's board, else the one at the workspace above it), so summarizing a settled demand into a
// task is one call. Nothing comes back to the agent on its own: the kind has no prompt section.

import {
	agentTool,
	arr,
	type Ctx,
	defineFacet,
	described,
	int,
	invalid,
	obj,
	opt,
	type PiRoamPrincipal,
	str,
	ThingsList,
	Workspace,
} from "@earendil-works/pi-roam/v1";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import {
	answered,
	defineTool,
	getThingWith,
	type SessionObjects,
	thingTools,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { ADR_BODY_MAX, ADR_TITLE_MAX, compareAdrsAscending, matchesAdrQuery } from "./adr-domain.ts";
import {
	type Adr,
	AdrId,
	AdrKind,
	AdrStatusSchema,
	BlockedKindSchema,
	type Dispatch,
	DispatchPhaseSchema,
	type Task,
	TaskId,
	TaskKind,
	TaskStatusSchema,
} from "./contract.ts";
import {
	AGENT_MAX,
	compareTasks,
	DESCRIPTION_MAX,
	DISPATCH_NOTE_MAX,
	matchesQuery,
	TEMPLATE_ID_MAX,
	TITLE_MAX,
} from "./domain.ts";

/** The tools' one line in every request: the namespace `workbench__task` (`agentKind(TaskKind.name)`). */
const TASKS_DESCRIPTION =
	"Tasks: a task board (a project's, or the workspace's above you). When the person has settled what they want in " +
	"this conversation, add it as a task: list, read, add, update and dispatch its tasks.";

/** How to use the tools, on demand (`api("workbench__task")`): what a board is, and the ticket an `add` writes. */
const TASKS_INSTRUCTIONS = [
	"A task board is the workbench's board of a project (or of a workspace above its sessions): a numbered list of " +
		"tasks, each with a title, a status (todo, in_progress, pending, in_review, done), an agent and a Markdown " +
		"description that is the ticket itself. People see the same board in the coding rail and in a session's Task pane.",
	`The board comes down to your session: ${agentTool(TaskKind.name, "list")} reads its tasks, ${agentTool(TaskKind.name, "read")} one ` +
		`task with its description, ${agentTool(TaskKind.name, "add")} adds one and ${agentTool(TaskKind.name, "update")} changes one. ` +
		"`task` names the board to act on; left out, they take the nearest board coming down to the session.",
	"When the person has settled what they want in this conversation, turn it into a task: call `add` with all its " +
		"fields. `title` is short and imperative. `status` is `todo` (not started), `in_progress` (being worked on), " +
		"`pending` (waiting on a person or failed), `in_review` (waiting for a look), or `done` (completed). `agent` names who works on " +
		"it, when someone is named. `description` is the ticket: write it from what is already in the conversation, " +
		"without interviewing the person again, in the workbench's template — Problem Statement, Solution, User Stories " +
		'(a numbered list, each "As an <actor>, I want a <feature>, so that <benefit>"), Implementation Decisions, ' +
		"Testing Decisions, Out of Scope, Further Notes; leave out a heading the conversation has nothing for.",
	"Change a task as the work moves, with `update` and the task's number: only the fields given change. Moving a task " +
		"to `in_progress` starts its run; moving it out stops it.",
	"How a dispatched task runs: `dispatch` hands it to an agent CLI (Claude Code, Pi, …) in a Rex pane, built from " +
		"the board's dispatch templates — pick one with `template`, or leave it out for the board's default — with an " +
		"optional `note` for that run alone. Its status then follows what the agent reports: `in_progress` while it " +
		"works, `pending` when it waits on a person or failed/went quiet, `in_review` when it is done. `read` shows the " +
		"dispatch record (its phase and message); `cancel` ends a live dispatch and puts the task back in `todo`.",
].join("\n");

/** Where a board's id comes from: the `task` parameter's description, as `api("workbench__task")` shows it. */
const BOARD_ARG = `\`task\` from ${agentTool(Workspace.name, "things")}, or left out for the nearest board coming down to this session`;

/** What every tool's description says `task` is, once: a board's id, or left out the nearest board coming down. */
const BOARD = `\`task\` is a board's id from ${agentTool(Workspace.name, "things")}; left out, the nearest board coming down to this session (your project's, or the workspace's above you).`;

/** The fields `list` answers of a task: what the board's cards show. */
const SUMMARY_FIELDS = {
	number: described(int({ min: 1 }), "The task's number on the board: pass it to read and update."),
	title: described(str(), "Its title."),
	status: described(TaskStatusSchema, "Its status: todo, in_progress, pending, in_review or done."),
	agent: described(str(), "Who works on it; empty when nobody is named."),
	tokens: described(int({ min: 0 }), "What its last run cost, in tokens."),
	startedAt: described(
		int({ min: 0 }),
		"When its current run started (ms since the epoch); 0 when it is not running.",
	),
	createdAt: described(int({ min: 0 }), "When it was added (ms since the epoch)."),
	updatedAt: described(int({ min: 0 }), "When it last changed (ms since the epoch)."),
};

/** A task as `list` answers it: its number, its words' summary and its times, no description. */
const TaskSummary = obj(SUMMARY_FIELDS);

/** A task's dispatch as `read` answers it: which agent CLI runs it, where in its run it is, and what it waits for. */
const TaskDispatchRow = obj({
	agent: described(str(), "The agent CLI it runs: claude, pi, …."),
	template: described(str(), "The id of the dispatch template it was built from."),
	phase: described(DispatchPhaseSchema, "Where it is: starting, working, blocked, done or error."),
	blockedKind: opt(described(BlockedKindSchema, "Why it is blocked: permission, question or auth.")),
	message: described(str(), "What it last said: the permission or question it waits for, or why it failed."),
	lastEventAt: described(int({ min: 0 }), "When it last said anything (ms since the epoch)."),
	finishedAt: described(int({ min: 0 }), "When it ended (ms since the epoch); 0 while it runs."),
});

/** A task as `read` answers it: the summary and the Markdown description, the ticket itself. */
const TaskRow = obj({
	number: SUMMARY_FIELDS.number,
	title: SUMMARY_FIELDS.title,
	description: described(str(), "Its Markdown description: the ticket itself."),
	status: SUMMARY_FIELDS.status,
	agent: SUMMARY_FIELDS.agent,
	tokens: SUMMARY_FIELDS.tokens,
	startedAt: SUMMARY_FIELDS.startedAt,
	createdAt: SUMMARY_FIELDS.createdAt,
	updatedAt: SUMMARY_FIELDS.updatedAt,
	dispatch: opt(described(TaskDispatchRow, "Its dispatch, while its last run has one.")),
});

export default defineFacet((_host, self) => {
	thingTools(self, TaskKind, {
		description: TASKS_DESCRIPTION,
		instructions: TASKS_INSTRUCTIONS,
		tools: ({ here }) => [list(here), read(here), add(here), update(here), dispatch(here), cancel(here)],
	});
	thingTools(self, AdrKind, {
		description: ADRS_DESCRIPTION,
		instructions: ADRS_INSTRUCTIONS,
		tools: ({ here }) => [adrList(here), adrRead(here), adrAdd(here), adrUpdate(here), adrDelete(here)],
	});
});

/**
 * The board a tool acts on: `task` given, that one; left out, the nearest `Task` thing coming down to the session
 * (`here`), as the agents see the things there (the World's order, nearest last). Refused when none comes down: the
 * tool takes `task` then, a board's id from the things list.
 */
async function boardOf(
	here: SessionObjects["here"],
	task: TaskId | undefined,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<TaskId> {
	if (task !== undefined) return task;
	const list = await ctx.get(ThingsList, { workspace: here.info.value.workspace, kind: TaskKind.name, from: "" });
	const watched = await list.list.watch(ctx);
	const rows = watched.value.rows;
	await watched.stop();
	for (let at = rows.length - 1; at >= 0; at--) {
		const row = rows[at];
		if (row === undefined || row.hidden || !row.available || !row.letIn) continue;
		return row.thing as TaskId;
	}
	throw invalid(
		"args",
		`no task board comes down to this session: pass \`task\`, a board's id from ${agentTool(Workspace.name, "things")} ` +
			'({ kind: "workbench__task" })',
	);
}

/** A task's dispatch as `read` answers it: the fields the row declares, no more. */
function dispatchRow(dispatch: Dispatch) {
	return {
		agent: dispatch.agent,
		template: dispatch.template,
		phase: dispatch.phase,
		...(dispatch.blockedKind === undefined ? {} : { blockedKind: dispatch.blockedKind }),
		message: dispatch.message,
		lastEventAt: dispatch.lastEventAt,
		finishedAt: dispatch.finishedAt,
	};
}

/** A task as `read` answers it: the declared fields, its dispatch cut to the row's own. */
function readRow(task: Task) {
	return {
		number: task.number,
		title: task.title,
		description: task.description,
		status: task.status,
		agent: task.agent,
		tokens: task.tokens,
		startedAt: task.startedAt,
		createdAt: task.createdAt,
		updatedAt: task.updatedAt,
		...(task.dispatch === undefined ? {} : { dispatch: dispatchRow(task.dispatch) }),
	};
}

/** A task as `list` answers it: the summary fields alone, no description. */
function summaryOf(task: Task) {
	return {
		number: task.number,
		title: task.title,
		status: task.status,
		agent: task.agent,
		tokens: task.tokens,
		startedAt: task.startedAt,
		createdAt: task.createdAt,
		updatedAt: task.updatedAt,
	};
}

/** `list`: a board's tasks, in its order, only those in `status` or matching `query` when given. */
function list(here: SessionObjects["here"]) {
	return defineTool({
		name: "list",
		description:
			"Lists the tasks of a task board, in the board's order (by number), only those in `status` or matching " +
			"`query` when given (`#3` or words of the title). Answers `{ tasks }`: each task's number, title, status, " +
			"agent, tokens and times; `read` gives one task's description. " +
			BOARD,
		parameters: obj({
			task: opt(described(TaskId, BOARD_ARG)),
			status: opt(described(TaskStatusSchema, "Only the tasks in this status.")),
			query: opt(
				described(str({ min: 1, max: 200 }), "Only the tasks whose number (`#3`) or title matches these words."),
			),
		}),
		structuredOutputSchema: obj({
			tasks: described(arr(TaskSummary), "The board's tasks, in its order: by number."),
		}),
		replay: "safe",
		execute: async ({ task, status, query }, _api, context) =>
			answered(
				await chord(async (ctx) => {
					const board = await boardOf(here, task, ctx);
					const open = await getThingWith(TaskKind, board, "read", ctx);
					const tasks: readonly Task[] = open.tasks.value;
					const rows = [...tasks]
						.sort(compareTasks)
						.filter((one) => status === undefined || one.status === status)
						.filter((one) => query === undefined || matchesQuery(one, query))
						.map((one) => summaryOf(one));
					return { tasks: rows };
				}, context),
			),
	});
}

/** `read`: one task of a board by its number, its Markdown description whole. */
function read(here: SessionObjects["here"]) {
	return defineTool({
		name: "read",
		description:
			"Reads one task of a task board by its `number`, as it is now. Answers `{ task }`: its title, status, agent, " +
			"Markdown description and times. " +
			BOARD,
		parameters: obj({
			task: opt(described(TaskId, BOARD_ARG)),
			number: described(int({ min: 1 }), "The task's number on the board (`list` shows the tasks on it)."),
		}),
		structuredOutputSchema: obj({ task: TaskRow }),
		replay: "safe",
		execute: async ({ task, number }, _api, context) =>
			answered({
				task: await chord(async (ctx) => {
					const board = await boardOf(here, task, ctx);
					const open = await getThingWith(TaskKind, board, "read", ctx);
					const found = open.tasks.value.find((one) => one.number === number);
					if (found === undefined)
						throw invalid("args", `no task #${number} on this board: list shows the tasks on it`);
					return readRow(found);
				}, context),
			}),
	});
}

/** `add`: a task on a board, its fields filled: the ticket written from the conversation. */
function add(here: SessionObjects["here"]) {
	return defineTool({
		name: "add",
		description:
			"Adds a task to a task board. Fill in its fields: `title` (short and imperative), `description` (the ticket " +
			"itself, Markdown, as the workbench's template writes it), `status` (left out: `todo`) and `agent` (who works " +
			"on it; left out: nobody yet). When the person has settled what they want in this conversation, add it here: " +
			"the description is their spec. Answers `{ number }`, the number the board gave it. " +
			BOARD,
		parameters: obj({
			task: opt(described(TaskId, BOARD_ARG)),
			title: described(str({ min: 1, max: TITLE_MAX }), "The task's title: short and imperative, what needs doing."),
			description: opt(
				described(str({ max: DESCRIPTION_MAX }), "The task's Markdown description: the ticket itself."),
			),
			status: opt(described(TaskStatusSchema, "Its status; left out, `todo`.")),
			agent: opt(described(str({ max: AGENT_MAX }), "Who works on it, a short name; left out, nobody yet.")),
		}),
		structuredOutputSchema: obj({
			number: described(int({ min: 1 }), "The task's number on the board: pass it to `read` and `update`."),
		}),
		execute: async ({ task, ...input }, _api, context) =>
			answered({
				number: await chord(async (ctx) => {
					const board = await boardOf(here, task, ctx);
					const write = await getThingWith(TaskKind, board, "write", ctx);
					const { number } = await write.addTask(input, ctx);
					return number;
				}, context),
			}),
	});
}

/** `update`: the fields of one task given change, the others stay. */
function update(here: SessionObjects["here"]) {
	return defineTool({
		name: "update",
		description:
			"Changes one task of a task board: `number` says which task; the fields you give change (`title`, " +
			"`description`, `status`, `agent`), the others stay. Moving a task to `in_progress` starts its run, moving it " +
			"out stops it. Answers `{}`. " +
			BOARD,
		parameters: obj({
			task: opt(described(TaskId, BOARD_ARG)),
			number: described(int({ min: 1 }), "The task's number on the board (`list` shows the tasks on it)."),
			title: opt(described(str({ min: 1, max: TITLE_MAX }), "A new title: short and imperative.")),
			description: opt(described(str({ max: DESCRIPTION_MAX }), "A new Markdown description: the ticket itself.")),
			status: opt(described(TaskStatusSchema, "A new status.")),
			agent: opt(described(str({ max: AGENT_MAX }), "Who works on it now; empty clears it.")),
		}),
		structuredOutputSchema: obj({}),
		execute: async ({ task, ...input }, _api, context) => {
			await chord(async (ctx) => {
				const board = await boardOf(here, task, ctx);
				await (await getThingWith(TaskKind, board, "write", ctx)).updateTask(input, ctx);
			}, context);
			return answered({});
		},
	});
}

/** `dispatch`: a task handed to an agent CLI in a Rex pane, its status following what the agent reports. */
function dispatch(here: SessionObjects["here"]) {
	return defineTool({
		name: "dispatch",
		description:
			"Dispatches one task of a task board to an agent CLI (Claude Code, Pi, …) in a Rex pane: `number` says which " +
			"task, `template` picks one of the board's dispatch templates (left out, the board's default), `note` adds " +
			"words for this dispatch alone. The task moves to `in_progress` with its dispatch record and its status then " +
			"follows the agent: `pending` while it waits on a person or when it failed, `in_review` when done. A " +
			"task already dispatched is refused. Answers `{ sessionId, blockId }`, the pane it runs in. " +
			BOARD,
		parameters: obj({
			task: opt(described(TaskId, BOARD_ARG)),
			number: described(int({ min: 1 }), "The task's number on the board (`list` shows the tasks on it)."),
			template: opt(
				described(str({ max: TEMPLATE_ID_MAX }), "The dispatch template's id; left out, the board's default."),
			),
			note: opt(described(str({ max: DISPATCH_NOTE_MAX }), "Words for this dispatch alone, after the ticket.")),
		}),
		structuredOutputSchema: obj({
			sessionId: described(str(), "The Rex session the agent runs in."),
			blockId: described(str(), "The pane (block) the agent runs in."),
		}),
		execute: async ({ task, number, template, note }, _api, context) =>
			answered({
				...(await chord(async (ctx) => {
					const board = await boardOf(here, task, ctx);
					const write = await getThingWith(TaskKind, board, "write", ctx);
					return write.dispatchTask(
						{
							number,
							...(template === undefined ? {} : { template }),
							...(note === undefined ? {} : { note }),
						},
						ctx,
					);
				}, context)),
			}),
	});
}

/** `cancel`: a live dispatch ended (its Rex pane closed) and its task put back in `todo`. */
function cancel(here: SessionObjects["here"]) {
	return defineTool({
		name: "cancel",
		description:
			"Cancels the live dispatch of one task on a task board: `number` says which task. Its Rex pane is closed, " +
			"its dispatch record dropped and the task put back in `todo`. Answers `{}`. " +
			BOARD,
		parameters: obj({
			task: opt(described(TaskId, BOARD_ARG)),
			number: described(int({ min: 1 }), "The task's number on the board (`list` shows the tasks on it)."),
		}),
		structuredOutputSchema: obj({}),
		execute: async ({ task, number }, _api, context) => {
			await chord(async (ctx) => {
				const board = await boardOf(here, task, ctx);
				await (await getThingWith(TaskKind, board, "write", ctx)).cancelDispatch({ number }, ctx);
			}, context);
			return answered({});
		},
	});
}

/** The ADR tools' one line in every request: the namespace `workbench__adr` (`agentKind(AdrKind.name)`). */
const ADRS_DESCRIPTION =
	"ADRs: Architecture Decision Records for the project (or the workspace above you). Record durable architectural " +
	"decisions when they crystallize: list, read, add, update and delete ADRs.";

/** How to use the ADR tools, on demand (`api("workbench__adr")`): follows the lightweight ADR philosophy. */
const ADRS_INSTRUCTIONS = [
	"An ADR log records a project's Architecture Decision Records — sequentially numbered documents (ADR-0001, ADR-0002, …) " +
		"mirrored as Markdown in `.pi-roam/adr/`. People read and edit the same log in the coding rail and in a session's ADR pane.",
	"Offer or record an ADR sparingly — only when all three criteria hold: (1) Hard to reverse: changing your mind later " +
		"carries real cost; (2) Surprising without context: a future reader will wonder 'why did they do it this way?'; " +
		"(3) The result of a real trade-off: genuine alternatives were weighed and one was picked for specific reasons.",
	"Keep each ADR concise: `title` is a short noun or decision phrase (e.g. 'Event-sourced orders'); `body` is Markdown — " +
		"1–3 sentences covering context, decision and why is often enough. Only add optional sections (Considered Options, " +
		"Consequences) when they add genuine value. `status` is `accepted` (default), `proposed`, `deprecated` or `superseded` " +
		"(with `supersededBy` naming the newer ADR's number).",
	`Use ${agentTool(AdrKind.name, "list")} to browse decisions, ${agentTool(AdrKind.name, "read")} to inspect one's full text, ` +
		`${agentTool(AdrKind.name, "add")} to record a new decision, ${agentTool(AdrKind.name, "update")} to revise or supersede one, ` +
		`and ${agentTool(AdrKind.name, "delete")} to remove an accidental entry. Leave \`adr\` out to act on the nearest ADR log.`,
].join("\n");

const ADR_LOG_ARG = `\`adr\` from ${agentTool(Workspace.name, "things")}, or left out for the nearest ADR log coming down to this session`;
const ADR_LOG_NOTE = `\`adr\` is an ADR log's id from ${agentTool(Workspace.name, "things")}; left out, the nearest ADR log coming down to this session (your project's, or the workspace's above you).`;

const ADR_SUMMARY_FIELDS = {
	number: described(
		int({ min: 1 }),
		"The ADR's sequential number (1 = ADR-0001): pass it to read, update and delete.",
	),
	title: described(str(), "Short title of the decision."),
	status: described(AdrStatusSchema, "Its status: accepted, proposed, deprecated or superseded."),
	supersededBy: opt(described(int({ min: 1 }), "When superseded, the number of the newer ADR that replaced it.")),
	createdAt: described(int({ min: 0 }), "When it was recorded (ms since the epoch)."),
	updatedAt: described(int({ min: 0 }), "When it last changed (ms since the epoch)."),
};

const AdrSummary = obj(ADR_SUMMARY_FIELDS);

const AdrRow = obj({
	number: ADR_SUMMARY_FIELDS.number,
	title: ADR_SUMMARY_FIELDS.title,
	status: ADR_SUMMARY_FIELDS.status,
	body: described(str(), "Its Markdown body: context, decision, why, and optional sections."),
	supersededBy: ADR_SUMMARY_FIELDS.supersededBy,
	createdAt: ADR_SUMMARY_FIELDS.createdAt,
	updatedAt: ADR_SUMMARY_FIELDS.updatedAt,
});

/** Resolves the ADR log thing to act on: explicit `adr` or the nearest `AdrKind` coming down to the session. */
async function adrLogOf(
	here: SessionObjects["here"],
	adr: AdrId | undefined,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<AdrId> {
	if (adr !== undefined) return adr;
	const list = await ctx.get(ThingsList, { workspace: here.info.value.workspace, kind: AdrKind.name, from: "" });
	const watched = await list.list.watch(ctx);
	const rows = watched.value.rows;
	await watched.stop();
	for (let at = rows.length - 1; at >= 0; at--) {
		const row = rows[at];
		if (row === undefined || row.hidden || !row.available || !row.letIn) continue;
		return row.thing as AdrId;
	}
	throw invalid(
		"args",
		`no ADR log comes down to this session: pass \`adr\`, a log's id from ${agentTool(Workspace.name, "things")} ` +
			'({ kind: "workbench__adr" })',
	);
}

function adrSummaryOf(adr: Adr) {
	return {
		number: adr.number,
		title: adr.title,
		status: adr.status,
		...(adr.supersededBy === undefined ? {} : { supersededBy: adr.supersededBy }),
		createdAt: adr.createdAt,
		updatedAt: adr.updatedAt,
	};
}

function adrReadRow(adr: Adr) {
	return {
		number: adr.number,
		title: adr.title,
		status: adr.status,
		body: adr.body,
		...(adr.supersededBy === undefined ? {} : { supersededBy: adr.supersededBy }),
		createdAt: adr.createdAt,
		updatedAt: adr.updatedAt,
	};
}

/** `list`: the project's ADRs in chronological number order, optionally filtered by status or query. */
function adrList(here: SessionObjects["here"]) {
	return defineTool({
		name: "list",
		description:
			"Lists the project's Architecture Decision Records in number order, optionally filtered by `status` or `query` " +
			"(matches `ADR-0001`, `#1`, title or body). Answers `{ adrs }` without bodies; use `read` for the full Markdown. " +
			ADR_LOG_NOTE,
		parameters: obj({
			adr: opt(described(AdrId, ADR_LOG_ARG)),
			status: opt(described(AdrStatusSchema, "Only ADRs in this status.")),
			query: opt(described(str({ min: 1, max: 200 }), "Filter by ADR number, title, or body text.")),
		}),
		structuredOutputSchema: obj({
			adrs: described(arr(AdrSummary), "Matching ADRs in number order."),
		}),
		replay: "safe",
		execute: async ({ adr, status, query }, _api, context) =>
			answered(
				await chord(async (ctx) => {
					const logId = await adrLogOf(here, adr, ctx);
					const open = await getThingWith(AdrKind, logId, "read", ctx);
					const rows = [...open.adrs.value]
						.sort(compareAdrsAscending)
						.filter((one) => status === undefined || one.status === status)
						.filter((one) => query === undefined || matchesAdrQuery(one, query))
						.map((one) => adrSummaryOf(one));
					return { adrs: rows };
				}, context),
			),
	});
}

/** `read`: one ADR by its number, with its full Markdown body. */
function adrRead(here: SessionObjects["here"]) {
	return defineTool({
		name: "read",
		description: `Reads one ADR by its \`number\`, returning its full Markdown body and metadata. ${ADR_LOG_NOTE}`,
		parameters: obj({
			adr: opt(described(AdrId, ADR_LOG_ARG)),
			number: described(int({ min: 1 }), "The ADR's number (1 = ADR-0001)."),
		}),
		structuredOutputSchema: obj({ adr: AdrRow }),
		replay: "safe",
		execute: async ({ adr, number }, _api, context) =>
			answered({
				adr: await chord(async (ctx) => {
					const logId = await adrLogOf(here, adr, ctx);
					const open = await getThingWith(AdrKind, logId, "read", ctx);
					const found = open.adrs.value.find((one) => one.number === number);
					if (found === undefined) {
						throw invalid("args", `no ADR #${number} in this log: list shows the recorded ADRs`);
					}
					return adrReadRow(found);
				}, context),
			}),
	});
}

/** `add`: records a new ADR in the project's decision log. */
function adrAdd(here: SessionObjects["here"]) {
	return defineTool({
		name: "add",
		description:
			"Records a new Architecture Decision Record in the project's ADR log. Provide a concise `title` and a Markdown " +
			"`body` (1–3 sentences of context, decision and why; optional Considered Options or Consequences only when valuable). " +
			"`status` defaults to `accepted`. Answers `{ number }`. " +
			ADR_LOG_NOTE,
		parameters: obj({
			adr: opt(described(AdrId, ADR_LOG_ARG)),
			title: described(str({ min: 1, max: ADR_TITLE_MAX }), "Short title of the decision."),
			body: opt(described(str({ max: ADR_BODY_MAX }), "Markdown body: context, decision, why.")),
			status: opt(described(AdrStatusSchema, "Its status; defaults to `accepted`.")),
			supersededBy: opt(described(int({ min: 1 }), "If `superseded`, the number of the superseding ADR.")),
		}),
		structuredOutputSchema: obj({
			number: described(int({ min: 1 }), "The sequential number assigned to the new ADR."),
		}),
		execute: async ({ adr, ...input }, _api, context) =>
			answered({
				number: await chord(async (ctx) => {
					const logId = await adrLogOf(here, adr, ctx);
					const write = await getThingWith(AdrKind, logId, "write", ctx);
					const { number } = await write.addAdr(input, ctx);
					return number;
				}, context),
			}),
	});
}

/** `update`: revises an existing ADR's title, body, status or superseding link. */
function adrUpdate(here: SessionObjects["here"]) {
	return defineTool({
		name: "update",
		description:
			"Updates an existing ADR by `number`. Only provided fields change. Pass `supersededBy: 0` to clear a superseding link. " +
			"Answers `{}`. " +
			ADR_LOG_NOTE,
		parameters: obj({
			adr: opt(described(AdrId, ADR_LOG_ARG)),
			number: described(int({ min: 1 }), "The ADR's number."),
			title: opt(described(str({ min: 1, max: ADR_TITLE_MAX }), "A new title.")),
			body: opt(described(str({ max: ADR_BODY_MAX }), "A new Markdown body.")),
			status: opt(described(AdrStatusSchema, "A new status.")),
			supersededBy: opt(described(int({ min: 0 }), "Superseding ADR number, or `0` to clear.")),
		}),
		structuredOutputSchema: obj({}),
		execute: async ({ adr, ...input }, _api, context) => {
			await chord(async (ctx) => {
				const logId = await adrLogOf(here, adr, ctx);
				await (await getThingWith(AdrKind, logId, "write", ctx)).updateAdr(input, ctx);
			}, context);
			return answered({});
		},
	});
}

/** `delete`: removes an ADR from the log. */
function adrDelete(here: SessionObjects["here"]) {
	return defineTool({
		name: "delete",
		description: `Deletes an ADR by \`number\` from the log and its local mirror. Answers \`{}\`. ${ADR_LOG_NOTE}`,
		parameters: obj({
			adr: opt(described(AdrId, ADR_LOG_ARG)),
			number: described(int({ min: 1 }), "The ADR's number to delete."),
		}),
		structuredOutputSchema: obj({}),
		execute: async ({ adr, number }, _api, context) => {
			await chord(async (ctx) => {
				const logId = await adrLogOf(here, adr, ctx);
				await (await getThingWith(AdrKind, logId, "write", ctx)).deleteAdr({ number }, ctx);
			}, context);
			return answered({});
		},
	});
}
