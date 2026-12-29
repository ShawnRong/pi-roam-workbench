// One card: what it needs from the reader first (a review, an answer, a failure, or a broken prerequisite),
// then its inline-editable title, live-Markdown description, files, properties (status, executor, parent/subtasks,
// dependencies & dependents, branch, labels), embedded parent Plan DAG, and thread, with its Rex dispatch a tab
// away or beside it when the panel fills the window.

import { Markdown } from "@earendil-works/elanor-markdown/react";
import { Button, IconButton } from "@earendil-works/elanor-react";
import type { ThingId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	CloseIcon,
	CloseSmallIcon,
	ConfirmPopover,
	DockToRightIcon,
	EditIcon,
	ErrorLine,
	OpenInFullIcon,
	UploadFileIcon,
	useAction,
	useNarrowViewport,
	usePageSlot,
} from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { ABANDONED, type Card, type CardDetail, type CardId, type Entry, IMAGE_TYPES } from "../../contract.ts";
import { BRANCH_MAX, DESCRIPTION_MAX, isValidBranchName } from "../../domain.ts";
import { MarkdownEditor } from "../../markdown-editor.tsx";
import { graphOf, isAbandoned, isDone } from "../../shared/cards.ts";
import { buildPlanGraph, lastPlanStepIds } from "../../shared/task-graph.ts";
import { PlanGraphCanvas } from "../board/plan-view.tsx";
import styles from "../board.module.css";
import type { BoardHeld } from "../board-hold.ts";
import { ago, canReceive, shownOf, useT } from "../card-state.ts";
import { Choice } from "../parts/choice.tsx";
import { Composer, useDraft } from "../parts/composer.tsx";
import { FileList, Picture } from "../parts/pictures.tsx";
import { DispatchBox } from "../rex/dispatch.tsx";
import { Wide } from "../slots.ts";
import { byIdOf, CardMenu, isFull, type Run } from "./actions.tsx";
import { ChangeLink, useUnsent } from "./change-link.tsx";
import { MarkBadge } from "./mark.tsx";
import { StageGlyph } from "./stage-glyph.tsx";
import editStyles from "./task-edit.module.css";
import { TaskFormModal } from "./task-modal.tsx";
import { StatusPicker, TaskSearchPicker } from "./task-pickers.tsx";

export type PanelProps = {
	readonly held: BoardHeld;
	readonly workspace: WorkspaceId;
	readonly board: ThingId;
	readonly card: CardId;
	readonly onClose?: (() => void) | undefined;
	readonly onOpen: (card: CardId) => void;
};

/** A card's description, thread and files, read again whenever the card changes; the last ones show meanwhile. */
function useDetail(
	held: BoardHeld,
	card: Card | undefined,
): { detail: CardDetail | undefined; error: string | undefined } {
	const [detail, setDetail] = useState<{ card: CardId; value: CardDetail }>();
	const action = useAction(held);
	const run = useRef(action.overlap);
	run.current = action.overlap;
	const read = held.can.read;
	const id = card?.id;
	// biome-ignore lint/correctness/useExhaustiveDependencies: the counts and `changedAt` say that something new is there to read.
	useEffect(() => {
		if (id === undefined || read === undefined) return;
		let current = true;
		void run
			.current((ctx) => read.card({ card: id }, ctx))
			.then((result) => {
				if (current && result.kind === "done") setDetail({ card: id, value: result.value });
			});
		return () => {
			current = false;
		};
		// `changedAt` and the counts say that something new is there to read.
	}, [id, read, card?.changedAt, card?.comments, card?.files]);
	return { detail: detail?.card === id ? detail?.value : undefined, error: action.error };
}

