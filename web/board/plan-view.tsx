// Eta-style Plan (DAG) view: parent-task plan frames and standalone dependency chains laid out in topological
// Step columns with cubic Bezier curves, critical-path emphasis, drag-or-click right-edge dependency wiring
// (including PlanConnectModal for toggling/removing edges), and inline "+ Subtask" / "+ Add a step at the end"
// creation (plus full TaskFormModal escalation).

import { Button, IconButton, Modal } from "@earendil-works/elanor-react";
import { CloseIcon, ErrorLine, useAction } from "@earendil-works/pi-roam/v1/web";
import { type PointerEvent as ReactPointerEvent, useMemo, useRef, useState } from "react";
import type { Card, CardId, DispatchTemplate } from "../../contract.ts";
import { formatElapsed } from "../../domain.ts";
import { graphOf, isAbandoned, isDone } from "../../shared/cards.ts";
import {
	computePlanGeometry,
	groupPlanCards,
	lastPlanStepIds,
	type PlanGraph,
	type PlanLayoutSpec,
	type PlanNodePlacement,
} from "../../shared/task-graph.ts";
import boardStyles from "../board.module.css";
import type { BoardHeld } from "../board-hold.ts";
import { byIdOf, type Run } from "../card/actions.tsx";
import { ColumnStageGlyph, StageGlyph } from "../card/stage-glyph.tsx";
import editStyles from "../card/task-edit.module.css";
import { TaskFormModal } from "../card/task-modal.tsx";
import { useT } from "../card-state.ts";
import styles from "./plan.module.css";

export { ColumnStageGlyph, StageGlyph };

const PLAN_LAYOUT: PlanLayoutSpec = {
	left: 14,
	cardsTop: 38,
	cardWidth: 264,
	cardHeight: 58,
	columnGap: 36,
	rowGap: 10,
	tileHeight: 34,
};

const COMPACT_PLAN_LAYOUT: PlanLayoutSpec = {
	left: 10,
	cardsTop: 34,
	cardWidth: 224,
	cardHeight: 54,
	columnGap: 28,
	rowGap: 8,
	tileHeight: 32,
};

const DRAG_THRESHOLD_PX = 6;

/** Lock icon for tasks waiting on prerequisites. */
function LockGlyph({ size = 11 }: { readonly size?: number }) {
	return (
		<svg aria-hidden fill="none" height={size} viewBox="0 0 14 14" width={size}>
			<title>Waiting</title>
			<rect height="6" rx="1.2" stroke="currentColor" strokeWidth="1.3" width="8.5" x="2.75" y="6.25" />
			<path d="M4.75 6.25V4.5a2.25 2.25 0 0 1 4.5 0v1.75" stroke="currentColor" strokeWidth="1.3" />
		</svg>
	);
}

