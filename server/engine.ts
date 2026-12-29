// What happens by itself, on the server for the plugin's life: the cards' jobs (start, land, watch a pull request, clean
// up, archive), delivering words to agents in their Rex panes, following their sessions' reviews, applying what Rex
// reports of a dispatch, and starting cards nothing blocks.
//
// Everything it does is written on the card first (`job`, a pending entry, a request's id, the dispatch), so after a
// restart it goes on from there; each job looks at what exists before it makes or removes anything. One job runs per
// card at a time, and one landing per repository.

import { readFile, stat } from "node:fs/promises";
import { basename, isAbsolute, join, resolve } from "node:path";
import {
	type Context,
	type Ctx,
	contribute,
	epochNow,
	type FacetHost,
	invalid,
	isChordError,
	type PiRoamPrincipal,
	reportError,
	until,
	uuidv7,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import type { InputAuthor } from "@earendil-works/pi-roam/v1/harness";
import { ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import { MachineConnections, type MachineKeep } from "@earendil-works/pi-roam/v1/server/environments";
import { readAgentTranscript } from "../agent-transcript.ts";
import {
	agentCommand,
	buildDispatchPrompt,
	type PromptAttachment,
	type PromptBefore,
	type PromptNote,
	type PromptParent,
} from "../agents.ts";
import { BRIDGE_BLOCK_TYPE, type BridgeReport, parseBridgeDrain } from "../bridge.ts";
import {
	type BoardId,
	type Card,
	type CardFile,
	type CardId,
	type Dispatch,
	type DispatchPane,
	type DispatchTemplate,
	type Entry,
	FILE_MAX,
	type FileId,
	type Job,
} from "../contract.ts";
import { dispatchToRex } from "../dispatch.ts";
import type { BlockMeta, Folded } from "../dispatch-watch.ts";
import { agentCliLabel, DISPATCH_MESSAGE_MAX, isLivePhase } from "../domain.ts";
import { issueFileOf, type MirrorCard, materializeIssues } from "../issues.ts";
import { messages } from "../messages.ts";
import { CardAgent } from "../own.ts";
import { workbenchPlugin } from "../plugin.ts";
import type { RexPaneInfo, RexRunner } from "../rex.ts";
import {
	BOARD,
	entry,
	event,
	graphOf,
	hasCycle,
	isAbandoned,
	markOf,
	moved,
	problem,
	queueOf,
	takesPlace,
	unblocked,
} from "../shared/cards.ts";
import { newsOf, runNews } from "../shared/orchestrator.ts";
import { handedBack } from "../shared/prompt.ts";
import { TaskGraph } from "../shared/task-graph.ts";
import { DispatchWatch, type WatchedRun } from "../watch.ts";
import { countOf, readChanges } from "./changes.ts";
import { filesBetween } from "./diff.ts";
import { FileBox } from "./files.ts";
import {
	baseBranch,
	branchExists,
	GitProblem,
	land,
	makeWorktree,
	type Place,
	preciousIgnored,
	pullRequestState,
	type Repo,
	type Run,
	removeWorktree,
	repoOf,
	runCommands,
	saveWork,
	slug,
	workState,
	worktreePath,
} from "./git.ts";
import { runOn } from "./machine.ts";
import {
	BoardStore,
	type Changed,
	changeCard,
	type Store,
	type StoredBoard,
	type StoredCard,
	type StoredRun,
} from "./store.ts";

/** More cards and boards than a Pi holds. */
const MANY = 100_000;
/** How long a run's news is gathered into one message, and how often an open pull request is looked at. */
const GATHER_MS = 8_000;
const PR_MS = 60_000;
/** Uploads nobody used are forgotten after a day. */
const LOOSE_MS = 24 * 60 * 60 * 1000;

type Root = Ctx<PiRoamPrincipal>;
type At = { readonly board: BoardId; readonly card: CardId };

type AsServer = <T>(fn: (root: Root) => Promise<T>, ctx: Context) => Promise<T>;

/** A board's repository and a card's place in it, ready to use. */
type Ground = { readonly run: Run; readonly repo: Repo; readonly place: Place };

/** What the Rex listener tells the engine: which block moved, what it says now, optional pane details, and process meta. */
export type PhaseChange = (row: WatchedRun, folded: Folded, pane?: RexPaneInfo, meta?: BlockMeta) => void;

export function serveEngine(
	host: FacetHost<PiRoamPrincipal>,
	rex: RexRunner,
	onSink: (sink: PhaseChange) => void,
): void {
	contribute(host, workbenchPlugin.id("engine"), (self) => {
		const store = self.get(BoardStore, {});
		const runtime = self.registry(ServerRuntime);
		const keep = self.registry(MachineConnections);
		const cards = self.liveQuery(store.cards.all, {}, { first: MANY });
		const boards = self.liveQuery(store.boards.all, {}, { first: MANY });
		const runs = self.liveQuery(store.runs.all, {}, { first: MANY });
		const changes = self.liveQuery(store.changes.all, {}, { first: MANY });
		const outbox = self.liveQuery(store.outbox.pending, {}, { first: 200 });
		const box = () => new FileBox(runtime.value.dataDir);
		const engine = new Engine(
			(fn, ctx) => runtime.value.host.root(fn, ctx),
			() => keep.value,
			box,
			(card) => changes.value.rows.some((row) => row.card === card),
			rex,
		);
		onSink((row, folded, pane, meta) => engine.dispatchChanged(row, folded, pane, meta));
		self.onLive(async (life) => {
			engine.run(life);
			const follow = async <T>(
				source: { readonly value: T },
				seen: (now: T) => void,
				next: (now: T) => Promise<unknown>,
			) => {
				for (;;) {
					const now = source.value;
					seen(now);
					await next(now);
				}
			};
			try {
				await Promise.all([
					follow(
						cards,
						({ rows }) => engine.seeCards(rows),
						(seen) => until(cards, (now) => now !== seen, life),
					),
					follow(
						runs,
						({ rows }) => engine.seeRuns(rows),
						(seen) => until(runs, (now) => now !== seen, life),
					),
					follow(
						boards,
						({ rows }) => engine.seeBoards(rows),
						(seen) => until(boards, (now) => now !== seen, life),
					),
					follow(
						outbox,
						({ rows }) => engine.deliver(rows),
						(seen) => until(outbox, (now) => now !== seen, life),
					),
					engine.look(),
				]);
			} catch (error) {
				if (life.abortSignal?.aborted !== true) throw error;
			}
		});
		return {};
	});
}

class Engine {
	readonly #asServer: AsServer;
	readonly #keep: () => MachineKeep;
	readonly #box: () => FileBox;
	readonly #rex: RexRunner;
	/** Whether a card's changes were ever counted. */
	readonly #known: (card: CardId) => boolean;
	/** What each card's changes were last counted for, and the counting under way, one after the other. */
	readonly #counted = new Map<CardId, string>();
	#counting: Promise<void> = Promise.resolve();
	#cards: readonly StoredCard[] = [];
	#boards = new Map<BoardId, StoredBoard>();
	#runs: readonly StoredRun[] = [];
	/** When something new to tell was first seen, by run. */
	readonly #news = new Map<string, number>();
	/** The jobs under way, by card, each with what stops it. */
	readonly #jobs = new Map<string, AbortController>();
	/** The last landing asked per repository: the next waits for it. */
	readonly #landings = new Map<string, Promise<unknown>>();
	readonly #deliveries = new Map<string, Promise<void>>();
	/** Cards being written by a reaction to a change, so one change reacts once. */
	readonly #reacting = new Set<string>();
	/** Queued cards told to start whose rows don't show it yet: they count, so no place is given twice. */
	readonly #starting = new Set<string>();
	/** Discovered Rex 1.1 `workbench.bridge` blocks per board (`{ sessionId, blockId, seq, synced }`). */
	readonly #bridges = new Map<
		BoardId,
		{ readonly sessionId: string; readonly blockId: string; seq: number; synced: string }
	>();
	#bridgeScanAt = 0;
	#life: Context | undefined;

	constructor(
		asServer: AsServer,
		keep: () => MachineKeep,
		box: () => FileBox,
		known: (card: CardId) => boolean,
		rex: RexRunner,
	) {
		this.#asServer = asServer;
		this.#keep = keep;
		this.#box = box;
		this.#known = known;
		this.#rex = rex;
	}

	/** The plugin's life began (and ends with `life`): the engine's loops and writes hang on it. */
	run(life: Context): void {
		this.#life = life;
	}

	get #ok(): boolean {
		return this.#life !== undefined && this.#life.abortSignal?.aborted !== true;
	}

	// ------------------------------------------------------------ what changed

	seeBoards(rows: readonly StoredBoard[]): void {
		this.#boards = new Map(rows.map((row) => [row.board, row]));
		this.#react();
	}

	seeCards(rows: readonly StoredCard[]): void {
		this.#cards = rows;
		const wanted = new Set<string>();
		const live = new Set<CardId>();
		for (const row of rows) {
			live.add(row.card);
			const { job } = row.body;
			if (job !== null) {
				wanted.add(row.card);
				if (!this.#jobs.has(row.card)) this.#begin(row, job);
			}
		}
		// Drop change-count keys of cards no longer in the store so the map stays bounded.
		for (const card of this.#counted.keys()) if (!live.has(card)) this.#counted.delete(card);
		// A job a person stopped is gone from its card: what it runs ends.
		for (const [card, stop] of this.#jobs) if (!wanted.has(card)) stop.abort();
		this.#react();
	}

	seeRuns(rows: readonly StoredRun[]): void {
		this.#runs = rows.filter((row) => row.body.state === "active");
	}

	/**
	 * Tells orchestrators what happened to their runs' cards: news is gathered for a moment, so ten cards ending
	 * together are one message, and what runs along quietly is none.
	 */
	async #tellRuns(root: Root): Promise<void> {
		const cards = new Map(this.#cards.map((row) => [row.card, row.body]));
		for (const row of this.#runs) {
			const board = this.#boards.get(row.board);
			if (board === undefined || board.config.paused) continue;
			const { news, now, over } = newsOf(row.body, row.told, cards);
			if (news.length === 0 && !over) {
				this.#news.delete(row.run);
				continue;
			}
			const since = this.#news.get(row.run) ?? Date.now();
			this.#news.set(row.run, since);
			if (!over && Date.now() - since < GATHER_MS) continue;
			const store = await root.get(BoardStore, {});
			const { session } = await store.orchestrator({ board: row.board }, root);
			const [state] =
				session === null ? [] : await (await root.get(Things, {})).archivedOf({ workspaces: [session] }, root);
			// Without its orchestrator a run still goes on; the news waits for the next one.
			if (session === null || state === undefined || state.archived) continue;
			const seq = row.seq + 1;
			await (await root.get(CardAgent, { session })).say(
				{
					board: row.board,
					author: THE_BOARD,
					text: runNews(row.body, news, cards, over),
					pictures: [],
					requestId: `run:${row.run}:${seq}`,
				},
				root,
			);
			await store.toldRun({ board: row.board, run: row.run, told: now, seq }, root);
			if (over) await store.endRun({ board: row.board, run: row.run, state: "done" }, root);
			this.#news.delete(row.run);
		}
	}

	/** Wakes nothing yet: derives parent stages from subtasks, then starts queued leaf cards while boards have room. */
	#react(): void {
		const byId = new Map(this.#cards.map((row) => [row.card, row.body]));
		const rows = new Map(this.#cards.map((row) => [row.card, row]));
		const byBoard = new Map<BoardId, Card[]>();
		for (const row of this.#cards) {
			const { body } = row;
			if (body.stage !== "backlog" || !body.autoStart) this.#starting.delete(row.card);
			let list = byBoard.get(row.board);
			if (list === undefined) {
				list = [];
				byBoard.set(row.board, list);
			}
			list.push(body);
		}
		for (const [board, cards] of byBoard) {
			const row = this.#boards.get(board);
			if (row === undefined) continue;
			// 1. Reconcile parent card stages from their live subtasks (Eta derivation rule).
			const graph = new TaskGraph(cards);
			for (const card of cards) {
				if (card.archived || isAbandoned(card) || card.job !== null) continue;
				const derived = graph.deriveStage(card.id);
				if (derived === undefined || derived.allAbandoned) continue;
				if (derived.stage === card.stage && !card.autoStart) continue;
				const at = rows.get(card.id);
				if (at === undefined || this.#reacting.has(card.id)) continue;
				this.#once(at, ({ body: now }) => {
					if (now.archived || isAbandoned(now) || now.job !== null) return undefined;
					if (now.stage === derived.stage && !now.autoStart) return undefined;
					return {
						body: {
							...moved(now, row.statuses, derived.stage),
							autoStart: false,
						},
					};
				});
			}
			if (row.config.paused) continue;
			// 2. Start queued leaf cards whose dependencies (including inherited parent waits) are resolved.
			const queue = queueOf(cards, row.statuses).filter((card) => unblocked(card, byId));
			// One started a moment ago may still show as queued here, and takes its place all the same.
			const starting = queue.filter((card) => this.#starting.has(card.id)).length;
			let room = row.atOnce - cards.filter((card) => takesPlace(card, byId)).length - starting;
			for (const card of queue) {
				if (room <= 0) break;
				const at = rows.get(card.id);
				if (at === undefined || this.#starting.has(card.id) || this.#reacting.has(card.id)) continue;
				room -= 1;
				this.#starting.add(card.id);
				this.#once(at, ({ body: now }) =>
					now.stage === "backlog" && now.autoStart && now.job === null && !now.archived
						? { body: { ...moved(now, row.statuses, "working"), autoStart: false, job: newJob("start") } }
						: undefined,
				);
			}
		}
	}

	#once(at: At, change: (now: StoredCard) => Changed | undefined): void {
		if (this.#reacting.has(at.card)) return;
		this.#reacting.add(at.card);
		void this.#change(at, change)
			.catch((error: unknown) => {
				this.#starting.delete(at.card);
				this.#report("a card's change", error);
			})
			.finally(() => this.#reacting.delete(at.card));
	}

	#report(what: string, error: unknown): void {
		if (this.#life !== undefined && this.#life.abortSignal?.aborted !== true)
			reportError(`workbench: ${what}`, error, this.#life);
	}

	#live(): Context {
		return this.#life ?? (undefined as unknown as Context);
	}

	#change(at: At, change: (now: StoredCard) => Changed | undefined, ctx = this.#life): Promise<StoredCard> {
		return this.#asServer(async (root) => changeCard(await root.get(BoardStore, {}), keyOf(at), change, root), ctx!);
	}

	// ------------------------------------------------------------ jobs

	#begin(row: StoredCard, job: Job): void {
		const stop = new AbortController();
		this.#jobs.set(row.card, stop);
		const ctx = withAbortSignal(stop.signal, this.#live());
		const at = keyOf(row);
		void this.#asServer((root) => this.#run(at, job.kind, root), ctx)
			.catch(async (error: unknown) => {
				// The server stops: the job stays on its card. Stopped by a person: their change said so already.
				if (ctx.abortSignal?.aborted === true) return;
				if (!(error instanceof GitProblem) && !isChordError(error))
					this.#report(`${job.kind} of card ${row.card}`, error);
				await this.#change(
					at,
					(now) =>
						now.body.job?.kind === job.kind
							? { body: { job: null, problem: problem(job.kind, wordsOf(error)) } }
							: undefined,
					ctx,
				);
			})
			.catch((error: unknown) => this.#report("a job's end", error))
			.finally(() => {
				this.#jobs.delete(row.card);
				// Another job may have been written while this one ended.
				const now = this.#cards.find((each) => each.card === row.card);
				if (now !== undefined && now.body.job !== null && this.#ok) {
					const next = now.body.job;
					if (next.since !== job.since) this.#begin(now, next);
				}
			});
	}

	async #run(at: At, kind: Job["kind"], root: Root): Promise<void> {
		const store = await root.get(BoardStore, {});
		const [row, board] = await Promise.all([store.card(at, root), store.board({ board: at.board }, root)]);
		if (row === null || board === null || row.body.job?.kind !== kind) return;
		switch (kind) {
			case "start":
				return this.#start(row, board, store, root);
			case "land":
				return this.#land(row, board, store, root);
			case "pr":
				return this.#watchPullRequest(row, board, store, root);
			case "cleanup":
				return this.#cleanUp(row, board, store, root);
			case "archive":
				return this.#archive(row, board, store, root);
		}
	}

	#step(store: Store, at: At, step: Job["step"], root: Root): Promise<StoredCard> {
		return changeCard(
			store,
			keyOf(at),
			(now) =>
				now.body.job === null || now.body.job.step === step
					? undefined
					: { body: { job: { ...now.body.job, step } } },
			root,
		);
	}

	/** Programs on the board's machine, in the board's repository; `undefined`: the board has no repository. */
	async #repo(board: StoredBoard, root: Root): Promise<{ run: Run; repo: Repo } | undefined> {
		if (board.location === null) return undefined;
		const things = await root.get(Things, {});
		const run = await runOn(things, this.#keep(), board.workspace, board.location.machine, root);
		const repo = await repoOf(run, board.location.folder);
		return repo === undefined ? undefined : { run, repo };
	}

	/** Where a started card works in its repository; `undefined`: it has no worktree. */
	async #ground(row: StoredCard, board: StoredBoard, root: Root): Promise<Ground | undefined> {
		if (row.body.branch === "" || row.body.worktree === "") return undefined;
		const at = await this.#repo(board, root);
		if (at === undefined) throw new GitProblem("The board's folder is no git repository any more.");
		return { ...at, place: { path: row.body.worktree, branch: row.body.branch, base: row.inner.base } };
	}

	/** The template a dispatch runs: one-off override, card's assigned role, or board default; refuses when none. */
	#templateOf(board: StoredBoard, override: string, assigned: string): DispatchTemplate {
		const id = override.trim() || assigned.trim() || board.config.defaultTemplate.trim();
		if (id === "") {
			throw invalid("args", "workbench: no dispatch template is chosen", {
				message: messages.message("templateRequired"),
			});
		}
		const found = board.config.templates.find((template) => template.id === id);
		if (found === undefined) {
			throw invalid("args", `workbench: no dispatch template with id ${id}`, {
				message: messages.message("templateNotFound"),
			});
		}
		return found;
	}

	async #start(row: StoredCard, board: StoredBoard, store: Store, root: Root): Promise<void> {
		const at = keyOf(row);
		let card = row;
		const allBefore = await store.cardsNow({ board: at.board }, root);
		const graphBefore = new TaskGraph(allBefore.map((each) => each.body));
		if (graphBefore.hasChildren(card.body.id)) {
			throw new GitProblem("This card has subtasks and does not run itself. Start its subtasks instead.");
		}
		const ground = await this.#repo(board, root);
		let folder: string | undefined = board.location?.folder;
		let worktree: { readonly branch: string; readonly project: string; readonly fromBranch?: string } | undefined;
		let branchedFromCardId: CardId | undefined;
		if (ground !== undefined && board.location !== null) {
			const { run, repo } = ground;
			const base = card.inner.base || (await baseBranch(run, repo, board.config.base));
			// Eta stacked branching: if this leaf card has a single direct unmerged upstream dependency, branch from it.
			let startFrom: string | undefined;
			if (card.body.worktree === "") {
				const derived = graphBefore.derivedBase(card.body.id);
				if (derived.kind === "branch" && (await branchExists(run, repo, derived.branch))) {
					startFrom = derived.branch;
					branchedFromCardId = derived.card.id;
				}
				const name = `${card.body.number}-${slug(card.body.title)}`;
				const branch = card.body.branch.trim() || `card/${name}`;
				// Written before it is made: a restart finds what this one left.
				card = await changeCard(
					store,
					at,
					() => ({
						body: { branch, worktree: worktreePath(repo, board.config.worktrees, name) },
						inner: { base, repo: repo.common },
					}),
					root,
				);
			}
			await this.#step(store, at, "worktree", root);
			const place = { path: card.body.worktree, branch: card.body.branch, base };
			await makeWorktree(run, repo, place, board.config.publish !== "local", startFrom);
			// The same folder below the worktree as the board's below the repository.
			const inside = `${place.path}/${repo.prefix}`.replace(/\/$/, "");
			folder = inside;
			worktree = {
				branch: place.branch,
				project: repo.top,
				...(startFrom === undefined ? {} : { fromBranch: startFrom }),
			};
			if (!card.inner.setup) {
				if (board.config.setup.length > 0) {
					await this.#step(store, at, "setup", root);
					const failed = await runCommands(run, inside, board.config.setup);
					if (failed !== undefined) throw new GitProblem(`Setting up the worktree failed. ${failed}`);
				}
				card = await changeCard(
					store,
					at,
					(now) => (now.inner.setup ? undefined : { inner: { setup: true } }),
					root,
				);
			}
		}

		// A restart found the dispatch already made and still running: the job has nothing left to do.
		const before = card.body.dispatch;
		if (before !== null && isLivePhase(before.phase)) {
			await changeCard(
				store,
				at,
				(now) => (now.body.job?.kind === "start" ? { body: { job: null, run: "busy" } } : undefined),
				root,
			);
			return;
		}
		const carryOn = before !== null;
		// An old pane (a previous run's) is closed before the card is dispatched anew.
		await this.#stopDispatch(card, root);

		await this.#step(store, at, "dispatch", root);
		const all = await store.cardsNow({ board: at.board }, root);
		const byCardId = new Map(all.map((each) => [each.card, each]));
		const templateById = new Map(board.config.templates.map((tpl) => [tpl.id, tpl]));
		const mirrorCards: MirrorCard[] = all.map((each) => {
			const assigned = templateById.get(each.body.template);
			const parentCard = each.body.parentId === null ? undefined : byCardId.get(each.body.parentId)?.body;
			const waits = each.body.blockedBy
				.map((id) => byCardId.get(id)?.body.number)
				.filter((n): n is number => n !== undefined);
			return {
				number: each.body.number,
				title: each.body.title,
				stage: each.body.stage,
				status: each.body.status,
				description: each.inner.description,
				agent:
					each.body.worker === "agent" ? assigned?.name || each.body.dispatch?.agent || "" : each.body.worker.name,
				parentNumber: parentCard?.number,
				blockedByNumbers: waits,
				updatedAt: each.body.changedAt,
			};
		});
		// The mirror names the card's ticket in the folder the agent works in, and in the project folder for other CLIs.
		const canWrite = folder !== undefined && folder.trim() !== "";
		if (canWrite) {
			try {
				await materializeIssues(folder!, mirrorCards);
			} catch {
				// The mirror is best-effort; the prompt falls back to the description.
			}
		}
		if (board.location !== null && board.location.folder !== folder) {
			try {
				await materializeIssues(board.location.folder, mirrorCards);
			} catch {
				// Best-effort, as above.
			}
		}
		if (!canWrite) {
			throw new GitProblem(
				"This board has no folder for its agents to work in. Add a folder to the board, or make it a git project.",
			);
		}
		const template = this.#templateOf(board, card.inner.template, card.body.template);
		const allEntries = await store.entries(at, root);
		// Include every undelivered comment (backlog comments have `delivery: "none"` until first start) and any
		// pending system/review entries (description edits, landing hand-backs, change requests).
		const entries = allEntries.filter(
			(each) => each.delivery === "pending" || (each.kind !== "event" && each.delivery !== "sent"),
		);
		const cardFiles = await store.files(at, root);
		const materialized = await this.#materializeAttachments(folder!, card.body.number, cardFiles);
		const byEntry = new Map<string, PromptAttachment[]>();
		for (const item of materialized) {
			const list = byEntry.get(item.entry) ?? [];
			list.push({ name: item.name, path: item.path, mime: item.mime });
			byEntry.set(item.entry, list);
		}
		const notes: PromptNote[] = entries.map((each) => ({
			from: authorWords(each.author),
			text: withAttachments(each.text, byEntry.get(each.id) ?? []),
		}));
		const cardAttachments = byEntry.get("") ?? [];
		const byId = new Map(all.map((each) => [each.card, each.body]));
		const graph = graphOf(byId);
		// Pass all resolved prerequisites (both in Review and Done, including inherited parent waits).
		const upstreamBefore: PromptBefore[] = graph
			.heldBy(card.body.id)
			.filter((edge) => graph.stateOf(edge) === "resolved")
			.map((edge) => byId.get(edge.dependsOnId))
			.filter((other): other is Card => other !== undefined)
			.map((other) => ({
				number: other.number,
				title: other.title,
				summary: other.summary,
				stage: other.stage,
				...(other.branch === "" ? {} : { branch: other.branch }),
				...(other.id === branchedFromCardId ? { branchedFrom: true } : {}),
			}));
		let parentContext: PromptParent | undefined;
		if (card.body.parentId !== null) {
			const parentRow = byCardId.get(card.body.parentId);
			if (parentRow !== undefined) {
				const siblings = graph
					.childrenOf(parentRow.body.id)
					.filter((sib) => sib.id !== card.body.id)
					.map((sib) => ({ number: sib.number, title: sib.title, stage: sib.stage }));
				parentContext = {
					number: parentRow.body.number,
					title: parentRow.body.title,
					description: parentRow.inner.description,
					siblings,
				};
			}
		}
		const remembered = all.flatMap((each) => (each.body.dispatch === null ? [] : [each.body.dispatch.sessionId]));
		const uniqueRemembered = [...new Set(remembered)];
		const bridge = await this.#findBridgeForBoard(at.board, uniqueRemembered);
		const prompt = buildDispatchPrompt({
			task: { number: card.body.number, title: card.body.title, description: card.inner.description },
			template: {
				name: template.name,
				summary: template.summary,
				owns: template.owns,
				doesNotOwn: template.doesNotOwn,
				needsApproval: template.needsApproval,
				skills: template.skills,
				prompt: template.prompt,
			},
			notes,
			before: upstreamBefore,
			parent: parentContext,
			attachments: cardAttachments,
			bridge:
				bridge === undefined
					? undefined
					: { sessionId: bridge.sessionId, blockId: bridge.blockId, card: card.body.id },
			issueFile: canWrite ? issueFileOf({ number: card.body.number, title: card.body.title }) : undefined,
			worktree,
			carryOn,
			includeReportingInvariants: true,
		});
		const command = agentCommand(template.agent, prompt);
		if (command === undefined) {
			throw new GitProblem(`Unknown agent CLI: ${template.agent}`);
		}
		let opened: { sessionId: string; blockId: string; windowId: string };
		try {
			opened = await dispatchToRex(this.#rex, {
				folder: folder!,
				project: board.location?.folder,
				label: `#${card.body.number} ${card.body.title}`.slice(0, 120),
				argv: [command.command, ...command.args],
				remembered: uniqueRemembered,
			});
		} catch (error) {
			const detail = wordsOf(error);
			throw new GitProblem(`The Rex pane could not be opened: ${detail}`);
		}
		const now = epochNow();
		const dispatch: Dispatch = {
			agent: template.agent,
			template: template.id,
			sessionId: opened.sessionId,
			blockId: opened.blockId,
			windowId: opened.windowId,
			phase: "starting",
			message: "",
			dispatchedAt: now,
			lastEventAt: now,
			finishedAt: 0,
		};
		// The dispatch is written first (the job stays until everything is in place), then the listener follows the block
		// and the words that went into the prompt are marked delivered. Clearing the job is the job's last write: a card
		// without its job ends the job's context at once.
		await changeCard(
			store,
			at,
			() => ({
				body: { dispatch, run: "busy", asking: false, problem: null },
				inner: { template: "" },
				entries: [
					event(
						`Dispatched ${agentCliLabel(template.agent)}${template.name === "" ? "" : ` (${template.name})`}.`,
					),
				],
			}),
			root,
		);
		for (const each of entries) await store.delivered({ ...at, id: each.id }, root);
		await (await root.get(DispatchWatch, {})).add(
			{
				board: at.board,
				workspace: board.workspace,
				card: at.card,
				sessionId: opened.sessionId,
				blockId: opened.blockId,
			},
			root,
		);
		await changeCard(
			store,
			at,
			(now) => (now.body.job?.kind === "start" ? { body: { job: null } } : undefined),
			root,
		);
	}

	async #land(row: StoredCard, board: StoredBoard, store: Store, root: Root): Promise<void> {
		const at = keyOf(row);
		const ground = await this.#ground(row, board, root);
		if (ground === undefined) return this.#landed(row, store, "", "", "", root);
		// One landing per repository: each lands on what the one before left.
		const before = this.#landings.get(ground.repo.common) ?? Promise.resolve();
		let release = () => {};
		const mine = new Promise<void>((resolve) => {
			release = resolve;
		});
		const tail = before.then(() => mine);
		this.#landings.set(ground.repo.common, tail);
		try {
			await Promise.race([before, aborted(root)]);
			root.abortSignal?.throwIfAborted();
			const answer = await land(ground.run, ground.repo, ground.place, {
				shape: board.config.shape,
				publish: board.config.publish,
				checks: board.config.checks,
				title: row.body.title,
				body: row.body.summary,
				step: async (step) => void (await this.#step(store, at, step, root)),
			});
			switch (answer.kind) {
				case "landed": {
					const files = await filesBetween(ground.run, ground.repo.top, answer.from, answer.commit).catch(
						() => undefined,
					);
					if (files !== undefined)
						await store.setChanges({ board: at.board, card: at.card, body: countOf(at.card, files) }, root);
					return await this.#landed(row, store, answer.commit, answer.tip, answer.note ?? "", root);
				}
				case "nothing":
					return await this.#landed(row, store, "", answer.tip, "", root);
				case "pr":
					await changeCard(
						store,
						at,
						(now) => ({
							body: { pr: answer.url, job: { ...newJob("pr"), step: "waiting" } },
							inner: { landedTip: answer.tip },
							entries: now.body.pr === answer.url ? [] : [event(`Opened ${answer.url}`)],
						}),
						root,
					);
					return;
				case "agent":
					await changeCard(
						store,
						at,
						(now) => ({
							body: { ...moved(now.body, board.statuses, "working"), job: null, problem: null },
							inner: {},
							entries: [
								entry(BOARD, "comment", handedBack(answer.why, ground.place.base, answer.text), "pending"),
							],
						}),
						root,
					);
					return;
				case "person":
					throw new GitProblem(answer.text);
			}
		} finally {
			release();
			if (this.#landings.get(ground.repo.common) === tail) this.#landings.delete(ground.repo.common);
		}
	}

	/** Writes that a card is done (`commit` `""`: it had nothing to land), then cleans up. */
	async #landed(row: StoredCard, store: Store, commit: string, tip: string, note: string, root: Root): Promise<void> {
		const board = await store.board({ board: row.board }, root);
		if (board === null) return;
		await changeCard(
			store,
			keyOf(row),
			(now) => ({
				body: {
					...moved(now.body, board.statuses, "done"),
					landed: commit === "" ? null : { commit, base: now.inner.base, at: epochNow(), note },
					job: newJob("cleanup"),
					problem: null,
					progress: "",
					asking: false,
				},
				inner: { landedTip: tip },
				entries: [
					event(
						commit === ""
							? "Done."
							: `Landed in ${now.inner.base} as ${commit.slice(0, 10)}.${now.inner.landedBy === "" ? "" : ` Approved by ${now.inner.landedBy}.`}`,
					),
				],
			}),
			root,
		);
	}

	async #watchPullRequest(row: StoredCard, board: StoredBoard, store: Store, root: Root): Promise<void> {
		const ground = await this.#ground(row, board, root);
		if (ground === undefined) return;
		for (;;) {
			const { state, commit } = await pullRequestState(ground.run, ground.repo, row.body.pr);
			if (state === "MERGED") return this.#landed(row, store, commit, row.inner.landedTip, "", root);
			if (state === "CLOSED")
				throw new GitProblem(
					"The pull request was closed without merging. Land the card again to open a new one, or archive it.",
				);
			await sleep(PR_MS, root);
		}
	}

	/** Stops following the card's Rex pane: its watch row goes, and its block is closed (`ignore`: the pane is gone). */
	async #stopDispatch(row: StoredCard, root: Root): Promise<void> {
		const at = keyOf(row);
		await (await root.get(DispatchWatch, {})).remove({ board: at.board, card: at.card }, root).catch(() => null);
		const dispatch = row.body.dispatch;
		if (dispatch !== null && (isLivePhase(dispatch.phase) || dispatch.phase === "done")) {
			await this.#rex.closeBlock(dispatch.sessionId, dispatch.blockId).catch(() => undefined);
		}
	}

	async #cleanUp(row: StoredCard, board: StoredBoard, store: Store, root: Root): Promise<void> {
		const at = keyOf(row);
		const abandoned = isAbandoned(row.body);
		let left = "";
		const ground = await this.#ground(row, board, root);
		// The pane's work is over: landed, or given up.
		await this.#stopDispatch(row, root);
		if (ground !== undefined) {
			const { run, repo, place } = ground;
			const state = await workState(run, repo, place, row.inner.landedTip);
			if (state.dirty.length > 0 && !abandoned)
				throw new GitProblem(`The worktree still has changes that didn't land:\n${state.dirty.join("\n")}`);
			if (state.exists && row.body.job?.work !== "discard") {
				const precious = await preciousIgnored(run, repo, place);
				if (precious.length > 0)
					throw new GitProblem(
						`Removing the worktree would delete files git ignores, which differ from the project's:\n${precious.join("\n")}\nCopy what you need from ${place.path}.`,
					);
			}
			await this.#step(store, at, "removing", root);
			if (abandoned) {
				// Work given up isn't work thrown away: it stays on its branch, and going on with the card finds it there.
				const work = state.dirty.length > 0 || state.ahead > 0;
				if (state.dirty.length > 0) await saveWork(run, place);
				await removeWorktree(run, repo, place, { tip: state.tip, keepBranch: work });
				if (work) left = `Its work is on the branch ${place.branch}.`;
			} else await removeWorktree(run, repo, place, { tip: row.inner.landedTip });
		}
		await changeCard(
			store,
			at,
			() => ({
				body: {
					job: null,
					problem: null,
					branch: "",
					worktree: "",
					dispatch: null,
					run: "none",
					asking: false,
					...(abandoned ? {} : { summary: "" }),
				},
				entries: left === "" ? [] : [event(left)],
			}),
			root,
		);
	}

	async #archive(row: StoredCard, board: StoredBoard, store: Store, root: Root): Promise<void> {
		const at = keyOf(row);
		await this.#stopDispatch(row, root);
		const ground = await this.#ground(row, board, root);
		let left = "";
		if (ground !== undefined) {
			const { run, repo, place } = ground;
			const work = row.body.job?.work;
			const state = await workState(run, repo, place, row.inner.landedTip);
			if ((state.dirty.length > 0 || state.ahead > 0) && work === undefined) {
				const what = [
					...(state.ahead > 0 ? [`${state.ahead} commit${state.ahead === 1 ? "" : "s"}`] : []),
					...(state.dirty.length > 0
						? [`${state.dirty.length} uncommitted file${state.dirty.length === 1 ? "" : "s"}`]
						: []),
				].join(" and ");
				throw new GitProblem(`This card has work that never landed: ${what} on ${place.branch}.`);
			}
			await this.#step(store, at, "removing", root);
			if (work === "keep" && state.dirty.length > 0) await saveWork(run, place);
			const keepBranch = work === "keep";
			await removeWorktree(run, repo, place, { tip: state.tip, force: work === "discard", keepBranch });
			if (keepBranch) left = ` Its work is on the branch ${place.branch}.`;
			else if (work === "discard" && state.tip !== "") left = ` Its last commit was ${state.tip}.`;
		}
		await changeCard(
			store,
			at,
			() => ({
				body: {
					archived: true,
					job: null,
					problem: null,
					worktree: "",
					branch: "",
					asking: false,
					progress: "",
					dispatch: null,
					run: "none",
				},
				entries: [event(`Archived.${left}`)],
			}),
			root,
		);
	}

	/**
	 * Counts what cards changed: each time their agent stops, and once for landed ones counted never. Reading a
	 * worktree takes git a moment, so it is one card after the other and nothing waits for it.
	 */
	#count(): void {
		for (const { board, card, body } of this.#cards) {
			if (body.archived || body.job !== null) continue;
			const landed = body.stage === "done" ? body.landed : null;
			if (landed !== null ? this.#known(card) : body.worktree === "" || body.stage === "done") continue;
			if (body.run === "busy" && this.#counted.has(card)) continue;
			const now = `${body.run}:${body.dispatch?.lastEventAt ?? 0}:${body.stage}`;
			if (this.#counted.get(card) === now) continue;
			this.#counted.set(card, now);
			this.#counting = this.#counting
				.then(() =>
					this.#asServer(async (root) => {
						const store = await root.get(BoardStore, {});
						const [row, at] = await Promise.all([
							store.card({ board, card }, root),
							store.board({ board }, root),
						]);
						if (row !== null && at !== null)
							await readChanges(store, await root.get(Things, {}), this.#keep(), row, at, root);
					}, this.#live()),
				)
				// Shown when someone opens the changes: a count that fails is no news by itself.
				.catch(() => undefined);
		}
	}

	/** Follows the cards: counts changes, tells runs the news, syncs Rex 1.1 bridge blocks, sweeps loose uploads. */
	async look(): Promise<never> {
		let swept = 0;
		for (;;) {
			try {
				this.#count();
				if (this.#runs.length > 0) await this.#asServer((root) => this.#tellRuns(root), this.#live());
				if (this.#bridges.size > 0 || Date.now() - this.#bridgeScanAt > 10_000) {
					await this.#asServer((root) => this.#pollBridges(root), this.#live());
				}
				if (Date.now() - swept > 60 * 60 * 1000) {
					swept = Date.now();
					await this.#asServer(async (root) => {
						const store = await root.get(BoardStore, {});
						const before = (Date.now() - LOOSE_MS) as ReturnType<typeof epochNow>;
						await this.#box().remove(await store.dropLoose({ before }, root));
					}, this.#live());
				}
			} catch (error) {
				this.#report("following cards", error);
			}
			await sleep(1500, this.#live());
		}
	}

	// ------------------------------------------------------------ what Rex reports

	/** What Rex reported of a block (see `dispatch-watch.ts`): the card's dispatch and state follow it. */
	dispatchChanged(row: WatchedRun, folded: Folded, pane?: RexPaneInfo, meta?: BlockMeta): void {
		if (!this.#ok) return;
		void this.#asServer((root) => this.#applyPhase(row, folded, pane, meta, root), this.#live()).catch(
			(error: unknown) => this.#report(`dispatch of card ${row.card}`, error),
		);
	}

	async #applyPhase(
		row: WatchedRun,
		folded: Folded,
		pane: RexPaneInfo | undefined,
		meta: BlockMeta | undefined,
		root: Root,
	): Promise<void> {
		const store = await root.get(BoardStore, {});
		const [board, beforeRow] = await Promise.all([
			store.board({ board: row.board }, root),
			store.card({ board: row.board, card: row.card }, root),
		]);
		if (board === null || beforeRow === null) return;
		const at: At = { board: row.board, card: row.card };
		// When an external CLI finishes a turn (`done`), best-effort read its local transcript (Claude Code / Pi) to
		// recover a recap summary and detect if the agent actually ended on a natural-language question for a person.
		let effectiveFolded: Folded = folded;
		let transcriptSummary: string | undefined;
		if (folded.phase === "done" && beforeRow.body.dispatch?.blockId === row.blockId) {
			const transcript = await readAgentTranscript({
				agent: meta?.app ?? beforeRow.body.dispatch.agent,
				pid: meta?.ownerPid,
				cwd: beforeRow.body.worktree || board.location?.folder,
				updatedAt: meta?.updatedAt,
			});
			if (transcript?.question !== undefined && beforeRow.body.stage === "working") {
				effectiveFolded = {
					phase: "blocked",
					blockedKind: "question",
					message: transcript.question,
				};
			} else if (transcript?.summary !== undefined && beforeRow.body.summary === "") {
				transcriptSummary = transcript.summary;
			}
		}
		await changeCard(
			store,
			at,
			(cur) => {
				const d = cur.body.dispatch;
				if (d === null || d.blockId !== row.blockId) return undefined;
				const t = epochNow();
				const ended = effectiveFolded.phase === "done" || effectiveFolded.phase === "error";
				// Pane details are only shown while blocked or stalled; a later phase drops them (or the old ones when the
				// fresh read failed, so a blocked prompt keeps what was last read).
				const wantsPane =
					effectiveFolded.phase === "blocked" ||
					(effectiveFolded.phase === "error" && effectiveFolded.stalled === true);
				const nextPane: DispatchPane | undefined =
					pane !== undefined
						? {
								...(pane.foreground === undefined ? {} : { foreground: pane.foreground.slice(0, 200) }),
								...(pane.title === undefined ? {} : { title: pane.title.slice(0, 200) }),
								...(pane.inputMode === undefined ? {} : { inputMode: pane.inputMode.slice(0, 80) }),
								readAt: t,
							}
						: wantsPane
							? d.pane
							: undefined;
				const dispatch: Dispatch = {
					agent: d.agent,
					template: d.template,
					sessionId: d.sessionId,
					blockId: d.blockId,
					windowId: d.windowId,
					phase: effectiveFolded.phase,
					...(effectiveFolded.blockedKind === undefined ? {} : { blockedKind: effectiveFolded.blockedKind }),
					message: effectiveFolded.message.slice(0, DISPATCH_MESSAGE_MAX),
					dispatchedAt: d.dispatchedAt,
					lastEventAt: t,
					finishedAt: ended ? (d.finishedAt > 0 ? d.finishedAt : t) : 0,
					...(effectiveFolded.exitCode === undefined ? {} : { exitCode: effectiveFolded.exitCode }),
					...(nextPane === undefined ? {} : { pane: nextPane }),
				};
				const old = cur.body.problem;
				const clear = old !== null && (old.kind === "agent" || old.kind === "stalled" || old.kind === "stopped");
				const bgProgress =
					effectiveFolded.background !== undefined && effectiveFolded.background.length > 0
						? effectiveFolded.background.join(" · ").slice(0, 500)
						: undefined;
				switch (effectiveFolded.phase) {
					case "starting":
					case "working": {
						// An agent going on with a card in review takes it up again.
						const reopened =
							cur.body.stage === "review" && cur.body.job === null && !cur.body.archived
								? moved(cur.body, board.statuses, "working")
								: {};
						return {
							body: {
								dispatch,
								run: "busy",
								asking: false,
								...(bgProgress === undefined ? {} : { progress: bgProgress }),
								...reopened,
								...(clear ? { problem: null } : {}),
							},
						};
					}
					case "blocked":
						return { body: { dispatch, run: "idle", asking: true, ...(clear ? { problem: null } : {}) } };
					case "done":
						return {
							body: {
								dispatch,
								run: "idle",
								asking: false,
								...(transcriptSummary !== undefined && cur.body.summary === ""
									? { summary: transcriptSummary }
									: {}),
								...(clear ? { problem: null } : {}),
							},
						};
					case "error":
						return {
							body: {
								dispatch,
								run: "failed",
								asking: false,
								problem: problem(
									effectiveFolded.stalled === true ? "stalled" : "agent",
									effectiveFolded.message === ""
										? "The agent stopped with an error."
										: effectiveFolded.message,
								),
							},
						};
				}
			},
			root,
		);
		if (effectiveFolded.phase === "done") await this.#offerReview(at, row.blockId, root);
	}

	/** A dispatch finished its turn: the card is offered for review (moved to the board's Review column). */
	async #offerReview(at: At, blockId: string, root: Root): Promise<void> {
		const store = await root.get(BoardStore, {});
		const row = await store.card(at, root);
		const board = await store.board({ board: at.board }, root);
		if (row === null || board === null) return;
		const { body } = row;
		if (body.archived || body.stage !== "working" || body.job !== null || body.asking || body.problem !== null)
			return;
		if (body.dispatch === null || body.dispatch.blockId !== blockId || body.dispatch.phase !== "done") return;
		await changeCard(
			store,
			at,
			(cur) =>
				cur.body.stage === "working" && cur.body.job === null && cur.body.dispatch?.blockId === blockId
					? { body: { ...moved(cur.body, board.statuses, "review"), problem: null, asking: false } }
					: undefined,
			root,
		);
	}

	// ------------------------------------------------------------ words and reviews

	/** Delivers pending entries to their cards' agents, in order per card. */
	deliver(rows: readonly { readonly board: BoardId; readonly card: CardId; readonly id: string }[]): void {
		for (const { board, card } of rows) {
			if (this.#deliveries.has(card)) continue;
			const done = this.#asServer((root) => this.#deliver({ board, card }, root), this.#live())
				.catch((error: unknown) => this.#report(`delivering to card ${card}`, error))
				.finally(() => {
					this.#deliveries.delete(card);
				});
			this.#deliveries.set(card, done);
		}
	}

	async #deliver(at: At, root: Root): Promise<void> {
		const store = await root.get(BoardStore, {});
		for (;;) {
			const pending = (await store.entries(at, root)).filter((each) => each.delivery === "pending");
			const [next] = pending;
			if (next === undefined) return;
			const row = await store.card(at, root);
			if (row === null) return;
			const { body } = row;
			if (body.archived || body.stage === "done") {
				// Nobody is left to read it: the card is over.
				for (const each of pending) await store.delivered({ ...at, id: each.id }, root);
				return;
			}
			if (body.stage === "backlog") return;
			if (body.job !== null) {
				// The start job takes the pending words into its prompt; another job is under way.
				return;
			}
			const watch = await root.get(DispatchWatch, {});
			const watched = await watch.of({ board: at.board, card: at.card }, root);
			const dispatch = body.dispatch;
			if (watched !== null && dispatch !== null && dispatch.blockId === watched.blockId) {
				const files = (await store.files(at, root)).filter((file) => file.entry === next.id);
				const board = await store.board({ board: at.board }, root);
				const targetFolder = body.worktree || board?.location?.folder || "";
				const attached =
					targetFolder === "" || files.length === 0
						? files.map((file) => ({ name: file.name, path: `attachment ${file.id}`, mime: file.mime }))
						: (await this.#materializeAttachments(targetFolder, body.number, files)).map((item) => ({
								name: item.name,
								path: item.path,
								mime: item.mime,
							}));
				const text = wordsToAgent(next, attached);
				try {
					await this.#rex.sendInput(dispatch.sessionId, dispatch.blockId, { paste: text, key: "enter" });
				} catch (error) {
					this.#report(`delivering to card ${at.card}`, error);
					return;
				}
				await store.delivered({ ...at, id: next.id }, root);
				continue;
			}
			// No live pane: the agent is dispatched anew, its prompt carrying the pending words.
			const board = await store.board({ board: at.board }, root);
			if (board === null) return;
			await changeCard(
				store,
				at,
				(cur) =>
					cur.body.job !== null || cur.body.archived || cur.body.stage === "done"
						? undefined
						: {
								body: {
									...moved(cur.body, board.statuses, "working"),
									job: newJob("start"),
									problem: null,
								},
							},
				root,
			);
			return;
		}
	}

	// ------------------------------------------------------------ attachments & Rex 1.1 bridge

	/** Copies card/comment files into `<folder>/.pi-roam/attachments/<number>/` (already gitignored) for the CLI. */
	async #materializeAttachments(
		folder: string,
		cardNumber: number,
		files: readonly CardFile[],
	): Promise<{ readonly entry: string; readonly name: string; readonly path: string; readonly mime: string }[]> {
		const out: { readonly entry: string; readonly name: string; readonly path: string; readonly mime: string }[] = [];
		const box = this.#box();
		for (const file of files) {
			const safe = safeFileName(file.name, file.id);
			const rel = `.pi-roam/attachments/${cardNumber}/${safe}`;
			const dest = join(folder, rel);
			try {
				if (await box.copyTo(file.id, dest)) {
					out.push({ entry: file.entry, name: file.name, path: rel, mime: file.mime });
				}
			} catch {
				// Best-effort: an unreadable folder or missing blob never blocks dispatch.
			}
		}
		return out;
	}

	/** Finds a live Rex 1.1 `workbench.bridge` block in one of `sessions` (cached per board). */
	async #findBridgeForBoard(
		boardId: BoardId,
		sessions: readonly string[],
	): Promise<{ readonly sessionId: string; readonly blockId: string } | undefined> {
		const cached = this.#bridges.get(boardId);
		if (cached !== undefined) return { sessionId: cached.sessionId, blockId: cached.blockId };
		for (const sessionId of sessions) {
			try {
				const blocks = await this.#rex.listBlocks(sessionId);
				const found = blocks.find((b) => b.creatorName === BRIDGE_BLOCK_TYPE);
				if (found !== undefined) {
					this.#bridges.set(boardId, { sessionId, blockId: found.blockId, seq: 0, synced: "" });
					return { sessionId, blockId: found.blockId };
				}
			} catch {
				// Ignore unreachable session.
			}
		}
		return undefined;
	}

	/** Discovers Rex 1.1 `workbench.bridge` blocks, syncs board cards into them, and applies queued agent/human reports. */
	async #pollBridges(root: Root): Promise<void> {
		const now = Date.now();
		if (now - this.#bridgeScanAt > 10_000) {
			this.#bridgeScanAt = now;
			const byBoard = new Map<BoardId, Set<string>>();
			for (const row of this.#cards) {
				if (row.body.dispatch === null) continue;
				const set = byBoard.get(row.board) ?? new Set<string>();
				set.add(row.body.dispatch.sessionId);
				byBoard.set(row.board, set);
			}
			for (const [boardId, sessions] of byBoard) {
				if (!this.#bridges.has(boardId)) await this.#findBridgeForBoard(boardId, [...sessions]);
			}
		}
		if (this.#bridges.size === 0) return;
		const store = await root.get(BoardStore, {});
		for (const [boardId, bridge] of [...this.#bridges]) {
			const board = this.#boards.get(boardId);
			if (board === undefined) {
				this.#bridges.delete(boardId);
				continue;
			}
			const boardCards = this.#cards.filter((row) => row.board === boardId && !row.body.archived);
			const byId = new Map(boardCards.map((row) => [row.card, row.body]));
			const payload = boardCards.map((row) => ({
				id: row.body.id,
				number: row.body.number,
				title: row.body.title,
				stage: row.body.stage,
				mark: markOf(row.body, byId),
				line: row.body.progress || row.body.dispatch?.message || row.body.summary.split("\n")[0] || "",
				branch: row.body.branch,
				session_id: row.body.dispatch?.sessionId ?? "",
				block_id: row.body.dispatch?.blockId ?? "",
				window_id: row.body.dispatch?.windowId ?? "",
			}));
			const fingerprint = JSON.stringify(payload);
			try {
				if (fingerprint !== bridge.synced) {
					await this.#rex.callBlock(bridge.sessionId, bridge.blockId, "sync", { board: boardId, cards: payload });
					bridge.synced = fingerprint;
				}
				const drained = await this.#rex.callBlock(bridge.sessionId, bridge.blockId, "drain", { after: bridge.seq });
				const reports = parseBridgeDrain(drained);
				for (const report of reports) {
					if (report.seq > bridge.seq) bridge.seq = report.seq;
					await this.#applyBridgeReport(boardId, board, report, store, root);
				}
			} catch (error) {
				const text = wordsOf(error);
				if (/not found/i.test(text)) this.#bridges.delete(boardId);
			}
		}
	}

	async #applyBridgeReport(
		boardId: BoardId,
		board: StoredBoard,
		report: BridgeReport,
		store: Store,
		root: Root,
	): Promise<void> {
		const cardId = report.card as CardId;
		const at: At = { board: boardId, card: cardId };
		const row = await store.card(at, root);
		if (row === null || row.body.archived) return;
		switch (report.kind) {
			case "progress":
				await changeCard(store, at, () => ({ body: { progress: report.text } }), root);
				return;
			case "ready": {
				const files = await this.#ingestWorktreeFiles(boardId, row, report.screenshots, store, root);
				const said = entry(BOARD, "review", report.summary || "Offered for review via Rex bridge.", "none");
				await changeCard(
					store,
					at,
					(cur) =>
						cur.body.stage === "done" || cur.body.job !== null
							? undefined
							: {
									body: {
										...moved(cur.body, board.statuses, "review"),
										summary: report.summary || cur.body.summary,
										progress: "",
										asking: false,
										problem: null,
									},
									entries: [said],
									files,
									entryOf: said.id,
								},
					root,
				);
				return;
			}
			case "finish": {
				const said = entry(BOARD, "event", report.summary || "Finished without code via Rex bridge.", "none");
				await changeCard(
					store,
					at,
					(cur) =>
						cur.body.stage === "done" || cur.body.job !== null
							? undefined
							: {
									body: {
										...moved(cur.body, board.statuses, "done"),
										summary: report.summary || cur.body.summary,
										progress: "",
										asking: false,
										problem: null,
										job: newJob("cleanup"),
									},
									entries: [said],
								},
					root,
				);
				return;
			}
			case "block": {
				const all = await store.cardsNow({ board: boardId }, root);
				const graph = new Map<CardId, readonly CardId[]>(all.map((each) => [each.card, each.body.blockedBy]));
				const valid = report.on.filter((id) => id !== cardId && graph.has(id as CardId)) as CardId[];
				if (valid.length === 0) return;
				const merged = [...new Set([...row.body.blockedBy, ...valid])];
				graph.set(cardId, merged);
				if (hasCycle(graph)) return;
				await changeCard(
					store,
					at,
					() => ({
						body: { blockedBy: merged },
						entries: [event(`Waiting on ${valid.join(", ")}.`)],
					}),
					root,
				);
				return;
			}
			case "attach": {
				const files = await this.#ingestWorktreeFiles(boardId, row, report.paths, store, root);
				if (files.length === 0 && report.text === "") return;
				const said = entry(BOARD, "comment", report.text, "none");
				await changeCard(store, at, () => ({ entries: [said], files, entryOf: said.id }), root);
				return;
			}
			case "approve": {
				if (row.body.stage !== "review" || row.body.job !== null) return;
				await changeCard(
					store,
					at,
					(cur) =>
						cur.body.stage === "review" && cur.body.job === null
							? { body: { job: newJob("land"), problem: null }, inner: { landedBy: "Rex" } }
							: undefined,
					root,
				);
				return;
			}
		}
	}

	/** Copies files named by an agent from its card's worktree into `FileBox` + `store`, returning their `FileId`s. */
	async #ingestWorktreeFiles(
		boardId: BoardId,
		row: StoredCard,
		paths: readonly string[],
		store: Store,
		root: Root,
	): Promise<FileId[]> {
		const base = row.body.worktree;
		if (base === "" || paths.length === 0) return [];
		const baseResolved = resolve(base);
		const box = this.#box();
		const ids: FileId[] = [];
		for (const raw of paths) {
			const full = isAbsolute(raw) ? resolve(raw) : resolve(baseResolved, raw);
			// Only ingest files inside the card's own worktree.
			if (!full.startsWith(`${baseResolved}/`) && full !== baseResolved) continue;
			try {
				const info = await stat(full);
				if (!info.isFile() || info.size > FILE_MAX) continue;
				const data = await readFile(full);
				const id = uuidv7() as FileId;
				const name = basename(full);
				const mime = mimeOf(name);
				const at = epochNow();
				await store.addFile(
					{ id, board: boardId, card: "", complete: false, at, file: { id, name, mime, size: 0, entry: "", at } },
					root,
				);
				await box.append(id, data);
				await store.grewFile({ id, size: data.length, complete: true }, root);
				ids.push(id);
			} catch {
				// Ignore unreadable path.
			}
		}
		return ids;
	}
}