export function CardPanel({ held, workspace, board, card: id, onClose, onOpen }: PanelProps) {
	const t = useT();
	const byId = byIdOf(held);
	const card = byId.get(id);
	const graph = graphOf(byId);
	const [wide, setWide] = usePageSlot(Wide);
	const narrow = useNarrowViewport();
	const action = useAction(held);
	const { detail, error } = useDetail(held, card);
	const mark = card === undefined ? undefined : shownOf(card, byId, t);
	// An open question is answered where it was asked: the Rex pane stands in for the agent's session.
	const asks = mark?.mark === "asking";
	const isParent = card !== undefined && graph.hasChildren(card.id);
	const hasRex = card !== undefined && card.worker === "agent" && !isParent;
	const [tab, setTab] = useState<"card" | "rex" | "plan">(asks ? "rex" : "card");
	const [editModalOpen, setEditModalOpen] = useState(false);
	// biome-ignore lint/correctness/useExhaustiveDependencies: another card starts on its own tab.
	useEffect(() => {
		setTab(asks ? "rex" : "card");
		setEditModalOpen(false);
	}, [id, asks]);

	if (card === undefined || mark === undefined)
		return (
			<aside className={styles.panel}>
				<PanelHead onClose={onClose} />
				<p className={styles.empty}>{t("gone")}</p>
			</aside>
		);
	const run: Run = (call) => void action.overlap(call);
	const both = wide && !narrow;
	const manage = held.can.manage;
	const write = card.archived ? undefined : held.can.write;
	const rex = hasRex;
	const parentCard = card.parentId === null ? undefined : byId.get(card.parentId);
	const showOverviewTab = isParent ? tab !== "plan" : both || !rex || tab === "card";
	const showPlanTab = isParent && tab === "plan";
	return (
		<aside aria-label={card.title} className={styles.panel} data-wide={both ? "" : undefined} data-panel={card.id}>
			<PanelHead onClose={onClose}>
				{parentCard === undefined ? null : (
					<span className={editStyles.breadcrumb} data-parent-breadcrumb="">
						<button
							className={editStyles.breadcrumbLink}
							onClick={() => onOpen(parentCard.id)}
							title={parentCard.title}
							type="button"
						>
							#{parentCard.number}
						</button>
						<span aria-hidden className={editStyles.breadcrumbSep}>
							/
						</span>
					</span>
				)}
				<span className={styles.number}>#{card.number}</span>
				<StatusPicker byId={byId} card={card} held={held} run={run} />
				{mark.label === undefined ? null : <MarkBadge label={mark.label} mark={mark.mark} tone={mark.tone} />}
				{isParent ? (
					<Choice
						label={card.title}
						options={[
							{ value: "card", label: t("overviewTab") },
							{ value: "plan", label: t("planTab") },
						]}
						value={tab === "plan" ? "plan" : "card"}
						onChange={setTab}
					/>
				) : both || !rex ? null : (
					<Choice
						label={card.title}
						options={[
							{ value: "card", label: t("card") },
							{ value: "rex", label: t("rexTab") },
						]}
						value={tab === "rex" ? "rex" : "card"}
						onChange={setTab}
					/>
				)}
				<span className={styles.grow} />
				{write === undefined ? null : (
					<IconButton
						aria-label={t("editTask")}
						data-card-edit=""
						density="compact"
						hierarchy="tertiary"
						onClick={() => setEditModalOpen(true)}
						title={t("editTask")}
						type="button"
					>
						<EditIcon />
					</IconButton>
				)}
				<CardMenu
					board={board}
					card={card}
					held={held}
					onArchive={() =>
						manage === undefined
							? undefined
							: run((ctx) => manage.archive({ card: card.id, archived: true }, ctx))
					}
					onEdit={write === undefined ? undefined : () => setEditModalOpen(true)}
					run={run}
					workspace={workspace}
				/>
				{narrow ? null : (
					<IconButton
						aria-label={t(both ? "narrow" : "widen")}
						density="compact"
						hierarchy="tertiary"
						title={t(both ? "narrow" : "widen")}
						type="button"
						onClick={() => setWide(!wide)}
					>
						{both ? <DockToRightIcon /> : <OpenInFullIcon />}
					</IconButton>
				)}
			</PanelHead>
			<div className={styles.panelBody}>
				{showPlanTab ? (
					<div className={styles.details} data-parent-plan-tab="">
						<ErrorLine text={action.error ?? error} />
						<Title card={card} held={held} key={`title-${card.id}`} run={run} />
						<EmbeddedParentPlan byId={byId} card={card} held={held} onOpen={onOpen} run={run} />
					</div>
				) : null}
				{showOverviewTab ? (
					<div className={styles.details}>
						<ErrorLine text={action.error ?? error} />
						<Title card={card} held={held} key={`title-${card.id}`} run={run} />
						<ChangeLink board={board} card={card} held={held} workspace={workspace} />
						<Needs card={card} detail={detail} held={held} key={`needs-${card.id}`} run={run} />
						<Words card={card} detail={detail} held={held} key={`words-${card.id}`} />
						<Facts byId={byId} card={card} held={held} onOpen={onOpen} run={run} />
						<Thread byId={byId} card={card} detail={detail} held={held} key={`thread-${card.id}`} />
						{isDone(card) && held.can.write !== undefined ? (
							<FollowUp card={card} held={held} onOpen={onOpen} />
						) : null}
					</div>
				) : null}
				{rex && (both || tab === "rex") ? (
					<div className={styles.session} data-rex-panel={card.id}>
						<DispatchBox card={card} held={held} />
					</div>
				) : null}
			</div>
			{editModalOpen ? (
				<TaskFormModal
					card={card}
					held={held}
					initialDescription={detail?.description ?? ""}
					mode="edit"
					onClose={() => setEditModalOpen(false)}
					open
				/>
			) : null}
		</aside>
	);
}

function PanelHead({ onClose, children }: { onClose: (() => void) | undefined; children?: ReactNode }) {
	const t = useT();
	return (
		<header className={styles.panelHead}>
			{children}
			{onClose === undefined ? null : (
				<IconButton aria-label={t("close")} density="compact" hierarchy="tertiary" type="button" onClick={onClose}>
					<CloseIcon />
				</IconButton>
			)}
		</header>
	);
}

/** Embedded subtask DAG plan shown on a parent card's Plan tab. */
function EmbeddedParentPlan({
	held,
	card,
	byId,
	onOpen,
	run,
}: {
	readonly held: BoardHeld;
	readonly card: Card;
	readonly byId: ReadonlyMap<CardId, Card>;
	readonly onOpen: (card: CardId) => void;
	readonly run: Run;
}) {
	const t = useT();
	const graph = graphOf(byId);
	const descendants = useMemo(() => graph.descendantsOf(card.id), [graph, card.id]);
	const plan = useMemo(() => buildPlanGraph(descendants), [descendants]);
	const counts = graph.subtaskCounts(card.id);
	const write = card.archived ? undefined : held.can.write;
	const templates = held.data.info.config.templates;
	const [createModal, setCreateModal] = useState<{ readonly blockedBy: readonly CardId[] }>();

	const connect = (fromId: CardId, toId: CardId) => {
		if (write === undefined || fromId === toId) return;
		const target = byId.get(toId);
		if (target === undefined || target.blockedBy.includes(fromId)) return;
		run((ctx) => write.change({ card: toId, change: { blockedBy: [...target.blockedBy, fromId] } }, ctx));
	};

	const toggleEdge = (fromId: CardId, toId: CardId) => {
		if (write === undefined || fromId === toId) return;
		const target = byId.get(toId);
		if (target === undefined) return;
		const nextBlockedBy = target.blockedBy.includes(fromId)
			? target.blockedBy.filter((id) => id !== fromId)
			: [...target.blockedBy, fromId];
		run((ctx) => write.change({ card: toId, change: { blockedBy: nextBlockedBy } }, ctx));
	};

	const toggleRequireDone = (fromId: CardId, toId: CardId) => {
		if (write === undefined || fromId === toId) return;
		const target = byId.get(toId);
		if (target === undefined || !target.blockedBy.includes(fromId)) return;
		const nextRequireDone = target.requireDone.includes(fromId)
			? target.requireDone.filter((id) => id !== fromId)
			: [...target.requireDone, fromId];
		run((ctx) =>
			write.change({ card: toId, change: { blockedBy: target.blockedBy, requireDone: nextRequireDone } }, ctx),
		);
	};

	return (
		<div className={editStyles.embeddedPlan}>
			<div className={editStyles.embeddedPlanHead}>
				<span className={styles.quiet}>
					{counts === null ? t("tasksCount", descendants.length) : t("subtaskCount", counts.done, counts.total)}
				</span>
				{write === undefined ? null : (
					<Button hierarchy="secondary" onClick={() => setCreateModal({ blockedBy: [] })}>
						+ {t("addSubtask")}
					</Button>
				)}
			</div>
			<PlanGraphCanvas
				byId={byId}
				candidates={descendants}
				compact
				editable={write !== undefined}
				graph={plan}
				onAddStep={write === undefined ? undefined : () => setCreateModal({ blockedBy: lastPlanStepIds(plan) })}
				onConnect={connect}
				onOpen={onOpen}
				onToggleEdge={toggleEdge}
				onToggleRequireDone={toggleRequireDone}
				open={card.id}
				templates={templates}
			/>
			{createModal === undefined ? null : (
				<TaskFormModal
					held={held}
					initialBegin="when-unblocked"
					initialBlockedBy={createModal.blockedBy}
					initialParentId={card.id}
					mode="create"
					onClose={() => setCreateModal(undefined)}
					onCreated={onOpen}
					open
				/>
			)}
		</div>
	);
}

