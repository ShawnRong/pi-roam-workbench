// A board: one field to put a thought down, and its columns. Cards move by dragging, by their menu and by the keyboard.
// While someone drags, the columns hold still; a move shows at once and goes back if it is refused.

import { Button, IconButton } from "@earendil-works/elanor-react";
import type { ThingId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	AddIcon,
	ErrorLine,
	SettingsIcon,
	SmartToyIcon,
	useAction,
	useMessages,
	useNarrowViewport,
	usePageSlot,
} from "@earendil-works/pi-roam/v1/web";
import { type KeyboardEvent, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ABANDONED, AT_ONCE_MAX, type Card, type CardId, STAGES, type Status } from "../../contract.ts";
import { messages } from "../../messages.ts";
import { graphOf, inColumn, isAbandoned, markOf, orderFor, queueOf } from "../../shared/cards.ts";
import styles from "../board.module.css";
import type { BoardHeld } from "../board-hold.ts";
import { byIdOf, CardMenu, isFull, mayMove, type Run } from "../card/actions.tsx";
import { ChangeLink } from "../card/change-link.tsx";
import { MarkBadge } from "../card/mark.tsx";
import { TaskFormModal } from "../card/task-modal.tsx";
import { shownOf, titled } from "../card-state.ts";
import { Choice } from "../parts/choice.tsx";
import { Composer, useDraft } from "../parts/composer.tsx";
import { Picture } from "../parts/pictures.tsx";
import { useKeptScroll, useSwipe } from "../parts/touch.ts";
import { ListGrouping, Shown, ViewMode } from "../slots.ts";
import { ListView } from "./list-view.tsx";
import { Runs, useTell } from "./orchestrator.tsx";
import planStyles from "./plan.module.css";
import { ColumnStageGlyph, PlanView } from "./plan-view.tsx";

export type BoardProps = {
	readonly held: BoardHeld;
	readonly workspace: WorkspaceId;
	readonly board: ThingId;
	readonly name: string;
	readonly open: CardId | undefined;
	readonly onOpen: (card: CardId | undefined) => void;
	readonly onSettings: () => void;
	/** Whether the orchestrator shows beside the board. */
	readonly orchestrating: boolean;
	readonly onOrchestrator: (on: boolean) => void;
};

/** What was just done, and how to take it back. */
type Undo = { readonly text: string; readonly back: Parameters<Run>[0] };
const UNDO_MS = 8_000;
/** What a card says of itself when it waits for someone. */
const NEEDING: readonly string[] = ["asking", "review", "failed", "stalled"];

