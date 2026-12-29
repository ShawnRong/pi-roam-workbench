// The board kind and everything that travels: cards, their thread and files, what people and agents may do, the
// board's ADR log, and its Rex dispatch. Data only: every facet imports this file.
//
// A card's `stage` drives all automation (worktrees, landing, To do, dependencies). A `status` is a column people see;
// each belongs to one stage, so columns can be added or renamed without touching what happens.

import {
	arr,
	bool,
	bytes,
	EpochMs,
	editor,
	type IdOf,
	int,
	lit,
	method,
	nul,
	nullable,
	num,
	obj,
	oneOf,
	opt,
	PersonId,
	participant,
	SessionId,
	type Static,
	str,
	union,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { Location, LocationInput } from "@earendil-works/pi-roam/v1/harness";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { ADR_BODY_MAX, ADR_STATUSES, ADR_TITLE_MAX, ADRS_MAX } from "./adr-domain.ts";
import {
	AGENT_MAX,
	BLOCKED_KINDS,
	BRANCH_MAX,
	DISPATCH_CAPTURE_MAX,
	DISPATCH_KEYS,
	DISPATCH_MESSAGE_MAX,
	DISPATCH_NOTE_MAX,
	DISPATCH_PHASES,
	DISPATCH_REPLY_MAX,
	TEMPLATE_ID_MAX,
	TEMPLATE_NAME_MAX,
	TEMPLATE_PROMPT_MAX,
	TEMPLATE_RULE_MAX,
	TEMPLATE_RULES_MAX,
	TEMPLATE_SKILL_MAX,
	TEMPLATE_SKILLS_MAX,
	TEMPLATE_SUMMARY_MAX,
	TEMPLATES_MAX,
	TITLE_MAX,
} from "./domain.ts";
import { messages } from "./messages.ts";
import { workbenchPlugin } from "./plugin.ts";

// ---------------------------------------------------------------- columns

export const STAGES = ["backlog", "working", "review", "done"] as const;
export const Stage = oneOf(...STAGES);
export type Stage = Static<typeof Stage>;

/** A column. Its id never changes, its name may. */
export const Status = obj({ id: str({ min: 1, max: 60 }), name: str({ min: 1, max: 60 }), stage: Stage });
export type Status = Static<typeof Status>;

/** A new board's columns: one per stage, and the one for cards given up. */
export const FIRST_STATUSES: readonly Status[] = [
	{ id: "backlog", name: "Backlog", stage: "backlog" },
	{ id: "working", name: "Working", stage: "working" },
	{ id: "review", name: "Review", stage: "review" },
	{ id: "done", name: "Done", stage: "done" },
	{ id: "abandoned", name: "Abandoned", stage: "done" },
];

/**
 * The column of cards given up, by its id: every board has it, last, whatever it is called. Its cards are over, so their
 * stage is `done`, but nothing of them landed: a card that waits for one waits on.
 */
export const ABANDONED = "abandoned";

// ---------------------------------------------------------------- dispatch (Rex)

const dispatchTemplateV1Fields = {
	id: str({ max: TEMPLATE_ID_MAX }),
	name: str({ max: TEMPLATE_NAME_MAX }),
	agent: str({ max: AGENT_MAX }),
	skills: arr(str({ max: TEMPLATE_SKILL_MAX }), { max: TEMPLATE_SKILLS_MAX }),
	prompt: str({ max: TEMPLATE_PROMPT_MAX }),
};

/** Version 1 of `DispatchTemplateSchema`, before role-card fields were added: frozen for `workbench.boards` v1 history. */
export const DispatchTemplateV1Schema = obj(dispatchTemplateV1Fields);

const RoleRules = arr(str({ max: TEMPLATE_RULE_MAX }), { max: TEMPLATE_RULES_MAX });

/** A dispatch template (specialist Rex role): an agent CLI, skills, role boundaries (`summary`, `owns`, `doesNotOwn`,
 * `needsApproval`) and extra instructions added to every dispatch. */
export const DispatchTemplateSchema = obj({
	...dispatchTemplateV1Fields,
	/** Short role description so the coordinator and people know when to pick this template. */
	summary: opt(str({ max: TEMPLATE_SUMMARY_MAX })),
	/** What this specialist role owns. */
	owns: opt(RoleRules),
	/** Explicit boundaries this role does not own. */
	doesNotOwn: opt(RoleRules),
	/** Gates where the agent must stop and ask for approval before acting. */
	needsApproval: opt(RoleRules),
});
export type DispatchTemplate = Static<typeof DispatchTemplateSchema>;

/** Where a dispatch is in its run, as the board folds what its agent reported. */
export const DispatchPhaseSchema = oneOf(...DISPATCH_PHASES);
export type DispatchPhase = Static<typeof DispatchPhaseSchema>;

/** Why a blocked agent waits: a permission prompt, a question, or a sign-in. */
export const BlockedKindSchema = oneOf(...BLOCKED_KINDS);

/** A key a person may press in a dispatched Rex pane (`rex send-key`). */
export const DispatchKeySchema = oneOf(...DISPATCH_KEYS);

/** The pane's own details read when a dispatch blocks or stalls: for a person to read, never part of the phase. */
export const DispatchPaneSchema = obj({
	/** The foreground program's name or command (`process`). */
	foreground: opt(str({ max: 200 })),
	/** The pane's title (`title`). */
	title: opt(str({ max: 200 })),
	/** Its input modes, as `echo=on canonical=off signals=on` (`input_mode`). */
	inputMode: opt(str({ max: 80 })),
	/** When these were read, in ms since epoch. */
	readAt: int({ min: 0 }),
});
export type DispatchPane = Static<typeof DispatchPaneSchema>;

const dispatchV1Fields = {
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
};

/** Version 1 of `DispatchSchema`, before `pane` was added: frozen for `workbench.cards` v1 table history. */
const DispatchV1Schema = obj(dispatchV1Fields);

/** A card's dispatch: the Rex session and block running an agent CLI for it, and what that run last said. */
export const DispatchSchema = obj({
	...dispatchV1Fields,
	/** Read when the agent blocks or stalls; dropped once the run moves on. */
	pane: opt(DispatchPaneSchema),
});
export type Dispatch = Static<typeof DispatchSchema>;

// ---------------------------------------------------------------- settings

const Commands = arr(str({ min: 1, max: 2_000 }), { max: 20 });

const configBaseFields = {
	/** The branch work lands in; `""`: the repository's default. */
	base: str({ max: 200 }),
	/** Where worktrees go: relative to the repository, or a full path. */
	worktrees: str({ min: 1, max: 1_000 }),
	/** Run in a new worktree before its agent starts. */
	setup: Commands,
	/** Run on the merged result before it lands. */
	checks: Commands,
	shape: oneOf("squash", "merge", "rebase"),
	publish: oneOf("local", "push", "pr"),
	/** Whether agents may land without a person's yes. */
	agentsLand: bool(),
	archiveSessions: bool(),
	/** Nothing starts while paused. */
	paused: bool(),
	/** The template a dispatch picks when none is chosen. */
	defaultTemplate: str({ max: TEMPLATE_ID_MAX }),
};

/** Version 1 of `Config`, before role-enriched dispatch templates: frozen for `workbench.boards` v1 history. */
export const ConfigV1 = obj({
	...configBaseFields,
	templates: arr(DispatchTemplateV1Schema, { max: TEMPLATES_MAX }),
});

/** How a board works. Changed by people only. */
export const Config = obj({
	...configBaseFields,
	/** The Rex dispatch templates (specialist roles): agent CLI, role boundaries, skills and extra prompt. */
	templates: arr(DispatchTemplateSchema, { max: TEMPLATES_MAX }),
});
export type Config = Static<typeof Config>;

export const FIRST_CONFIG: Config = {
	base: "",
	worktrees: ".worktrees",
	setup: [],
	checks: [],
	shape: "squash",
	publish: "local",
	agentsLand: false,
	archiveSessions: false,
	paused: false,
	templates: [],
	defaultTemplate: "",
};

// ---------------------------------------------------------------- cards

export const CardId = str({ min: 1, max: 60 });
export type CardId = Static<typeof CardId>;
export const FileId = str({ min: 1, max: 60 });
export type FileId = Static<typeof FileId>;

const Title = str({ min: 1, max: TITLE_MAX });
const Text = str({ max: 50_000 });
const Label = str({ min: 1, max: 40 });

export const Someone = obj({ person: PersonId, name: str() });
export type Someone = Static<typeof Someone>;

/** Who did something, as the thread shows it. */
export const Author = union([
	obj({ kind: lit("person"), person: PersonId, name: str() }),
	obj({ kind: lit("agent"), session: SessionId, card: opt(CardId) }),
	obj({ kind: lit("board") }),
]);
export type Author = Static<typeof Author>;

/** Work the server does for a card, one at a time, picked up again after a restart. */
export const JOBS = ["start", "land", "pr", "cleanup", "archive"] as const;
export const Job = obj({
	kind: oneOf(...JOBS),
	step: oneOf("queued", "worktree", "setup", "dispatch", "updating", "checking", "publishing", "waiting", "removing"),
	/** What happens to unlanded work when a card is archived. */
	work: opt(oneOf("keep", "discard")),
	since: EpochMs,
});
export type Job = Static<typeof Job>;

/** What stopped, and what a person can do about it. */
export const Problem = obj({
	/** Which job Retry runs again, or what else went wrong. */
	kind: oneOf(...JOBS, "agent", "stalled", "stopped"),
	text: str(),
});
export type Problem = Static<typeof Problem>;

const cardBaseBeforeDispatch = {
	id: CardId,
	/** Its number on the board: how people name it. */
	number: int({ min: 1 }),
	title: Title,
	/** The description's first words. */
	excerpt: str(),
	status: str(),
	stage: Stage,
	/** Its place in the column, ascending. */
	order: num(),
	labels: arr(Label),
	archived: bool(),
	createdAt: EpochMs,
	changedAt: EpochMs,
	responsible: nullable(Someone),
	/** Who works on it: an agent, or this person. */
	worker: union([lit("agent"), Someone]),
	blockedBy: arr(CardId),
	/** In the queue: starts by itself once nothing blocks it and the board has room for another agent. */
	autoStart: bool(),
	/** The card whose agent made this one. */
	createdFrom: nullable(CardId),
};

const cardBaseAfterDispatch = {
	/** The dispatch's state as last seen. */
	run: oneOf("none", "idle", "busy", "failed", "stopped"),
	/** Its agent is blocked on a person (a permission prompt, a question, a sign-in). */
	asking: bool(),
	/** One line from the agent on what it is doing. */
	progress: str(),
	/** What the agent offered for review. */
	summary: str(),
	job: nullable(Job),
	problem: nullable(Problem),
	branch: str(),
	worktree: str(),
	landed: nullable(obj({ commit: str(), base: str(), at: EpochMs, note: str() })),
	pr: str(),

	/** The newest image, for the board. */
	cover: nullable(FileId),
	files: int({ min: 0 }),
	comments: int({ min: 0 }),
};

/** Version 1 of `Card`, as `workbench.cards` v1 stored it (before `dispatch.pane`): never changed. */
export const CardV1 = obj({
	...cardBaseBeforeDispatch,
	/** Its last (or running) Rex dispatch; none while it was never dispatched. */
	dispatch: nullable(DispatchV1Schema),
	...cardBaseAfterDispatch,
});

/** Version 2 of `Card`, before parent/subtask hierarchy, `requireDone` edges, and persistent `template` assignment. */
export const CardV2 = obj({
	...cardBaseBeforeDispatch,
	dispatch: nullable(DispatchSchema),
	...cardBaseAfterDispatch,
});

/** A card as the board shows it. The description and the thread come with `card`. */
export const Card = obj({
	...cardBaseBeforeDispatch,
	/** Its last (or running) Rex dispatch; none while it was never dispatched. */
	dispatch: nullable(DispatchSchema),
	...cardBaseAfterDispatch,
	/** Parent task id when this card is a subtask of a larger plan/stage (`null` for top-level cards). */
	parentId: nullable(CardId),
	/** Subset of `blockedBy` ids that require the prerequisite to be `done` (landed); others unblock at `review`. */
	requireDone: arr(CardId),
	/** Persistently assigned Rex dispatch template id (specialist role); `""` uses the board's default template. */
	template: str({ max: TEMPLATE_ID_MAX }),
});
export type Card = Static<typeof Card>;

/** A file on a card. `entry`: the thread entry it came with (`""`: the description's). */
export const CardFile = obj({
	id: FileId,
	name: str({ min: 1, max: 255 }),
	mime: str({ max: 200 }),
	size: int({ min: 0 }),
	entry: str(),
	at: EpochMs,
});
export type CardFile = Static<typeof CardFile>;

/** One thing said or done, oldest first in a card's thread. */
export const Entry = obj({
	id: str(),
	at: EpochMs,
	author: Author,
	/** `event`: what happened, small; `comment`: words of someone; `review`: an agent's offer. */
	kind: oneOf("comment", "event", "review"),
	text: str(),
	/** Whether it goes to the card's agent, and whether it got there. */
	delivery: oneOf("none", "pending", "sent"),
});
export type Entry = Static<typeof Entry>;

export const CardDetail = obj({ description: str(), entries: arr(Entry), files: arr(CardFile) });
export type CardDetail = Static<typeof CardDetail>;

// ---------------------------------------------------------------- files

/** The largest file, and the most bytes one call carries (the link takes 1 MiB a message). */
export const FILE_MAX = 100 * 1024 * 1024;
export const CHUNK = 768 * 1024;

/** Image types shown in place and given to agents as pictures. SVG isn't one: it can hold scripts. */
export const IMAGE_TYPES: readonly string[] = ["image/png", "image/jpeg", "image/gif", "image/webp"];

// ---------------------------------------------------------------- what callers send

const Files = arr(FileId, { max: 50 });
const Blockers = arr(CardId, { max: 50 });

/** When a new card's work begins. Agents always say. */
export const Begin = oneOf("now", "when-unblocked", "backlog");
export type Begin = Static<typeof Begin>;

export const NewCard = obj({
	title: Title,
	description: opt(Text),
	labels: opt(arr(Label, { max: 20 })),
	/** Parent task this card is a subtask of: a card id, or `#1` for the first card of the same call. */
	parent: opt(CardId),
	/** Cards that must reach review (or done) first: ids, or `#1` for the first card of the same call. */
	blockedBy: opt(Blockers),
	/** Dependencies that strictly require `done` (landed) rather than `review`: ids or `#1` batch refs. */
	requireDone: opt(Blockers),
	/** Assigned Rex dispatch template id or name (e.g. `implementer`, `reviewer`); `""` uses board default. */
	template: opt(str({ max: TEMPLATE_ID_MAX })),
	/** Optional semantic git branch name for the worktree (`""` auto-generates `card/<number>-<slug>`). */
	branch: opt(str({ max: BRANCH_MAX })),
	files: opt(Files),
	begin: Begin,
	/** The caller works on it themselves (people only). */
	mine: opt(bool()),
});
export type NewCard = Static<typeof NewCard>;

export const CardChange = obj({
	title: opt(Title),
	description: opt(Text),
	labels: opt(arr(Label, { max: 20 })),
	parentId: opt(nullable(CardId)),
	blockedBy: opt(Blockers),
	requireDone: opt(Blockers),
	template: opt(str({ max: TEMPLATE_ID_MAX })),
	/** Optional semantic git branch name (editable only while in backlog before a worktree is created). */
	branch: opt(str({ max: BRANCH_MAX })),
	autoStart: opt(bool()),
	files: opt(Files),
});
export type CardChange = Static<typeof CardChange>;

export const BoardInput = obj({ location: opt(LocationInput) });
export type BoardInput = Static<typeof BoardInput>;

export const BoardInfo = obj({ location: nullable(Location), config: Config, statuses: arr(Status) });
export type BoardInfo = Static<typeof BoardInfo>;

const one = { card: CardId };

export const BoardView = workbenchPlugin.view("board");
export const BoardApp = workbenchPlugin.app("app");

/** Every session below a place, the last active first: the sidebar's folded list. */
export const CardSessions = workbenchPlugin.selection("sessions", {
	kinds: [SessionWorkspace],
	depth: "below",
	sort: [{ by: "touchedAt", dir: "desc" }],
});

// ---------------------------------------------------------------- the orchestrator

/** The board's one long session that plans, starts and judges its cards, and what people told it to go by. */
export const Orchestrator = obj({
	/** None until someone first writes to it. */
	session: nullable(SessionId),
	/** Who first wrote to it: the cards it makes are theirs to answer for. */
	by: nullable(Someone),
	/** People's instructions for it, as an AGENTS.md is for a repository. */
	guide: str({ max: 50_000 }),
});
export type Orchestrator = Static<typeof Orchestrator>;

/** A batch of cards worked through towards one goal. The board starts them; the orchestrator hears how each ends. */
export const Run = obj({
	id: str(),
	title: str({ min: 1, max: 200 }),
	goal: str({ max: 10_000 }),
	cards: arr(CardId),
	state: oneOf("active", "done", "stopped"),
	startedAt: EpochMs,
});
export type Run = Static<typeof Run>;

// ---------------------------------------------------------------- changes

/** How much a card changed, as last read. */
export const ChangeCount = obj({
	card: CardId,
	/** The commit its work left the base at (for landed work, the base before it). */
	from: str(),
	/** A snapshot of its worktree, or the commit it landed as. */
	to: str(),
	files: int({ min: 0 }),
	added: int({ min: 0 }),
	removed: int({ min: 0 }),
});
export type ChangeCount = Static<typeof ChangeCount>;

const RepoPath = str({ min: 1, max: 4_000 });

export const ChangedFile = obj({
	path: RepoPath,
	/** Its name before, when it moved. */
	previous: str(),
	status: oneOf("added", "changed", "deleted", "renamed"),
	added: int({ min: 0 }),
	removed: int({ min: 0 }),
	binary: bool(),
	/** Its content on each side, as git names it; `""`: it isn't there. */
	oldId: str(),
	newId: str(),
});
export type ChangedFile = Static<typeof ChangedFile>;

export const Diff = obj({
	from: str(),
	to: str(),
	landed: bool(),
	files: arr(ChangedFile),
	/** Files beyond those listed. */
	more: int({ min: 0 }),
});
export type Diff = Static<typeof Diff>;

export const FileTexts = obj({
	path: RepoPath,
	oldText: str(),
	newText: str(),
	hidden: oneOf("no", "binary", "large"),
});
export type FileTexts = Static<typeof FileTexts>;

const NoteId = str({ min: 1, max: 60 });
const noteAt = {
	path: RepoPath,
	side: oneOf("old", "new"),
	line: int({ min: 1 }),
	endLine: int({ min: 1 }),
};
const NoteText = str({ min: 1, max: 8_000 });

/** A comment on lines of a card's changes. */
export const Note = obj({
	id: NoteId,
	card: CardId,
	...noteAt,
	/** The lines' text: finds them again when they moved. */
	quote: str({ max: 20_000 }),
	text: NoteText,
	author: Author,
	at: EpochMs,
	/** Whether it went to the card's agent; until then only its author sees a person's. */
	sent: bool(),
});
export type Note = Static<typeof Note>;

/** How many agents of a board work at once, unless people set another number. */
export const AT_ONCE = 3;
export const AT_ONCE_MAX = 50;

/** A board: one per workspace, held by every session below it. */
export const BoardKind = workbenchPlugin.thing("board", {
	version: 1,
	make: { atLeast: editor },
	state: {
		info: BoardInfo,
		cards: arr(Card),
		atOnce: int({ min: 1, max: AT_ONCE_MAX }),
		orchestrator: Orchestrator,
		/** Active runs, and the last few that ended. */
		runs: arr(Run),
		changes: arr(ChangeCount),
		/** Comments on lines the caller may see: sent ones, agents', and their own. */
		notes: arr(Note),
	},
	methods: {
		card: method(obj(one), CardDetail),
		readFile: method(obj({ file: FileId, offset: int({ min: 0 }) }), obj({ info: CardFile, data: bytes() })),

		create: method(obj({ cards: arr(NewCard, { min: 1, max: 50 }) }), arr(CardId)),
		change: method(obj({ ...one, change: CardChange })),
		/** Puts a card in a column between two others (`""`: at the end). Another stage does what that stage means. */
		move: method(obj({ ...one, status: str(), before: str() })),
		start: method(obj(one)),
		/** Dispatches (or re-dispatches) a card to Rex with a template and optional words for its agent. */
		dispatchCard: method(
			obj({
				...one,
				template: opt(str({ max: TEMPLATE_ID_MAX })),
				note: opt(str({ max: DISPATCH_NOTE_MAX })),
			}),
			nul(),
		),
		comment: method(obj({ ...one, text: Text, files: opt(Files), toAgent: bool() })),
		/** Back to the agent with what to change. */
		requestChanges: method(obj({ ...one, text: Text, files: opt(Files) })),
		again: method(obj(one)),
		stop: method(obj(one)),
		/** A file in pieces: `file` left out starts one, `done` ends it. Answers its id. */
		upload: method(
			obj({
				file: opt(FileId),
				name: str({ min: 1, max: 255 }),
				mime: str({ max: 200 }),
				offset: int({ min: 0 }),
				data: bytes({ max: CHUNK }),
				done: bool(),
			}),
			FileId,
		),

		land: method(obj(one)),
		archive: method(obj({ ...one, archived: bool(), work: opt(oneOf("keep", "discard")) })),
		setResponsible: method(obj({ ...one, mine: bool() })),
		configure: method(
			obj({
				config: opt(Config),
				location: opt(LocationInput),
				statuses: opt(arr(Status, { min: 4, max: 30 })),
			}),
		),
		/** Saves the board's dispatch templates and the default one. */
		saveDispatchTemplates: method(
			obj({
				templates: arr(DispatchTemplateSchema, { max: TEMPLATES_MAX }),
				defaultTemplate: opt(str({ max: TEMPLATE_ID_MAX })),
			}),
			nul(),
		),

		/** A person's words for the orchestrator; its session is made with the first. `id`: a retry says it once. */
		tell: method(obj({ id: str({ min: 1, max: 60 }), text: Text, files: opt(Files) }), nul()),
		setGuide: method(obj({ guide: str({ max: 50_000 }) }), nul()),
		stopRun: method(obj({ run: str() }), nul()),
		setAtOnce: method(obj({ atOnce: int({ min: 1, max: AT_ONCE_MAX }) }), nul()),
		/** What a card changed: its worktree as it is now, or what landed. */
		diff: method(obj(one), Diff),
		/** The texts of `paths` of a diff read before; as many as fit, `rest` to ask for next. */
		diffFiles: method(
			obj({ ...one, from: str(), to: str(), paths: arr(RepoPath, { min: 1, max: 500 }) }),
			obj({ files: arr(FileTexts), rest: arr(RepoPath) }),
		),
		/** Writes a comment, or changes the caller's own unsent one. An agent leaves out `quote`. */
		note: method(obj({ ...one, id: NoteId, ...noteAt, quote: opt(str({ max: 20_000 })), text: NoteText }), nul()),
		removeNote: method(obj({ ...one, id: NoteId }), nul()),
		/** Reads the dispatched Rex pane's current screen (Rex 1.1 active viewport `format`, falling back to `capture --trim`). */
		captureDispatch: method(
			obj(one),
			obj({ screen: str({ max: DISPATCH_CAPTURE_MAX }), updatedAt: opt(str({ max: 80 })) }),
		),
		/** Sends text or a key press back to the dispatched Rex pane (Rex 1.1 `input` paste/key, with TOCTOU prompt verification). */
		replyDispatch: method(
			obj({
				...one,
				text: opt(str({ max: DISPATCH_REPLY_MAX })),
				key: opt(DispatchKeySchema),
				/** When answering a numbered choice, the screen & status timestamp the user saw (refused if changed). */
				expectedScreen: opt(str({ max: DISPATCH_CAPTURE_MAX })),
				expectedUpdatedAt: opt(str({ max: 80 })),
			}),
			nul(),
		),
		/** Focuses the card's dispatched Rex pane and switches the connected Rex app to its tab (Rex 1.1 + Remote Control). */
		focusDispatch: method(obj(one), nul()),

		// The orchestrator's own.
		startRun: method(
			obj({
				title: str({ min: 1, max: 200 }),
				goal: str({ max: 10_000 }),
				cards: arr(CardId, { min: 1, max: 500 }),
			}),
			str(),
		),
		answer: method(obj({ card: CardId, text: Text }), nul()),
		landFor: method(obj({ card: CardId }), nul()),
	},
	ticks: {
		read: {
			label: messages.message("tickRead"),
			gives: [
				"info",
				"cards",
				"card",
				"readFile",
				"atOnce",
				"orchestrator",
				"runs",
				"changes",
				"notes",
				"diff",
				"diffFiles",
				"captureDispatch",
			],
			atLeast: viewer,
		},
		write: {
			label: messages.message("tickWrite"),
			gives: [
				"read",
				"create",
				"change",
				"move",
				"start",
				"dispatchCard",
				"comment",
				"requestChanges",
				"again",
				"stop",
				"upload",
				"tell",
				"stopRun",
				"note",
				"removeNote",
				"replyDispatch",
				"focusDispatch",
			],
			atLeast: participant,
		},
		manage: {
			label: messages.message("tickLand"),
			for: "people",
			gives: ["read", "land", "archive", "setResponsible"],
			atLeast: editor,
		},
		settings: {
			label: messages.message("tickConfigure"),
			for: "people",
			gives: ["read", "configure", "setAtOnce", "setGuide", "saveDispatchTemplates"],
			atLeast: editor,
		},
		work: {
			label: messages.message("tickWork"),
			for: "agents",
			gives: ["read", "startRun", "answer", "landFor"],
			atLeast: participant,
		},
	},
	input: BoardInput,
});
export type BoardId = IdOf<typeof BoardKind>;
export const BoardId = str<BoardId>();

// ---------------------------------------------------------------- ADR

/** Every project below Pi, by name: the page keeps an ADR thing in each. */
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
