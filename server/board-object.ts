// The board kind's methods: checks what a caller asks against the card as it is now, and writes it. Anything that takes
// time (worktrees, sessions, landing) is only written down here as the card's job; the engine does it.

import {
	ChordError,
	type Ctx,
	callerKeyOf,
	epochNow,
	type FacetHost,
	forbidden,
	idOf,
	invalid,
	type PiRoamPrincipal,
	type SessionId,
	sessionOf,
	ThingsList,
	until,
	uuidv7,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import type { Location } from "@earendil-works/pi-roam/v1/harness";
import { makeWorkspace, ServerRuntime, SessionAccess, Things, thingServer } from "@earendil-works/pi-roam/v1/server";
import { MachineConnections, placedLocation } from "@earendil-works/pi-roam/v1/server/environments";
import { SessionDefaultsKind, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	ABANDONED,
	AT_ONCE,
	type Author,
	type BoardId,
	BoardKind,
	type Card,
	type CardChange,
	type CardFile,
	type CardId,
	CHUNK,
	type DispatchTemplate,
	FILE_MAX,
	FIRST_CONFIG,
	IMAGE_TYPES,
	type NewCard,
	type Note,
	type Someone,
} from "../contract.ts";
import { trimCapture } from "../dispatch-prompt.ts";
import { DISPATCH_CAPTURE_MAX, isLivePhase, isValidBranchName } from "../domain.ts";
import { messages } from "../messages.ts";
import { CardAgent } from "../own.ts";
import type { RexRunner } from "../rex.ts";
import {
	entry,
	event,
	excerptOf,
	graphOf,
	isAbandoned,
	isDone,
	moved,
	newCard,
	orderFor,
	takesPlace,
	unblocked,
} from "../shared/cards.ts";
import { withNotes } from "../shared/notes.ts";
import { DEFAULT_GUIDE } from "../shared/orchestrator.ts";
import { resolveTemplateId, TaskGraph } from "../shared/task-graph.ts";
import { DispatchWatch } from "../watch.ts";
import { readChanges, readTexts } from "./changes.ts";
import { linesOf } from "./diff.ts";
import { newJob } from "./engine.ts";
import { BoardFiles, FileBox } from "./files.ts";
import { runOn } from "./machine.ts";
import { BoardStore, changeCard, firstInner, NO_ORCHESTRATOR, type StoredBoard, type StoredCard } from "./store.ts";

type Root = Ctx<PiRoamPrincipal>;
/** How often the orchestrator sends one card back before a person has to look. */
const SENDS_BACK = 3;

type ErrorKey = Extract<Parameters<typeof messages.message>[0], `error${string}`>;

function no(key: Exclude<ErrorKey, "errorDirty">): never {
	throw invalid("args", `workbench: ${key}`, { message: messages.message(key) });
}

/** The folder `workspace`'s own session defaults name (a project's); none where they name none. */
async function projectFolder(workspace: WorkspaceId, ctx: Root): Promise<Location | null> {
	const list = await ctx.get(ThingsList, { workspace, kind: SessionDefaultsKind.name, from: "here" });
	const [row] = (await until(list.list, () => true, ctx)).rows;
	const thing = row === undefined ? undefined : idOf(SessionDefaultsKind, row);
	if (thing === undefined) return null;
	const read = withTicks(await ctx.get(SessionDefaultsKind.contract, { workspace, thing }), "read");
	const location = read === undefined ? null : (await until(read.defaults, () => true, ctx)).location;
	return location?.kind === "folder" ? location.location : null;
}

export function serveBoards(host: FacetHost<PiRoamPrincipal>, rex: RexRunner): void {
	thingServer(host, BoardKind, {
		implement: ({ thing, workspace, caller, granted, self }) => {
			const board = thing as BoardId;
			const store = self.get(BoardStore, {});
			const things = self.get(Things, {});
			const runtime = self.registry(ServerRuntime);
			const keep = self.registry(MachineConnections);
			const boardRows = self.liveQuery(store.boards.one, { board }, { first: 1 });
			const box = () => new FileBox(runtime.value.dataDir);
			const manages = granted.has("manage");

			const boardNow = async (ctx: Root): Promise<StoredBoard> =>
				(await store.board({ board }, ctx)) ?? no("errorCard");
			const cardNow = async (card: CardId, ctx: Root): Promise<StoredCard> =>
				(await store.card({ board, card }, ctx)) ?? no("errorCard");
			const change = (card: CardId, fn: Parameters<typeof changeCard>[2], ctx: Root) =>
				changeCard(
					store,
					{ board, card },
					(now) => {
						if (now.body.archived) no("errorArchived");
						return fn(now);
					},
					ctx,
				);

			/** The caller as the thread names them. */
			const author = async (ctx: Root): Promise<Author> => {
				const who = ctx.principal;
				if (caller.kind === "person")
					return { kind: "person", person: caller.person, name: who?.kind === "person" ? who.name : "Someone" };
				if (caller.kind === "agent") return { kind: "agent", session: caller.session };
				return { kind: "board" };
			};
			const someone = (by: Author): Someone | null =>
				by.kind === "person" ? { person: by.person, name: by.name } : null;

			/** Refuses unless the calling agent is the board's orchestrator. */
			const leads = async (ctx: Root): Promise<void> => {
				const { session } = await store.orchestrator({ board }, ctx);
				if (caller.kind !== "agent" || caller.session !== session)
					throw forbidden("workbench: only the board's orchestrator does that", {
						message: messages.message("errorLeads"),
					});
			};
			const isBy = (by: Author, note: Note): boolean =>
				(by.kind === "person" && note.author.kind === "person" && note.author.person === by.person) ||
				(by.kind === "agent" && note.author.kind === "agent" && note.author.session === by.session);
			/** The caller's comments on lines the card's agent hasn't got yet: they go with their next words to it. */
			const unsent = async (card: CardId, by: Author, ctx: Root): Promise<Note[]> =>
				(await store.notesNow({ board, card }, ctx)).filter((note) => !note.sent && isBy(by, note));
			const sentNotes = async (card: CardId, notes: readonly Note[], ctx: Root): Promise<void> => {
				if (notes.length > 0) await store.sentNotes({ board, card, ids: notes.map((note) => note.id) }, ctx);
			};
			/** Stops a card's dispatched pane: its watch row goes, its block is closed, its card says so. */
			const stopDispatch = async (card: CardId, ctx: Root): Promise<void> => {
				const by = await author(ctx);
				const row = await cardNow(card, ctx);
				const dispatch = row.body.dispatch;
				await (await ctx.get(DispatchWatch, {})).remove({ board, card }, ctx);
				if (dispatch !== null) await rex.closeBlock(dispatch.sessionId, dispatch.blockId).catch(() => undefined);
				await change(
					card,
					(_now) => ({
						body: {
							dispatch: null,
							run: "stopped" as const,
							asking: false,
							problem: { kind: "stopped" as const, text: "Someone stopped the agent." },
						},
						entries: [event("Stopped the agent.", by)],
					}),
					ctx,
				);
			};
			const maySend = async (session: SessionId, ctx: Root): Promise<void> => {
				// An agent on this board may put work back in front of another card's agent only as a person's helper would:
				// through the card, which says who wrote it.
				if (caller.kind !== "person") return;
				const access = await ctx.get(SessionAccess, { session, callerKey: callerKeyOf(caller) });
				const answer = await until(access.answer, () => true, ctx);
				if (answer?.ticks.includes("send") !== true) no("errorSend");
			};

			const validateGraph = async (
				proposed: readonly Card[],
				focusIds: readonly CardId[],
				ctx: Root,
			): Promise<void> => {
				const all = await store.cardsNow({ board }, ctx);
				const byId = new Map<CardId, Card>(all.map((row) => [row.card, row.body]));
				for (const card of proposed) byId.set(card.id, card);
				const graph = new TaskGraph(byId.values());
				const problem = graph.validate(focusIds);
				if (problem !== undefined) {
					const key = /cycle/i.test(problem)
						? "errorCycle"
						: /abandoned/i.test(problem)
							? "errorAbandonedBlocker"
							: "errorCard";
					throw invalid("args", `workbench: ${problem}`, { message: messages.message(key) });
				}
			};

			const create = async (inputs: readonly NewCard[], ctx: Root): Promise<CardId[]> => {
				const by = await author(ctx);
				const [row, all] = await Promise.all([boardNow(ctx), store.cardsNow({ board }, ctx)]);
				const status = row.statuses.find((each) => each.stage === "backlog")?.id ?? no("errorColumn");
				// An agent's cards belong to whoever its own card belongs to.
				let responsible = someone(by);
				let from: CardId | null = null;
				if (by.kind === "agent" && by.card !== undefined) {
					from = by.card;
					responsible = all.find((each) => each.card === by.card)?.body.responsible ?? null;
				} else if (by.kind === "agent") {
					const lead = await store.orchestrator({ board }, ctx);
					if (lead.session === by.session) responsible = lead.by;
				}
				const bodies = all.map((each) => each.body);
				let order = orderFor(bodies, status, "", "");
				const made: Card[] = [];
				for (const input of inputs) {
					const template = resolveTemplateId(row.config.templates, input.template);
					if (template === undefined) {
						throw invalid("args", `workbench: no dispatch template matching "${input.template ?? ""}"`, {
							message: messages.message("templateNotFound"),
						});
					}
					if (input.branch !== undefined && !isValidBranchName(input.branch)) no("errorInvalidBranch");
					const card = newCard(input, {
						status,
						order,
						by: responsible,
						createdFrom: from,
						blockedBy: [],
						template,
					});
					if (card.title === "") no("errorCard");
					made.push(card);
					order += 1024;
				}
				// `#2` names the second card of this call (for both `parent`, `blockedBy`, and `requireDone`).
				const named = (id: string): CardId => {
					const match = /^#(\d+)$/.exec(id.trim());
					return match === null ? id : (made[Number(match[1]) - 1]?.id ?? no("errorCard"));
				};
				made.forEach((card, index) => {
					const input = inputs[index]!;
					const rawParent = input.parent?.trim();
					card.parentId = rawParent === undefined || rawParent === "" ? null : named(rawParent);
					const strict = [...new Set((input.requireDone ?? []).map(named))];
					card.requireDone = strict;
					card.blockedBy = [...new Set([...(input.blockedBy ?? []).map(named), ...strict])];
				});
				await validateGraph(
					made,
					made.map((card) => card.id),
					ctx,
				);
				// Cards that already have subtasks in this batch are parent containers and never auto-start themselves.
				const batchParents = new Set<CardId>(
					made.flatMap((card) => (card.parentId === null ? [] : [card.parentId])),
				);
				await store.addCards(
					{
						board,
						cards: made.map((body, index) => ({
							body: {
								...body,
								autoStart: body.autoStart && body.worker === "agent" && !batchParents.has(body.id),
							},
							inner: firstInner(inputs[index]?.description ?? ""),
							files: [...(inputs[index]?.files ?? [])],
						})),
					},
					ctx,
				);
				return made.map((card) => card.id);
			};

			const edit = async (card: CardId, asked: CardChange, ctx: Root): Promise<void> => {
				const [row, current] = await Promise.all([boardNow(ctx), cardNow(card, ctx)]);
				const resolvedTemplate =
					asked.template === undefined ? undefined : resolveTemplateId(row.config.templates, asked.template);
				if (asked.template !== undefined && resolvedTemplate === undefined) {
					throw invalid("args", `workbench: no dispatch template matching "${asked.template}"`, {
						message: messages.message("templateNotFound"),
					});
				}
				const nextBranch = asked.branch === undefined ? undefined : asked.branch.trim();
				if (nextBranch !== undefined) {
					if (!isValidBranchName(nextBranch)) no("errorInvalidBranch");
					if (
						nextBranch !== current.body.branch &&
						(current.body.worktree !== "" || current.body.stage !== "backlog")
					) {
						no("errorBranchLocked");
					}
				}
				// Reconcile `blockedBy` and `requireDone` consistently before validating the graph.
				let nextBlockedBy = asked.blockedBy === undefined ? undefined : [...new Set(asked.blockedBy)];
				let nextRequireDone = asked.requireDone === undefined ? undefined : [...new Set(asked.requireDone)];
				if (nextBlockedBy !== undefined && nextRequireDone === undefined) {
					const allowed = new Set(nextBlockedBy);
					nextRequireDone = current.body.requireDone.filter((id) => allowed.has(id));
				} else if (nextRequireDone !== undefined && nextBlockedBy === undefined) {
					nextBlockedBy = [...new Set([...current.body.blockedBy, ...nextRequireDone])];
				} else if (nextBlockedBy !== undefined && nextRequireDone !== undefined) {
					nextBlockedBy = [...new Set([...nextBlockedBy, ...nextRequireDone])];
				}
				const nextParentId = asked.parentId === undefined ? current.body.parentId : asked.parentId;
				if (nextBlockedBy !== undefined || asked.parentId !== undefined) {
					const proposed: Card = {
						...current.body,
						parentId: nextParentId,
						blockedBy: nextBlockedBy ?? current.body.blockedBy,
						requireDone: nextRequireDone ?? current.body.requireDone,
					};
					await validateGraph([proposed], [card], ctx);
				}
				const by = await author(ctx);
				await change(
					card,
					({ body, inner }) => {
						const title = asked.title?.trim();
						if (title === "") no("errorCard");
						// The agent has read the old one: it hears of the new.
						const said =
							asked.description !== undefined &&
							asked.description !== inner.description &&
							body.dispatch !== null &&
							(body.stage === "working" || body.stage === "review");
						return {
							body: {
								...(title === undefined ? {} : { title }),
								...(asked.description === undefined ? {} : { excerpt: excerptOf(asked.description) }),
								...(asked.labels === undefined ? {} : { labels: [...new Set(asked.labels)] }),
								...(asked.parentId === undefined ? {} : { parentId: asked.parentId }),
								...(nextBlockedBy === undefined ? {} : { blockedBy: nextBlockedBy }),
								...(nextRequireDone === undefined ? {} : { requireDone: nextRequireDone }),
								...(resolvedTemplate === undefined ? {} : { template: resolvedTemplate }),
								...(nextBranch === undefined ? {} : { branch: nextBranch }),
								...(asked.autoStart === undefined
									? {}
									: { autoStart: asked.autoStart && body.stage === "backlog" }),
							},
							inner: asked.description === undefined ? {} : { description: asked.description },
							entries: said
								? [
										entry(
											by,
											"event",
											`Changed the card's description. It says now:\n\n${asked.description}`,
											"pending",
										),
									]
								: [],
							files: asked.files ?? [],
						};
					},
					ctx,
				);
			};

			/** Starts a card, or queues it where the board has no room; whether it started. */
			const start = async (card: CardId, ctx: Root): Promise<boolean> => {
				const [row, all] = await Promise.all([boardNow(ctx), store.cardsNow({ board }, ctx)]);
				const byId = new Map(all.map((each) => [each.card, each.body]));
				if (graphOf(byId).hasChildren(card)) no("errorParentCannotRun");
				const room = all.filter((each) => takesPlace(each.body, byId)).length < row.atOnce;
				const after = await change(
					card,
					({ body }) => {
						// Started already, or on its way: nothing more to do.
						if (body.job?.kind === "start" || body.stage === "working") return undefined;
						if (body.job !== null) no("errorBusy");
						if (body.stage !== "backlog") no("errorStage");
						if (row.config.paused && body.worker === "agent") no("errorPaused");
						if (!unblocked(body, byId)) no("errorBlocked");
						if (body.worker === "agent" && !room) return { body: { autoStart: true, problem: null } };
						return {
							body: {
								...moved(body, row.statuses, "working"),
								autoStart: false,
								problem: null,
								...(body.worker === "agent" ? { job: newJob("start") } : {}),
							},
						};
					},
					ctx,
				);
				return after.body.stage === "working";
			};

			const landCard = async (card: CardId, by: Author, ctx: Root): Promise<void> => {
				await change(
					card,
					({ body }) => {
						if (body.job?.kind === "land") return undefined;
						if (body.job !== null && body.job.kind !== "pr") no("errorBusy");
						if (body.stage === "done") no("errorStage");
						// The request goes with it (`request: ""`): the engine stops following and withdraws it.
						return {
							body: { job: newJob("land"), problem: null },
							inner: { landedBy: by.kind === "person" ? by.name : "" },
						};
					},
					ctx,
				);
			};

			/** Whether the card has an agent that can be written to (one was dispatched, and the card is not over). */
			const hasAgent = (body: Card): boolean =>
				!body.archived && body.stage !== "done" && (body.stage === "working" || body.stage === "review");

			return {
				info: () =>
					self.derive([boardRows], ([{ rows }]) => ({
						location: rows[0]?.location ?? null,
						config: rows[0]?.config ?? FIRST_CONFIG,
						statuses: rows[0]?.statuses ?? [],
					})),
				orchestrator: () =>
					self.derive([self.liveQuery(store.orchestrators.ofBoard, { board }, { first: 1 })], ([{ rows }]) => ({
						...(rows[0]?.body ?? NO_ORCHESTRATOR),
						guide: rows[0]?.body.guide || DEFAULT_GUIDE,
					})),
				runs: () =>
					self.derive([self.liveQuery(store.runs.ofBoard, { board }, { first: 10_000 })], ([{ rows }]) => {
						const all = rows.map((row) => row.body).sort((a, b) => b.startedAt - a.startedAt);
						return [
							...all.filter((run) => run.state === "active"),
							...all.filter((run) => run.state !== "active").slice(0, 5),
						];
					}),
				changes: () =>
					self.derive([self.liveQuery(store.changes.ofBoard, { board }, { first: 100_000 })], ([{ rows }]) =>
						rows.map((row) => row.body),
					),
				notes: () =>
					self.derive([self.liveQuery(store.notes.ofBoard, { board }, { first: 100_000 })], ([{ rows }]) =>
						rows
							.map((row) => row.body)
							.filter(
								(note) =>
									note.sent ||
									note.author.kind !== "person" ||
									(caller.kind === "person" && note.author.person === caller.person),
							),
					),
				diff: async ({ card }, ctx) => {
					const [at, row] = await Promise.all([boardNow(ctx), cardNow(card, ctx)]);
					return (await readChanges(store, things, keep.value, row, at, ctx)) ?? no("errorNoChanges");
				},
				diffFiles: async ({ card, from, to, paths }, ctx) => {
					const at = await boardNow(ctx);
					await cardNow(card, ctx);
					return (
						(await readTexts(things, keep.value, at, { card, from, to, paths }, ctx)) ?? no("errorOldChanges")
					);
				},
				note: async ({ card, id, path, side, line, endLine, quote, text }, ctx) => {
					const by = await author(ctx);
					const row = await cardNow(card, ctx);
					if (row.body.archived) no("errorArchived");
					if (row.body.stage === "done" || row.body.worktree === "") no("errorStage");
					const before = (await store.notesNow({ board, card }, ctx)).find((note) => note.id === id);
					if (before !== undefined && (before.sent || !isBy(by, before))) no("errorNote");
					const end = Math.max(line, endLine);
					let lines = quote;
					if (lines === undefined) {
						// An agent names lines; what they say is read here, so the comment finds them again.
						const at = await boardNow(ctx);
						if (side !== "new" || at.location === null || path.split("/").includes("..")) no("errorNote");
						const run = await runOn(things, keep.value, workspace, at.location.machine, ctx);
						lines = (await linesOf(run, row.body.worktree, path, line, end)) ?? no("errorNoLines");
					}
					const body: Note = {
						id,
						card,
						path,
						side,
						line,
						endLine: end,
						quote: lines.slice(0, 20_000),
						text,
						author: by,
						at: before?.at ?? epochNow(),
						sent: false,
					};
					await store.putNote({ board, card, id, body }, ctx);
					return null;
				},
				removeNote: async ({ card, id }, ctx) => {
					const by = await author(ctx);
					const note = (await store.notesNow({ board, card }, ctx)).find((each) => each.id === id);
					if (note === undefined) return null;
					// A sent one, or an agent's, is anybody's to clear away; a person's draft theirs alone.
					if (!isBy(by, note) && !note.sent && note.author.kind === "person") no("errorNote");
					await store.removeNote({ board, card, id }, ctx);
					return null;
				},
				atOnce: () => self.derive([boardRows], ([{ rows }]) => rows[0]?.atOnce ?? AT_ONCE),
				cards: () =>
					self.derive([self.liveQuery(store.cards.ofBoard, { board }, { first: 100_000 })], ([{ rows }]) =>
						rows.map((row) => row.body),
					),
				card: async ({ card }, ctx) => {
					const row = await cardNow(card, ctx);
					const [entries, files] = await Promise.all([
						store.entries({ board, card }, ctx),
						store.files({ board, card }, ctx),
					]);
					return { description: row.inner.description, entries, files };
				},
				readFile: async ({ file, offset }, ctx) => {
					const row = await store.file({ id: file }, ctx);
					if (row === null || row.board !== board || !row.complete) return no("errorFile");
					const data = await box().read(file, offset, CHUNK);
					return { info: row.file, data: data ?? no("errorFile") };
				},

				create: ({ cards }, ctx) => create(cards, ctx),
				change: async ({ card, change: asked }, ctx) => {
					await edit(card, asked, ctx);
					return null;
				},
				move: async ({ card, status, before }, ctx) => {
					const [row, all, now] = await Promise.all([
						boardNow(ctx),
						store.cardsNow({ board }, ctx),
						cardNow(card, ctx),
					]);
					const to = row.statuses.find((each) => each.id === status) ?? no("errorColumn");
					const abandoned = isAbandoned(now.body);
					if (abandoned && to.id !== ABANDONED) {
						if (to.stage !== "backlog") no("errorStage");
						if (caller.kind === "agent") no("errorPeopleOnly");
						const said = event("Taken up again.", await author(ctx));
						const order = orderFor(
							all.map((each) => each.body),
							status,
							card,
							before,
						);
						await change(
							card,
							({ body }) => {
								if (body.job !== null) no("errorBusy");
								if (!isAbandoned(body)) return undefined;
								// It starts anew, on the branch its work was left on if there was any.
								return {
									body: {
										status,
										stage: to.stage,
										order,
										run: "none",
										problem: null,
										autoStart: false,
										dispatch: null,
									},
									inner: { base: "" },
									entries: [said],
								};
							},
							ctx,
						);
						return null;
					}
					if (to.id === ABANDONED && !abandoned) {
						if (caller.kind !== "person" || !manages) no("errorPeopleOnly");
						if (now.body.stage === "done") no("errorStage");
						const said = event("Abandoned.", await author(ctx));
						const order = orderFor(
							all.map((each) => each.body),
							status,
							card,
							before,
						);
						await change(
							card,
							({ body }) => {
								if (body.job !== null && body.job.kind !== "pr") no("errorBusy");
								if (body.stage === "done") return undefined;
								return {
									body: {
										status,
										stage: to.stage,
										order,
										job: newJob("cleanup"),
										problem: null,
										autoStart: false,
										asking: false,
										progress: "",
									},
									inner: {},
									entries: [said],
								};
							},
							ctx,
						);
						return null;
					}
					if (to.stage === "done" && now.body.stage !== "done") {
						if (caller.kind !== "person" || !manages)
							throw forbidden("workbench: landing needs the manage tick", {
								message: messages.message("errorPeopleOnly"),
							});
						await landCard(card, await author(ctx), ctx);
						return null;
					}
					if (to.stage === "working" && now.body.stage === "backlog") {
						// Queued: it stays where it is until its turn comes.
						if (!(await start(card, ctx))) return null;
					} else if (to.stage !== now.body.stage) {
						// Back to the backlog only while nothing was started; done is final.
						if (
							now.body.stage === "done" ||
							(to.stage === "backlog" && (now.body.dispatch !== null || now.body.worktree !== ""))
						)
							no("errorStage");
						if (to.stage === "review" && now.body.stage === "backlog") no("errorStage");
						if (caller.kind === "agent") no("errorPeopleOnly");
					}
					const order = orderFor(
						all.map((each) => each.body),
						status,
						card,
						before,
					);
					await change(
						card,
						({ body }) => {
							if (body.stage !== to.stage && body.job !== null) no("errorBusy");
							return {
								body: {
									status,
									stage: to.stage,
									order,
									...(to.stage === "backlog" ? { autoStart: false } : {}),
								},
							};
						},
						ctx,
					);
					return null;
				},
				start: async ({ card }, ctx) => {
					await start(card, ctx);
					return null;
				},
				comment: async ({ card, text, files, toAgent }, ctx) => {
					const by = await author(ctx);
					const { body } = await cardNow(card, ctx);
					// Only cards with an agent to write to send it on (a backlog card's words go in with its first prompt).
					const send = toAgent && hasAgent(body);
					const notes = send ? await unsent(card, by, ctx) : [];
					if (text.trim() === "" && (files ?? []).length === 0 && notes.length === 0) return null;
					const said = entry(by, "comment", withNotes(text, notes), send ? "pending" : "none");
					await change(card, () => ({ entries: [said], files: files ?? [], entryOf: said.id }), ctx);
					await sentNotes(card, notes, ctx);
					return null;
				},
				requestChanges: async ({ card, text, files }, ctx) => {
					const by = await author(ctx);
					if (caller.kind !== "person") {
						await leads(ctx);
						// Two agents could go on like this for ever: a person's word starts the count anew.
						const said = await store.entries({ board, card }, ctx);
						const last = said.findLastIndex((each) => each.author.kind === "person");
						const mine = said
							.slice(last + 1)
							.filter(
								(each) =>
									each.author.kind === "agent" && by.kind === "agent" && each.author.session === by.session,
							);
						if (mine.filter((each) => each.delivery !== "none").length >= SENDS_BACK) no("errorSentBack");
					}
					const row = await boardNow(ctx);
					const { body } = await cardNow(card, ctx);
					const notes = await unsent(card, by, ctx);
					const said = entry(by, "comment", withNotes(text, notes), hasAgent(body) ? "pending" : "none");
					await change(
						card,
						(now) => {
							if (now.body.stage !== "review") no("errorStage");
							if (now.body.job !== null && now.body.job.kind !== "pr") no("errorBusy");
							return {
								body: { ...moved(now.body, row.statuses, "working"), job: null, problem: null },
								inner: {},
								entries: [said],
								files: files ?? [],
								entryOf: said.id,
							};
						},
						ctx,
					);
					await sentNotes(card, notes, ctx);
					return null;
				},
				tell: async ({ id, text, files }, ctx) => {
					const who = ctx.principal;
					if (who?.kind !== "person") return no("errorPeopleOnly");
					if (text.trim() === "" && (files ?? []).length === 0) return null;
					const { session: known } = await store.orchestrator({ board }, ctx);
					const [state] = known === null ? [] : await things.archivedOf({ workspaces: [known] }, ctx);
					let session = state === undefined || state.archived ? null : known;
					const row = await boardNow(ctx);
					if (session === null) {
						const made = await makeWorkspace(
							things,
							SessionWorkspace,
							{
								workspace: row.workspace,
								name: "Orchestrator",
								input: {
									nameFromFirstMessage: false,
									...(row.location === null
										? {}
										: { location: { kind: "folder" as const, location: row.location } }),
								},
								by: { kind: "person", person: who.person },
							},
							ctx,
						);
						session = sessionOf(made.workspace);
						await store.setOrchestrator({ board, session, by: { person: who.person, name: who.name } }, ctx);
					} else await maySend(session, ctx);
					const attached: CardFile[] = [];
					for (const file of files ?? []) {
						const found = await store.file({ id: file }, ctx);
						if (found?.board === board && found.complete) attached.push(found.file);
					}
					const listed = attached.map((file) => `- ${file.name} (attachment ${file.id}, ${file.mime})`).join("\n");
					const to = session;
					await runtime.value.host.root(async (root) => {
						await (await root.get(CardAgent, { session: to })).say(
							{
								board,
								author: { kind: "person", person: who.person, name: who.name },
								text: listed === "" ? text : `${text}\n\nAttached:\n${listed}`,
								pictures: attached
									.filter((file) => IMAGE_TYPES.includes(file.mime))
									.map(({ id, name, mime }) => ({ id, name, mime })),
								requestId: `tell:${id}`,
							},
							root,
						);
					}, ctx);
					return null;
				},
				setGuide: async ({ guide }, ctx) => {
					// The default is kept as none, so a better one reaches boards that never changed it.
					const own = guide.trim() === DEFAULT_GUIDE.trim() ? "" : guide;
					await store.setOrchestrator({ board, guide: own }, ctx);
					return null;
				},
				startRun: async ({ title, goal, cards }, ctx) => {
					await leads(ctx);
					const all = new Map((await store.cardsNow({ board }, ctx)).map((each) => [each.card, each.body]));
					const graph = graphOf(all);
					// Expand any parent task into its executable leaf subtasks so the orchestrator can pass either.
					const expanded: CardId[] = [];
					for (const id of cards) {
						const card = all.get(id);
						if (card === undefined) no("errorCard");
						if (card.archived) no("errorArchived");
						if (graph.hasChildren(id)) {
							for (const leaf of graph.leafDescendantsOf(id)) {
								if (!leaf.archived && !isAbandoned(leaf) && leaf.worker === "agent") expanded.push(leaf.id);
							}
						} else {
							if (card.worker !== "agent") no("errorPersonsCard");
							expanded.push(id);
						}
					}
					const wanted = [...new Set(expanded)];
					if (wanted.length === 0) no("errorCard");
					const id = uuidv7();
					const body = { id, title, goal, cards: wanted, state: "active" as const, startedAt: epochNow() };
					// Written before its cards start, so nothing they do is missed; done ones are no news.
					const told = Object.fromEntries(
						wanted.flatMap((card) =>
							all.get(card)?.stage === "done" ? [[card, isDone(all.get(card)) ? "done" : "abandoned"]] : [],
						),
					);
					await store.addRun({ board, run: id, body, told, seq: 0 }, ctx);
					for (const card of wanted)
						await change(
							card,
							(now) => (now.body.stage === "backlog" ? { body: { autoStart: true, problem: null } } : undefined),
							ctx,
						);
					return id;
				},
				stopRun: async ({ run }, ctx) => {
					const mine = (await store.runsNow({ board }, ctx)).find((each) => each.run === run);
					if (mine === undefined) return null;
					if (caller.kind !== "person") await leads(ctx);
					if (!(await store.endRun({ board, run, state: "stopped" }, ctx))) return null;
					// Agents at work finish their cards; nothing more starts.
					for (const card of mine.body.cards)
						await change(
							card,
							(now) => (now.body.autoStart ? { body: { autoStart: false } } : undefined),
							ctx,
						).catch(() => undefined);
					return null;
				},
				answer: async ({ card, text }, ctx) => {
					await leads(ctx);
					const by = await author(ctx);
					const { body } = await cardNow(card, ctx);
					if (!hasAgent(body) || body.dispatch === null) return no("errorNoAgent");
					await change(card, () => ({ entries: [entry(by, "comment", text, "pending")] }), ctx);
					return null;
				},
				landFor: async ({ card }, ctx) => {
					await leads(ctx);
					if (!(await boardNow(ctx)).config.agentsLand) no("errorAgentsLand");
					if ((await cardNow(card, ctx)).body.stage !== "review") no("errorStage");
					await landCard(card, await author(ctx), ctx);
					return null;
				},
				again: async ({ card }, ctx) => {
					await change(
						card,
						({ body }) => {
							if (body.job !== null || body.problem === null) return undefined;
							switch (body.problem.kind) {
								case "start":
								case "pr":
									return { body: { job: newJob(body.problem.kind), problem: null } };
								case "land":
									if (!manages) no("errorPeopleOnly");
									return { body: { job: newJob("land"), problem: null } };
								case "cleanup":
									if (!manages) no("errorPeopleOnly");
									return { body: { job: newJob("cleanup", "discard"), problem: null } };
								case "archive":
									if (!manages) no("errorPeopleOnly");
									return { body: { job: newJob("archive"), problem: null } };
								case "agent":
								case "stalled":
								case "stopped":
									return {
										body: { problem: null, job: newJob("start") },
										inner: {},
									};
							}
						},
						ctx,
					);
					return null;
				},
				stop: async ({ card }, ctx) => {
					const by = await author(ctx);
					const { body } = await cardNow(card, ctx);
					if (body.job !== null) {
						// Publishing and removing are past the point of no return.
						if (body.job.step === "publishing" || body.job.step === "removing") no("errorBusy");
						await change(
							card,
							(now) =>
								now.body.job === null
									? undefined
									: {
											body: {
												job: null,
												problem:
													now.body.job.kind === "land"
														? null
														: { kind: now.body.job.kind, text: "Stopped." },
											},
											entries: [event("Stopped what was under way.", by)],
										},
							ctx,
						);
						return null;
					}
					if (body.dispatch === null) return no("errorNoAgent");
					await stopDispatch(card, ctx);
					return null;
				},
				upload: async ({ file, name, mime, offset, data, done }, ctx) => {
					if (offset + data.length > FILE_MAX) no("errorFileSize");
					let id = file;
					if (id === undefined) {
						if (offset !== 0) return no("errorUpload");
						id = uuidv7();
						const at = epochNow();
						await store.addFile(
							{ id, board, card: "", complete: false, at, file: { id, name, mime, size: 0, entry: "", at } },
							ctx,
						);
					}
					const row = await store.file({ id }, ctx);
					if (row === null || row.board !== board || row.complete || row.file.size !== offset)
						return no("errorUpload");
					await box().append(id, data);
					await store.grewFile({ id, size: offset + data.length, complete: done }, ctx);
					return id;
				},

				land: async ({ card }, ctx) => {
					await landCard(card, await author(ctx), ctx);
					return null;
				},
				archive: async ({ card, archived, work: choice }, ctx) => {
					if (!archived) {
						const row = await boardNow(ctx);
						await changeCard(
							store,
							{ board, card },
							({ body }) => {
								// Not after all: the card asked what to do with its work, and stays.
								if (!body.archived)
									return body.problem?.kind === "archive" ? { body: { problem: null } } : undefined;
								// Its session and worktree are gone: an unfinished card starts anew.
								return {
									body: {
										archived: false,
										...(body.stage === "done"
											? {}
											: {
													...moved(body, row.statuses, "backlog"),
													dispatch: null,
													run: "none" as const,
												}),
									},
									inner: body.stage === "done" ? {} : { base: "" },
									entries: [event("Restored.", { kind: "board" })],
								};
							},
							ctx,
						);
						return null;
					}
					await change(
						card,
						({ body }) => {
							if (body.job !== null && body.job.kind !== "pr") no("errorBusy");
							return { body: { job: newJob("archive", choice), problem: null, autoStart: false } };
						},
						ctx,
					);
					return null;
				},
				setResponsible: async ({ card, mine }, ctx) => {
					const by = someone(await author(ctx));
					await change(card, () => ({ body: { responsible: mine ? by : null } }), ctx);
					return null;
				},
				setAtOnce: async ({ atOnce }, ctx) => {
					await store.setAtOnce({ board, atOnce }, ctx);
					return null;
				},
				configure: async ({ config, location, statuses }, ctx) => {
					const row = await boardNow(ctx);
					if (statuses !== undefined) {
						const used = new Set((await store.cardsNow({ board }, ctx)).map((each) => each.body.status));
						const kept = new Map(statuses.map((status) => [status.id, status]));
						const whole =
							["backlog", "working", "review", "done"].every((stage) =>
								statuses.some((status) => status.stage === stage && status.id !== ABANDONED),
							) && kept.get(ABANDONED)?.stage === "done";
						const lost = row.statuses.some(
							(status) => used.has(status.id) && kept.get(status.id)?.stage !== status.stage,
						);
						if (!whole || lost || kept.size !== statuses.length) no("errorStages");
					}
					const placed =
						location === undefined ? row.location : await placedLocation(row.workspace, location, ctx);
					await store.putBoard(
						{ ...row, config: config ?? row.config, location: placed, statuses: statuses ?? row.statuses },
						ctx,
					);
					// A pause stops the agents too.
					if (config?.paused === true && !row.config.paused) {
						const busy = (await store.cardsNow({ board }, ctx)).filter(
							(each) => each.body.run === "busy" && each.body.dispatch !== null,
						);
						for (const { card } of busy) await stopDispatch(card, ctx).catch(() => undefined);
					}
					return null;
				},

				saveDispatchTemplates: async ({ templates, defaultTemplate }, ctx) => {
					const cleanRules = (rules: readonly string[] | undefined): string[] | undefined => {
						if (rules === undefined) return undefined;
						const next = rules.map((item) => item.trim()).filter((item) => item !== "");
						return next.length === 0 ? undefined : next;
					};
					const cleaned: DispatchTemplate[] = templates.map((template) => {
						const summary = template.summary?.trim();
						const owns = cleanRules(template.owns);
						const doesNotOwn = cleanRules(template.doesNotOwn);
						const needsApproval = cleanRules(template.needsApproval);
						return {
							id: template.id.trim(),
							name: template.name.trim(),
							agent: template.agent.trim(),
							skills: template.skills.map((skill) => skill.trim()).filter((skill) => skill !== ""),
							prompt: template.prompt.trim(),
							...(summary === undefined || summary === "" ? {} : { summary }),
							...(owns === undefined ? {} : { owns }),
							...(doesNotOwn === undefined ? {} : { doesNotOwn }),
							...(needsApproval === undefined ? {} : { needsApproval }),
						};
					});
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
					const row = await boardNow(ctx);
					const ids = new Set(cleaned.map((template) => template.id));
					const wanted = defaultTemplate === undefined ? row.config.defaultTemplate : defaultTemplate.trim();
					// A default left out that no longer exists (the template it named was removed) is dropped.
					const chosen = ids.has(wanted) ? wanted : "";
					await store.putBoard(
						{
							...row,
							config: { ...row.config, templates: cleaned, defaultTemplate: chosen },
						},
						ctx,
					);
					return null;
				},
				dispatchCard: async ({ card, template, note }, ctx) => {
					const by = await author(ctx);
					const [row, all, now] = await Promise.all([
						boardNow(ctx),
						store.cardsNow({ board }, ctx),
						cardNow(card, ctx),
					]);
					if (now.body.archived) no("errorArchived");
					const byId = new Map(all.map((each) => [each.card, each.body]));
					if (graphOf(byId).hasChildren(card)) no("errorParentCannotRun");
					if (now.body.job !== null) no("errorBusy");
					const live = now.body.dispatch;
					if (live !== null && isLivePhase(live.phase)) no("errorBusy");
					if (now.body.stage !== "backlog" && now.body.stage !== "working" && now.body.stage !== "review")
						no("errorStage");
					const resolved = resolveTemplateId(row.config.templates, template);
					if (resolved === undefined) {
						throw invalid("args", "workbench: no dispatch template with that id", {
							message: messages.message("templateNotFound"),
						});
					}
					const words = (note ?? "").trim();
					if (resolved !== "") await change(card, () => ({ inner: { template: resolved } }), ctx);
					if (words !== "") await change(card, () => ({ entries: [entry(by, "comment", words, "pending")] }), ctx);
					if (now.body.stage === "backlog") {
						await start(card, ctx);
						return null;
					}
					await change(
						card,
						(cur) => {
							if (cur.body.job !== null) no("errorBusy");
							return {
								body: {
									...moved(cur.body, row.statuses, "working"),
									job: newJob("start"),
									problem: null,
								},
							};
						},
						ctx,
					);
					return null;
				},
				captureDispatch: async ({ card }, ctx) => {
					const row = await cardNow(card, ctx);
					const dispatch = row.body.dispatch;
					if (dispatch === null) {
						throw invalid("args", "workbench: this card has no dispatch", {
							message: messages.message("noDispatchToRead"),
						});
					}
					try {
						const [raw, snap] = await Promise.all([
							rex.captureBlock(dispatch.sessionId, dispatch.blockId),
							rex.programStatus(dispatch.sessionId, dispatch.blockId).catch(() => undefined),
						]);
						const rootRecord =
							snap?.kind === "ok"
								? (snap.records.find((each) => (each.id ?? "") === "") ?? snap.records[0])
								: undefined;
						const updatedAt = rootRecord?.updated_at;
						return {
							screen: trimCapture(raw, DISPATCH_CAPTURE_MAX),
							...(updatedAt === undefined ? {} : { updatedAt: updatedAt.slice(0, 80) }),
						};
					} catch (error) {
						const detail = error instanceof Error ? error.message : String(error);
						throw new ChordError({
							code: "unavailable",
							message: `workbench: rex failed to capture the dispatch: ${detail}`,
							details: { message: messages.message("rexCaptureFailed", detail) },
						});
					}
				},
				replyDispatch: async ({ card, text, key, expectedScreen, expectedUpdatedAt }, ctx) => {
					const hasText = text !== undefined && text !== "";
					if (!hasText && key === undefined) {
						throw invalid("args", "workbench: a reply needs text or a key", {
							message: messages.message("dispatchReplyRequired"),
						});
					}
					const row = await cardNow(card, ctx);
					const dispatch = row.body.dispatch;
					if (dispatch === null) {
						throw invalid("args", "workbench: this card has no dispatch", {
							message: messages.message("noDispatchToRead"),
						});
					}
					// TOCTOU verification for numbered choices: re-read status + active screen before pressing a digit so a
					// prompt that changed or disappeared never gets accidentally approved.
					const isDigit = key !== undefined && /^[1-9]$/.test(key);
					if (isDigit && expectedScreen !== undefined) {
						const snap = await rex.programStatus(dispatch.sessionId, dispatch.blockId);
						const rootRecord =
							snap.kind === "ok"
								? (snap.records.find((each) => (each.id ?? "") === "") ?? snap.records[0])
								: undefined;
						if (
							rootRecord?.state !== "blocked" ||
							(expectedUpdatedAt !== undefined &&
								rootRecord.updated_at !== undefined &&
								rootRecord.updated_at !== expectedUpdatedAt)
						) {
							throw invalid("args", "workbench: the pane's prompt changed before the choice was sent", {
								message: messages.message("dispatchPromptChanged"),
							});
						}
						const liveScreen = trimCapture(
							await rex.captureBlock(dispatch.sessionId, dispatch.blockId),
							DISPATCH_CAPTURE_MAX,
						);
						if (liveScreen !== trimCapture(expectedScreen, DISPATCH_CAPTURE_MAX)) {
							throw invalid("args", "workbench: the pane's screen changed before the choice was sent", {
								message: messages.message("dispatchPromptChanged"),
							});
						}
					}
					try {
						await rex.sendInput(dispatch.sessionId, dispatch.blockId, {
							...(hasText ? { paste: text } : {}),
							...(key === undefined ? {} : { key }),
						});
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
				focusDispatch: async ({ card }, ctx) => {
					const row = await cardNow(card, ctx);
					const dispatch = row.body.dispatch;
					if (dispatch === null) {
						throw invalid("args", "workbench: this card has no dispatch", {
							message: messages.message("noDispatchToRead"),
						});
					}
					try {
						await rex.focusPane(dispatch.sessionId, dispatch.blockId, dispatch.windowId);
					} catch (error) {
						const detail = error instanceof Error ? error.message : String(error);
						throw new ChordError({
							code: "unavailable",
							message: `workbench: rex failed to focus the dispatch pane: ${detail}`,
							details: { message: messages.message("openInRexFailed", detail) },
						});
					}
					return null;
				},
			};
		},
		making: async ({ thing, workspace, input, by }, ctx) => {
			const store = await ctx.get(BoardStore, {});
			const location =
				input.location === undefined
					? await projectFolder(workspace, ctx)
					: await placedLocation(workspace, input.location, ctx);
			const things = await ctx.get(Things, {});
			const owner = by.kind === "person" ? by.person : await things.owner({}, ctx);
			const alone = await store.addBoard({ board: thing as BoardId, workspace, owner, location }, ctx);
			if (!alone) no("errorOneBoard");
		},
		/** The rows go; worktrees and branches stay, as they may hold work. */
		deleted: async (thing, ctx) => {
			const store = await ctx.get(BoardStore, {});
			const files = await store.removeBoard({ board: thing as BoardId }, ctx);
			await (await ctx.get(BoardFiles, {})).remove({ files }, ctx);
		},
	});
}