export function BoardScreen({
	held,
	workspace,
	board,
	name,
	open,
	onOpen,
	onSettings,
	orchestrating,
	onOrchestrator,
}: BoardProps) {
	const { t } = useMessages(messages);
	const narrow = useNarrowViewport();
	const action = useAction(held);
	const { cards: stored, info } = held.data;
	const [drag, setDrag] = useState<{ readonly card: CardId; readonly frozen: readonly Card[] }>();
	const [over, setOver] = useState<{ readonly status: string; readonly before: string }>();
	/** Moves on their way, as they will be. */
	const [moving, setMoving] = useState<ReadonlyMap<CardId, Partial<Card>>>(new Map());
	const [undo, setUndo] = useState<Undo>();
	const [tab, setTab] = usePageSlot(Shown, board);
	const [viewMode, setViewMode] = usePageSlot(ViewMode, board);
	const [listGroup, setListGroup] = usePageSlot(ListGrouping, board);
	const [archive, setArchive] = useState(false);
	const [createModalOpen, setCreateModalOpen] = useState(false);
	const [query, setQuery] = useState("");
	const [filterTemplate, setFilterTemplate] = useState("");
	const [filterParent, setFilterParent] = useState("");
	const byId = byIdOf(held);
	const graph = graphOf(byId);
	const templates = info.config.templates;
	const allCards = useMemo(() => {
		const base = drag === undefined ? stored : drag.frozen;
		return moving.size === 0 ? base : base.map((card) => ({ ...card, ...moving.get(card.id) }));
	}, [stored, drag, moving]);
	const parentCards = useMemo(
		() => allCards.filter((card) => !card.archived && graph.hasChildren(card.id)).sort((a, b) => b.number - a.number),
		[allCards, graph],
	);
	const cards = useMemo(() => {
		const q = query.trim().toLowerCase();
		return allCards.filter((card) => {
			if (card.archived) return true;
			if (filterTemplate === "__default__" && card.template !== "") return false;
			if (filterTemplate !== "" && filterTemplate !== "__default__" && card.template !== filterTemplate)
				return false;
			if (filterParent !== "" && card.id !== filterParent && card.parentId !== filterParent) return false;
			if (q !== "") {
				const hay = `#${card.number} ${card.title} ${card.excerpt} ${card.labels.join(" ")}`.toLowerCase();
				if (!hay.includes(q)) return false;
			}
			return true;
		});
	}, [allCards, query, filterTemplate, filterParent]);
	const hasFilters = query.trim() !== "" || filterTemplate !== "" || filterParent !== "";
	const activeTotal = useMemo(() => allCards.filter((card) => !card.archived).length, [allCards]);
	const activeFiltered = useMemo(() => cards.filter((card) => !card.archived).length, [cards]);
	const statuses = useMemo(
		() => STAGES.flatMap((stage) => info.statuses.filter((status) => status.stage === stage)),
		[info.statuses],
	);
	useEffect(() => {
		if (undo === undefined) return;
		const timer = setTimeout(() => setUndo(undefined), UNDO_MS);
		return () => clearTimeout(timer);
	}, [undo]);
	const overlapRef = useRef(action.overlap);
	overlapRef.current = action.overlap;
	const run = useCallback<Run>((call) => void overlapRef.current(call), []);
	const storedRef = useRef(stored);
	storedRef.current = stored;
	const onDragCard = useCallback((card: CardId, on: boolean) => {
		setDrag(on ? { card, frozen: storedRef.current } : undefined);
		if (!on) setOver(undefined);
	}, []);
	const onOpenRef = useRef(onOpen);
	onOpenRef.current = onOpen;
	const openCard = useCallback((card: CardId) => onOpenRef.current(card), []);

	const move = (id: CardId, status: Status, before: string) => {
		const card = byId.get(id);
		const write = held.can.write;
		if (card === undefined || write === undefined || !mayMove(card, status, held)) return;
		const column = inColumn(stored, card.status);
		const next = column[column.findIndex((each) => each.id === id) + 1]?.id ?? "";
		if (card.status === status.id && (before === next || before === id)) return;
		// Starting and landing take their time and say so on the card: only its place shows at once.
		const toss = status.id === ABANDONED;
		const shown = { status: status.id, order: orderFor(stored, status.id, id, before) };
		setMoving((all) => new Map(all).set(id, shown));
		void action
			.overlap((ctx) => write.move({ card: id, status: status.id, before }, ctx))
			.then((result) => {
				// The stored card says the same by now, or the move was refused.
				setMoving((all) => {
					const rest = new Map(all);
					if (rest.get(id) === shown) rest.delete(id);
					return rest;
				});
				// Nothing was under way on a card of the backlog: giving it up is a move like any other.
				if (result.kind === "done" && (card.stage === status.stage || (toss && card.stage === "backlog")))
					setUndo({
						text: t("didMove", card.title),
						back: (ctx) => write.move({ card: id, status: card.status, before: next }, ctx),
					});
			});
	};
	const manageRef = useRef(held.can.manage);
	manageRef.current = held.can.manage;
	const onArchive = useCallback(
		(card: Card) => {
			const manage = manageRef.current;
			if (manage === undefined) return;
			void overlapRef
				.current((ctx) => manage.archive({ card: card.id, archived: true }, ctx))
				.then((result) => {
					// A card with work left asks first, on its panel.
					if (result.kind !== "done") return;
					if (card.dispatch !== null || card.worktree !== "") return onOpenRef.current(card.id);
					setUndo({
						text: t("didArchive", card.title),
						back: (ctx) => manage.archive({ card: card.id, archived: false }, ctx),
					});
				});
		},
		[t],
	);

	const firstWorking = statuses.find((status) => status.stage === "working")?.id;
	const dragged = drag === undefined ? undefined : byId.get(drag.card);
	const put = cards.filter((card) => card.archived);
	const needing = (status: Status) => inColumn(cards, status.id).some((card) => NEEDING.includes(markOf(card, byId)));
	// A phone shows one column: at first the one that needs someone, or else where the work is.
	const [first] = useState(
		() =>
			statuses.find(needing) ??
			statuses.find((each) => each.stage === "working" && inColumn(cards, each.id).length > 0) ??
			statuses[0],
	);
	const tabs = statuses.filter(
		(status) => status.id !== ABANDONED || tab === ABANDONED || inColumn(cards, ABANDONED).length > 0,
	);
	const shownTab = (tabs.find((status) => status.id === tab) ?? first)?.id;
	const root = useRef<HTMLDivElement>(null);
	useKeptScroll(root, narrow ? `${board}:${shownTab}` : board);
	const strip = useRef<HTMLDivElement>(null);
	// biome-ignore lint/correctness/useExhaustiveDependencies: another tab may be out of sight.
	useLayoutEffect(() => {
		const [box, now] = [strip.current, strip.current?.querySelector<HTMLElement>("[aria-selected=true]")];
		if (box && now) box.scrollLeft = now.offsetLeft - (box.clientWidth - now.offsetWidth) / 2;
	}, [shownTab, narrow]);
	const swipe = useSwipe((by) => {
		const next = tabs[tabs.findIndex((status) => status.id === shownTab) + by];
		if (next !== undefined) setTab(next.id);
	});
	/** Keyboard-first board navigation: c to capture, / to search, arrows or hjkl to move focus, Alt+arrows to move a card, s to start. */
	const onKey = (event: KeyboardEvent<HTMLElement>) => {
		if (
			event.target instanceof HTMLElement &&
			(event.target.isContentEditable ||
				event.target.closest("textarea, input, select, [role=menu], [role=dialog]") !== null)
		)
			return;
		if (event.metaKey || event.ctrlKey) return;
		if (!event.altKey) {
			if (event.key === "c") {
				event.preventDefault();
				root.current?.querySelector<HTMLElement>("[data-capture] textarea")?.focus();
				return;
			}
			if (event.key === "/") {
				event.preventDefault();
				root.current?.querySelector<HTMLInputElement>("[data-task-search]")?.focus();
				return;
			}
		}
		if (viewMode === "list") {
			if (event.altKey) return;
			const rows = [...(root.current?.querySelectorAll<HTMLElement>("[data-list-row]") ?? [])];
			if (rows.length === 0) return;
			const current = (event.target as HTMLElement).closest<HTMLElement>("[data-list-row]");
			const index = current === null ? -1 : rows.indexOf(current);
			if (event.key === "ArrowDown" || event.key === "j") {
				event.preventDefault();
				rows[Math.min(rows.length - 1, index + 1)]?.focus();
			} else if (event.key === "ArrowUp" || event.key === "k") {
				event.preventDefault();
				rows[Math.max(0, index <= 0 ? 0 : index - 1)]?.focus();
			}
			return;
		}
		if (viewMode !== "board") return;
		const now = (event.target as HTMLElement).closest<HTMLElement>("[data-card]");
		const cardId = now?.dataset.card as CardId | undefined;
		if (now !== null && cardId !== undefined && event.altKey) {
			const focused = byId.get(cardId);
			if (focused === undefined) return;
			if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
				const dir = event.key === "ArrowRight" ? 1 : -1;
				const idx = statuses.findIndex((s) => s.id === focused.status);
				if (idx === -1) return;
				for (let i = idx + dir; i >= 0 && i < statuses.length; i += dir) {
					const target = statuses[i];
					if (target !== undefined && mayMove(focused, target, held)) {
						event.preventDefault();
						move(cardId, target, "");
						return;
					}
				}
				return;
			}
			if (event.key === "ArrowUp" || event.key === "ArrowDown") {
				const status = statuses.find((s) => s.id === focused.status);
				if (status === undefined) return;
				const col = inColumn(stored, focused.status);
				const at = col.findIndex((each) => each.id === cardId);
				if (at === -1) return;
				if (event.key === "ArrowUp" && at > 0) {
					event.preventDefault();
					move(cardId, status, col[at - 1]?.id ?? "");
				} else if (event.key === "ArrowDown" && at < col.length - 1) {
					event.preventDefault();
					move(cardId, status, col[at + 2]?.id ?? "");
				}
				return;
			}
			return;
		}
		if (event.altKey) return;
		if (now !== null && cardId !== undefined && event.key === "s") {
			const focused = byId.get(cardId);
			const write = held.can.write;
			if (
				focused !== undefined &&
				write !== undefined &&
				focused.stage === "backlog" &&
				!graph.hasChildren(focused.id) &&
				markOf(focused, byId) === "none"
			) {
				event.preventDefault();
				run((ctx) => write.start({ card: focused.id }, ctx));
			}
			return;
		}
		const columns = [...(root.current?.querySelectorAll<HTMLElement>("[data-column]") ?? [])].map((column) => [
			...column.querySelectorAll<HTMLElement>("[data-card]"),
		]);
		if (now === null) {
			if (event.key === "ArrowDown" || event.key === "j") {
				const firstCard = columns.find((column) => column.length > 0)?.[0];
				if (firstCard !== undefined) {
					event.preventDefault();
					firstCard.focus();
				}
			}
			return;
		}
		const x = columns.findIndex((column) => column.includes(now));
		const y = columns[x]?.indexOf(now) ?? 0;
		let to: HTMLElement | undefined;
		if (event.key === "ArrowDown" || event.key === "j") to = columns[x]?.[y + 1];
		else if (event.key === "ArrowUp" || event.key === "k") to = columns[x]?.[y - 1];
		else if (event.key === "ArrowRight" || event.key === "l")
			to = columns.slice(x + 1).find((column) => column.length > 0)?.[0];
		else if (event.key === "ArrowLeft" || event.key === "h")
			to = columns.slice(0, x).findLast((column) => column.length > 0)?.[0];
		else return;
		event.preventDefault();
		to?.focus();
	};

	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: the arrow keys move between the cards inside.
		<div className={styles.board} data-kanban-board="" onKeyDown={onKey} ref={root} {...(narrow ? swipe : {})}>
			<header className={styles.boardHead}>
				<h1>{name}</h1>
				{info.config.paused ? <span className={styles.badge}>{t("pause")}</span> : null}
				<IconButton
					aria-label={t("settings")}
					density="compact"
					hierarchy="tertiary"
					title={t("settings")}
					type="button"
					onClick={onSettings}
				>
					<SettingsIcon />
				</IconButton>
				<span className={styles.grow} />
				<div className={styles.headRight}>
					{held.can.write === undefined ? null : (
						<Button data-new-task-btn="" hierarchy="primary" onClick={() => setCreateModalOpen(true)}>
							+ {t("newTask")}
						</Button>
					)}
					<div data-board-view={viewMode}>
						<Choice
							label={t("view")}
							onChange={setViewMode}
							options={[
								{ value: "board", label: t("viewBoard") },
								{ value: "list", label: t("viewList") },
								{ value: "plan", label: t("viewPlan") },
							]}
							value={viewMode}
						/>
					</div>
					<button
						aria-label={t("orchestrator")}
						aria-pressed={orchestrating}
						className={styles.lead}
						data-orchestrator-open=""
						onClick={() => onOrchestrator(!orchestrating)}
						type="button"
					>
						<SmartToyIcon />
						<span>{t("orchestrator")}</span>
					</button>
				</div>
			</header>
			<div className={planStyles.toolbar} data-board-toolbar="">
				<div className={planStyles.searchWrap} data-active={query.trim() !== "" ? "" : undefined}>
					<svg
						aria-hidden
						className={planStyles.searchIcon}
						fill="none"
						height="14"
						viewBox="0 0 16 16"
						width="14"
					>
						<title>{t("searchTasks")}</title>
						<circle cx="7" cy="7" r="4.75" stroke="currentColor" strokeWidth="1.4" />
						<path d="m10.7 10.7 3 3" stroke="currentColor" strokeLinecap="round" strokeWidth="1.4" />
					</svg>
					<input
						aria-label={t("searchTasks")}
						className={planStyles.searchInput}
						data-task-search=""
						onChange={(event) => setQuery(event.target.value)}
						onKeyDown={(event) => {
							if (event.key !== "Escape") return;
							event.stopPropagation();
							if (query !== "") setQuery("");
							else event.currentTarget.blur();
						}}
						placeholder={t("searchTasks")}
						type="search"
						value={query}
					/>
					{query === "" ? (
						<kbd aria-hidden className={styles.kbd}>
							/
						</kbd>
					) : (
						<button
							aria-label={t("clearSearch")}
							className={planStyles.searchClear}
							onClick={() => setQuery("")}
							type="button"
						>
							×
						</button>
					)}
				</div>
				{templates.length > 0 ? (
					<select
						aria-label={t("filterExecutor")}
						className={planStyles.filterSelect}
						data-active={filterTemplate !== "" ? "" : undefined}
						data-filter-executor=""
						onChange={(event) => setFilterTemplate(event.target.value)}
						value={filterTemplate}
					>
						<option value="">{t("filterAllExecutors")}</option>
						<option value="__default__">{t("filterDefaultExecutor")}</option>
						{templates.map((tpl) => (
							<option key={tpl.id} value={tpl.id}>
								{tpl.name}
							</option>
						))}
					</select>
				) : null}
				{parentCards.length > 0 ? (
					<select
						aria-label={t("filterPartOf")}
						className={planStyles.filterSelect}
						data-active={filterParent !== "" ? "" : undefined}
						data-filter-parent=""
						onChange={(event) => setFilterParent(event.target.value)}
						value={filterParent}
					>
						<option value="">{t("filterAllParents")}</option>
						{parentCards.map((parent) => (
							<option key={parent.id} value={parent.id}>
								#{parent.number} {parent.title}
							</option>
						))}
					</select>
				) : null}
				{hasFilters ? (
					<>
						<span className={planStyles.filterCount}>{t("filteredCount", activeFiltered, activeTotal)}</span>
						<button
							className={planStyles.clearBtn}
							onClick={() => {
								setQuery("");
								setFilterTemplate("");
								setFilterParent("");
							}}
							type="button"
						>
							{t("clearFilters")}
						</button>
					</>
				) : null}
				<span className={planStyles.toolbarSpacer} />
				{viewMode === "list" ? (
					<Choice
						label={t("groupByLabel")}
						onChange={setListGroup}
						options={[
							{ value: "parent", label: t("groupByPartOf") },
							{ value: "stage", label: t("groupByStage") },
						]}
						value={listGroup}
					/>
				) : null}
			</div>
			{held.can.write === undefined ? null : (
				<Capture
					board={board}
					held={held}
					onAdded={(stage) => setTab(statuses.find((status) => status.stage === stage)?.id ?? "")}
					onTold={() => onOrchestrator(true)}
				/>
			)}
			<Runs held={held} />
			<ErrorLine text={action.error} />
			{viewMode === "plan" ? (
				<PlanView cards={cards} held={held} onOpen={openCard} open={open} run={run} />
			) : viewMode === "list" ? (
				<ListView
					board={board}
					cards={cards}
					groupBy={listGroup}
					held={held}
					onOpen={openCard}
					open={open}
					run={run}
					workspace={workspace}
				/>
			) : (
				<>
					{narrow ? (
						<div className={`${styles.tabs} ${styles.columnTabs}`} ref={strip} role="tablist">
							{tabs.map((status) => (
								<button
									aria-selected={status.id === shownTab}
									key={status.id}
									onClick={() => setTab(status.id)}
									role="tab"
									type="button"
								>
									{status.name} <span className={styles.quiet}>{inColumn(cards, status.id).length}</span>
									{needing(status) ? <span className={styles.needsDot} /> : null}
								</button>
							))}
						</div>
					) : null}
					<div className={styles.columns}>
						{statuses
							.filter((status) => !narrow || status.id === shownTab)
							.map((status) => {
								const mine = inColumn(cards, status.id);
								const takes = dragged !== undefined && mayMove(dragged, status, held);
								const target = over?.status === status.id && takes;
								return (
									<section
										aria-label={status.name}
										className={styles.column}
										data-column={status.id}
										data-slim={status.id === ABANDONED && mine.length === 0 && !narrow ? "" : undefined}
										data-over={target ? "" : undefined}
										data-refuses={dragged !== undefined && !takes ? "" : undefined}
										key={status.id}
										onDragLeave={(event) => {
											if (!event.currentTarget.contains(event.relatedTarget as Node | null))
												setOver(undefined);
										}}
										onDragOver={(event) => {
											if (!takes) return;
											event.preventDefault();
											event.dataTransfer.dropEffect = "move";
											const before = beforeAt(event.currentTarget, event.clientY, dragged?.id);
											if (over?.status !== status.id || over.before !== before)
												setOver({ status: status.id, before });
										}}
										onDrop={(event) => {
											event.preventDefault();
											const card = drag?.card;
											const before = over?.before ?? "";
											setDrag(undefined);
											setOver(undefined);
											if (card !== undefined) move(card, status, before);
										}}
									>
										<h2>
											<ColumnStageGlyph stage={status.id === ABANDONED ? ABANDONED : status.stage} />
											<span className={styles.columnTitle}>{status.name}</span>
											<span className={styles.columnCount}>{mine.length}</span>
											{drag !== undefined || held.can.write === undefined ? null : status.stage ===
												"backlog" ? (
												<span className={styles.columnActs}>
													<QueueAll cards={mine} held={held} onDone={setUndo} run={run} />
													<button
														aria-label={t("quickAddInBacklog")}
														className={styles.columnAdd}
														onClick={() =>
															root.current
																?.querySelector<HTMLElement>("[data-capture] textarea")
																?.focus()
														}
														title={`${t("quickAddInBacklog")} (c)`}
														type="button"
													>
														<AddIcon />
													</button>
												</span>
											) : null}
											{status.stage === "working" && status.id === firstWorking ? (
												<AtOnce held={held} run={run} />
											) : null}
											{target && dragged !== undefined && dragged.stage !== status.stage ? (
												<span className={styles.dropHint}>
													{status.id === ABANDONED
														? t("dropToAbandon")
														: isAbandoned(dragged)
															? null
															: status.stage === "done"
																? t("dropToLand")
																: status.stage === "working" && dragged.stage === "backlog"
																	? t("dropToStart")
																	: null}
												</span>
											) : null}
										</h2>
										<div className={styles.cards}>
											{mine.map((card) => (
												<div data-gap={target && over?.before === card.id ? "" : undefined} key={card.id}>
													<Tile
														board={board}
														byId={byId}
														card={card}
														dragging={drag?.card === card.id}
														held={held}
														movable={!narrow}
														onArchive={onArchive}
														onDrag={onDragCard}
														onOpen={openCard}
														open={open === card.id}
														run={run}
														workspace={workspace}
													/>
												</div>
											))}
											{target && over?.before === "" ? <div data-gap="" /> : null}
											{mine.length === 0 && !target ? (
												<p className={styles.empty}>
													{t(
														stored.length === 0 && status.stage === "backlog"
															? "emptyBoard"
															: "emptyColumn",
													)}
												</p>
											) : null}
										</div>
									</section>
								);
							})}
					</div>
				</>
			)}
			{put.length === 0 ? null : (
				<details
					className={styles.archive}
					onToggle={(event) => setArchive(event.currentTarget.open)}
					open={archive}
				>
					<summary>{t("archived", put.length)}</summary>
					{archive
						? put.map((card) => (
								<div className={styles.archiveRow} key={card.id}>
									<button className={styles.textButton} onClick={() => onOpen(card.id)} type="button">
										#{card.number} {card.title}
									</button>
									{held.can.manage === undefined ? null : (
										<Button
											hierarchy="tertiary"
											onClick={() =>
												run((ctx) => held.can.manage!.archive({ card: card.id, archived: false }, ctx))
											}
										>
											{t("restore")}
										</Button>
									)}
								</div>
							))
						: null}
				</details>
			)}
			{undo === undefined ? null : (
				// biome-ignore lint/a11y/useSemanticElements: an output is for a form's result; this says what was just done.
				<div className={styles.undo} role="status">
					<span>{undo.text}</span>
					<button
						className={styles.textButton}
						onClick={() => {
							run(undo.back);
							setUndo(undefined);
						}}
						type="button"
					>
						{t("undo")}
					</button>
				</div>
			)}
			{createModalOpen ? (
				<TaskFormModal
					held={held}
					initialTitle={query.trim()}
					mode="create"
					onClose={() => setCreateModalOpen(false)}
					onCreated={openCard}
					open
				/>
			) : null}
		</div>
	);
}