const THE_BOARD: InputAuthor = { kind: "plugin", plugin: workbenchPlugin.name, name: "Workbench board" };

/** Who a pending entry's words come from, as the agent reads them. */
function authorWords(author: Entry["author"]): string {
	if (author.kind === "person") return `${author.name} on the card`;
	if (author.kind === "board") return "The board";
	return "Another agent on the card";
}

/** One entry's words for the agent, with any attached files named by their materialized path. */
function wordsToAgent(entry: Entry, files: readonly PromptAttachment[]): string {
	return `${authorWords(entry.author)}:\n\n${withAttachments(entry.text, files)}`;
}

/** An entry's text with its attached files named by their local path inside `.pi-roam/attachments/`. */
function withAttachments(text: string, files: readonly PromptAttachment[]): string {
	if (files.length === 0) return text;
	const listed = files.map((file) => `- ${file.name} (${file.mime}): \`${file.path}\``).join("\n");
	return text.trim() === "" ? `Attached:\n${listed}` : `${text}\n\nAttached:\n${listed}`;
}

function safeFileName(name: string, id: string): string {
	const cleaned = basename(name)
		.replace(/[^A-Za-z0-9._-]+/g, "_")
		.replace(/^\.+/, "");
	const short = id.slice(0, 8);
	return cleaned === "" ? short : `${short}-${cleaned}`;
}