/** What the card asks of its reader now, with the ways on. */
function Needs({ held, card, detail, run }: { held: BoardHeld; card: Card; detail: CardDetail | undefined; run: Run }) {
	const t = useT();
	const { write, manage } = held.can;
	const [asking, setAsking] = useState(false);
	const byId = byIdOf(held);
	const graph = graphOf(byId);
	const problem = card.problem;
	const review = card.stage === "review" && problem === null && (card.job === null || card.job.kind === "pr");
	const offered = detail?.entries.findLast((entry) => entry.kind === "review");
	const pictures = detail?.files.filter((file) => offered !== undefined && file.entry === offered.id) ?? [];
	const land = (label: string) =>
		manage === undefined ? null : (
			<Button data-land="" hierarchy="primary" onClick={() => run((ctx) => manage.land({ card: card.id }, ctx))}>
				{label}
			</Button>
		);

	if (problem !== null) {
		const archive = problem.kind === "archive";
		const agent = problem.kind === "agent" || problem.kind === "stalled" || problem.kind === "stopped";
		return (
			<section className={styles.needs} data-tone={agent && problem.kind !== "agent" ? "warning" : "negative"}>
				<p className={styles.problem}>{problem.text}</p>
				<div className={styles.buttons}>
					{archive && manage !== undefined ? (
						<>
							<Button
								hierarchy="secondary"
								onClick={() =>
									run((ctx) => manage.archive({ card: card.id, archived: true, work: "keep" }, ctx))
								}
							>
								{t("keepBranch")}
							</Button>
							<ConfirmPopover
								act={t("discard")}
								onConfirm={async (ctx) =>
									void (await manage.archive({ card: card.id, archived: true, work: "discard" }, ctx))
								}
								text={t("discardText")}
								title={t("discardSure")}
								trigger={
									<Button hierarchy="secondary" semantic="negative">
										{t("discard")}
									</Button>
								}
							/>
							<Button
								hierarchy="tertiary"
								onClick={() => run((ctx) => manage.archive({ card: card.id, archived: false }, ctx))}
							>
								{t("cancel")}
							</Button>
						</>
					) : write === undefined ? null : (
						<Button hierarchy="primary" onClick={() => run((ctx) => write.again({ card: card.id }, ctx))}>
							{t(agent ? "goOn" : problem.kind === "cleanup" ? "deleteAnyway" : "retry")}
						</Button>
					)}
					{card.stage === "review" && write !== undefined ? (
						<Button hierarchy="secondary" onClick={() => setAsking(true)}>
							{t("requestChanges")}
						</Button>
					) : null}
				</div>
				{asking ? <Changes card={card} close={() => setAsking(false)} held={held} /> : null}
			</section>
		);
	}
	if (review)
		return (
			<section className={styles.needs} data-tone="information">
				<h3>{t("reviewSays")}</h3>
				{card.summary === "" ? (
					<p className={styles.quiet}>{t("noSummary")}</p>
				) : (
					<div className={styles.words} data-selectable="">
						<Markdown text={card.summary} />
					</div>
				)}
				<FileList files={pictures} held={held} />
				{card.pr === "" ? null : <PullRequest url={card.pr} />}
				{asking ? (
					<Changes card={card} close={() => setAsking(false)} held={held} />
				) : (
					<div className={styles.buttons}>
						{card.job === null ? land(t(card.branch === "" ? "markDone" : "landIt")) : null}
						{write === undefined || !canReceive(card) ? null : (
							<Button data-changes="" hierarchy="secondary" onClick={() => setAsking(true)}>
								{t("requestChanges")}
							</Button>
						)}
					</div>
				)}
			</section>
		);
	if (card.archived || write === undefined) return null;

	// Eta-style broken/abandoned prerequisite recovery: clear broken waits, replace with another task, or abandon.
	const gate = card.stage === "done" ? { state: "resolved" as const } : graph.gate(card.id);
	if (gate.state === "broken") {
		const brokenDirectIds = new Set(
			gate.broken.map((each) => each.id).filter((brokenId) => card.blockedBy.includes(brokenId)),
		);
		const descendants = new Set(graph.descendantsOf(card.id).map((each) => each.id));
		const replacements = held.data.cards.filter(
			(each) =>
				each.id !== card.id &&
				!each.archived &&
				!isAbandoned(each) &&
				each.stage !== "done" &&
				!card.blockedBy.includes(each.id) &&
				!descendants.has(each.id),
		);
		const brokenNames = gate.broken.map((each) => `#${each.number} “${each.title}”`).join(", ");
		const clearBroken = () => {
			if (brokenDirectIds.size === 0) return;
			const nextBlockedBy = card.blockedBy.filter((depId) => !brokenDirectIds.has(depId));
			run((ctx) => write.change({ card: card.id, change: { blockedBy: nextBlockedBy } }, ctx));
		};
		const replaceBroken = (replacementId: CardId) => {
			const nextBlockedBy = [...card.blockedBy.filter((depId) => !brokenDirectIds.has(depId)), replacementId];
			run((ctx) => write.change({ card: card.id, change: { blockedBy: nextBlockedBy } }, ctx));
		};
		const hasAbandonedColumn = held.data.info.statuses.some((status) => status.id === ABANDONED);
		return (
			<section className={styles.needs} data-broken-deps="" data-tone="negative">
				<h3>{t("brokenDepsTitle")}</h3>
				<p className={styles.quiet}>{t("brokenDepsBody", brokenNames)}</p>
				{brokenDirectIds.size === 0 ? null : (
					<div className={styles.buttons}>
						<Button data-unblock-start="" hierarchy="primary" onClick={clearBroken}>
							{t("dontWaitStartNow")}
						</Button>
						{replacements.length === 0 ? null : (
							<TaskSearchPicker
								byId={byId}
								candidates={replacements}
								label={t("waitForAnotherTask")}
								onPick={replaceBroken}
								triggerDataAttr={{ "data-replace-blocker": "" }}
								triggerLabel={t("waitForAnotherTask")}
							/>
						)}
						{manage !== undefined && hasAbandonedColumn ? (
							<Button
								data-abandon-blocked=""
								hierarchy="tertiary"
								onClick={() => run((ctx) => write.move({ card: card.id, status: ABANDONED, before: "" }, ctx))}
							>
								{t("abandonThisTask")}
							</Button>
						) : null}
					</div>
				)}
			</section>
		);
	}

	const backlog = held.data.info.statuses.find((status) => status.stage === "backlog");
	if (isAbandoned(card) && card.job === null && backlog !== undefined)
		return (
			<section className={styles.needs} data-abandoned="">
				<h3>{t("abandoned")}</h3>
				<p className={styles.quiet}>{t("abandonedMore")}</p>
				<div className={styles.buttons}>
					<Button
						hierarchy="secondary"
						onClick={() => run((ctx) => write.move({ card: card.id, status: backlog.id, before: "" }, ctx))}
					>
						{t("takeUp")}
					</Button>
				</div>
			</section>
		);
	if (card.worker !== "agent" && card.job === null && (card.stage === "working" || card.stage === "backlog"))
		return (
			<div className={styles.buttons}>
				{land(t("markDone"))}
				{card.stage === "backlog" ? (
					<Button hierarchy="secondary" onClick={() => run((ctx) => write.start({ card: card.id }, ctx))}>
						{t("start")}
					</Button>
				) : null}
			</div>
		);
	if (card.stage === "backlog" && card.autoStart)
		return (
			<div className={styles.buttons}>
				<Button
					hierarchy="secondary"
					onClick={() => run((ctx) => write.change({ card: card.id, change: { autoStart: false } }, ctx))}
				>
					{t("unqueue")}
				</Button>
			</div>
		);
	if (card.stage === "backlog" && card.job === null) {
		if (graph.hasChildren(card.id)) return <p className={styles.quiet}>{t("parentStatusDerived")}</p>;
		return (
			<div className={styles.buttons}>
				<Button
					disabled={shownOf(card, byId, t).mark === "blocked"}
					hierarchy="primary"
					onClick={() => run((ctx) => write.start({ card: card.id }, ctx))}
				>
					{t(isFull(held) ? "queue" : "start")}
				</Button>
			</div>
		);
	}
	return null;
}