/** Puts a column's cards in the queue, or takes them out again: the board does the waiting. */
function QueueAll({
	held,
	cards,
	run,
	onDone,
}: {
	held: BoardHeld;
	cards: readonly Card[];
	run: Run;
	onDone: (undo: Undo) => void;
}) {
	const { t } = useMessages(messages);
	const write = held.can.write;
	const queued = queueOf(cards, held.data.info.statuses);
	const free = cards.filter((card) => card.worker === "agent" && !card.autoStart && card.job === null);
	const set = (which: readonly Card[], autoStart: boolean) => async (ctx: Parameters<Undo["back"]>[0]) => {
		// In order, so the first of them starts first.
		for (const card of which) await write?.change({ card: card.id, change: { autoStart } }, ctx);
	};
	if (write === undefined || (queued.length === 0 && free.length < 2)) return null;
	const all = queued.length === 0;
	const which = all ? free : queued;
	return (
		<button
			className={styles.columnAct}
			onClick={() => {
				run(set(which, all));
				onDone({ text: t(all ? "didQueue" : "didClear", which.length), back: set(which, !all) });
			}}
			title={all ? t("queueAllTitle") : t("queuedCount", queued.length)}
			type="button"
		>
			{t(all ? "queueAll" : "clearQueue")}
		</button>
	);
}

