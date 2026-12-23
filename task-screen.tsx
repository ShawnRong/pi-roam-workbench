// The project's task board: its header (the title, List, Board and Plan, search, Display, New, Settings), the three
// panels, and the sheets that add or change a task or configure dispatch templates. The board lives in the project's
// Task thing, so every project keeps its own. A card dragged to another column changes its status, as a writer's
// change of it in the task's own sheet would.

import { Button, Chip, EmptyState, IconButton, Search, SegmentedControl, Tooltip } from "@earendil-works/elanor-react";
import {
	AddIcon,
	ChevronRightIcon,
	ErrorLine,
	ExpandMoreIcon,
	PickerShell,
	RowHeading,
	RowList,
	SheetFrame,
	SwitchRow,
	type ThingViewProps,
	useAction,
	useMessages,
	usePageSlot,
	useSheet,
	ViewColumn2Icon,
} from "@earendil-works/pi-roam/v1/web";
import { useEffect, useMemo, useRef, useState } from "react";
import type { TASK_READ, TaskKind } from "./contract.ts";
import { workbenchWeb } from "./contract.web.ts";
import { DispatchSettingsSheet } from "./dispatch-settings.tsx";
import {
	type BoardTask,
	compareTasks,
	isRunning,
	matchesQuery,
	statusCounts,
	TASK_STATUSES,
	type TaskStatus,
	tasksIn,
} from "./domain.ts";
import { STATUS_LABEL } from "./labels.ts";
import { messages } from "./messages.ts";
import styles from "./task.module.css";
import { NewTaskForm, TaskForm, type TaskWrite } from "./task-form.tsx";
import {
	AgeText,
	ALL_FIELDS,
	type CardDrag,
	RexIcon,
	type ShownFields,
	StatusBadge,
	StatusIcon,
	TaskCard,
	TaskRow,
} from "./task-parts.tsx";

/** How the board draws its tasks. */
type Mode = "list" | "board" | "plan";

/** A list's status filter: one status, or every task. */
type Filter = TaskStatus | "all";

/** What Display turns on: columns and the fields a card or row shows. */
type Display = {
	readonly columns: Readonly<Record<TaskStatus, boolean>>;
	readonly fields: ShownFields;
};

/** The board's view preferences kept in a stored page slot across reloads and project switches. */
type BoardPrefs = {
	readonly mode: Mode;
	readonly display: Display;
	readonly collapsed: readonly TaskStatus[];
};

/** Every column and every field shown, before Display changes anything. */
const DEFAULT_DISPLAY: Display = {
	columns: { todo: true, in_progress: true, in_review: true, stuck: true, pending: true },
	fields: ALL_FIELDS,
};

const DEFAULT_PREFS: BoardPrefs = {
	mode: "board",
	display: DEFAULT_DISPLAY,
	collapsed: [],
};

const MODES: readonly Mode[] = ["list", "board", "plan"];

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Parses stored board preferences from browser storage; returns `undefined` on any invalid shape. */
function parseBoardPrefs(value: unknown): BoardPrefs | undefined {
	if (!isRecord(value)) return undefined;
	const mode = value.mode;
	if (typeof mode !== "string" || !MODES.includes(mode as Mode)) return undefined;
	if (!isRecord(value.display)) return undefined;
	const rawColumns = value.display.columns;
	const rawFields = value.display.fields;
	if (!isRecord(rawColumns) || !isRecord(rawFields)) return undefined;
	const columns = {} as Record<TaskStatus, boolean>;
	for (const status of TASK_STATUSES) {
		if (typeof rawColumns[status] !== "boolean") return undefined;
		columns[status] = rawColumns[status];
	}
	if (
		typeof rawFields.agent !== "boolean" ||
		typeof rawFields.tokens !== "boolean" ||
		typeof rawFields.updated !== "boolean"
	)
		return undefined;
	if (!Array.isArray(value.collapsed)) return undefined;
	const collapsed: TaskStatus[] = [];
	for (const item of value.collapsed) {
		if (typeof item !== "string" || !(TASK_STATUSES as readonly string[]).includes(item)) return undefined;
		collapsed.push(item as TaskStatus);
	}
	return {
		mode: mode as Mode,
		display: {
			columns,
			fields: { agent: rawFields.agent, tokens: rawFields.tokens, updated: rawFields.updated },
		},
		collapsed,
	};
}

