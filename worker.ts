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
import { type Task, TaskId, TaskKind, TaskStatusSchema } from "./contract.ts";
import { AGENT_MAX, compareTasks, DESCRIPTION_MAX, matchesQuery, TITLE_MAX } from "./domain.ts";

/** The tools' one line in every request: the namespace `workbench__task` (`agentKind(TaskKind.name)`). */
const TASKS_DESCRIPTION =
	"Tasks: a task board (a project's, or the workspace's above you). When the person has settled what they want in " +
	"this conversation, add it as a task: list, read, add and update its tasks.";

/** How to use the tools, on demand (`api("workbench__task")`): what a board is, and the ticket an `add` writes. */
const TASKS_INSTRUCTIONS = [
	"A task board is the workbench's board of a project (or of a workspace above its sessions): a numbered list of " +
		"tasks, each with a title, a status (todo, in_progress, in_review, stuck, pending), an agent and a Markdown " +
		"description that is the ticket itself. People see the same board in the coding rail and in a session's Task pane.",
	`The board comes down to your session: ${agentTool(TaskKind.name, "list")} reads its tasks, ${agentTool(TaskKind.name, "read")} one ` +
		`task with its description, ${agentTool(TaskKind.name, "add")} adds one and ${agentTool(TaskKind.name, "update")} changes one. ` +
		"`task` names the board to act on; left out, they take the nearest board coming down to the session.",
	"When the person has settled what they want in this conversation, turn it into a task: call `add` with all its " +
		"fields. `title` is short and imperative. `status` is `todo` (not started), `in_progress` (being worked on), " +
		"`in_review` (waiting for a look), `stuck`, or `pending` (waiting on someone else). `agent` names who works on " +
		"it, when someone is named. `description` is the ticket: write it from what is already in the conversation, " +
		"without interviewing the person again, in the workbench's template — Problem Statement, Solution, User Stories " +
		'(a numbered list, each "As an <actor>, I want a <feature>, so that <benefit>"), Implementation Decisions, ' +
		"Testing Decisions, Out of Scope, Further Notes; leave out a heading the conversation has nothing for.",
	"Change a task as the work moves, with `update` and the task's number: only the fields given change. Moving a task " +
		"to `in_progress` starts its run; moving it out stops it.",
].join("\n");

/** Where a board's id comes from: the `task` parameter's description, as `api("workbench__task")` shows it. */
const BOARD_ARG = `\`task\` from ${agentTool(Workspace.name, "things")}, or left out for the nearest board coming down to this session`;

/** What every tool's description says `task` is, once: a board's id, or left out the nearest board coming down. */
const BOARD = `\`task\` is a board's id from ${agentTool(Workspace.name, "things")}; left out, the nearest board coming down to this session (your project's, or the workspace's above you).`;

/** The fields `list` answers of a task: what the board's cards show. */
const SUMMARY_FIELDS = {
	number: described(int({ min: 1 }), "The task's number on the board: pass it to read and update."),
	title: described(str(), "Its title."),
	status: described(TaskStatusSchema, "Its status: todo, in_progress, in_review, stuck or pending."),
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
});

export default defineFacet((_host, self) => {
	thingTools(self, TaskKind, {
		description: TASKS_DESCRIPTION,
		instructions: TASKS_INSTRUCTIONS,
		tools: ({ here }) => [list(here), read(here), add(here), update(here)],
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
					return found;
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