/** How many agents work at once, changed right where it shows. */
function AtOnce({ held, run }: { held: BoardHeld; run: Run }) {
	const { t } = useMessages(messages);
	const { atOnce } = held.data;
	const edit = held.can.settings;
	if (edit === undefined) return <span className={styles.columnAct}>{t("atMost", atOnce)}</span>;
	const choices = [...new Set([1, 2, 3, 4, 5, 6, 8, 10, 15, 20, atOnce])].filter((n) => n <= AT_ONCE_MAX);
	return (
		<select
			aria-label={t("atOnce")}
			className={styles.columnAct}
			onChange={(event) => run((ctx) => edit.setAtOnce({ atOnce: Number(event.target.value) }, ctx))}
			title={t("atOnceHelp")}
			value={atOnce}
		>
			{choices
				.sort((a, b) => a - b)
				.map((n) => (
					<option key={n} value={n}>
						{t("atMost", n)}
					</option>
				))}
		</select>
	);
}

/** The card a drop at `y` goes before (`""`: after them all). */
function beforeAt(column: HTMLElement, y: number, dragged: CardId | undefined): string {
	for (const element of column.querySelectorAll<HTMLElement>("[data-card]")) {
		if (element.dataset.card === dragged) continue;
		const box = element.getBoundingClientRect();
		if (y < box.top + box.height / 2) return element.dataset.card ?? "";
	}
	return "";
}

