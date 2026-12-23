// The task board on the server: its tasks, next number and dispatch templates in one value per board (the base stores,
// versions and retires it with the board), the methods that add and change a task and run or configure its dispatch,
// and the projects selection the page reads to keep a Task thing in every project.

import {
	ChordError,
	type Ctx,
	defineFacet,
	invalid,
	type PiRoamPrincipal,
	type Static,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { serveSelections, thingServer } from "@earendil-works/pi-roam/v1/server";
import { nearestDefaults } from "@earendil-works/pi-roam/v1/server/sessions";
import { materializeAdrs } from "./adrs.ts";
import { agentCommand, buildDispatchPrompt } from "./agents.ts";
import {
	type Adr,
	AdrKind,
	AdrLogSchema,
	type AdrStatusSchema,
	BoardSchema,
	type BoardValue,
	type Dispatch,
	type DispatchTemplate,
	EMPTY_ADR_LOG,
	EMPTY_BOARD,
	Projects,
	type Task,
	TaskKind,
	type TaskStatusSchema,
} from "./contract.ts";
import { dispatchToRex } from "./dispatch.ts";
import { trimCapture } from "./dispatch-prompt.ts";
import { DISPATCH_CAPTURE_MAX, DISPATCH_MESSAGE_MAX, isLivePhase, statusForPhase } from "./domain.ts";
import { materializeIssues } from "./issues.ts";
import { messages } from "./messages.ts";
import { workbenchPlugin } from "./plugin.ts";
import { RexCli } from "./rex.ts";
import { DispatchWatch, serveDispatchWatch } from "./watch.ts";

/**
 * A board's tasks, next number and dispatch templates, one value per board: the base stores it, versions it and
 * retires it with it. Version 2 adds the dispatch templates and their default; version 3 the dispatch's blocked kind
 * and exit code (both left out of earlier dispatches); version 4 merges `stuck` into `pending` and adds `done`.
 */
const Board = workbenchPlugin.thingValue(TaskKind, "data", {
	version: 4,
	schema: BoardSchema,
	empty: EMPTY_BOARD,
	migrate: (old, from) => {
		const before = (typeof old === "object" && old !== null ? old : {}) as Partial<BoardValue>;
		const rawTasks = Array.isArray(before.tasks) ? before.tasks : [];
		const tasks =
			from < 4
				? rawTasks.map((task) =>
						(task as { status?: string }).status === "stuck" ? { ...task, status: "pending" as const } : task,
					)
				: rawTasks;
		return {
			tasks,
			nextNumber: typeof before.nextNumber === "number" ? before.nextNumber : 1,
			templates: from >= 2 && Array.isArray(before.templates) ? before.templates : [],
			defaultTemplate: from >= 2 && typeof before.defaultTemplate === "string" ? before.defaultTemplate : "",
		};
	},
});

/** A project's ADR log, one value per ADR thing: the base stores, versions and retires it with the thing. */
const AdrLog = workbenchPlugin.thingValue(AdrKind, "adr-data", {
	version: 1,
	schema: AdrLogSchema,
	empty: EMPTY_ADR_LOG,
});

/** Now, as a task keeps its times (milliseconds since the epoch). */
const now = (): number => Date.now();

/** A task's status, as the methods read it. */
type Status = Static<typeof TaskStatusSchema>;

/** An ADR's status, as the methods read it. */
type AdrStatusValue = Static<typeof AdrStatusSchema>;

export default defineFacet((host) => {
	const rex = new RexCli();
	serveDispatchWatch(host, rex);

	/**
	 * Mirrors the board's tickets as Markdown in `folder` for the agent CLIs a dispatch runs, answering each task's
	 * file relative to the folder; `undefined` when there is no folder or it can't be written (the board never fails a
	 * write for its mirror: a dispatch then keeps the description in the prompt).
	 */
	const mirrorTickets = async (
		folder: string | undefined,
		tasks: readonly Task[],
	): Promise<ReadonlyMap<number, string> | undefined> => {
		if (folder === undefined || folder.trim() === "") return undefined;
		try {
			return (await materializeIssues(folder, tasks)).files;
		} catch {
			return undefined;
		}
	};

	/**
	 * Mirrors the project's ADRs as Markdown in `<folder>/.pi-roam/adr/` for coding agent CLIs and editors.
	 * Never fails a write if the project has no folder or can't be written.
	 */
	const mirrorAdrs = async (folder: string | undefined, adrs: readonly Adr[]): Promise<void> => {
		if (folder === undefined || folder.trim() === "") return;
		try {
			await materializeAdrs(folder, adrs);
		} catch {
			// Best-effort mirror; the store value remains the source of truth.
		}
	};

	thingServer(host, TaskKind, {
		values: [Board],
		// Holders of version 2 still call `addTask` for the `null` they know: the number goes to version 3's callers.
		accepts: { 2: { methods: { addTask: { result: () => null } } } },
		implement: ({ thing, workspace, self }) => {
			const board = Board.at(self, thing);
			// The blocks the listener follows: this board's dispatches are added when one starts and dropped when it is
			// cancelled; the listener writes their phases back through `applyDispatch`.
			const watch = self.get(DispatchWatch, {});
			/** The board's value now, watched once and let go. */
			const current = async (ctx: Ctx<PiRoamPrincipal>) => {
				const watched = await board.value.watch(ctx);
				try {
					return watched.value;
				} finally {
					await watched.stop();
				}
			};
			return {
				tasks: () => self.derive([board.value], ([value]) => value.tasks),
				nextNumber: () => self.derive([board.value], ([value]) => value.nextNumber),
				templates: () => self.derive([board.value], ([value]) => value.templates),
				defaultTemplate: () => self.derive([board.value], ([value]) => value.defaultTemplate),
				addTask: async ({ title, status, agent, description }, ctx) => {
					const trimmed = title.trim();
					if (trimmed === "") {
						throw invalid("args", "workbench: a task needs a title", {
							message: messages.message("titleRequired"),
						});
					}
					// The number this add took, as the value's transaction gave it: a retried transaction gives the one it kept.
					let number = 0;
					let tasks: Task[] = [];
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
						tasks = [...value.tasks, next];
						return { ...value, tasks, nextNumber: value.nextNumber + 1 };
					}, ctx);
					await mirrorTickets(await projectFolder(workspace, ctx), tasks);
					return { number };
				},
				updateTask: async (patch, ctx) => {
					let tasks: Task[] = [];
					await board.update((value) => {
						const at = now();
						const index = value.tasks.findIndex((task) => task.number === patch.number);
						const currentTask = value.tasks[index];
						if (currentTask === undefined) {
							throw invalid("args", "workbench: no task with that number", {
								message: messages.message("taskNotFound"),
							});
						}
						const title = patch.title === undefined ? currentTask.title : patch.title.trim();
						if (title === "") {
							throw invalid("args", "workbench: a task needs a title", {
								message: messages.message("titleRequired"),
							});
						}
						const status: Status = patch.status ?? currentTask.status;
						const startedAt =
							status === "in_progress"
								? currentTask.status === "in_progress" && currentTask.startedAt > 0
									? currentTask.startedAt
									: at
								: 0;
						const next: Task = {
							...currentTask,
							title,
							status,
							description: patch.description === undefined ? currentTask.description : patch.description,
							agent: patch.agent === undefined ? currentTask.agent : patch.agent.trim(),
							startedAt,
							updatedAt: at,
						};
						tasks = [...value.tasks];
						tasks[index] = next;
						return { ...value, tasks };
					}, ctx);
					await mirrorTickets(await projectFolder(workspace, ctx), tasks);
					return null;
				},
				saveDispatchTemplates: async ({ templates, defaultTemplate }, ctx) => {
					const cleaned: DispatchTemplate[] = templates.map((template) => ({
						id: template.id.trim(),
						name: template.name.trim(),
						agent: template.agent.trim(),
						skills: template.skills.map((skill) => skill.trim()).filter((skill) => skill !== ""),
						prompt: template.prompt.trim(),
					}));
					if (cleaned.some((template) => template.id === "")) {
						throw invalid("args", "workbench: a dispatch template needs an id", {
							message: messages.message("templateInvalid"),
						});
					}
					if (new Set(cleaned.map((template) => template.id)).size !== cleaned.length) {
						throw invalid("args", "workbench: two dispatch templates share an id", {
							message: messages.message("templateInvalid"),
						});
					}
					if (cleaned.some((template) => template.name === "")) {
						throw invalid("args", "workbench: a dispatch template needs a name", {
							message: messages.message("templateNameRequired"),
						});
					}
					const ids = new Set(cleaned.map((template) => template.id));
					await board.update((value) => {
						const wanted = defaultTemplate === undefined ? value.defaultTemplate : defaultTemplate.trim();
						// A default left out that no longer exists (the template it named was removed) is dropped.
						const chosen = ids.has(wanted) ? wanted : "";
						return { ...value, templates: cleaned, defaultTemplate: chosen };
					}, ctx);
					return null;
				},
				dispatchTask: async ({ number, template: templateId, note, folder }, ctx) => {
					const value = await current(ctx);
					const task = value.tasks.find((one) => one.number === number);
					if (task === undefined) {
						throw invalid("args", "workbench: no task with that number", {
							message: messages.message("taskNotFound"),
						});
					}
					// One dispatch at a time: the task's sheet shows the running one until it ends or is cancelled.
					if (task.dispatch !== undefined && isLivePhase(task.dispatch.phase)) {
						throw invalid("args", "workbench: this task already has a dispatch running", {
							message: messages.message("dispatchBusy"),
						});
					}
					const template = pickTemplate(value, templateId);
					const cwd = folder?.trim() || (await projectFolder(workspace, ctx));
					if (cwd === undefined || cwd === "") {
						throw invalid("args", "workbench: this board is in no project folder", {
							message: messages.message("noFolder"),
						});
					}
					// The board mirrors its tickets in the folder the agent works in: the prompt names the task's file, and
					// the description stays inline when the folder can't be written.
					const files = await mirrorTickets(cwd, value.tasks);
					const prompt = buildDispatchPrompt({ task, template, note, issueFile: files?.get(number) });
					const command = agentCommand(template.agent, prompt);
					if (command === undefined) {
						throw invalid("args", `workbench: unknown agent CLI ${template.agent}`, {
							message: messages.message("unknownAgent", template.agent),
						});
					}
					const remembered = value.tasks.flatMap((one) =>
						one.dispatch === undefined ? [] : [one.dispatch.sessionId],
					);
					let opened: { sessionId: string; blockId: string; windowId: string };
					try {
						opened = await dispatchToRex(rex, {
							folder: cwd,
							label: `#${task.number} ${task.title}`,
							argv: [command.command, ...command.args],
							remembered,
						});
					} catch (error) {
						const detail = error instanceof Error ? error.message : String(error);
						throw new ChordError({
							code: "unavailable",
							message: `workbench: rex failed to open the dispatch: ${detail}`,
							details: { message: messages.message("rexFailed", detail) },
						});
					}
					const at = now();
					const dispatch: Dispatch = {
						agent: template.agent,
						template: template.id,
						sessionId: opened.sessionId,
						blockId: opened.blockId,
						windowId: opened.windowId,
						phase: "starting",
						message: "",
						dispatchedAt: at,
						lastEventAt: at,
						finishedAt: 0,
					};
					let tasks: Task[] = [];
					await board.update((boardValue) => {
						const index = boardValue.tasks.findIndex((one) => one.number === number);
						const existing = boardValue.tasks[index];
						if (existing === undefined) {
							throw invalid("args", "workbench: no task with that number", {
								message: messages.message("taskNotFound"),
							});
						}
						if (existing.dispatch !== undefined && isLivePhase(existing.dispatch.phase)) {
							throw invalid("args", "workbench: this task already has a dispatch running", {
								message: messages.message("dispatchBusy"),
							});
						}
						tasks = [...boardValue.tasks];
						tasks[index] = { ...existing, dispatch, status: "in_progress", startedAt: at, updatedAt: at };
						return { ...boardValue, tasks };
					}, ctx);
					await mirrorTickets(cwd, tasks);
					// The listener follows the new block from here on; a failure to register leaves the dispatch as it is.
					await watch.add(
						{ board: thing, workspace, number, sessionId: opened.sessionId, blockId: opened.blockId },
						ctx,
					);
					return { sessionId: opened.sessionId, blockId: opened.blockId };
				},
				applyDispatch: async ({ number, phase, blockedKind, message, exitCode }, ctx) => {
					let changed: Task[] | undefined;
					await board.update((boardValue) => {
						const at = now();
						const index = boardValue.tasks.findIndex((one) => one.number === number);
						const task = boardValue.tasks[index];
						if (task === undefined || task.dispatch === undefined) return boardValue;
						const dispatch = task.dispatch;
						const blocked = phase === "blocked" && blockedKind !== undefined;
						const said = (message ?? "").trim().slice(0, DISPATCH_MESSAGE_MAX);
						const ended = phase === "done" || phase === "error";
						const finishedAt = ended
							? dispatch.phase === phase && dispatch.finishedAt > 0
								? dispatch.finishedAt
								: at
							: 0;
						if (
							dispatch.phase === phase &&
							dispatch.blockedKind === (blocked ? blockedKind : undefined) &&
							dispatch.message === said &&
							dispatch.exitCode === exitCode &&
							dispatch.finishedAt === finishedAt
						) {
							return boardValue;
						}
						const status = statusForPhase(phase);
						const startedAt =
							status === "in_progress"
								? task.status === "in_progress" && task.startedAt > 0
									? task.startedAt
									: at
								: 0;
						const next: Dispatch = {
							agent: dispatch.agent,
							template: dispatch.template,
							sessionId: dispatch.sessionId,
							blockId: dispatch.blockId,
							windowId: dispatch.windowId,
							phase,
							...(blocked ? { blockedKind } : {}),
							message: said,
							dispatchedAt: dispatch.dispatchedAt,
							lastEventAt: at,
							finishedAt,
							...(exitCode === undefined ? {} : { exitCode }),
						};
						const nextTasks = [...boardValue.tasks];
						nextTasks[index] = { ...task, status, startedAt, updatedAt: at, dispatch: next };
						changed = nextTasks;
						return { ...boardValue, tasks: nextTasks };
					}, ctx);
					if (changed !== undefined) await mirrorTickets(await projectFolder(workspace, ctx), changed);
					return null;
				},
				cancelDispatch: async ({ number }, ctx) => {
					const value = await current(ctx);
					const task = value.tasks.find((one) => one.number === number);
					if (task === undefined) {
						throw invalid("args", "workbench: no task with that number", {
							message: messages.message("taskNotFound"),
						});
					}
					const dispatch = task.dispatch;
					if (dispatch === undefined) {
						throw invalid("args", "workbench: this task has no dispatch to cancel", {
							message: messages.message("noDispatch"),
						});
					}
					// Forgotten first: the pane's closing must not be read as the agent's failure.
					await watch.remove({ board: thing, number }, ctx);
					try {
						await rex.closeBlock(dispatch.sessionId, dispatch.blockId);
					} catch {
						// The pane (or its session) may be gone already: the record goes either way.
					}
					let tasks: Task[] | undefined;
					await board.update((boardValue) => {
						const at = now();
						const index = boardValue.tasks.findIndex((one) => one.number === number);
						const existing = boardValue.tasks[index];
						if (existing === undefined) return boardValue;
						const { dispatch: _dropped, ...rest } = existing;
						tasks = [...boardValue.tasks];
						tasks[index] = { ...rest, status: "todo", startedAt: 0, updatedAt: at };
						return { ...boardValue, tasks };
					}, ctx);
					if (tasks !== undefined) await mirrorTickets(await projectFolder(workspace, ctx), tasks);
					return null;
				},
				captureDispatch: async ({ number }, ctx) => {
					const value = await current(ctx);
					const task = value.tasks.find((one) => one.number === number);
					if (task === undefined) {
						throw invalid("args", "workbench: no task with that number", {
							message: messages.message("taskNotFound"),
						});
					}
					const dispatch = task.dispatch;
					if (dispatch === undefined) {
						throw invalid("args", "workbench: this task has no dispatch", {
							message: messages.message("noDispatchToRead"),
						});
					}
					try {
						const raw = await rex.captureBlock(dispatch.sessionId, dispatch.blockId);
						return { screen: trimCapture(raw, DISPATCH_CAPTURE_MAX) };
					} catch (error) {
						const detail = error instanceof Error ? error.message : String(error);
						throw new ChordError({
							code: "unavailable",
							message: `workbench: rex failed to capture the dispatch: ${detail}`,
							details: { message: messages.message("rexCaptureFailed", detail) },
						});
					}
				},
				replyDispatch: async ({ number, text, key }, ctx) => {
					const hasText = text !== undefined && text !== "";
					if (!hasText && key === undefined) {
						throw invalid("args", "workbench: a reply needs text or a key", {
							message: messages.message("dispatchReplyRequired"),
						});
					}
					const value = await current(ctx);
					const task = value.tasks.find((one) => one.number === number);
					if (task === undefined) {
						throw invalid("args", "workbench: no task with that number", {
							message: messages.message("taskNotFound"),
						});
					}
					const dispatch = task.dispatch;
					if (dispatch === undefined) {
						throw invalid("args", "workbench: this task has no dispatch", {
							message: messages.message("noDispatchToRead"),
						});
					}
					try {
						if (hasText) await rex.sendText(dispatch.sessionId, dispatch.blockId, text);
						if (key !== undefined) await rex.sendKey(dispatch.sessionId, dispatch.blockId, key);
					} catch (error) {
						const detail = error instanceof Error ? error.message : String(error);
						throw new ChordError({
							code: "unavailable",
							message: `workbench: rex failed to send input to the dispatch: ${detail}`,
							details: { message: messages.message("rexReplyFailed", detail) },
						});
					}
					return null;
				},
			};
		},
	});
	thingServer(host, AdrKind, {
		values: [AdrLog],
		implement: ({ thing, workspace, self }) => {
			const log = AdrLog.at(self, thing);
			return {
				adrs: () => self.derive([log.value], ([value]) => value.adrs),
				nextNumber: () => self.derive([log.value], ([value]) => value.nextNumber),
				addAdr: async ({ title, status, body, supersededBy }, ctx) => {
					const trimmed = title.trim();
					if (trimmed === "") {
						throw invalid("args", "workbench: an ADR needs a title", {
							message: messages.message("adrTitleRequired"),
						});
					}
					let number = 0;
					let adrs: Adr[] = [];
					await log.update((value) => {
						const at = now();
						number = value.nextNumber;
						const nextStatus: AdrStatusValue = status ?? "accepted";
						if (supersededBy !== undefined) {
							if (supersededBy === number) {
								throw invalid("args", "workbench: an ADR cannot supersede itself", {
									message: messages.message("adrSupersededSelf"),
								});
							}
							if (!value.adrs.some((one) => one.number === supersededBy)) {
								throw invalid("args", "workbench: superseding ADR not found", {
									message: messages.message("adrSupersededMissing"),
								});
							}
						}
						const next: Adr = {
							number,
							title: trimmed,
							status: nextStatus,
							body: body ?? "",
							...(nextStatus === "superseded" && supersededBy !== undefined ? { supersededBy } : {}),
							createdAt: at,
							updatedAt: at,
						};
						adrs = [...value.adrs, next];
						return { ...value, adrs, nextNumber: value.nextNumber + 1 };
					}, ctx);
					await mirrorAdrs(await projectFolder(workspace, ctx), adrs);
					return { number };
				},
				updateAdr: async (patch, ctx) => {
					let adrs: Adr[] = [];
					await log.update((value) => {
						const at = now();
						const index = value.adrs.findIndex((one) => one.number === patch.number);
						const existing = value.adrs[index];
						if (existing === undefined) {
							throw invalid("args", "workbench: no ADR with that number", {
								message: messages.message("adrNotFound"),
							});
						}
						const title = patch.title === undefined ? existing.title : patch.title.trim();
						if (title === "") {
							throw invalid("args", "workbench: an ADR needs a title", {
								message: messages.message("adrTitleRequired"),
							});
						}
						const nextStatus: AdrStatusValue = patch.status ?? existing.status;
						let nextSupersededBy: number | undefined;
						if (patch.supersededBy === 0) {
							nextSupersededBy = undefined;
						} else if (patch.supersededBy !== undefined) {
							if (patch.supersededBy === existing.number) {
								throw invalid("args", "workbench: an ADR cannot supersede itself", {
									message: messages.message("adrSupersededSelf"),
								});
							}
							if (!value.adrs.some((one) => one.number === patch.supersededBy)) {
								throw invalid("args", "workbench: superseding ADR not found", {
									message: messages.message("adrSupersededMissing"),
								});
							}
							nextSupersededBy = patch.supersededBy;
						} else if (nextStatus === "superseded") {
							nextSupersededBy = existing.supersededBy;
						} else {
							nextSupersededBy = undefined;
						}
						const next: Adr = {
							number: existing.number,
							title,
							status: nextStatus,
							body: patch.body === undefined ? existing.body : patch.body,
							...(nextStatus === "superseded" && nextSupersededBy !== undefined
								? { supersededBy: nextSupersededBy }
								: {}),
							createdAt: existing.createdAt,
							updatedAt: at,
						};
						adrs = [...value.adrs];
						adrs[index] = next;
						return { ...value, adrs };
					}, ctx);
					await mirrorAdrs(await projectFolder(workspace, ctx), adrs);
					return null;
				},
				deleteAdr: async ({ number }, ctx) => {
					let adrs: Adr[] = [];
					await log.update((value) => {
						if (!value.adrs.some((one) => one.number === number)) {
							throw invalid("args", "workbench: no ADR with that number", {
								message: messages.message("adrNotFound"),
							});
						}
						adrs = value.adrs
							.filter((one) => one.number !== number)
							.map((one) => {
								if (one.supersededBy !== number) return one;
								const { supersededBy: _dropped, ...rest } = one;
								return rest;
							});
						return { ...value, adrs };
					}, ctx);
					await mirrorAdrs(await projectFolder(workspace, ctx), adrs);
					return null;
				},
			};
		},
	});
	serveSelections(host, [Projects]);
});

/** The template a dispatch picks: the one named, else the board's default; refused when there is none. */
function pickTemplate(value: BoardValue, templateId: string | undefined): DispatchTemplate {
	const wanted = (templateId ?? "").trim() || value.defaultTemplate;
	if (wanted === "") {
		throw invalid("args", "workbench: no dispatch template is chosen", {
			message: messages.message("templateRequired"),
		});
	}
	const found = value.templates.find((template) => template.id === wanted);
	if (found === undefined) {
		throw invalid("args", "workbench: no dispatch template with that id", {
			message: messages.message("templateNotFound"),
		});
	}
	return found;
}

/** The folder the board's project works in, from the nearest session defaults; none when the place has no folder. */
async function projectFolder(workspace: WorkspaceId, ctx: Ctx<PiRoamPrincipal>): Promise<string | undefined> {
	try {
		const defaults = await nearestDefaults(workspace, ctx);
		return defaults.location?.kind === "folder" ? defaults.location.location.folder : undefined;
	} catch {
		return undefined;
	}
}