export function PlanView({
	held,
	cards,
	open,
	onOpen,
	run,
}: {
	readonly held: BoardHeld;
	readonly cards: readonly Card[];
	readonly open: CardId | undefined;
	readonly onOpen: (card: CardId) => void;
	readonly run: Run;
}) {
	const t = useT();
	const action = useAction(held);
	const byId = byIdOf(held);
	const grouped = useMemo(() => groupPlanCards(cards), [cards]);
	const templates = held.data.info.config.templates;
	const defaultTemplate = held.data.info.config.defaultTemplate;
	const write = held.can.write;

	const connect = (fromId: CardId, toId: CardId) => {
		if (write === undefined || fromId === toId) return;
		const target = byId.get(toId);
		if (target === undefined || target.blockedBy.includes(fromId)) return;
		void action.overlap((ctx) =>
			write.change({ card: toId, change: { blockedBy: [...target.blockedBy, fromId] } }, ctx),
		);
	};

	const toggleEdge = (fromId: CardId, toId: CardId) => {
		if (write === undefined || fromId === toId) return;
		const target = byId.get(toId);
		if (target === undefined) return;
		const exists = target.blockedBy.includes(fromId);
		const nextBlockedBy = exists ? target.blockedBy.filter((id) => id !== fromId) : [...target.blockedBy, fromId];
		void action.overlap((ctx) => write.change({ card: toId, change: { blockedBy: nextBlockedBy } }, ctx));
	};

	const toggleRequireDone = (fromId: CardId, toId: CardId) => {
		if (write === undefined || fromId === toId) return;
		const target = byId.get(toId);
		if (target === undefined || !target.blockedBy.includes(fromId)) return;
		const nextRequireDone = target.requireDone.includes(fromId)
			? target.requireDone.filter((id) => id !== fromId)
			: [...target.requireDone, fromId];
		void action.overlap((ctx) =>
			write.change({ card: toId, change: { blockedBy: target.blockedBy, requireDone: nextRequireDone } }, ctx),
		);
	};

	const hasAnyPlan =
		grouped.activeParents.length > 0 ||
		grouped.activeChains.length > 0 ||
		grouped.completedParents.length > 0 ||
		grouped.completedChains.length > 0;

	return (
		<div className={styles.planPage} data-plan-view="">
			<ErrorLine text={action.error} />
			{!hasAnyPlan && grouped.unlinked.length === 0 ? (
				<div className={styles.planEmpty}>
					<h3>{t("planEmpty")}</h3>
					<p>{t("planEmptyHint")}</p>
				</div>
			) : null}
			{!hasAnyPlan && grouped.unlinked.length > 0 ? (
				<div className={styles.planEmpty}>
					<h3>{t("planEmpty")}</h3>
					<p>{t("planEmptyHint")}</p>
				</div>
			) : null}
			{grouped.activeParents.map((group) => (
				<PlanFrame
					byId={byId}
					candidates={group.subtasks}
					defaultTemplate={defaultTemplate}
					graph={group.graph}
					held={held}
					key={group.parent.id}
					meta={[
						`#${group.parent.number}`,
						t("tasksCount", group.subtasks.length),
						t("stepsToGo", group.remainingSteps),
					].join(" · ")}
					onConnect={connect}
					onOpen={onOpen}
					onToggleEdge={toggleEdge}
					onToggleRequireDone={toggleRequireDone}
					open={open}
					parent={group.parent}
					run={run}
					templates={templates}
					title={group.parent.title}
				/>
			))}
			{grouped.activeChains.map((chain) => (
				<PlanFrame
					byId={byId}
					candidates={chain.cards}
					defaultTemplate={defaultTemplate}
					graph={chain.graph}
					held={held}
					key={chain.key}
					meta={[
						`#${chain.terminal.number}`,
						t("tasksCount", chain.cards.length),
						t("stepsToGo", chain.remainingSteps),
					].join(" · ")}
					onConnect={connect}
					onOpen={onOpen}
					onToggleEdge={toggleEdge}
					onToggleRequireDone={toggleRequireDone}
					open={open}
					run={run}
					templates={templates}
					terminal={chain.terminal}
					title={chain.terminal.title}
				/>
			))}
			{grouped.completedParents.length + grouped.completedChains.length > 0 ? (
				<details className={styles.planSection}>
					<summary>{t("planCompleted", grouped.completedParents.length + grouped.completedChains.length)}</summary>
					{grouped.completedParents.map((group) => (
						<PlanFrame
							byId={byId}
							candidates={group.subtasks}
							defaultTemplate={defaultTemplate}
							graph={group.graph}
							held={held}
							key={group.parent.id}
							meta={`#${group.parent.number} · ${t("tasksCount", group.subtasks.length)}`}
							onConnect={connect}
							onOpen={onOpen}
							onToggleEdge={toggleEdge}
							onToggleRequireDone={toggleRequireDone}
							open={open}
							parent={group.parent}
							run={run}
							templates={templates}
							title={group.parent.title}
						/>
					))}
					{grouped.completedChains.map((chain) => (
						<PlanFrame
							byId={byId}
							candidates={chain.cards}
							defaultTemplate={defaultTemplate}
							graph={chain.graph}
							held={held}
							key={chain.key}
							meta={`#${chain.terminal.number} · ${t("tasksCount", chain.cards.length)}`}
							onConnect={connect}
							onOpen={onOpen}
							onToggleEdge={toggleEdge}
							onToggleRequireDone={toggleRequireDone}
							open={open}
							run={run}
							templates={templates}
							terminal={chain.terminal}
							title={chain.terminal.title}
						/>
					))}
				</details>
			) : null}
			{grouped.unlinked.length > 0 ? (
				<details className={styles.planSection} open={!hasAnyPlan}>
					<summary>{t("planStandalone", grouped.unlinked.length)}</summary>
					<div className={styles.listGroup}>
						<div className={styles.listRows}>
							{grouped.unlinked.map((card) => {
								const tpl = templates.find((item) => item.id === card.template);
								return (
									<button
										className={styles.listRow}
										data-open={open === card.id ? "" : undefined}
										key={card.id}
										onClick={() => onOpen(card.id)}
										type="button"
									>
										<StageGlyph byId={byId} card={card} />
										<span className={styles.planNodeNum}>#{card.number}</span>
										<span className={styles.listRowTitle}>{card.title}</span>
										{tpl === undefined ? null : <span className={styles.planRoleBadge}>{tpl.name}</span>}
									</button>
								);
							})}
						</div>
					</div>
				</details>
			) : null}
		</div>
	);
}