/** Stored page slot for the user's board layout preferences (view mode, visible columns/fields, collapsed groups). */
const BoardPrefsSlot = workbenchWeb.pageSlot<BoardPrefs>("board-prefs", {
	initial: DEFAULT_PREFS,
	stored: { version: 1, parse: parseBoardPrefs },
});

/** The sheet's id on the page's sheet stack. */
const SHEET = "task-form";

/** The dispatch settings sheet's id on the page's sheet stack. */
const SETTINGS = "task-dispatch-settings";

/** What the open sheet edits: a new task in a status, or a task already in the board. */
type Editing =
	| { readonly kind: "new"; readonly status: TaskStatus }
	| { readonly kind: "task"; readonly number: number };

/** The field labels Display's switches show. */
const FIELD_LABEL = { agent: "fieldAgent", tokens: "fieldTokens", updated: "fieldUpdated" } as const;

/** The project's task board. */
export function TaskScreen({ workspace, held }: ThingViewProps<typeof TaskKind, typeof TASK_READ>) {
	const { t } = useMessages(messages);
	const tasks = held.data.tasks;
	const templates = held.data.templates;
	const defaultTemplate = held.data.defaultTemplate;
	const write = held.can.write;
	const sheet = useSheet();
	const [prefs, setPrefs] = usePageSlot(BoardPrefsSlot);
	const { mode, display, collapsed } = prefs;
	const [query, setQuery] = useState("");
	const [filter, setFilter] = useState<Filter>("all");
	const [editing, setEditing] = useState<Editing | null>(null);
	const move = useAction(write);
	const running = tasks.some(isRunning);
	const now = useNow(running);

	const setMode = (next: Mode) => setPrefs((before) => ({ ...before, mode: next }));
	const setDisplay = (next: Display) => setPrefs((before) => ({ ...before, display: next }));

	const searched = useMemo(() => tasks.filter((task) => matchesQuery(task, query)).sort(compareTasks), [tasks, query]);
	const counts = useMemo(() => statusCounts(searched), [searched]);
	const editingTask = editing?.kind === "task" ? tasks.find((task) => task.number === editing.number) : undefined;

	const openNew = (status: TaskStatus) => {
		setEditing({ kind: "new", status });
		sheet.open(SHEET);
	};
	const openTask = (task: BoardTask) => {
		setEditing({ kind: "task", number: task.number });
		sheet.open(SHEET);
	};
	const closeTaskSheet = () => {
		if (sheet.isOpen(SHEET)) sheet.close();
	};
	const closeSettingsSheet = () => {
		if (sheet.isOpen(SETTINGS)) sheet.close();
	};
	const toggleCollapsed = (status: TaskStatus) =>
		setPrefs((before) => ({
			...before,
			collapsed: before.collapsed.includes(status)
				? before.collapsed.filter((one) => one !== status)
				: [...before.collapsed, status],
		}));
	/** A card dropped on another column: its task moves to that status, the same status no move at all. */
	const moveTask = (task: BoardTask, status: TaskStatus) => {
		if (write === undefined || task.status === status) return;
		// Overlapping writes: a second drag while the first is out still moves its task.
		void move.overlap((ctx) => write.updateTask({ number: task.number, status }, ctx));
	};

	return (
		<div className={styles.screen} data-task-screen={workspace}>
			<header className={styles.bar}>
				<div className={styles.barStart}>
					<h1 className={styles.title}>{t("taskView")}</h1>
					<SegmentedControl.Root<Mode>
						className={styles.tabs}
						density="compact"
						value={[mode]}
						onValueChange={(next) => {
							const chosen = next[0];
							if (chosen !== undefined) setMode(chosen);
						}}
					>
						<SegmentedControl.Item data-task-tab="list" value="list">
							{t("tabList")}
						</SegmentedControl.Item>
						<SegmentedControl.Item data-task-tab="board" value="board">
							{t("tabBoard")}
						</SegmentedControl.Item>
						<SegmentedControl.Item data-task-tab="plan" value="plan">
							{t("tabPlan")}
						</SegmentedControl.Item>
					</SegmentedControl.Root>
				</div>
				<div className={styles.barEnd}>
					{write !== undefined ? (
						<Tooltip.Root>
							<Tooltip.Trigger
								render={
									<IconButton
										aria-label={t("dispatchSettings")}
										className={styles.rexButton}
										data-task-settings=""
										density="compact"
										hierarchy="tertiary"
										onClick={() => sheet.open(SETTINGS)}
									>
										<RexIcon />
									</IconButton>
								}
							/>
							<Tooltip.Portal>
								<Tooltip.Positioner>
									<Tooltip.Popup>{t("dispatchSettings")}</Tooltip.Popup>
								</Tooltip.Positioner>
							</Tooltip.Portal>
						</Tooltip.Root>
					) : null}
					<Search
						aria-label={t("searchPlaceholder")}
						className={styles.searchInput}
						data-task-search=""
						density="compact"
						placeholder={t("searchPlaceholder")}
						rootClassName={styles.search}
						value={query}
						onValueChange={setQuery}
					/>
					<DisplayMenu display={display} onChange={setDisplay} />
					{write !== undefined ? (
						<Button
							data-task-new=""
							density="compact"
							hierarchy="primary"
							iconStart={<AddIcon />}
							onClick={() => openNew("todo")}
						>
							{t("newTask")}
						</Button>
					) : null}
				</div>
			</header>

			<ErrorLine text={move.error} />

			{tasks.length === 0 ? (
				<div className={styles.emptyWrap}>
					<EmptyState.Root data-task-empty="">
						<EmptyState.Body>
							<EmptyState.Copy>
								<EmptyState.Title level={2}>{t("emptyTitle")}</EmptyState.Title>
								<EmptyState.Description>{t("empty")}</EmptyState.Description>
							</EmptyState.Copy>
							{write !== undefined ? (
								<EmptyState.Actions>
									<Button hierarchy="primary" iconStart={<AddIcon />} onClick={() => openNew("todo")}>
										{t("newTaskTitle")}
									</Button>
								</EmptyState.Actions>
							) : null}
						</EmptyState.Body>
					</EmptyState.Root>
				</div>
			) : searched.length === 0 ? (
				<div className={styles.emptyWrap}>
					<EmptyState.Root data-task-no-matches="">
						<EmptyState.Body>
							<EmptyState.Copy>
								<EmptyState.Title level={2}>{t("noMatchesTitle")}</EmptyState.Title>
								<EmptyState.Description>{t("noMatches")}</EmptyState.Description>
							</EmptyState.Copy>
						</EmptyState.Body>
					</EmptyState.Root>
				</div>
			) : mode === "board" ? (
				<BoardPanel
					counts={counts}
					display={display}
					now={now}
					tasks={searched}
					write={write}
					onAdd={openNew}
					onMove={moveTask}
					onOpen={openTask}
				/>
			) : mode === "list" ? (
				<ListPanel
					collapsed={collapsed}
					counts={counts}
					display={display}
					filter={filter}
					now={now}
					tasks={searched}
					write={write}
					onAdd={openNew}
					onCollapse={toggleCollapsed}
					onFilter={setFilter}
					onOpen={openTask}
				/>
			) : (
				<PlanPanel display={display} now={now} tasks={searched} onOpen={openTask} />
			)}

			{sheet.isOpen(SHEET) && editing !== null ? (
				<SheetFrame
					onClose={closeTaskSheet}
					title={
						editing.kind === "new" ? t("newTaskTitle") : editingTask === undefined ? "" : `#${editingTask.number}`
					}
				>
					{editing.kind === "new" ? (
						<NewTaskForm onClose={closeTaskSheet} status={editing.status} write={write} />
					) : editingTask === undefined ? null : (
						<TaskForm
							key={editingTask.number}
							defaultTemplate={defaultTemplate}
							templates={templates}
							onClose={closeTaskSheet}
							task={editingTask}
							write={write}
						/>
					)}
				</SheetFrame>
			) : null}
			{sheet.isOpen(SETTINGS) && write !== undefined ? (
				<SheetFrame onClose={closeSettingsSheet} title={t("dispatchSettings")}>
					<DispatchSettingsSheet
						defaultTemplate={defaultTemplate}
						templates={templates}
						write={write}
						onClose={closeSettingsSheet}
					/>
				</SheetFrame>
			) : null}
		</div>
	);
}