/** One field: the first line is the title. Enter adds a card, with Cmd or Ctrl it starts too. */
export function Capture({
	held,
	board,
	onAdded,
	onTold,
}: {
	held: BoardHeld;
	board: ThingId;
	onAdded: (stage: "backlog" | "working") => void;
	onTold: () => void;
}) {
	const { t } = useMessages(messages);
	const draft = useDraft(held, `${board}:new`);
	const action = useAction(held);
	const [mine, setMine] = useState(false);
	const [template, setTemplate] = useState("");
	const [parent, setParent] = useState("");
	const [blocker, setBlocker] = useState("");
	const tell = useTell(held, draft, onTold);
	const write = held.can.write;
	const templates = held.data.info.config.templates;
	const defaultTpl = templates.find((tpl) => tpl.id === held.data.info.config.defaultTemplate);
	const candidates = held.data.cards.filter((card) => !card.archived && !isAbandoned(card) && card.stage !== "done");
	const submit = ({ alt }: { alt: boolean }) => {
		if (write === undefined || draft.uploading) return;
		const { title, description } = titled(draft.text);
		// A picture alone is a card too: it can say more than a title.
		const named = title === "" ? (draft.files[0]?.name ?? "") : title;
		if (named === "") return;
		const files = draft.files.map((file) => file.id);
		void action
			.run((ctx) =>
				write.create(
					{
						cards: [
							{
								title: named.slice(0, 200),
								description,
								files,
								...(template === "" ? {} : { template }),
								...(parent === "" ? {} : { parent }),
								...(blocker === "" ? {} : { blockedBy: [blocker] }),
								begin: alt ? (blocker === "" ? "now" : "when-unblocked") : "backlog",
								mine,
							},
						],
					},
					ctx,
				),
			)
			.then((result) => {
				if (result.kind !== "done") return;
				draft.clear();
				setParent("");
				setBlocker("");
				onAdded(alt && blocker === "" && !isFull(held) ? "working" : "backlog");
			});
	};
	return (
		<div className={styles.capture} data-capture="" data-used={draft.empty ? undefined : ""}>
			<Composer
				draft={draft}
				error={action.error ?? tell.error}
				held={held}
				label={t("capture")}
				meta={
					draft.empty ? null : (
						<div className={styles.captureMeta}>
							{templates.length > 0 && !mine ? (
								<select
									aria-label={t("executorField")}
									className={planStyles.filterSelect}
									data-active={template !== "" ? "" : undefined}
									data-capture-template=""
									onChange={(event) => setTemplate(event.target.value)}
									value={template}
								>
									<option value="">{t("executorDefault", defaultTpl?.name ?? "")}</option>
									{templates.map((tpl) => (
										<option key={tpl.id} value={tpl.id}>
											{tpl.name}
										</option>
									))}
								</select>
							) : null}
							{candidates.length > 0 ? (
								<>
									<select
										aria-label={t("parentField")}
										className={planStyles.filterSelect}
										data-active={parent !== "" ? "" : undefined}
										data-capture-parent=""
										onChange={(event) => setParent(event.target.value)}
										value={parent}
									>
										<option value="">
											{t("parentField")}: {t("parentNone")}
										</option>
										{candidates.map((card) => (
											<option key={card.id} value={card.id}>
												#{card.number} {card.title}
											</option>
										))}
									</select>
									<select
										aria-label={t("waitsFor")}
										className={planStyles.filterSelect}
										data-active={blocker !== "" ? "" : undefined}
										data-capture-blocker=""
										onChange={(event) => setBlocker(event.target.value)}
										value={blocker}
									>
										<option value="">{t("waitsFor")}: —</option>
										{candidates.map((card) => (
											<option key={card.id} value={card.id}>
												#{card.number} {card.title}
											</option>
										))}
									</select>
								</>
							) : null}
							<label className={styles.check}>
								<input checked={mine} onChange={(event) => setMine(event.target.checked)} type="checkbox" />
								{t("mineToo")}
							</label>
						</div>
					)
				}
				onSubmit={submit}
				placeholder={t("capture")}
			>
				<span className={styles.hint}>{t("captureHint")}</span>
				{draft.empty ? (
					<kbd aria-hidden className={`${styles.kbd} ${styles.captureKey}`}>
						c
					</kbd>
				) : (
					<div className={styles.captureActions}>
						<Button
							data-ask-orchestrator=""
							density="compact"
							disabled={draft.uploading || tell.pending}
							hierarchy="tertiary"
							iconStart={<SmartToyIcon />}
							pending={tell.pending}
							onClick={tell.send}
						>
							{t("askOrchestrator")}
						</Button>
						<Button
							density="compact"
							disabled={draft.uploading || action.pending}
							hierarchy="secondary"
							pending={action.pending}
							onClick={() => submit({ alt: false })}
						>
							{t("addCard")}
						</Button>
						{mine ? null : (
							<Button
								density="compact"
								disabled={draft.uploading || action.pending}
								hierarchy="primary"
								pending={action.pending}
								onClick={() => submit({ alt: true })}
							>
								{t("addAndStart")}
							</Button>
						)}
					</div>
				)}
			</Composer>
		</div>
	);
}

