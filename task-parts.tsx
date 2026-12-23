// The board's small drawn parts: the status icon and badge, the agent mark, a card and a list row. Each reads its
// task and the current time; a press opens the task's sheet, and a card a writer drags carries its task to a column.

import { SmartToyIcon, useMessages } from "@earendil-works/pi-roam/v1/web";
import type { DragEvent } from "react";
import {
	ageOf,
	type BoardDispatch,
	type BoardTask,
	formatElapsed,
	formatTokens,
	isRunning,
	type TaskStatus,
} from "./domain.ts";
import { BLOCKED_LABEL, STATUS_LABEL } from "./labels.ts";
import { messages } from "./messages.ts";
import styles from "./task.module.css";

/** What a card or a row shows of its task besides its title, status and time. */
export type ShownFields = {
	readonly agent: boolean;
	readonly tokens: boolean;
	readonly updated: boolean;
};

/** The board's default shown fields: everything a card can show. */
export const ALL_FIELDS: ShownFields = { agent: true, tokens: true, updated: true };

/** A Rex (T-Rex) silhouette icon for the dispatch template settings button. */
export function RexIcon() {
	return (
		<svg aria-hidden="true" fill="currentColor" height="16" viewBox="0 0 24 24" width="16">
			<path
				d="M14.5 3C13.1 3 12 4.1 12 5.5V8.6L9.4 11.2C8.4 12.2 7.2 12.7 5.8 12.7H3.5L2 11.2V13.8C2 15.6 3.5 17 5.3 17H7.5V20.5C7.5 21.1 7.9 21.5 8.5 21.5H10C10.6 21.5 11 21.1 11 20.5V17.5H12.5V20.5C12.5 21.1 12.9 21.5 13.5 21.5H15C15.6 21.5 16 21.1 16 20.5V16.2C16 14.9 15.4 13.8 14.5 13V11.5H16.2C16.8 11.5 17.2 11.1 17.2 10.5C17.2 9.9 16.8 9.5 16.2 9.5H14.5V8.5H19.5C20.3 8.5 21 7.8 21 7V6.5H18V5.5H21V4.5C21 3.7 20.3 3 19.5 3H14.5ZM15.5 4.8C16 4.8 16.3 5.1 16.3 5.6C16.3 6.1 16 6.4 15.5 6.4C15 6.4 14.7 6.1 14.7 5.6C14.7 5.1 15 4.8 15.5 4.8Z"
				fillRule="evenodd"
			/>
		</svg>
	);
}

/** A status's mark: a dotted ring before work, a running ring in progress, a pause ring when pending, a clock in review, a check when done. */
export function StatusIcon({ status }: { readonly status: TaskStatus }) {
	return (
		<span className={styles.statusIcon} data-task-status-icon={status}>
			<svg aria-hidden="true" fill="none" height="14" viewBox="0 0 16 16" width="14">
				{status === "todo" ? (
					<circle
						cx="8"
						cy="8"
						r="5.8"
						stroke="currentColor"
						strokeDasharray="2 2.6"
						strokeLinecap="round"
						strokeWidth="1.6"
					/>
				) : status === "in_progress" ? (
					<>
						<circle cx="8" cy="8" opacity="0.25" r="5.8" stroke="currentColor" strokeWidth="1.8" />
						<path d="M8 2.2A5.8 5.8 0 0 1 13.8 8" stroke="currentColor" strokeLinecap="round" strokeWidth="1.8" />
					</>
				) : status === "pending" ? (
					<>
						<circle cx="8" cy="8" r="5.8" stroke="currentColor" strokeWidth="1.8" />
						<path d="M6.4 5.6v4.8M9.6 5.6v4.8" stroke="currentColor" strokeLinecap="round" strokeWidth="1.7" />
					</>
				) : status === "in_review" ? (
					<>
						<circle cx="8" cy="8" fill="currentColor" r="6" />
						<path
							d="M8 4.6V8l2.2 1.4"
							stroke="var(--semantic-color-background-canvas)"
							strokeLinecap="round"
							strokeWidth="1.5"
						/>
					</>
				) : (
					<>
						<circle cx="8" cy="8" fill="currentColor" r="6" />
						<path
							d="M5.4 8.2 7.2 10l3.5-3.8"
							stroke="var(--semantic-color-background-canvas)"
							strokeLinecap="round"
							strokeLinejoin="round"
							strokeWidth="1.6"
						/>
					</>
				)}
			</svg>
		</span>
	);
}

/** A task's status pill: "Running 16s" while it runs, "Failed" or the blocked reason when pending, else its status's word. */
export function StatusBadge({ task, now }: { readonly task: BoardTask; readonly now: number }) {
	const { t } = useMessages(messages);
	const failed = task.status === "pending" && task.dispatch?.phase === "error";
	const text = isRunning(task)
		? t("runningFor", formatElapsed(now - task.startedAt))
		: failed
			? t("dispatchPhaseError")
			: task.status === "pending" && task.dispatch?.blockedKind !== undefined
				? t(BLOCKED_LABEL[task.dispatch.blockedKind])
				: t(STATUS_LABEL[task.status]);
	return (
		<span className={styles.badge} data-task-badge={failed ? "error" : task.status}>
			{text}
		</span>
	);
}

