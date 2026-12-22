// The workbench's task board: the thing kind `workbench.task`, one thing in each project workspace (its row draws at
// the top of the project in the coding rail: a thing kind with a view of its own is a level's content, drawn before
// the level's sessions), its tasks and the next number a new task takes, and the selection of projects (every
// `pi.coding.project` below Pi) that the page walks to keep one there.

import {
	arr,
	editor,
	type IdOf,
	int,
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
import { AGENT_MAX, DESCRIPTION_MAX, TASK_STATUSES, TITLE_MAX } from "./domain.ts";
import { messages } from "./messages.ts";
import { workbenchPlugin } from "./plugin.ts";

/** A task's status, as its field keeps it. */
export const TaskStatusSchema = oneOf(...TASK_STATUSES);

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
});

/** A task as the board keeps it. */
export type Task = Static<typeof TaskSchema>;

/** What the board keeps: its tasks, in the order they were made, and the number the next task takes. */
export const BoardSchema = obj({
	tasks: arr(TaskSchema, { max: 2000 }),
	nextNumber: int({ min: 1 }),
});

/** A board's fields before anything was written: the value's `empty`. */
export const EMPTY_BOARD: Static<typeof BoardSchema> = { tasks: [], nextNumber: 1 };

/** What the task board's view reads: its tasks. */
export const TASK_READ = ["tasks"] as const;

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
export const TaskKind = TaskKindV2.evolve((e) => e.result("addTask", obj({ number: int({ min: 1 }) })));

/** A task board's id: a thing of `TaskKind`. */
export type TaskId = IdOf<typeof TaskKind>;

/** A task board's id as a schema (see `TaskId`). */
export const TaskId = str<TaskId>();

/** Every project below Pi, by name: the page keeps a Task thing in each (a project's `Task` row). */
export const Projects = workbenchPlugin.selection("projects", {
	kinds: [Project],
	depth: "below",
	sort: [{ by: "name", dir: "asc" }],
});