/**
 * Reusable interactive DAG canvas (shared by PlanView frames and a parent card's embedded Plan tab in CardPanel):
 * supports drag-to-connect AND click-to-toggle dependencies via PlanConnectModal.
 */
export function PlanGraphCanvas({
	byId,
	candidates,
	graph,
	templates,
	open,
	editable,
	compact = false,
	onOpen,
	onConnect,
	onToggleEdge,
	onToggleRequireDone,
	onAddStep,
}: {
	readonly byId: ReadonlyMap<CardId, Card>;
	readonly candidates: readonly Card[];
	readonly graph: PlanGraph;
	readonly templates: readonly DispatchTemplate[];
	readonly open: CardId | undefined;
	readonly editable: boolean;
	readonly compact?: boolean;
	readonly onOpen: (card: CardId) => void;
	readonly onConnect: (from: CardId, to: CardId) => void;
	readonly onToggleEdge: (from: CardId, to: CardId) => void;
	readonly onToggleRequireDone: (from: CardId, to: CardId) => void;
	readonly onAddStep?: () => void;
}) {
	const t = useT();
	const canvasRef = useRef<HTMLDivElement>(null);
	const suppressClick = useRef(false);
	const [connectSourceId, setConnectSourceId] = useState<CardId>();
	const [drag, setDrag] = useState<{
		readonly fromId: CardId;
		readonly sx: number;
		readonly sy: number;
		readonly tx: number;
		readonly ty: number;
		readonly overId: CardId | undefined;
	}>();

	const layout = compact ? COMPACT_PLAN_LAYOUT : PLAN_LAYOUT;
	const geometry = useMemo(
		() => computePlanGeometry(graph, layout, { includeAddStepTile: editable && onAddStep !== undefined }),
		[graph, layout, editable, onAddStep],
	);

	const stepLabel = (column: readonly Card[], index: number): string => {
		const done = column.filter((card) => isDone(card)).length;
		if (done === column.length && column.length > 0) return t("stepDoneCount", done, column.length);
		if (column.length > 1) return t("stepSideBySide");
		if (index > 0) return t("stepAfter", index);
		return "";
	};

	const startDrag = (node: PlanNodePlacement, event: ReactPointerEvent<HTMLButtonElement>) => {
		if (!editable) return;
		event.stopPropagation();
		const canvas = canvasRef.current;
		if (canvas === null) return;
		const rect = canvas.getBoundingClientRect();
		const startX = event.clientX;
		const startY = event.clientY;
		const sx = node.x + node.width;
		const sy = node.y + node.height / 2;
		let dragged = false;

		const updateAt = (clientX: number, clientY: number) => {
			const tx = clientX - rect.left;
			const ty = clientY - rect.top;
			const hit = geometry.nodes.find(
				(other) =>
					other.card.id !== node.card.id &&
					tx >= other.x &&
					tx <= other.x + other.width &&
					ty >= other.y &&
					ty <= other.y + other.height,
			);
			setDrag({ fromId: node.card.id, sx, sy, tx, ty, overId: hit?.card.id });
			return hit?.card.id;
		};

		const onMove = (moveEvent: PointerEvent) => {
			if (!dragged) {
				if (Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - startY) < DRAG_THRESHOLD_PX) return;
				dragged = true;
				suppressClick.current = true;
			}
			updateAt(moveEvent.clientX, moveEvent.clientY);
		};
		const onUp = (upEvent: PointerEvent) => {
			window.removeEventListener("pointermove", onMove);
			window.removeEventListener("pointerup", onUp);
			if (!dragged) return;
			const targetId = updateAt(upEvent.clientX, upEvent.clientY);
			setDrag(undefined);
			if (targetId !== undefined) onConnect(node.card.id, targetId);
			setTimeout(() => {
				suppressClick.current = false;
			}, 0);
		};
		window.addEventListener("pointermove", onMove);
		window.addEventListener("pointerup", onUp);
	};

	const connectSource = connectSourceId === undefined ? undefined : byId.get(connectSourceId);

	return (
		<>
			<div className={styles.planScroll}>
				<div
					className={styles.planCanvas}
					ref={canvasRef}
					style={{ width: geometry.width, height: geometry.height + 14 }}
				>
					<svg aria-hidden className={styles.planEdges} height={geometry.height + 14} width={geometry.width}>
						<title>Dependencies</title>
						{geometry.edges.map((edge) => (
							<path
								className={edge.critical ? styles.edgeCritical : styles.edgeNormal}
								d={edge.d}
								key={`${edge.fromId}->${edge.toId}`}
								strokeDasharray={edge.requireDone ? "4 3" : undefined}
							/>
						))}
						{drag === undefined ? null : (
							<path
								className={styles.edgeDraft}
								d={`M ${drag.sx} ${drag.sy} C ${(drag.sx + drag.tx) / 2} ${drag.sy}, ${(drag.sx + drag.tx) / 2} ${drag.ty}, ${drag.tx} ${drag.ty}`}
							/>
						)}
					</svg>
					{graph.columns.map((column, colIdx) => (
						<div
							className={styles.stepHead}
							key={column[0]?.id ?? `empty-${colIdx}`}
							style={{
								left: geometry.columnXs[colIdx] ?? layout.left,
								top: 12,
								width: layout.cardWidth,
							}}
						>
							<span className={styles.stepName}>{t("stepHeading", colIdx + 1)}</span>
							<span className={styles.stepHint}>{stepLabel(column, colIdx)}</span>
						</div>
					))}
					{geometry.nodes.map((node) => {
						const liveCard = byId.get(node.card.id) ?? node.card;
						const hint = planCardHint(liveCard, byId, t);
						const tpl = templates.find((item) => item.id === liveCard.template);
						return (
							// biome-ignore lint/a11y/useSemanticElements: node holds its own connect handle inside.
							<div
								className={styles.planNode}
								data-critical={node.critical ? "" : undefined}
								data-drop-target={drag?.overId === liveCard.id ? "" : undefined}
								data-open={open === liveCard.id ? "" : undefined}
								data-plan-node={liveCard.id}
								key={liveCard.id}
								onClick={() => onOpen(liveCard.id)}
								onKeyDown={(event) => {
									if (event.target !== event.currentTarget) return;
									if (event.key === "Enter" || event.key === " ") {
										event.preventDefault();
										onOpen(liveCard.id);
									}
								}}
								role="button"
								style={{ left: node.x, top: node.y, width: node.width, height: node.height }}
								tabIndex={0}
							>
								<div className={styles.planNodeTop}>
									<StageGlyph byId={byId} card={liveCard} />
									<span className={styles.planNodeTitle}>{liveCard.title}</span>
									{tpl === undefined ? null : (
										<span className={styles.planRoleBadge} title={tpl.summary || tpl.name}>
											{tpl.name}
										</span>
									)}
								</div>
								<div className={styles.planNodeBottom}>
									<span className={styles.planNodeNum}>#{liveCard.number} ·</span>
									{hint.locked ? <LockGlyph /> : null}
									<span className={styles.planNodeHint} data-tone={hint.tone}>
										{hint.text}
									</span>
								</div>
								{!editable ? null : (
									<button
										aria-label={t("planConnectSubtitle", liveCard.number, liveCard.title)}
										className={styles.connectHandle}
										data-plan-handle={liveCard.id}
										onClick={(event) => {
											event.stopPropagation();
											if (suppressClick.current) return;
											setConnectSourceId(liveCard.id);
										}}
										onPointerDown={(event) => startDrag(node, event)}
										title={t("planConnectHint")}
										type="button"
									/>
								)}
							</div>
						);
					})}
					{geometry.addStepTile === undefined || onAddStep === undefined ? null : (
						<button
							className={styles.addStepTile}
							data-plan-add-step=""
							onClick={onAddStep}
							style={{
								left: geometry.addStepTile.x,
								top: geometry.addStepTile.y,
								width: geometry.addStepTile.width,
								height: geometry.addStepTile.height,
							}}
							type="button"
						>
							<span>+</span>
							<span>{t("addStepAtEnd")}</span>
						</button>
					)}
				</div>
			</div>
			{connectSource === undefined ? null : (
				<PlanConnectModal
					byId={byId}
					candidates={candidates}
					onClose={() => setConnectSourceId(undefined)}
					onToggleEdge={(toId) => onToggleEdge(connectSource.id, toId)}
					onToggleRequireDone={(toId) => onToggleRequireDone(connectSource.id, toId)}
					source={connectSource}
				/>
			)}
		</>
	);
}