function PullRequest({ url }: { url: string }) {
	const t = useT();
	// Only what `gh` answers for a web address becomes a link.
	return url.startsWith("https://") ? (
		<a className={styles.link} href={url} rel="noreferrer" target="_blank">
			{t("pullRequest")} {url.split("/").at(-1)}
		</a>
	) : null;
}

/** What should change: words and pictures, sent to the agent as one message. */
export function Changes({ held, card, close }: { held: BoardHeld; card: Card; close: () => void }) {
	const t = useT();
	const draft = useDraft(held, `${card.id}:changes`);
	const action = useAction(held);
	const write = held.can.write;
	const notes = useUnsent(held, card.id).length;
	const empty = draft.empty && notes === 0;
	const submit = () => {
		if (empty || draft.uploading || write === undefined) return;
		void action
			.run((ctx) =>
				write.requestChanges(
					{
						card: card.id,
						text: draft.text.trim() || (draft.files.length > 0 ? "See the attached files." : ""),
						files: draft.files.map((file) => file.id),
					},
					ctx,
				),
			)
			.then((result) => {
				if (result.kind !== "done") return;
				draft.clear();
				close();
			});
	};
	return (
		<Composer
			autoFocus
			draft={draft}
			error={action.error}
			held={held}
			label={t("whatChanges")}
			onKeyDown={(event) => {
				if (event.key !== "Escape") return;
				event.preventDefault();
				event.stopPropagation();
				close();
			}}
			onSubmit={submit}
			placeholder={t("whatChanges")}
			rows={3}
		>
			{notes === 0 ? null : <span className={styles.quiet}>{t("unsentNotes", notes)}</span>}
			<span className={styles.grow} />
			<Button hierarchy="tertiary" onClick={close}>
				{t("cancel")}
			</Button>
			<Button
				disabled={empty || draft.uploading || action.pending}
				hierarchy="primary"
				pending={action.pending}
				onClick={submit}
			>
				{t("sendChanges")}
			</Button>
		</Composer>
	);
}

/** The title, edited in place. */
function Title({ held, card, run }: { held: BoardHeld; card: Card; run: Run }) {
	const t = useT();
	const write = card.archived ? undefined : held.can.write;
	const [title, setTitle] = useState<string>();
	const done = () => {
		const next = title?.trim();
		setTitle(undefined);
		if (next === undefined || next === "" || next === card.title || write === undefined) return;
		run((ctx) => write.change({ card: card.id, change: { title: next.slice(0, 200) } }, ctx));
	};
	if (write === undefined)
		return (
			<h2 className={styles.title} data-selectable="">
				{card.title}
			</h2>
		);
	return (
		<textarea
			aria-label={t("title")}
			className={styles.title}
			maxLength={200}
			onBlur={done}
			onChange={(event) => setTitle(event.target.value.replace(/\n/g, " "))}
			onKeyDown={(event) => {
				if (event.key === "Enter") {
					event.preventDefault();
					event.currentTarget.blur();
				}
				if (event.key === "Escape") {
					event.stopPropagation();
					setTitle(undefined);
				}
			}}
			rows={1}
			value={title ?? card.title}
		/>
	);
}

