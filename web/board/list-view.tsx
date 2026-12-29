// Eta-style List view: compact rows grouped by Parent plan ("Part of") or Stage, showing status glyph,
// card number, title, assigned Rex executor template pill, subtask/dependency badges, diff link, and age.

import type { ThingId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { useMemo } from "react";
import { ABANDONED, type Card, type CardId, STAGES } from "../../contract.ts";
import { graphOf, isAbandoned } from "../../shared/cards.ts";
import type { BoardHeld } from "../board-hold.ts";
import { byIdOf, isFull, type Run } from "../card/actions.tsx";
import { ChangeLink } from "../card/change-link.tsx";
import { MarkBadge } from "../card/mark.tsx";
import { ago, shownOf, useT } from "../card-state.ts";
import styles from "./plan.module.css";
import { ColumnStageGlyph, StageGlyph } from "./plan-view.tsx";

export function ListView({
	held,
	workspace,
	board,
	cards,
	groupBy,
	open,
	onOpen,
	run,
}: {
	readonly held: BoardHeld;
	readonly workspace: WorkspaceId;
	readonly board: ThingId;
	readonly cards: readonly Card[];
	readonly groupBy: "parent" | "stage";
	readonly open: CardId | undefined;
	readonly onOpen: (card: CardId) => void;
	readonly run: Run;
}) {
	const t = useT();
	const byId = byIdOf(held);
	const graph = graphOf(byId);
	const templates = held.data.info.config.templates;
	const visible = useMemo(() => cards.filter((card) => !card.archived), [cards]);
	const now = Date.now();

	if (visible.length === 0) {
		return (
			<div className={styles.listPage} data-list-view="">
				<div className={styles.planEmpty}>
					<h3>{t("noMatchingTasks")}</h3>
				</div>
			</div>
		);
	}

	if (groupBy === "stage") {
		const groups: { readonly key: string; readonly label: string; readonly items: readonly Card[] }[] = [
			...STAGES.map((stage) => ({
				key: stage,
				label: t(`stage_${stage}`),
				items: visible
					.filter((card) => card.stage === stage && !isAbandoned(card))
					.sort((a, b) => a.order - b.order || a.number - b.number),
			})),
			{
				key: ABANDONED,
				label: t("abandoned"),
				items: visible.filter((card) => isAbandoned(card)).sort((a, b) => b.number - a.number),
			},
		].filter((group) => group.items.length > 0);

		return (
			<div className={styles.listPage} data-list-view="">
				{groups.map((group) => (
					<section className={styles.listGroup} key={group.key}>
						<header className={styles.listGroupHead}>
							<ColumnStageGlyph stage={group.key as "backlog" | "working" | "review" | "done" | "abandoned"} />
							<span>{group.label}</span>
							<span className={styles.planFrameMeta}>{group.items.length}</span>
						</header>
						<div className={styles.listRows}>
							{group.items.map((card) => (
								<TaskListRow
									board={board}
									byId={byId}
									card={card}
									held={held}
									key={card.id}
									now={now}
									onOpen={onOpen}
									open={open === card.id}
									run={run}
									subtask={false}
									templates={templates}
									workspace={workspace}
								/>
							))}
						</div>
					</section>
				))}
			</div>
		);
	}

	// Group by Parent ("Part of")
	const visibleIds = new Set(visible.map((card) => card.id));
	const childrenByParent = new Map<CardId, Card[]>();
	const parentsWithVisibleChildren = new Set<CardId>();
	for (const card of visible) {
		if (card.parentId !== null && visibleIds.has(card.parentId)) {
			parentsWithVisibleChildren.add(card.parentId);
			const list = childrenByParent.get(card.parentId) ?? [];
			list.push(card);
			childrenByParent.set(card.parentId, list);
		}
	}
	const parentCards = visible
		.filter(
			(card) =>
				parentsWithVisibleChildren.has(card.id) && (card.parentId === null || !visibleIds.has(card.parentId)),
		)
		.sort((a, b) => b.number - a.number);
	const standalone = visible
		.filter(
			(card) =>
				!parentsWithVisibleChildren.has(card.id) && !(card.parentId !== null && visibleIds.has(card.parentId)),
		)
		.sort((a, b) => b.number - a.number);

	return (
		<div className={styles.listPage} data-list-view="">
			{parentCards.map((parent) => {
				const kids = (childrenByParent.get(parent.id) ?? []).sort((a, b) => a.number - b.number);
				const counts = graph.subtaskCounts(parent.id);
				return (
					<section className={styles.listGroup} key={parent.id}>
						<header className={styles.listGroupHead}>
							<button className={styles.planFrameTitle} onClick={() => onOpen(parent.id)} type="button">
								<StageGlyph byId={byId} card={parent} />
								<span>#{parent.number}</span>
								<span>{parent.title}</span>
							</button>
							{counts === null ? null : (
								<span className={styles.planFrameMeta}>{t("subtaskCount", counts.done, counts.total)}</span>
							)}
						</header>
						<div className={styles.listRows}>
							{kids.map((child) => (
								<TaskListRow
									board={board}
									byId={byId}
									card={child}
									held={held}
									key={child.id}
									now={now}
									onOpen={onOpen}
									open={open === child.id}
									run={run}
									subtask
									templates={templates}
									workspace={workspace}
								/>
							))}
						</div>
					</section>
				);
			})}
			{standalone.length === 0 ? null : (
				<section className={styles.listGroup}>
					{parentCards.length === 0 ? null : (
						<header className={styles.listGroupHead}>
							<span>{t("planStandalone", standalone.length)}</span>
						</header>
					)}
					<div className={styles.listRows}>
						{standalone.map((card) => (
							<TaskListRow
								board={board}
								byId={byId}
								card={card}
								held={held}
								key={card.id}
								now={now}
								onOpen={onOpen}
								open={open === card.id}
								run={run}
								subtask={false}
								templates={templates}
								workspace={workspace}
							/>
						))}
					</div>
				</section>
			)}
		</div>
	);
}

function TaskListRow({
	held,
	workspace,
	board,
	card,
	byId,
	templates,
	subtask,
	open,
	now,
	onOpen,
	run,
}: {
	readonly held: BoardHeld;
	readonly workspace: WorkspaceId;
	readonly board: ThingId;
	readonly card: Card;
	readonly byId: ReadonlyMap<CardId, Card>;
	readonly templates: BoardHeld["data"]["info"]["config"]["templates"];
	readonly subtask: boolean;
	readonly open: boolean;
	readonly now: number;
	readonly onOpen: (card: CardId) => void;
	readonly run: Run;
}) {
	const t = useT();
	const shown = shownOf(card, byId, t);
	const graph = graphOf(byId);
	const isParent = graph.hasChildren(card.id);
	const tpl = templates.find((item) => item.id === card.template);
	const write = held.can.write;
	return (
		// biome-ignore lint/a11y/useSemanticElements: row holds nested interactive controls.
		<div
			className={styles.listRow}
			data-list-row={card.id}
			data-mark={shown.mark}
			data-open={open ? "" : undefined}
			data-subtask={subtask ? "" : undefined}
			onClick={(event) => {
				if (event.target instanceof Element && event.target.closest("a, button") !== null) return;
				onOpen(card.id);
			}}
			onKeyDown={(event) => {
				if (event.target !== event.currentTarget || (event.key !== "Enter" && event.key !== " ")) return;
				event.preventDefault();
				onOpen(card.id);
			}}
			role="button"
			tabIndex={0}
		>
			<StageGlyph byId={byId} card={card} />
			<span className={styles.planNodeNum}>#{card.number}</span>
			<span className={styles.listRowTitle}>{card.title}</span>
			<div className={styles.listRowMeta}>
				{shown.label === undefined ? null : <MarkBadge label={shown.label} mark={shown.mark} tone={shown.tone} />}
				{tpl === undefined ? null : <span className={styles.planRoleBadge}>{tpl.name}</span>}
				<ChangeLink board={board} card={card} held={held} short workspace={workspace} />
				{card.stage === "backlog" && !isParent && shown.mark === "none" && write !== undefined ? (
					<button
						className={`${styles.planFrameAction} ${styles.listRowAct}`}
						onClick={(event) => {
							event.stopPropagation();
							run((ctx) => write.start({ card: card.id }, ctx));
						}}
						type="button"
					>
						{t(card.worker === "agent" && isFull(held) ? "queue" : "startShort")}
					</button>
				) : null}
				<span className={styles.listRowAge}>{ago(card.changedAt, now, t)}</span>
			</div>
		</div>
	);
}