/** How the board tells the time: ticking every second while a task runs, else every half minute. */
function useNow(running: boolean): number {
	const [now, setNow] = useState(() => Date.now());
	useEffect(() => {
		setNow(Date.now());
		const timer = setInterval(() => setNow(Date.now()), running ? 1000 : 30_000);
		return () => clearInterval(timer);
	}, [running]);
	return now;
}

/** The type a card's drag carries its task's number as: the board's own, so no other drag is taken for one. */
const TASK_DRAG_TYPE = "application/x-workbench-task";

/** What starting a card's drag puts on it: its task's number, and that the drag moves it. A drag needs data to start
 * at all (Firefox starts none without), and the number is all the board reads. */
function putTaskDrag(data: DataTransfer, task: BoardTask): void {
	data.setData(TASK_DRAG_TYPE, String(task.number));
	data.effectAllowed = "move";
}

/** The board's columns: one per visible status, each with its tasks, its count and a + for a writer. A writer
 * drags a card onto another column to move its task there; no order inside a column is kept, so that is all a drop
 * does, and a drop on the card's own column is no move at all. */
function BoardPanel({
	tasks,
	counts,
	now,
	display,
	write,
	onOpen,
	onAdd,
	onMove,
}: {
	readonly tasks: readonly BoardTask[];
	readonly counts: Readonly<Record<TaskStatus, number>>;
	readonly now: number;
	readonly display: Display;
	readonly write: TaskWrite | undefined;
	readonly onOpen: (task: BoardTask) => void;
	readonly onAdd: (status: TaskStatus) => void;
	readonly onMove: (task: BoardTask, status: TaskStatus) => void;
}) {
	const { t } = useMessages(messages);
	// The task the drag under way carries, and the column it is over (the drop target), both none between drags.
	const [dragging, setDragging] = useState<number | null>(null);
	const [drop, setDrop] = useState<TaskStatus | null>(null);
	// How many parts of each column the drag is in: every part of a column it enters counts one (a card inside it
	// too), so the column is the drop target while the pointer is anywhere in it and stops being one at nothing.
	const inside = useRef<Record<TaskStatus, number>>({ todo: 0, in_progress: 0, in_review: 0, stuck: 0, pending: 0 });
	const endDrag = () => {
		setDragging(null);
		setDrop(null);
		for (const status of TASK_STATUSES) inside.current[status] = 0;
	};
	const visible = TASK_STATUSES.filter((status) => display.columns[status]);
	const dragOf = (task: BoardTask): CardDrag | undefined =>
		write === undefined
			? undefined
			: {
					dragging: dragging === task.number,
					onStart: (event) => {
						setDragging(task.number);
						putTaskDrag(event.dataTransfer, task);
					},
					onEnd: endDrag,
				};
	return (
		<div className={styles.board} data-task-board="">
			{visible.map((status) => {
				const label = t(STATUS_LABEL[status]);
				const columnTasks = tasksIn(tasks, status);
				return (
					<section
						aria-label={label}
						className={styles.column}
						data-task-column={status}
						data-task-drop={drop === status ? "" : undefined}
						key={status}
						onDragEnter={() => {
							if (dragging === null) return;
							inside.current[status] += 1;
							setDrop(status);
						}}
						onDragLeave={() => {
							if (dragging === null) return;
							inside.current[status] = Math.max(0, inside.current[status] - 1);
							if (inside.current[status] === 0) setDrop((current) => (current === status ? null : current));
						}}
						onDragOver={(event) => {
							// Only the board's own card drags: anything else dragged over a column is left to the browser.
							if (dragging === null) return;
							event.preventDefault();
							event.dataTransfer.dropEffect = "move";
							setDrop(status);
						}}
						onDrop={(event) => {
							if (dragging === null) return;
							const task = tasks.find((one) => one.number === dragging);
							event.preventDefault();
							endDrag();
							if (task !== undefined) onMove(task, status);
						}}
					>
						<header className={styles.columnHead}>
							<StatusIcon status={status} />
							<span className={styles.columnLabel}>{label}</span>
							<span className={styles.count} data-task-count={status}>
								{counts[status]}
							</span>
							<span className={styles.spacer} />
							{write !== undefined ? (
								<IconButton
									aria-label={t("addInStatus", label)}
									data-task-column-add={status}
									density="compact"
									hierarchy="tertiary"
									onClick={() => onAdd(status)}
								>
									<AddIcon />
								</IconButton>
							) : null}
						</header>
						{columnTasks.length > 0 ? (
							<div className={styles.cards}>
								{columnTasks.map((task) => (
									<TaskCard
										drag={dragOf(task)}
										fields={display.fields}
										key={task.number}
										now={now}
										task={task}
										onOpen={onOpen}
									/>
								))}
							</div>
						) : null}
					</section>
				);
			})}
		</div>
	);
}

