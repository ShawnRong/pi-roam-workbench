// The task board on the server: its tasks and next number in one value per board (the base stores, versions and
// retires it with the board), the methods that add and change a task, and the projects selection the page reads to
// keep a Task thing in every project.

import { defineFacet, invalid, type Static } from "@earendil-works/pi-roam/v1";
import { serveSelections, thingServer } from "@earendil-works/pi-roam/v1/server";
import { BoardSchema, EMPTY_BOARD, Projects, type Task, TaskKind, type TaskStatusSchema } from "./contract.ts";
import { messages } from "./messages.ts";
import { workbenchPlugin } from "./plugin.ts";

/** A board's tasks and next number, one value per board: the base stores it, versions it and retires it with it. */
const Board = workbenchPlugin.thingValue(TaskKind, "data", {
	version: 1,
	schema: BoardSchema,
	empty: EMPTY_BOARD,
});

/** Now, as a task keeps its times (milliseconds since the epoch). */
const now = (): number => Date.now();

/** A task's status, as the methods read it. */
type Status = Static<typeof TaskStatusSchema>;

export default defineFacet((host) => {
	thingServer(host, TaskKind, {
		values: [Board],
		// Holders of version 2 still call `addTask` for the `null` they know: the number goes to version 3's callers.
		accepts: { 2: { methods: { addTask: { result: () => null } } } },
		implement: ({ thing, self }) => {
			const board = Board.at(self, thing);
			return {
				tasks: () => self.derive([board.value], ([value]) => value.tasks),
				nextNumber: () => self.derive([board.value], ([value]) => value.nextNumber),
				addTask: async ({ title, status, agent, description }, ctx) => {
					const trimmed = title.trim();
					if (trimmed === "") {
						throw invalid("args", "workbench: a task needs a title", {
							message: messages.message("titleRequired"),
						});
					}
					// The number this add took, as the value's transaction gave it: a retried transaction gives the one it kept.
					let number = 0;
					await board.update((value) => {
						const at = now();
						number = value.nextNumber;
						const next: Task = {
							number,
							title: trimmed,
							status: status ?? "todo",
							description: description ?? "",
							agent: (agent ?? "").trim(),
							tokens: 0,
							startedAt: status === "in_progress" ? at : 0,
							createdAt: at,
							updatedAt: at,
						};
						return { tasks: [...value.tasks, next], nextNumber: value.nextNumber + 1 };
					}, ctx);
					return { number };
				},
				updateTask: async (patch, ctx) => {
					await board.update((value) => {
						const at = now();
						const index = value.tasks.findIndex((task) => task.number === patch.number);
						const current = value.tasks[index];
						if (current === undefined) {
							throw invalid("args", "workbench: no task with that number", {
								message: messages.message("taskNotFound"),
							});
						}
						const title = patch.title === undefined ? current.title : patch.title.trim();
						if (title === "") {
							throw invalid("args", "workbench: a task needs a title", {
								message: messages.message("titleRequired"),
							});
						}
						const status: Status = patch.status ?? current.status;
						const startedAt =
							status === "in_progress"
								? current.status === "in_progress" && current.startedAt > 0
									? current.startedAt
									: at
								: 0;
						const next: Task = {
							...current,
							title,
							status,
							description: patch.description === undefined ? current.description : patch.description,
							agent: patch.agent === undefined ? current.agent : patch.agent.trim(),
							startedAt,
							updatedAt: at,
						};
						const tasks = [...value.tasks];
						tasks[index] = next;
						return { ...value, tasks };
					}, ctx);
					return null;
				},
			};
		},
	});
	serveSelections(host, [Projects]);
});