const MIME_BY_EXT: Readonly<Record<string, string>> = {
	png: "image/png",
	jpg: "image/jpeg",
	jpeg: "image/jpeg",
	gif: "image/gif",
	webp: "image/webp",
	mp4: "video/mp4",
	webm: "video/webm",
	mov: "video/quicktime",
	pdf: "application/pdf",
	txt: "text/plain",
	log: "text/plain",
	md: "text/markdown",
	json: "application/json",
};

function mimeOf(name: string): string {
	return MIME_BY_EXT[name.split(".").at(-1)?.toLowerCase() ?? ""] ?? "application/octet-stream";
}

function keyOf({ board, card }: At): At {
	return { board, card };
}

export function newJob(kind: Job["kind"], work?: Job["work"]): Job {
	return { kind, step: "queued", since: epochNow(), ...(work === undefined ? {} : { work }) };
}

function wordsOf(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

/** Rejects once `ctx` ends. */
function aborted(ctx: Context): Promise<never> {
	return new Promise((_resolve, reject) => {
		const signal = ctx.abortSignal;
		if (signal?.aborted) reject(signal.reason);
		signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
	});
}

function sleep(ms: number, ctx: Context): Promise<void> {
	return new Promise((resolve, reject) => {
		const signal = ctx.abortSignal;
		if (signal?.aborted) return reject(signal.reason);
		const end = () => {
			clearTimeout(timer);
			reject(signal?.reason);
		};
		const timer = setTimeout(() => {
			signal?.removeEventListener("abort", end);
			resolve();
		}, ms);
		signal?.addEventListener("abort", end, { once: true });
	});
}
