// The workbench's task board: the thing kind `workbench.task`, one thing in each project workspace (its row draws at
// the top of the project in the coding rail: a thing kind with a view of its own is a level's content, drawn before
// the level's sessions), its tasks and the next number a new task takes, and the selection of projects (every
// `pi.coding.project` below Pi) that the page walks to keep one there.

import {
	arr,
	editor,
	type IdOf,
	int,
	method,
	nul,
	obj,
	oneOf,
	opt,
	participant,
	type Static,
	str,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { ADR_BODY_MAX, ADR_STATUSES, ADR_TITLE_MAX, ADRS_MAX } from "./adr-domain.ts";
import {
	AGENT_MAX,
	BLOCKED_KINDS,
	DESCRIPTION_MAX,
	DISPATCH_CAPTURE_MAX,
	DISPATCH_KEYS,
	DISPATCH_MESSAGE_MAX,
	DISPATCH_NOTE_MAX,
	DISPATCH_PHASES,
	DISPATCH_REPLY_MAX,
	FOLDER_MAX,
	TASK_STATUSES,
	TEMPLATE_ID_MAX,
	TEMPLATE_NAME_MAX,
	TEMPLATE_PROMPT_MAX,
	TEMPLATE_SKILL_MAX,
	TEMPLATE_SKILLS_MAX,
	TEMPLATES_MAX,
	TITLE_MAX,
} from "./domain.ts";
import { messages } from "./messages.ts";
import { workbenchPlugin } from "./plugin.ts";

/** A task's status, as its field keeps it. */
export const TaskStatusSchema = oneOf(...TASK_STATUSES);

/**
 * A dispatch template: an agent CLI to run a task in, the skills it should invoke first (their triggers, such as
 * `pstack:poteto-mode`) and words to add after the ticket.
 */
export const DispatchTemplateSchema = obj({
	id: str({ max: TEMPLATE_ID_MAX }),
	name: str({ max: TEMPLATE_NAME_MAX }),
	agent: str({ max: AGENT_MAX }),
	skills: arr(str({ max: TEMPLATE_SKILL_MAX }), { max: TEMPLATE_SKILLS_MAX }),
	prompt: str({ max: TEMPLATE_PROMPT_MAX }),
});

/** A dispatch template as the board keeps it. */
export type DispatchTemplate = Static<typeof DispatchTemplateSchema>;

/** Where a dispatch is in its run, as the board folds what its agent reported. */
export const DispatchPhaseSchema = oneOf(...DISPATCH_PHASES);

/** Where a dispatch is in its run (see `DispatchPhaseSchema`). */
export type DispatchPhase = Static<typeof DispatchPhaseSchema>;

/** Why a blocked agent waits: a permission prompt, a question, or a sign-in. */
export const BlockedKindSchema = oneOf(...BLOCKED_KINDS);

/** A key a person may press in a dispatched Rex pane (`rex send-key`). */
export const DispatchKeySchema = oneOf(...DISPATCH_KEYS);

/** A task's dispatch: the Rex session and block running an agent CLI for it, and what that run last said. */
export const DispatchSchema = obj({
	agent: str({ max: AGENT_MAX }),
	template: str({ max: TEMPLATE_ID_MAX }),
	sessionId: str({ max: 200 }),
	blockId: str({ max: 200 }),
	windowId: str({ max: 200 }),
	phase: DispatchPhaseSchema,
	blockedKind: opt(BlockedKindSchema),
	message: str({ max: DISPATCH_MESSAGE_MAX }),
	dispatchedAt: int({ min: 0 }),
	lastEventAt: int({ min: 0 }),
	finishedAt: int({ min: 0 }),
	exitCode: opt(int({ min: 0, max: 255 })),
});

/** A task's dispatch as the board keeps it. */
export type Dispatch = Static<typeof DispatchSchema>;

/** What a task keeps, as its one row in the board's tasks: its number, its words and what its last run cost. */
export const TaskSchema = obj({
	number: int({ min: 1 }),
	title: str({ max: TITLE_MAX }),
	status: TaskStatusSchema,
	description: str({ max: DESCRIPTION_MAX }),
	agent: str({ max: AGENT_MAX }),
	tokens: int({ min: 0 }),
	startedAt: int({ min: 0 }),
	createdAt: int({ min: 0 }),
	updatedAt: int({ min: 0 }),
	dispatch: opt(DispatchSchema),
});

/** A task as the board keeps it. */
export type Task = Static<typeof TaskSchema>;

/**
 * What the board keeps: its tasks, in the order they were made, the number the next task takes, its dispatch templates
 * and the one a dispatch picks when none is chosen.
 */
export const BoardSchema = obj({
	tasks: arr(TaskSchema, { max: 2000 }),
	nextNumber: int({ min: 1 }),
	templates: arr(DispatchTemplateSchema, { max: TEMPLATES_MAX }),
	defaultTemplate: str({ max: TEMPLATE_ID_MAX }),
});

/** A board as the board keeps it. */
export type BoardValue = Static<typeof BoardSchema>;

/** A board's fields before anything was written: the value's `empty`. */
export const EMPTY_BOARD: BoardValue = { tasks: [], nextNumber: 1, templates: [], defaultTemplate: "" };

/** What the task board's view reads: its tasks and its dispatch templates. */
export const TASK_READ = ["tasks", "templates", "defaultTemplate"] as const;

/** A task board's view (`workbench.task`). */
export const TaskView = workbenchPlugin.view("task");

/** Version 1 was the empty board: the kind's history, which its things at version 1 keep. */
const TaskKindV1 = workbenchPlugin.thing("task", {
	version: 1,
	make: { atLeast: editor },
	state: {},
	ticks: {
		read: { label: messages.message("tickRead"), gives: [], atLeast: viewer },
	},
});

/**
 * A project's task board: a thing living in the project workspace, named "Task" in the rail. Version 2 keeps its
 * tasks and the next number; Read reads them, Write adds and changes a task.
 */
const TaskKindV2 = TaskKindV1.evolve(
	(e) =>
		e
			.addState("tasks", arr(TaskSchema, { max: 2000 }))
			.addState("nextNumber", int({ min: 1 }))
			.addMethod(
				"addTask",
				obj({
					title: str({ max: TITLE_MAX }),
					status: opt(TaskStatusSchema),
					agent: opt(str({ max: AGENT_MAX })),
					description: opt(str({ max: DESCRIPTION_MAX })),
				}),
				nul(),
			)
			.addMethod(
				"updateTask",
				obj({
					number: int({ min: 1 }),
					title: opt(str({ max: TITLE_MAX })),
					status: opt(TaskStatusSchema),
					agent: opt(str({ max: AGENT_MAX })),
					description: opt(str({ max: DESCRIPTION_MAX })),
				}),
				nul(),
			)
			.changeTick("read", { gives: ["tasks", "nextNumber"] })
			.addTick("write", {
				label: messages.message("tickWrite"),
				gives: ["read", "addTask", "updateTask"],
			}),
	{ atLeast: { write: participant } },
);

/**
 * Version 3: `addTask` answers the number the board gave the task, so the agents' `add` tool answers what it made;
 * older holders keep the `null` they know (`accepts` in `server.ts`). The stored board is the same value as before.
 */
const TaskKindV3 = TaskKindV2.evolve((e) => e.result("addTask", obj({ number: int({ min: 1 }) })));

/**
 * Version 4: dispatch templates and the default one, saved on the board; and `dispatchTask`, which hands a task to an
 * agent CLI in a Rex session (the board value's version 2 keeps them, `server.ts`).
 */
const TaskKindV4 = TaskKindV3.evolve((e) =>
	e
		.addState("templates", arr(DispatchTemplateSchema, { max: TEMPLATES_MAX }))
		.addState("defaultTemplate", str({ max: TEMPLATE_ID_MAX }))
		.addMethod(
			"saveDispatchTemplates",
			obj({
				templates: arr(DispatchTemplateSchema, { max: TEMPLATES_MAX }),
				defaultTemplate: opt(str({ max: TEMPLATE_ID_MAX })),
			}),
			nul(),
		)
		.addMethod(
			"dispatchTask",
			obj({
				number: int({ min: 1 }),
				template: opt(str({ max: TEMPLATE_ID_MAX })),
				note: opt(str({ max: DISPATCH_NOTE_MAX })),
				folder: opt(str({ max: FOLDER_MAX })),
			}),
			obj({ sessionId: str({ max: 200 }), blockId: str({ max: 200 }) }),
		)
		.changeTick("read", { gives: ["tasks", "nextNumber", "templates", "defaultTemplate"] })
		.changeTick("write", {
			gives: ["read", "addTask", "updateTask", "saveDispatchTemplates", "dispatchTask"],
		}),
);

/**
 * Version 5: `applyDispatch`, which writes what Rex reported of a dispatch (its phase, being blocked, its end) into
 * the task, and `cancelDispatch`, which ends a live dispatch and drops its record. Both run behind Write: the server's
 * listener applies the phases, an agent or a person may cancel one.
 */
const TaskKindV5 = TaskKindV4.evolve((e) =>
	e
		.addMethod(
			"applyDispatch",
			obj({
				number: int({ min: 1 }),
				phase: DispatchPhaseSchema,
				blockedKind: opt(BlockedKindSchema),
				message: opt(str({ max: DISPATCH_MESSAGE_MAX })),
				exitCode: opt(int({ min: 0, max: 255 })),
			}),
			nul(),
		)
		.addMethod("cancelDispatch", obj({ number: int({ min: 1 }) }), nul())
		.changeTick("write", {
			gives: [
				"read",
				"addTask",
				"updateTask",
				"saveDispatchTemplates",
				"dispatchTask",
				"applyDispatch",
				"cancelDispatch",
			],
		}),
);

/**
 * Version 6: `captureDispatch` reads the dispatched Rex pane's current screen (`rex capture --trim`) and
 * `replyDispatch` sends text or a key press back to that pane (`rex send` / `rex send-key`), so a person can answer
 * interactive prompts directly from the task sheet.
 */
export const TaskKind = TaskKindV5.evolve((e) =>
	e
		.addMethod(
			"captureDispatch",
			obj({ number: int({ min: 1 }) }),
			obj({ screen: str({ max: DISPATCH_CAPTURE_MAX }) }),
		)
		.addMethod(
			"replyDispatch",
			obj({
				number: int({ min: 1 }),
				text: opt(str({ max: DISPATCH_REPLY_MAX })),
				key: opt(DispatchKeySchema),
			}),
			nul(),
		)
		.changeTick("read", { gives: ["tasks", "nextNumber", "templates", "defaultTemplate", "captureDispatch"] })
		.changeTick("write", {
			gives: [
				"read",
				"addTask",
				"updateTask",
				"saveDispatchTemplates",
				"dispatchTask",
				"applyDispatch",
				"cancelDispatch",
				"replyDispatch",
			],
		}),
);

/** A task board's id: a thing of `TaskKind`. */
export type TaskId = IdOf<typeof TaskKind>;

/** A task board's id as a schema (see `TaskId`). */
export const TaskId = str<TaskId>();

/** Every project below Pi, by name: the page keeps a Task and an ADR thing in each. */
export const Projects = workbenchPlugin.selection("projects", {
	kinds: [Project],
	depth: "below",
	sort: [{ by: "name", dir: "asc" }],
});

/** An ADR's lifecycle status, as its field keeps it. */
export const AdrStatusSchema = oneOf(...ADR_STATUSES);

/** A single Architecture Decision Record in the project's decision log. */
export const AdrSchema = obj({
	number: int({ min: 1 }),
	title: str({ max: ADR_TITLE_MAX }),
	status: AdrStatusSchema,
	body: str({ max: ADR_BODY_MAX }),
	supersededBy: opt(int({ min: 1 })),
	createdAt: int({ min: 0 }),
	updatedAt: int({ min: 0 }),
});

/** An ADR as the decision log keeps it. */
export type Adr = Static<typeof AdrSchema>;

/** What a project's ADR log keeps: its decisions and the next sequential number. */
export const AdrLogSchema = obj({
	adrs: arr(AdrSchema, { max: ADRS_MAX }),
	nextNumber: int({ min: 1 }),
});

/** An ADR log value as stored. */
export type AdrLogValue = Static<typeof AdrLogSchema>;

/** An ADR log before any decision was recorded: the value's `empty`. */
export const EMPTY_ADR_LOG: AdrLogValue = { adrs: [], nextNumber: 1 };

/** What the ADR view reads: the project's decisions. */
export const ADR_READ = ["adrs"] as const;

/** An ADR log's view (`workbench.adr`). */
export const AdrView = workbenchPlugin.view("adr");

/**
 * A project's Architecture Decision Record log: a thing living in the project workspace, named "ADR" in the rail.
 * Read reads its decisions; Write adds, edits, and deletes them.
 */
export const AdrKind = workbenchPlugin.thing("adr", {
	version: 1,
	make: { atLeast: editor },
	state: {
		adrs: arr(AdrSchema, { max: ADRS_MAX }),
		nextNumber: int({ min: 1 }),
	},
	methods: {
		addAdr: method(
			obj({
				title: str({ max: ADR_TITLE_MAX }),
				status: opt(AdrStatusSchema),
				body: opt(str({ max: ADR_BODY_MAX })),
				supersededBy: opt(int({ min: 1 })),
			}),
			obj({ number: int({ min: 1 }) }),
		),
		updateAdr: method(
			obj({
				number: int({ min: 1 }),
				title: opt(str({ max: ADR_TITLE_MAX })),
				status: opt(AdrStatusSchema),
				body: opt(str({ max: ADR_BODY_MAX })),
				/** Pass a positive ADR number to link, or `0` to clear `supersededBy`. */
				supersededBy: opt(int({ min: 0 })),
			}),
			nul(),
		),
		deleteAdr: method(obj({ number: int({ min: 1 }) }), nul()),
	},
	ticks: {
		read: { label: messages.message("tickRead"), gives: ["adrs", "nextNumber"], atLeast: viewer },
		write: {
			label: messages.message("tickWrite"),
			gives: ["read", "addAdr", "updateAdr", "deleteAdr"],
			atLeast: participant,
		},
	},
});

/** An ADR log's id: a thing of `AdrKind`. */
export type AdrId = IdOf<typeof AdrKind>;

/** An ADR log's id as a schema (see `AdrId`). */
export const AdrId = str<AdrId>();