/** The description and its files: click prose directly to edit inline with live Markdown + attachments. */
function Words({ held, card, detail }: { held: BoardHeld; card: Card; detail: CardDetail | undefined }) {
	const t = useT();
	const write = card.archived ? undefined : held.can.write;
	const [editing, setEditing] = useState(false);
	const files = detail?.files.filter((file) => file.entry === "") ?? [];
	const openOnClick = (event: React.MouseEvent<HTMLDivElement>) => {
		if (write === undefined) return;
		if (event.target instanceof Element && event.target.closest("a, button") !== null) return;
		if (window.getSelection()?.toString() !== "") return;
		setEditing(true);
	};
	return (
		<section className={styles.block}>
			{editing && write !== undefined && detail !== undefined ? (
				<EditDescription card={card} close={() => setEditing(false)} description={detail.description} held={held} />
			) : detail === undefined ? null : detail.description === "" ? (
				write === undefined ? null : (
					<button
						className={styles.textButton}
						data-add-description=""
						onClick={() => setEditing(true)}
						type="button"
					>
						{t("addDescription")}
					</button>
				)
			) : (
				<div className={styles.words}>
					{/* biome-ignore lint/a11y/noStaticElementInteractions: clicking prose opens the inline Markdown editor; the adjacent Edit button provides keyboard access. */}
					{/* biome-ignore lint/a11y/useKeyWithClickEvents: keyboard editing is handled by the adjacent Edit button so prose stays selectable. */}
					<div
						className={write === undefined ? undefined : editStyles.clickableProse}
						data-card-description=""
						data-selectable=""
						onClick={write === undefined ? undefined : openOnClick}
						title={write === undefined ? undefined : t("clickToEditDescription")}
					>
						<Markdown text={detail.description} />
					</div>
					{write === undefined ? null : (
						<IconButton
							aria-label={t("editDescription")}
							className={styles.edit}
							density="compact"
							hierarchy="tertiary"
							title={t("editDescription")}
							type="button"
							onClick={() => setEditing(true)}
						>
							<EditIcon />
						</IconButton>
					)}
				</div>
			)}
			<FileList files={files} held={held} />
		</section>
	);
}

/** Inline live-Markdown description editor (Typora-style blocks + file drag/drop/paste/attach + ⌘Enter save). */
function EditDescription({
	held,
	card,
	description,
	close,
}: {
	held: BoardHeld;
	card: Card;
	description: string;
	close: () => void;
}) {
	const t = useT();
	const draft = useDraft(held, `${card.id}:description`);
	const action = useAction(held);
	const [touched, setTouched] = useState(() => !draft.empty);
	const picker = useRef<HTMLInputElement>(null);
	const [over, setOver] = useState(false);
	const text = touched ? draft.text : description;

	const write = held.can.write;
	const submit = () => {
		if (draft.uploading || write === undefined) return;
		void action
			.run((ctx) =>
				write.change(
					{ card: card.id, change: { description: text, files: draft.files.map((file) => file.id) } },
					ctx,
				),
			)
			.then((result) => {
				if (result.kind !== "done") return;
				draft.clear();
				close();
			});
	};
	const cancel = () => {
		draft.clear();
		close();
	};
	const pasted = (list: FileList | undefined): File[] => [...(list ?? [])];

	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: drop zone wraps the Markdown editor for attaching screenshots.
		<div
			className={editStyles.descEditorWrap}
			data-description-editor=""
			data-over={over ? "" : undefined}
			onDragLeave={(event) => {
				if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false);
			}}
			onDragOver={(event) => {
				if (!event.dataTransfer.types.includes("Files")) return;
				event.preventDefault();
				setOver(true);
			}}
			onDrop={(event) => {
				setOver(false);
				if (event.dataTransfer.files.length === 0) return;
				event.preventDefault();
				event.stopPropagation();
				draft.add(pasted(event.dataTransfer.files));
			}}
		>
			<MarkdownEditor
				autoEdit
				boxProps={{ "data-card-description-editor": "" }}
				disabled={action.pending}
				editable
				inputProps={{ "data-card-description-input": "" }}
				label={t("description")}
				maxLength={DESCRIPTION_MAX}
				onChange={(next) => {
					setTouched(true);
					draft.setText(next);
				}}
				onPasteFiles={draft.add}
				onSubmit={submit}
				placeholder={t("taskDescriptionPlaceholder")}
				value={text}
			/>
			{draft.files.length === 0 && draft.uploads.length === 0 ? null : (
				<ul className={styles.draftFiles}>
					{draft.files.map((file) => (
						<li key={file.id}>
							{IMAGE_TYPES.includes(file.mime) ? <Picture file={file.id} held={held} name={file.name} /> : null}
							<span className={styles.fileName}>{file.name}</span>
							<button aria-label={t("removeFile", file.name)} onClick={() => draft.drop(file.id)} type="button">
								<CloseSmallIcon />
							</button>
						</li>
					))}
					{draft.uploads.map((upload) => (
						<li data-failed={upload.error === undefined ? undefined : ""} key={upload.key} title={upload.error}>
							<span className={styles.fileName}>{upload.file.name || "image.png"}</span>
							{upload.error === undefined ? (
								<progress
									aria-label={t("uploading", upload.file.name)}
									max={upload.file.size || 1}
									value={upload.done}
								/>
							) : (
								<button className={styles.textButton} onClick={() => draft.again(upload)} type="button">
									{t("retry")}
								</button>
							)}
							<button
								aria-label={t("removeFile", upload.file.name)}
								onClick={() => draft.drop(upload.key)}
								type="button"
							>
								<CloseSmallIcon />
							</button>
						</li>
					))}
				</ul>
			)}
			<ErrorLine text={action.error} />
			<div className={editStyles.descActions}>
				<IconButton
					aria-label={t("attach")}
					density="compact"
					hierarchy="tertiary"
					onClick={() => picker.current?.click()}
					title={t("attach")}
					type="button"
				>
					<UploadFileIcon />
				</IconButton>
				<input
					hidden
					multiple
					onChange={(event) => {
						draft.add(pasted(event.target.files ?? undefined));
						event.target.value = "";
					}}
					ref={picker}
					type="file"
				/>
				<span className={styles.grow} />
				<Button hierarchy="tertiary" onClick={cancel}>
					{t("cancel")}
				</Button>
				<Button
					data-save-description=""
					disabled={draft.uploading || action.pending}
					hierarchy="primary"
					onClick={submit}
					pending={action.pending}
				>
					{t("save")}
				</Button>
			</div>
		</div>
	);
}