/** Click-to-connect / disconnect dependency modal opened from any Plan node's right-edge handle. */
function PlanConnectModal({
	source,
	candidates,
	byId,
	onToggleEdge,
	onToggleRequireDone,
	onClose,
}: {
	readonly source: Card;
	readonly candidates: readonly Card[];
	readonly byId: ReadonlyMap<CardId, Card>;
	readonly onToggleEdge: (targetId: CardId) => void;
	readonly onToggleRequireDone: (targetId: CardId) => void;
	readonly onClose: () => void;
}) {
	const t = useT();
	const eligible = candidates
		.filter((card) => card.id !== source.id && !card.archived && !isAbandoned(card))
		.map((card) => byId.get(card.id) ?? card)
		.sort((a, b) => a.number - b.number);

	return (
		<Modal.Root open onOpenChange={(next) => (!next ? onClose() : undefined)}>
			<Modal.Portal>
				<Modal.Backdrop className={editStyles.modalBackdrop} />
				<Modal.Viewport className={editStyles.modalViewport}>
					<Modal.Popup
						className={`${editStyles.modalPopup} ${editStyles.modalPopupCompact}`}
						data-plan-connect-modal=""
					>
						<header className={editStyles.modalHead}>
							<div className={editStyles.modalHeadTitles}>
								<Modal.Title className={editStyles.modalTitle}>{t("planConnectTitle")}</Modal.Title>
								<Modal.Description className={editStyles.modalSubtitle}>
									{t("planConnectSubtitle", source.number, source.title)}
								</Modal.Description>
							</div>
							<IconButton
								aria-label={t("close")}
								density="compact"
								hierarchy="tertiary"
								onClick={onClose}
								type="button"
							>
								<CloseIcon />
							</IconButton>
						</header>
						<Modal.Body className={editStyles.modalBody}>
							{eligible.length === 0 ? (
								<p className={editStyles.pickerEmpty}>{t("planConnectEmpty")}</p>
							) : (
								<div className={editStyles.connectList}>
									{eligible.map((candidate) => {
										const linked = candidate.blockedBy.includes(source.id);
										const strict = candidate.requireDone.includes(source.id);
										return (
											<div
												className={editStyles.connectRow}
												data-linked={linked ? "" : undefined}
												data-plan-connect-candidate={candidate.id}
												key={candidate.id}
											>
												<button
													aria-pressed={linked}
													className={editStyles.connectToggle}
													data-plan-connect-toggle={candidate.id}
													onClick={() => onToggleEdge(candidate.id)}
													type="button"
												>
													<StageGlyph byId={byId} card={candidate} size={13} />
													<span className={editStyles.pickerOptionNum}>#{candidate.number}</span>
													<span className={editStyles.connectTitle}>{candidate.title}</span>
												</button>
												{linked ? (
													<>
														<button
															className={boardStyles.depMode}
															data-plan-connect-strict={candidate.id}
															data-require-done={strict ? "" : undefined}
															onClick={() => onToggleRequireDone(candidate.id)}
															title={t("depToggleTip")}
															type="button"
														>
															{strict ? t("stage_done") : t("stage_review")}
														</button>
														<span className={editStyles.statusCheck}>✓</span>
													</>
												) : null}
											</div>
										);
									})}
								</div>
							)}
						</Modal.Body>
						<Modal.Actions className={editStyles.modalFooter}>
							<Button hierarchy="secondary" onClick={onClose}>
								{t("close")}
							</Button>
						</Modal.Actions>
					</Modal.Popup>
				</Modal.Viewport>
			</Modal.Portal>
		</Modal.Root>
	);
}