/** The list: its filter chips, then a collapsible group per status that has a task. */
function ListPanel({
	tasks,
	counts,
	now,
	display,
	filter,
	collapsed,
	write,
	onOpen,
	onAdd,
	onFilter,
	onCollapse,
}: {
	readonly tasks: readonly BoardTask[];
	readonly counts: Readonly<Record<TaskStatus, number>>;
	readonly now: number;
	readonly display: Display;
	readonly filter: Filter;
	readonly collapsed: readonly TaskStatus[];
	readonly write: TaskWrite | undefined;
	readonly onOpen: (task: BoardTask) => void;
	readonly onAdd: (status: TaskStatus) => void;
	readonly onFilter: (filter: Filter) => void;
	readonly onCollapse: (status: TaskStatus) => void;
}) {
	const { t } = useMessages(messages);
	const visible = TASK_STATUSES.filter((status) => display.columns[status]);
	const matching = tasks.filter((task) => filter === "all" || task.status === filter);
	const groups = visible
		.filter((status) => filter === "all" || filter === status)
		.map((status) => ({ status, tasks: tasksIn(matching, status) }))
		.filter((group) => group.tasks.length > 0);
	return (
		<div className={styles.list} data-task-list="">
			<div className={styles.filters}>
				<Chip.Root
					aria-pressed={filter === "all"}
					data-task-filter="all"
					render={<button onClick={() => onFilter("all")} type="button" />}
					variant={filter === "all" ? "soft" : "outline"}
				>
					<Chip.Label>{t("all")}</Chip.Label>
					<span className={styles.chipCount} data-task-filter-count="all">
						{tasks.length}
					</span>
				</Chip.Root>
				{visible.map((status) => (
					<Chip.Root
						aria-pressed={filter === status}
						data-task-filter={status}
						key={status}
						render={<button onClick={() => onFilter(status)} type="button" />}
						variant={filter === status ? "soft" : "outline"}
					>
						<Chip.Label>{t(STATUS_LABEL[status])}</Chip.Label>
						<span className={styles.chipCount} data-task-filter-count={status}>
							{counts[status]}
						</span>
					</Chip.Root>
				))}
			</div>
			{groups.length === 0 ? (
				<div className={styles.emptyWrap}>
					<EmptyState.Root data-task-no-matches="">
						<EmptyState.Body>
							<EmptyState.Copy>
								<EmptyState.Title level={2}>{t("noMatchesTitle")}</EmptyState.Title>
								<EmptyState.Description>{t("noMatches")}</EmptyState.Description>
							</EmptyState.Copy>
						</EmptyState.Body>
					</EmptyState.Root>
				</div>
			) : (
				<div className={styles.groups}>
					{groups.map(({ status, tasks: group }) => {
						const label = t(STATUS_LABEL[status]);
						const open = !collapsed.includes(status);
						return (
							<section aria-label={label} className={styles.group} data-task-group={status} key={status}>
								<header className={styles.groupHead}>
									<IconButton
										aria-expanded={open}
										aria-label={open ? t("collapseGroup", label) : t("expandGroup", label)}
										data-task-group-toggle={status}
										density="compact"
										hierarchy="tertiary"
										onClick={() => onCollapse(status)}
									>
										{open ? <ExpandMoreIcon /> : <ChevronRightIcon />}
									</IconButton>
									<StatusIcon status={status} />
									<span className={styles.groupLabel}>{label}</span>
									<span className={styles.count} data-task-group-count={status}>
										{group.length}
									</span>
									<span className={styles.spacer} />
									{write !== undefined ? (
										<IconButton
											aria-label={t("addInStatus", label)}
											data-task-group-add={status}
											density="compact"
											hierarchy="tertiary"
											onClick={() => onAdd(status)}
										>
											<AddIcon />
										</IconButton>
									) : null}
								</header>
								{open ? (
									<div className={styles.rows}>
										{group.map((task) => (
											<TaskRow
												fields={display.fields}
												key={task.number}
												now={now}
												task={task}
												onOpen={onOpen}
											/>
										))}
									</div>
								) : null}
							</section>
						);
					})}
				</div>
			)}
		</div>
	);
}