/**
 * What a dispatched task's agent last said: the permission or question it waits for while blocked, or why it failed.
 * Nothing while it works (the badge says how long) or once it is done.
 */
export function DispatchNote({ dispatch }: { readonly dispatch: BoardDispatch | undefined }) {
	const { t } = useMessages(messages);
	if (dispatch === undefined) return null;
	const said =
		dispatch.phase === "blocked"
			? dispatch.message !== ""
				? dispatch.message
				: dispatch.blockedKind === undefined
					? ""
					: t(BLOCKED_LABEL[dispatch.blockedKind])
			: dispatch.phase === "error"
				? dispatch.message
				: "";
	if (said === "") return null;
	return (
		<span className={styles.dispatchNote} data-task-dispatch-said={dispatch.phase}>
			{said}
		</span>
	);
}

/** Who works on a task: a small agent mark, and its name where the place is wide (a list row). */
export function AgentMark({ agent, named = false }: { readonly agent: string; readonly named?: boolean }) {
	if (agent === "") return null;
	return (
		<span className={styles.agent} data-task-agent={agent}>
			<span aria-hidden="true" className={styles.agentIcon}>
				<SmartToyIcon />
			</span>
			{named ? <span className={styles.agentName}>{agent}</span> : null}
		</span>
	);
}

/** How long ago a task changed, in words. */
export function AgeText({ at, now }: { readonly at: number; readonly now: number }) {
	const { t } = useMessages(messages);
	const age = ageOf(at, now);
	if (age.unit === "now") return <>{t("justNow")}</>;
	if (age.unit === "minute") return <>{t("minutesAgo", age.n)}</>;
	if (age.unit === "hour") return <>{t("hoursAgo", age.n)}</>;
	return <>{t("daysAgo", age.n)}</>;
}

/** What dragging a card takes: the drag's start and end, and whether this card is the one being dragged. */
export interface CardDrag {
	readonly dragging: boolean;
	readonly onStart: (event: DragEvent<HTMLButtonElement>) => void;
	readonly onEnd: () => void;
}

/** A task's card on the board: its number and agent above, its title, dynamic badge/note when active, and non-zero tokens + age below. */
export function TaskCard({
	task,
	now,
	fields,
	onOpen,
	drag,
}: {
	readonly task: BoardTask;
	readonly now: number;
	readonly fields: ShownFields;
	readonly onOpen: (task: BoardTask) => void;
	readonly drag: CardDrag | undefined;
}) {
	// On the board, the column already names the status; only show a pill when it carries live/blocked/failed info.
	const showBadge =
		isRunning(task) ||
		(task.status === "pending" && (task.dispatch?.blockedKind !== undefined || task.dispatch?.phase === "error"));
	const showTokens = fields.tokens && task.tokens > 0;
	const showFoot = showTokens || fields.updated;
	return (
		<button
			className={styles.card}
			data-task-card={task.number}
			data-task-card-status={task.status}
			data-task-dragging={drag?.dragging === true ? "" : undefined}
			draggable={drag === undefined ? undefined : true}
			onClick={() => onOpen(task)}
			onDragEnd={drag?.onEnd}
			onDragStart={drag?.onStart}
			type="button"
		>
			<span className={styles.cardTop}>
				<span className={styles.number}>#{task.number}</span>
				{fields.agent ? <AgentMark agent={task.agent} /> : null}
			</span>
			<span className={styles.cardTitle}>{task.title}</span>
			<DispatchNote dispatch={task.dispatch} />
			{showBadge ? (
				<span className={styles.cardMarks}>
					<StatusBadge now={now} task={task} />
				</span>
			) : null}
			{showFoot ? (
				<span className={styles.cardFoot}>
					{showTokens ? (
						<span className={styles.tokens} data-task-tokens={task.tokens}>
							{formatTokens(task.tokens)}
						</span>
					) : (
						<span />
					)}
					{fields.updated ? (
						<span className={styles.time} data-task-time="">
							<AgeText at={task.updatedAt} now={now} />
						</span>
					) : null}
				</span>
			) : null}
		</button>
	);
}

/** A task's row in the list: its number and status mark before its title, its figures and agent at the end. */
export function TaskRow({
	task,
	now,
	fields,
	onOpen,
}: {
	readonly task: BoardTask;
	readonly now: number;
	readonly fields: ShownFields;
	readonly onOpen: (task: BoardTask) => void;
}) {
	return (
		<button
			className={styles.row}
			data-task-row={task.number}
			data-task-row-status={task.status}
			onClick={() => onOpen(task)}
			type="button"
		>
			<span className={styles.number}>#{task.number}</span>
			<StatusIcon status={task.status} />
			<span className={styles.rowTitle}>{task.title}</span>
			<span className={styles.rowEnd}>
				<StatusBadge now={now} task={task} />
				{fields.tokens && task.tokens > 0 ? (
					<span className={styles.tokens} data-task-tokens={task.tokens}>
						{formatTokens(task.tokens)}
					</span>
				) : null}
				{fields.agent ? <AgentMark agent={task.agent} named /> : null}
				{fields.updated ? (
					<span className={styles.time} data-task-time="">
						<AgeText at={task.updatedAt} now={now} />
					</span>
				) : null}
			</span>
		</button>
	);
}