function PlanFrame({
	held,
	byId,
	candidates,
	parent,
	terminal,
	title,
	meta,
	graph,
	templates,
	defaultTemplate,
	open,
	onOpen,
	onConnect,
	onToggleEdge,
	onToggleRequireDone,
	run,
}: {
	readonly held: BoardHeld;
	readonly byId: ReadonlyMap<CardId, Card>;
	readonly candidates: readonly Card[];
	readonly parent?: Card;
	readonly terminal?: Card;
	readonly title: string;
	readonly meta: string;
	readonly graph: PlanGraph;
	readonly templates: readonly DispatchTemplate[];
	readonly defaultTemplate: string;
	readonly open: CardId | undefined;
	readonly onOpen: (card: CardId) => void;
	readonly onConnect: (from: CardId, to: CardId) => void;
	readonly onToggleEdge: (from: CardId, to: CardId) => void;
	readonly onToggleRequireDone: (from: CardId, to: CardId) => void;
	readonly run: Run;
}) {
	const t = useT();
	const write = held.can.write;
	const [addingMode, setAddingMode] = useState<"none" | "subtask" | "step">("none");
	const [fullFormOpen, setFullFormOpen] = useState(false);
	const [draftTitle, setDraftTitle] = useState("");
	const [draftTpl, setDraftTpl] = useState("");
	const [draftStart, setDraftStart] = useState(true);

	const headerCard = parent ?? terminal;
	const defaultTplObj = templates.find((tpl) => tpl.id === defaultTemplate);

	const submitAdd = () => {
		const trimmed = draftTitle.trim();
		if (write === undefined || trimmed === "") return;
		const blockedBy = addingMode === "step" ? lastPlanStepIds(graph) : [];
		run((ctx) =>
			write.create(
				{
					cards: [
						{
							title: trimmed.slice(0, 200),
							...(parent === undefined ? {} : { parent: parent.id }),
							...(blockedBy.length === 0 ? {} : { blockedBy }),
							...(draftTpl === "" ? {} : { template: draftTpl }),
							begin: draftStart ? "when-unblocked" : "backlog",
						},
					],
				},
				ctx,
			),
		);
		setDraftTitle("");
		setAddingMode("none");
	};

	return (
		<section className={styles.planFrame} data-plan-frame={parent?.id ?? terminal?.id ?? ""}>
			<header className={styles.planFrameHead}>
				{headerCard === undefined ? (
					<span className={styles.planFrameTitle}>{title}</span>
				) : (
					<button className={styles.planFrameTitle} onClick={() => onOpen(headerCard.id)} type="button">
						<StageGlyph byId={byId} card={headerCard} />
						<span>{title}</span>
					</button>
				)}
				<span className={styles.planFrameMeta}>{meta}</span>
				{write === undefined || parent === undefined ? null : (
					<button
						className={styles.planFrameAction}
						data-plan-add-subtask={parent.id}
						onClick={() => setAddingMode(addingMode === "subtask" ? "none" : "subtask")}
						type="button"
					>
						+ {t("addSubtask")}
					</button>
				)}
			</header>
			<PlanGraphCanvas
				byId={byId}
				candidates={candidates}
				editable={write !== undefined}
				graph={graph}
				onAddStep={write === undefined ? undefined : () => setAddingMode(addingMode === "step" ? "none" : "step")}
				onConnect={onConnect}
				onOpen={onOpen}
				onToggleEdge={onToggleEdge}
				onToggleRequireDone={onToggleRequireDone}
				open={open}
				templates={templates}
			/>
			{addingMode === "none" ? null : (
				<div className={styles.quickAdd} data-plan-quick-add="">
					<input
						aria-label={addingMode === "step" ? t("newStepTitle") : t("addSubtask")}
						className={styles.quickAddInput}
						onChange={(event) => setDraftTitle(event.target.value)}
						onKeyDown={(event) => {
							if (event.key === "Enter") {
								event.preventDefault();
								submitAdd();
							}
							if (event.key === "Escape") setAddingMode("none");
						}}
						placeholder={addingMode === "step" ? `${t("addStepAtEnd")}…` : `+ ${t("addSubtask")}…`}
						value={draftTitle}
					/>
					{templates.length > 0 ? (
						<select
							aria-label={t("executorField")}
							className={styles.filterSelect}
							onChange={(event) => setDraftTpl(event.target.value)}
							value={draftTpl}
						>
							<option value="">{t("executorDefault", defaultTplObj?.name ?? "")}</option>
							{templates.map((tpl) => (
								<option key={tpl.id} value={tpl.id}>
									{tpl.name}
								</option>
							))}
						</select>
					) : null}
					<label className={styles.legendItem}>
						<input
							checked={draftStart}
							onChange={(event) => setDraftStart(event.target.checked)}
							type="checkbox"
						/>
						<span>{t("willStart")}</span>
					</label>
					<Button disabled={draftTitle.trim() === ""} hierarchy="primary" onClick={submitAdd}>
						{t("addCard")}
					</Button>
					<Button
						hierarchy="secondary"
						onClick={() => {
							setFullFormOpen(true);
						}}
					>
						{t("fullForm")}
					</Button>
					<Button hierarchy="tertiary" onClick={() => setAddingMode("none")}>
						{t("cancel")}
					</Button>
				</div>
			)}
			{fullFormOpen ? (
				<TaskFormModal
					held={held}
					initialBegin={draftStart ? "when-unblocked" : "backlog"}
					initialBlockedBy={addingMode === "step" ? lastPlanStepIds(graph) : []}
					initialParentId={parent?.id ?? null}
					initialTemplate={draftTpl}
					initialTitle={draftTitle}
					mode="create"
					onClose={() => {
						setFullFormOpen(false);
						setAddingMode("none");
						setDraftTitle("");
					}}
					onCreated={onOpen}
					open
				/>
			) : null}
			<footer className={styles.planLegend}>
				<span className={styles.legendItem}>
					<LegendDot kind="done" /> {t("planLegendDone")}
				</span>
				<span className={styles.legendItem}>
					<LegendDot kind="review" /> {t("planLegendReview")}
				</span>
				<span className={styles.legendItem}>
					<LegendDot kind="working" /> {t("planLegendWorking")}
				</span>
				<span className={styles.legendItem}>
					<LockGlyph /> {t("planLegendWaiting")}
				</span>
				<span className={styles.legendItem}>
					<span className={styles.legendLine} /> {t("planLegendCritical")}
				</span>
				{write === undefined ? null : <span className={styles.legendItem}>{t("planConnectHint")}</span>}
			</footer>
		</section>
	);
}