/** The plan: every visible status as a stage, with what sits in it, in the board's order. */
function PlanPanel({
	tasks,
	now,
	display,
	onOpen,
}: {
	readonly tasks: readonly BoardTask[];
	readonly now: number;
	readonly display: Display;
	readonly onOpen: (task: BoardTask) => void;
}) {
	const { t } = useMessages(messages);
	const visible = TASK_STATUSES.filter((status) => display.columns[status]);
	return (
		<div className={styles.plan} data-task-plan="">
			{visible.map((status) => {
				const label = t(STATUS_LABEL[status]);
				const group = tasksIn(tasks, status);
				return (
					<section aria-label={label} className={styles.planSection} data-task-plan-section={status} key={status}>
						<header className={styles.planHead}>
							<StatusIcon status={status} />
							<span className={styles.groupLabel}>{label}</span>
							<span className={styles.count}>{group.length}</span>
						</header>
						{group.length > 0 ? (
							<ul className={styles.planList}>
								{group.map((task) => (
									<li key={task.number}>
										<button
											className={styles.planRow}
											data-task-plan-item={task.number}
											onClick={() => onOpen(task)}
											type="button"
										>
											<span className={styles.number}>#{task.number}</span>
											<span className={styles.rowTitle}>{task.title}</span>
											<StatusBadge now={now} task={task} />
											<span className={styles.time}>
												<AgeText at={task.updatedAt} now={now} />
											</span>
										</button>
									</li>
								))}
							</ul>
						) : null}
					</section>
				);
			})}
		</div>
	);
}