/** What the card waits for, what waits on it, its executor template, parent/subtasks, labels, branch, and owner. */
function Facts({
	held,
	card,
	byId,
	run,
	onOpen,
}: {
	held: BoardHeld;
	card: Card;
	byId: ReadonlyMap<CardId, Card>;
	run: Run;
	onOpen: (card: CardId) => void;
}) {
	const t = useT();
	const write = card.archived || card.stage === "done" ? undefined : held.can.write;
	const [labels, setLabels] = useState<string>();
	const [branchDraft, setBranchDraft] = useState<string>();
	const [subtaskTitle, setSubtaskTitle] = useState("");
	const [subtaskTpl, setSubtaskTpl] = useState("");
	const [subtaskModalOpen, setSubtaskModalOpen] = useState(false);
	const graph = graphOf(byId);
	const children = graph.childrenOf(card.id);
	const descendants = useMemo(() => new Set(graph.descendantsOf(card.id).map((each) => each.id)), [graph, card.id]);
	const parent = card.parentId === null ? undefined : byId.get(card.parentId);
	const inheritedEdges = graph.heldBy(card.id).filter((edge) => edge.inherited);
	const directDependents = useMemo(
		() =>
			graph
				.dependentsOf(card.id)
				.flatMap((edge) => {
					const dep = byId.get(edge.cardId);
					return dep === undefined || dep.archived ? [] : [dep];
				})
				.sort((a, b) => a.number - b.number),
		[graph, card.id, byId],
	);
	const strictSet = new Set(card.requireDone ?? []);
	const blockedSet = new Set(card.blockedBy);
	const templates = held.data.info.config.templates;
	const defaultTpl = templates.find((tpl) => tpl.id === held.data.info.config.defaultTemplate);
	const assignedTpl = templates.find((tpl) => tpl.id === card.template);

	const changeBlockers = (blockedBy: CardId[], requireDone?: CardId[]) =>
		run((ctx) =>
			write!.change(
				{ card: card.id, change: { blockedBy, ...(requireDone === undefined ? {} : { requireDone }) } },
				ctx,
			),
		);
	const toggleBlocker = (depId: CardId) => {
		if (write === undefined) return;
		if (blockedSet.has(depId)) {
			changeBlockers(card.blockedBy.filter((each) => each !== depId));
		} else {
			changeBlockers([...card.blockedBy, depId]);
		}
	};
	const toggleRequireDone = (depId: CardId) => {
		if (write === undefined) return;
		const next = strictSet.has(depId) ? card.requireDone.filter((id) => id !== depId) : [...card.requireDone, depId];
		changeBlockers(card.blockedBy, next);
	};

	// Once work is offered, waiting for more cards makes no sense.
	const blockerCandidates = (card.stage === "review" ? [] : held.data.cards).filter(
		(each) =>
			each.id !== card.id &&
			each.id !== card.parentId &&
			!each.archived &&
			!isAbandoned(each) &&
			each.stage !== "done" &&
			!descendants.has(each.id),
	);
	const parentChoices = held.data.cards.filter(
		(each) => each.id !== card.id && !each.archived && !isAbandoned(each) && !descendants.has(each.id),
	);
	const from = card.createdFrom === null ? undefined : byId.get(card.createdFrom);
	const canEditBranch =
		write !== undefined &&
		card.worktree === "" &&
		card.stage === "backlog" &&
		card.worker === "agent" &&
		children.length === 0;

	const commitBranch = () => {
		if (branchDraft === undefined || write === undefined) return;
		const next = branchDraft.trim();
		setBranchDraft(undefined);
		if (next === card.branch || !isValidBranchName(next)) return;
		run((ctx) => write.change({ card: card.id, change: { branch: next } }, ctx));
	};

	const addSubtask = () => {
		const title = subtaskTitle.trim();
		if (write === undefined || title === "") return;
		run((ctx) =>
			write.create(
				{
					cards: [
						{
							title: title.slice(0, 200),
							parent: card.id,
							...(subtaskTpl === "" ? {} : { template: subtaskTpl }),
							begin: "backlog",
						},
					],
				},
				ctx,
			),
		);
		setSubtaskTitle("");
	};

	return (
		<>
			<dl className={styles.facts}>
				{card.worker === "agent" && (templates.length > 0 || assignedTpl !== undefined) ? (
					<>
						<dt>{t("executorField")}</dt>
						<dd>
							{write === undefined || children.length > 0 ? (
								<span>{assignedTpl?.name ?? t("executorDefault", defaultTpl?.name ?? "")}</span>
							) : (
								<select
									aria-label={t("executorField")}
									className={styles.select}
									data-card-template=""
									onChange={(event) =>
										run((ctx) =>
											write.change({ card: card.id, change: { template: event.target.value } }, ctx),
										)
									}
									value={card.template}
								>
									<option value="">{t("executorDefault", defaultTpl?.name ?? "")}</option>
									{templates.map((tpl) => (
										<option key={tpl.id} value={tpl.id}>
											{tpl.name}
										</option>
									))}
								</select>
							)}
						</dd>
					</>
				) : null}
				{parent !== undefined || (write !== undefined && parentChoices.length > 0) ? (
					<>
						<dt>{t("parentField")}</dt>
						<dd>
							{parent === undefined ? null : (
								<span className={styles.label}>
									<StageGlyph byId={byId} card={parent} size={12} />
									<button className={styles.textButton} onClick={() => onOpen(parent.id)} type="button">
										#{parent.number} {parent.title}
									</button>
									{write === undefined ? null : (
										<button
											aria-label={t("clearParent")}
											onClick={() =>
												run((ctx) => write.change({ card: card.id, change: { parentId: null } }, ctx))
											}
											type="button"
										>
											<CloseSmallIcon />
										</button>
									)}
								</span>
							)}
							{write === undefined || parentChoices.length === 0 ? null : (
								<TaskSearchPicker
									allowClear={parent !== undefined}
									byId={byId}
									candidates={parentChoices}
									clearLabel={t("parentNone")}
									label={t("parentField")}
									onClear={() =>
										run((ctx) => write.change({ card: card.id, change: { parentId: null } }, ctx))
									}
									onPick={(parentId) =>
										run((ctx) => write.change({ card: card.id, change: { parentId } }, ctx))
									}
									selectedIds={parent === undefined ? undefined : new Set([parent.id])}
									triggerDataAttr={{ "data-card-parent": "" }}
									triggerLabel={parent === undefined ? t("pickParent") : t("changeParent")}
								/>
							)}
						</dd>
					</>
				) : null}
				{children.length > 0 || write !== undefined ? (
					<>
						<dt>{t("subtasksHeading")}</dt>
						<dd>
							{children.map((child) => {
								const childTpl = templates.find((tpl) => tpl.id === child.template);
								return (
									<span className={styles.label} data-done={isDone(child) ? "" : undefined} key={child.id}>
										<span className={editStyles.subtaskRow}>
											<StageGlyph byId={byId} card={child} size={12} />
											<button className={styles.textButton} onClick={() => onOpen(child.id)} type="button">
												#{child.number} {child.title}
											</button>
											{childTpl === undefined ? null : (
												<span className={styles.quiet}>· {childTpl.name}</span>
											)}
										</span>
									</span>
								);
							})}
							{write === undefined ? null : (
								<div className={styles.inlineSubtask}>
									<input
										aria-label={t("addSubtask")}
										className={styles.field}
										data-inline-subtask=""
										onChange={(event) => setSubtaskTitle(event.target.value)}
										onKeyDown={(event) => {
											if (event.key === "Enter") {
												event.preventDefault();
												addSubtask();
											}
										}}
										placeholder={`+ ${t("addSubtask")}…`}
										value={subtaskTitle}
									/>
									{templates.length > 0 ? (
										<select
											aria-label={t("executorField")}
											className={styles.select}
											onChange={(event) => setSubtaskTpl(event.target.value)}
											value={subtaskTpl}
										>
											<option value="">{defaultTpl?.name ?? t("filterDefaultExecutor")}</option>
											{templates.map((tpl) => (
												<option key={tpl.id} value={tpl.id}>
													{tpl.name}
												</option>
											))}
										</select>
									) : null}
									<Button disabled={subtaskTitle.trim() === ""} hierarchy="secondary" onClick={addSubtask}>
										{t("addCard")}
									</Button>
									<Button
										data-add-subtask-modal=""
										hierarchy="tertiary"
										onClick={() => setSubtaskModalOpen(true)}
									>
										{t("fullForm")}
									</Button>
								</div>
							)}
						</dd>
					</>
				) : null}
				{card.blockedBy.length === 0 &&
				inheritedEdges.length === 0 &&
				(write === undefined || blockerCandidates.length === 0) ? null : (
					<>
						<dt>{t("waitsFor")}</dt>
						<dd>
							{card.blockedBy.map((depId) => {
								const other = byId.get(depId);
								if (other === undefined) return null;
								const strict = strictSet.has(depId);
								const state = graph.stateOf({ cardId: card.id, dependsOnId: depId, requireDone: strict });
								return (
									<span
										className={styles.label}
										data-broken={state === "broken" ? "" : undefined}
										data-done={state === "resolved" ? "" : undefined}
										key={depId}
									>
										<StageGlyph byId={byId} card={other} size={12} />
										<button className={styles.textButton} onClick={() => onOpen(depId)} type="button">
											#{other.number} {other.title}
										</button>
										{write === undefined ? (
											<span className={styles.quiet}>{strict ? t("depModeDone") : t("depModeReview")}</span>
										) : (
											<button
												className={styles.depMode}
												data-require-done={strict ? "" : undefined}
												onClick={() => toggleRequireDone(depId)}
												title={t("depToggleTip")}
												type="button"
											>
												{strict ? t("stage_done") : t("stage_review")}
											</button>
										)}
										{write === undefined ? null : (
											<button
												aria-label={t("removeBlocker", other.title)}
												onClick={() => changeBlockers(card.blockedBy.filter((each) => each !== depId))}
												type="button"
											>
												<CloseSmallIcon />
											</button>
										)}
									</span>
								);
							})}
							{inheritedEdges.map((edge) => {
								const other = byId.get(edge.dependsOnId);
								if (other === undefined) return null;
								const state = graph.stateOf(edge);
								return (
									<span
										className={styles.label}
										data-broken={state === "broken" ? "" : undefined}
										data-done={state === "resolved" ? "" : undefined}
										key={`inh-${edge.dependsOnId}`}
									>
										<StageGlyph byId={byId} card={other} size={12} />
										<button
											className={styles.textButton}
											onClick={() => onOpen(edge.dependsOnId)}
											type="button"
										>
											#{other.number} {other.title}
										</button>
										{edge.viaNumber === null ? null : (
											<span className={styles.quiet}>{t("planViaParent", edge.viaNumber)}</span>
										)}
									</span>
								);
							})}
							{write === undefined || blockerCandidates.length === 0 ? null : (
								<TaskSearchPicker
									byId={byId}
									candidates={blockerCandidates}
									label={t("addDependency")}
									multiple
									onPick={toggleBlocker}
									selectedIds={blockedSet}
									triggerDataAttr={{ "data-card-add-dep": "" }}
									triggerLabel={`+ ${t("addDependency")}`}
								/>
							)}
						</dd>
					</>
				)}
				{directDependents.length === 0 ? null : (
					<>
						<dt>{t("waitedOnBy")}</dt>
						<dd data-card-dependents="">
							<span className={editStyles.dependentSummary}>
								{directDependents.length === 1
									? t("oneTaskWaitsForIt")
									: t("tasksWaitForIt", directDependents.length)}
							</span>
							{directDependents.map((dep) => (
								<span className={styles.label} data-done={isDone(dep) ? "" : undefined} key={dep.id}>
									<StageGlyph byId={byId} card={dep} size={12} />
									<button className={styles.textButton} onClick={() => onOpen(dep.id)} type="button">
										#{dep.number} {dep.title}
									</button>
								</span>
							))}
						</dd>
					</>
				)}
				{write === undefined && card.labels.length === 0 ? null : (
					<>
						<dt>{t("labels")}</dt>
						<dd>
							{write === undefined ? (
								card.labels.join(", ")
							) : (
								<input
									aria-label={t("labels")}
									className={styles.field}
									onBlur={() => {
										if (labels === undefined) return;
										const next = labels
											.split(",")
											.flatMap((label) => (label.trim() === "" ? [] : [label.trim().slice(0, 40)]));
										setLabels(undefined);
										run((ctx) => write.change({ card: card.id, change: { labels: next.slice(0, 20) } }, ctx));
									}}
									onChange={(event) => setLabels(event.target.value)}
									onKeyDown={(event) => {
										if (event.key === "Enter") event.currentTarget.blur();
									}}
									placeholder={t("labelsHint")}
									value={labels ?? card.labels.join(", ")}
								/>
							)}
						</dd>
					</>
				)}
				<dt>{t("responsible")}</dt>
				<dd>{card.responsible?.name ?? t("nobody")}</dd>
				{canEditBranch ? (
					<>
						<dt>{t("branch")}</dt>
						<dd>
							<input
								aria-label={t("branch")}
								className={styles.field}
								data-card-branch=""
								maxLength={BRANCH_MAX}
								onBlur={commitBranch}
								onChange={(event) => setBranchDraft(event.target.value)}
								onKeyDown={(event) => {
									if (event.key === "Enter") event.currentTarget.blur();
									if (event.key === "Escape") {
										event.stopPropagation();
										setBranchDraft(undefined);
									}
								}}
								placeholder={t("branchPlaceholder")}
								title={t("branchHint")}
								value={branchDraft ?? card.branch}
							/>
						</dd>
					</>
				) : card.branch === "" ? null : (
					<>
						<dt>{t("branch")}</dt>
						<dd>
							<code title={card.worktree}>{card.branch}</code>
						</dd>
					</>
				)}
				{card.landed === null ? null : (
					<>
						<dt>{t("stage_done")}</dt>
						<dd>
							{t("landedIn", card.landed.base, card.landed.commit.slice(0, 10))}
							{card.landed.note === "" ? null : <p className={styles.quiet}>{card.landed.note}</p>}
						</dd>
					</>
				)}
				{card.pr === "" ? null : (
					<>
						<dt>{t("pullRequest")}</dt>
						<dd>
							<PullRequest url={card.pr} />
						</dd>
					</>
				)}
				{from === undefined ? null : (
					<>
						<dt />
						<dd>
							<button className={styles.textButton} onClick={() => onOpen(from.id)} type="button">
								{t("from", from.number)}
							</button>
						</dd>
					</>
				)}
			</dl>
			{subtaskModalOpen ? (
				<TaskFormModal
					held={held}
					initialParentId={card.id}
					initialTemplate={subtaskTpl}
					initialTitle={subtaskTitle}
					mode="create"
					onClose={() => {
						setSubtaskModalOpen(false);
						setSubtaskTitle("");
					}}
					onCreated={onOpen}
					open
				/>
			) : null}
		</>
	);
}