const Tile = memo(function Tile({
	held,
	card,
	byId,
	workspace,
	board,
	open,
	dragging,
	movable,
	run,
	onOpen,
	onDrag,
	onArchive,
}: {
	held: BoardHeld;
	card: Card;
	byId: ReadonlyMap<CardId, Card>;
	workspace: WorkspaceId;
	board: ThingId;
	open: boolean;
	dragging: boolean;
	movable: boolean;
	run: Run;
	onOpen: (card: CardId) => void;
	onDrag: (card: CardId, on: boolean) => void;
	onArchive: (card: Card) => void;
}) {
	const { t } = useMessages(messages);
	const shown = shownOf(card, byId, t);
	const graph = graphOf(byId);
	const isParent = graph.hasChildren(card.id);
	const parentCard = card.parentId === null ? undefined : byId.get(card.parentId);
	const assignedTpl = held.data.info.config.templates.find((tpl) => tpl.id === card.template);
	const write = held.can.write;
	const seen = useSeen();
	return (
		// biome-ignore lint/a11y/useSemanticElements: a card holds buttons of its own, which a button may not.
		<article
			aria-label={`#${card.number} ${card.title}${shown.label === undefined ? "" : `, ${shown.label}`}`}
			className={styles.card}
			data-card={card.id}
			data-dragging={dragging ? "" : undefined}
			data-mark={shown.mark}
			data-open={open ? "" : undefined}
			draggable={movable && write !== undefined}
			onClick={(event) => {
				// A link in the card goes where it says, not to the card too.
				if (event.target instanceof Element && event.target.closest("a") !== null) return;
				onOpen(card.id);
			}}
			onDragEnd={() => onDrag(card.id, false)}
			onDragStart={(event) => {
				event.dataTransfer.setData("text/plain", card.title);
				event.dataTransfer.effectAllowed = "move";
				// The browser draws the dragged picture from the card as it is now: change it a moment later.
				setTimeout(() => onDrag(card.id, true));
			}}
			onKeyDown={(event) => {
				if (event.target !== event.currentTarget || (event.key !== "Enter" && event.key !== " ")) return;
				event.preventDefault();
				onOpen(card.id);
			}}
			ref={seen.ref}
			// biome-ignore lint/a11y/noNoninteractiveElementToInteractiveRole: it opens the card, and holds buttons of its own, which a button may not.
			role="button"
			tabIndex={0}
		>
			{card.cover === null || !seen.now ? null : (
				<div className={styles.cover}>
					<Picture file={card.cover} held={held} name="" />
				</div>
			)}
			<div className={styles.cardTop}>
				<span className={styles.number}>#{card.number}</span>
				{parentCard === undefined ? null : (
					<span className={styles.parentCrumb} title={parentCard.title}>
						↳ #{parentCard.number}
					</span>
				)}
				<span className={styles.grow} />
				<ChangeLink board={board} card={card} held={held} short workspace={workspace} />
				<CardMenu
					board={board}
					card={card}
					className={styles.cardMenu}
					held={held}
					onArchive={onArchive}
					run={run}
					workspace={workspace}
				/>
			</div>
			<div className={styles.cardTitle}>{card.title}</div>
			{shown.line === "" ? null : <p className={styles.cardLine}>{shown.line}</p>}
			<div className={styles.cardFoot}>
				{shown.label === undefined ? null : <MarkBadge label={shown.label} mark={shown.mark} tone={shown.tone} />}
				{shown.mark === "working" ? <span aria-hidden className={styles.spinner} /> : null}
				{assignedTpl === undefined ? null : (
					<span className={styles.templatePill} title={assignedTpl.summary || assignedTpl.name}>
						{assignedTpl.name}
					</span>
				)}
				{card.labels.map((label) => (
					<span className={styles.label} key={label}>
						{label}
					</span>
				))}
				{card.worker === "agent" ? (
					assignedTpl === undefined ? (
						<span aria-label={t("agent")} className={styles.agent} data-agent="" role="img" title={t("agent")}>
							<SmartToyIcon />
						</span>
					) : null
				) : (
					<span className={styles.label}>{card.worker.name}</span>
				)}
				{card.stage === "backlog" && !isParent && shown.mark === "none" && write !== undefined ? (
					<button
						className={styles.quickStart}
						onClick={(event) => {
							event.stopPropagation();
							run((ctx) => write.start({ card: card.id }, ctx));
						}}
						type="button"
					>
						{t(card.worker === "agent" && isFull(held) ? "queue" : "startShort")}
					</button>
				) : null}
			</div>
		</article>
	);
});

/** Whether the element was on screen yet: pictures load only once theirs was. */
function useSeen() {
	const ref = useRef<HTMLElement>(null);
	const [now, setNow] = useState(false);
	useEffect(() => {
		const element = ref.current;
		if (element === null || now) return;
		const watch = new IntersectionObserver(
			(entries) => {
				if (entries.some((entry) => entry.isIntersecting)) setNow(true);
			},
			{ rootMargin: "300px" },
		);
		watch.observe(element);
		return () => watch.disconnect();
	}, [now]);
	return { ref, now };
}