/** Display: the switches of the board's columns and the fields a card or row shows, in a popover on desktop and a sheet on phone. */
function DisplayMenu({ display, onChange }: { readonly display: Display; readonly onChange: (next: Display) => void }) {
	const { t } = useMessages(messages);
	const trigger = (
		<Button data-task-display="" density="compact" hierarchy="secondary" iconStart={<ViewColumn2Icon />}>
			{t("display")}
		</Button>
	);
	return (
		<PickerShell align="end" data={{ "data-task-display-popup": "" }} title={t("display")} trigger={trigger}>
			{() => (
				<div className={styles.displayPanel}>
					<RowHeading>{t("displayColumns")}</RowHeading>
					<RowList>
						{TASK_STATUSES.map((status) => (
							<SwitchRow
								checked={display.columns[status]}
								data={{ "data-task-display-column": status }}
								key={status}
								label={t(STATUS_LABEL[status])}
								onChange={(on) => onChange({ ...display, columns: { ...display.columns, [status]: on } })}
							/>
						))}
					</RowList>
					<RowHeading>{t("displayFields")}</RowHeading>
					<RowList>
						{(["agent", "tokens", "updated"] as const).map((field) => (
							<SwitchRow
								checked={display.fields[field]}
								data={{ "data-task-display-field": field }}
								key={field}
								label={t(FIELD_LABEL[field])}
								onChange={(on) => onChange({ ...display, fields: { ...display.fields, [field]: on } })}
							/>
						))}
					</RowList>
				</div>
			)}
		</PickerShell>
	);
}