function Thread({
	held,
	card,
	detail,
	byId,
}: {
	held: BoardHeld;
	card: Card;
	detail: CardDetail | undefined;
	byId: ReadonlyMap<CardId, Card>;
}) {
	const t = useT();
	// biome-ignore lint/correctness/useExhaustiveDependencies: the times are as of the thread's last read.
	const now = useMemo(() => Date.now(), [detail]);
	return (
		<section aria-label={t("thread")} className={styles.block}>
			{detail === undefined ? null : (
				<ol className={styles.thread}>
					{detail.entries.map((entry) => (
						<li data-kind={entry.kind} key={entry.id}>
							<header>
								<b>{whoOf(entry, card.id, byId, held.data.orchestrator.session, t)}</b>
								<time dateTime={new Date(entry.at).toISOString()} title={new Date(entry.at).toLocaleString()}>
									{ago(entry.at, now, t)}
								</time>
								{entry.delivery === "none" ? null : (
									<span
										className={styles.quiet}
										title={t(entry.delivery === "sent" ? "delivered" : "onItsWay")}
									>
										→ {t("agent")}
										{entry.delivery === "pending" ? "…" : ""}
									</span>
								)}
							</header>
							{entry.kind === "event" ? (
								<p data-selectable="">{entry.text}</p>
							) : (
								<div className={styles.words} data-selectable="">
									<Markdown text={entry.text} />
								</div>
							)}
							<FileList files={detail.files.filter((file) => file.entry === entry.id)} held={held} />
						</li>
					))}
				</ol>
			)}
			{held.can.write === undefined || card.archived ? null : <Reply card={card} held={held} />}
		</section>
	);
}