function LegendDot({ kind }: { readonly kind: "done" | "review" | "working" }) {
	return (
		<span aria-hidden className={styles.glyph} data-kind={kind}>
			<svg fill="none" height="12" viewBox="0 0 16 16" width="12">
				<title>{kind}</title>
				{kind === "done" ? (
					<circle cx="8" cy="8" fill="currentColor" r="6" />
				) : kind === "review" ? (
					<>
						<circle cx="8" cy="8" r="5.5" stroke="currentColor" strokeWidth="1.6" />
						<circle cx="8" cy="8" fill="currentColor" r="2.2" />
					</>
				) : (
					<>
						<circle cx="8" cy="8" r="5.5" stroke="currentColor" strokeWidth="1.6" />
						<path d="M8 2.5a5.5 5.5 0 0 1 0 11v-11Z" fill="currentColor" />
					</>
				)}
			</svg>
		</span>
	);
}

function planCardHint(
	card: Card,
	byId: ReadonlyMap<CardId, Card>,
	t: ReturnType<typeof useT>,
): { readonly text: string; readonly tone: "default" | "review" | "working" | "danger"; readonly locked: boolean } {
	const graph = graphOf(byId);
	if (card.problem !== null) {
		return { text: card.problem.text.split("\n")[0] ?? t("markFailed"), tone: "danger", locked: false };
	}
	if (card.asking) {
		const msg = card.dispatch?.message.trim() ?? "";
		return { text: msg === "" ? t("markAsking") : msg, tone: "review", locked: false };
	}
	if (isDone(card)) {
		const d = new Date(card.changedAt);
		const day = `${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
		return { text: `${t("stage_done")} · ${day}`, tone: "default", locked: false };
	}
	if (card.stage === "review") {
		const letsGo = graph.activeDependentsOf(card.id).length;
		return { text: t("planReviewLetsGo", letsGo), tone: "review", locked: false };
	}
	if (card.stage === "working" || card.run === "busy") {
		const since = card.dispatch?.dispatchedAt || card.changedAt;
		const elapsed = formatElapsed(Math.max(0, Date.now() - since));
		return { text: `■ ${t("markRunning")} ${elapsed}`, tone: "working", locked: false };
	}
	const gate = graph.gate(card.id);
	if (gate.state === "broken") {
		const first = gate.broken[0];
		return {
			text: first === undefined ? t("markBlocked") : t("planBroken", first.title),
			tone: "danger",
			locked: true,
		};
	}
	if (gate.state === "waiting") {
		const first = gate.waitingOn[0];
		return {
			text: first === undefined ? t("markBlocked") : t("planWaitsFor", first.title),
			tone: "default",
			locked: true,
		};
	}
	if (card.autoStart) return { text: t("markQueued"), tone: "default", locked: false };
	if (isAbandoned(card)) return { text: t("abandoned"), tone: "default", locked: false };
	return { text: t("stage_backlog"), tone: "default", locked: false };
}