function whoOf(
	entry: Entry,
	own: CardId,
	byId: ReadonlyMap<CardId, Card>,
	leads: string | null,
	t: ReturnType<typeof useT>,
): string {
	switch (entry.author.kind) {
		case "person":
			return entry.author.name;
		case "board":
			return t("byBoard");
		case "agent": {
			if (entry.author.session === leads) return t("orchestrator");
			const card = entry.author.card === undefined ? undefined : byId.get(entry.author.card);
			return card === undefined || card.id === own ? t("byAgent") : t("byAgentOf", card.number);
		}
	}
}

function Reply({ held, card }: { held: BoardHeld; card: Card }) {
	const t = useT();
	const draft = useDraft(held, `${card.id}:comment`);
	const action = useAction(held);
	const [quiet, setQuiet] = useState(false);
	const write = held.can.write;
	const reaches = canReceive(card);
	const toAgent = reaches && !quiet;
	const submit = () => {
		if (draft.empty || draft.uploading || write === undefined) return;
		void action
			.run((ctx) =>
				write.comment(
					{ card: card.id, text: draft.text.trim(), files: draft.files.map((file) => file.id), toAgent },
					ctx,
				),
			)
			.then((result) => {
				if (result.kind === "done") draft.clear();
			});
	};
	const words = t(!reaches ? "comment" : toAgent ? "commentToAgent" : "commentForPeople");
	return (
		<Composer
			draft={draft}
			error={action.error}
			held={held}
			label={t("comment")}
			onSubmit={submit}
			placeholder={words}
		>
			{reaches ? (
				<label className={styles.check}>
					<input checked={!quiet} onChange={(event) => setQuiet(!event.target.checked)} type="checkbox" />
					{t("toAgent")}
				</label>
			) : null}
			<span className={styles.grow} />
			<Button
				disabled={draft.empty || draft.uploading || action.pending}
				hierarchy="secondary"
				pending={action.pending}
				onClick={submit}
			>
				{t("send")}
			</Button>
		</Composer>
	);
}

/** More work after a card landed belongs on a new one, with a worktree of its own. */
function FollowUp({ held, card, onOpen }: { held: BoardHeld; card: Card; onOpen: (card: CardId) => void }) {
	const t = useT();
	const action = useAction(held);
	return (
		<div className={styles.buttons}>
			<Button
				disabled={action.pending}
				hierarchy="tertiary"
				pending={action.pending}
				onClick={() =>
					void action
						.run((ctx) =>
							held.can.write!.create(
								{
									cards: [
										{
											title: card.title,
											description: `${t("followUpText", card.number, card.title)}${card.summary}`,
											labels: [...card.labels],
											begin: "backlog",
										},
									],
								},
								ctx,
							),
						)
						.then((result) => {
							if (result.kind === "done" && result.value[0] !== undefined) onOpen(result.value[0]);
						})
				}
			>
				{t("followUp")}
			</Button>
			<ErrorLine text={action.error} />
		</div>
	);
}
