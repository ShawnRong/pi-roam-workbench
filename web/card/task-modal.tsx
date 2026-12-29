// Unified Eta-style Create / Edit Task modal:
// - Title, Typora-like live Markdown description (MarkdownEditor), Executor template, Status/Initial start,
//   Parent ("Part of") searchable picker, optional semantic Branch, multi-select Waits for with per-edge
//   Review/Done (`requireDone`) toggles, and Labels.

import { Button, IconButton, Modal } from "@earendil-works/elanor-react";
import { CloseIcon, CloseSmallIcon, ErrorLine, useAction } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useMemo, useState } from "react";
import { type Card, type CardChange, type CardId, STAGES } from "../../contract.ts";
import { BRANCH_MAX, DESCRIPTION_MAX, isValidBranchName, TITLE_MAX } from "../../domain.ts";
import { MarkdownEditor } from "../../markdown-editor.tsx";
import { graphOf, isAbandoned } from "../../shared/cards.ts";
import styles from "../board.module.css";
import type { BoardHeld } from "../board-hold.ts";
import { useT } from "../card-state.ts";
import { byIdOf, mayMove } from "./actions.tsx";
import { StageGlyph } from "./stage-glyph.tsx";
import editStyles from "./task-edit.module.css";
import { TaskSearchPicker } from "./task-pickers.tsx";

export type TaskFormModalProps =
	| {
			readonly mode: "create";
			readonly open: boolean;
			readonly held: BoardHeld;
			readonly initialTitle?: string;
			readonly initialParentId?: CardId | null;
			readonly initialBlockedBy?: readonly CardId[];
			readonly initialTemplate?: string;
			readonly initialBegin?: "backlog" | "when-unblocked";
			readonly onClose: () => void;
			readonly onCreated?: (cardId: CardId) => void;
	  }
	| {
			readonly mode: "edit";
			readonly open: boolean;
			readonly held: BoardHeld;
			readonly card: Card;
			readonly initialDescription: string;
			readonly onClose: () => void;
	  };

export function TaskFormModal(props: TaskFormModalProps) {
	if (!props.open) return null;
	return <TaskFormModalInner {...props} />;
}

function TaskFormModalInner(props: TaskFormModalProps) {
	const t = useT();
	const { held, onClose } = props;
	const action = useAction(held);
	const byId = byIdOf(held);
	const graph = graphOf(byId);
	const templates = held.data.info.config.templates;
	const defaultTpl = templates.find((tpl) => tpl.id === held.data.info.config.defaultTemplate);
	const statuses = useMemo(
		() => STAGES.flatMap((stage) => held.data.info.statuses.filter((status) => status.stage === stage)),
		[held.data.info.statuses],
	);

	const editingCard = props.mode === "edit" ? props.card : undefined;
	const isParent = editingCard !== undefined && graph.hasChildren(editingCard.id);
	const descendants = useMemo(
		() =>
			editingCard === undefined ? new Set<CardId>() : new Set(graph.descendantsOf(editingCard.id).map((c) => c.id)),
		[graph, editingCard],
	);

	const [title, setTitle] = useState(() => (props.mode === "edit" ? props.card.title : (props.initialTitle ?? "")));
	const initialDescription = props.mode === "edit" ? props.initialDescription : "";
	const [description, setDescription] = useState(() => initialDescription);
	const [template, setTemplate] = useState(() =>
		props.mode === "edit" ? props.card.template : (props.initialTemplate ?? ""),
	);
	const [parentId, setParentId] = useState<CardId | null>(() =>
		props.mode === "edit" ? props.card.parentId : (props.initialParentId ?? null),
	);
	const [blockedBy, setBlockedBy] = useState<CardId[]>(() =>
		props.mode === "edit" ? [...props.card.blockedBy] : [...(props.initialBlockedBy ?? [])],
	);
	const [requireDone, setRequireDone] = useState<CardId[]>(() =>
		props.mode === "edit" ? [...props.card.requireDone] : [],
	);
	const [labelsText, setLabelsText] = useState(() => (props.mode === "edit" ? props.card.labels.join(", ") : ""));
	const [branch, setBranch] = useState(() => (props.mode === "edit" ? props.card.branch : ""));
	const [mine, setMine] = useState(false);
	const [begin, setBegin] = useState<"backlog" | "when-unblocked">(() =>
		props.mode === "create" ? (props.initialBegin ?? "backlog") : "backlog",
	);
	const [statusId, setStatusId] = useState(() => (props.mode === "edit" ? props.card.status : ""));
	const [validationError, setValidationError] = useState<string>();

	// Keep description in sync if detail finished loading right as the edit modal opened.
	useEffect(() => {
		if (props.mode === "edit" && description === "" && initialDescription !== "") {
			setDescription(initialDescription);
		}
	}, [props.mode, initialDescription, description]);

	const parentCandidates = useMemo(
		() =>
			held.data.cards.filter(
				(card) => !card.archived && !isAbandoned(card) && card.id !== editingCard?.id && !descendants.has(card.id),
			),
		[held.data.cards, editingCard, descendants],
	);

	const blockerCandidates = useMemo(
		() =>
			held.data.cards.filter(
				(card) =>
					!card.archived &&
					!isAbandoned(card) &&
					card.stage !== "done" &&
					card.id !== editingCard?.id &&
					card.id !== parentId &&
					!descendants.has(card.id),
			),
		[held.data.cards, editingCard, parentId, descendants],
	);

	const reachableStatuses = useMemo(
		() =>
			editingCard === undefined
				? []
				: statuses.filter((status) => status.id === editingCard.status || mayMove(editingCard, status, held)),
		[editingCard, statuses, held],
	);

	const canEditBranch =
		props.mode === "create"
			? !mine
			: editingCard !== undefined &&
				editingCard.worktree === "" &&
				editingCard.stage === "backlog" &&
				editingCard.worker === "agent" &&
				!isParent;

	const canEditFacts = editingCard === undefined || editingCard.stage !== "done";
	const selectedParent = parentId === null ? undefined : byId.get(parentId);
	const blockedSet = useMemo(() => new Set(blockedBy), [blockedBy]);
	const strictSet = useMemo(() => new Set(requireDone), [requireDone]);
	const branchValid = isValidBranchName(branch);

	const toggleBlocker = (id: CardId) => {
		if (blockedSet.has(id)) {
			setBlockedBy((prev) => prev.filter((item) => item !== id));
			setRequireDone((prev) => prev.filter((item) => item !== id));
		} else {
			setBlockedBy((prev) => [...prev, id]);
		}
	};

	const toggleStrict = (id: CardId) => {
		setRequireDone((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]));
	};

	const submit = () => {
		const write = held.can.write;
		const trimmedTitle = title.trim();
		if (write === undefined || trimmedTitle === "" || action.pending) return;
		if (canEditBranch && !branchValid) {
			setValidationError(t("errorInvalidBranch"));
			return;
		}
		setValidationError(undefined);
		const labels = labelsText
			.split(",")
			.flatMap((part) => (part.trim() === "" ? [] : [part.trim().slice(0, 40)]))
			.slice(0, 20);

		if (props.mode === "create") {
			const cleanBranch = branch.trim();
			void action
				.run((ctx) =>
					write.create(
						{
							cards: [
								{
									title: trimmedTitle.slice(0, TITLE_MAX),
									description,
									labels,
									...(parentId === null ? {} : { parent: parentId }),
									...(blockedBy.length === 0 ? {} : { blockedBy }),
									...(requireDone.length === 0 ? {} : { requireDone }),
									...(!mine && template !== "" ? { template } : {}),
									...(!mine && cleanBranch !== "" ? { branch: cleanBranch } : {}),
									begin: mine
										? "backlog"
										: begin === "when-unblocked" && blockedBy.length === 0
											? "now"
											: begin,
									mine,
								},
							],
						},
						ctx,
					),
				)
				.then((result) => {
					if (result.kind !== "done") return;
					onClose();
					const made = result.value[0];
					if (made !== undefined) props.onCreated?.(made);
				});
			return;
		}

		// Edit mode
		const card = props.card;
		const patch: CardChange = {
			...(trimmedTitle !== card.title ? { title: trimmedTitle.slice(0, TITLE_MAX) } : {}),
			...(description !== props.initialDescription ? { description } : {}),
			...(canEditFacts
				? {
						labels,
						parentId,
						blockedBy,
						requireDone,
						...(card.worker === "agent" && !isParent ? { template } : {}),
						...(canEditBranch && branch.trim() !== card.branch ? { branch: branch.trim() } : {}),
					}
				: {}),
		};
		const statusChanged = !isParent && statusId !== "" && statusId !== card.status;
		void action
			.run(async (ctx) => {
				if (Object.keys(patch).length > 0) {
					await write.change({ card: card.id, change: patch }, ctx);
				}
				if (statusChanged) {
					await write.move({ card: card.id, status: statusId, before: "" }, ctx);
				}
			})
			.then((result) => {
				if (result.kind === "done") onClose();
			});
	};

	const modalTitle = props.mode === "create" ? t("newTask") : t("editTask");
	const modalSubtitle =
		props.mode === "edit"
			? `#${props.card.number}${selectedParent === undefined ? "" : ` · #${selectedParent.number} ${selectedParent.title}`}`
			: selectedParent === undefined
				? undefined
				: `${t("parentField")}: #${selectedParent.number} ${selectedParent.title}`;

	return (
		<Modal.Root open onOpenChange={(next) => (!next ? onClose() : undefined)}>
			<Modal.Portal>
				<Modal.Backdrop className={editStyles.modalBackdrop} />
				<Modal.Viewport className={editStyles.modalViewport}>
					<Modal.Popup
						className={editStyles.modalPopup}
						data-task-form-modal={props.mode}
						onKeyDown={(event) => {
							if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
								event.preventDefault();
								submit();
							}
						}}
					>
						<header className={editStyles.modalHead}>
							<div className={editStyles.modalHeadTitles}>
								<Modal.Title className={editStyles.modalTitle}>{modalTitle}</Modal.Title>
								{modalSubtitle === undefined ? null : (
									<Modal.Description className={editStyles.modalSubtitle}>{modalSubtitle}</Modal.Description>
								)}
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
							<div className={editStyles.formField}>
								<label className={editStyles.formLabel} htmlFor="task-modal-title">
									{t("title")}
								</label>
								<input
									// biome-ignore lint/a11y/noAutofocus: focuses the title input when the task modal opens.
									autoFocus
									className={`${editStyles.formInput} ${editStyles.formTitleInput}`}
									data-task-modal-title=""
									id="task-modal-title"
									maxLength={TITLE_MAX}
									onChange={(event) => setTitle(event.target.value)}
									onKeyDown={(event) => {
										if (event.key === "Enter" && !event.shiftKey) {
											event.preventDefault();
											submit();
										}
									}}
									placeholder={t("taskTitlePlaceholder")}
									value={title}
								/>
							</div>

							<div className={editStyles.modalEditor}>
								<MarkdownEditor
									boxProps={{ "data-task-modal-description": "" }}
									disabled={action.pending}
									editable
									inputProps={{ "data-task-modal-description-input": "" }}
									label={t("description")}
									maxLength={DESCRIPTION_MAX}
									onChange={setDescription}
									onSubmit={submit}
									placeholder={t("taskDescriptionPlaceholder")}
									value={description}
								/>
							</div>

							{canEditFacts ? (
								<div className={editStyles.formGrid}>
									{props.mode === "create" ? (
										<div className={editStyles.formField}>
											<label className={editStyles.formLabel} htmlFor="task-modal-begin">
												{t("initialStartField")}
											</label>
											<select
												className={editStyles.formSelect}
												data-task-modal-begin=""
												disabled={mine}
												id="task-modal-begin"
												onChange={(event) => setBegin(event.target.value as "backlog" | "when-unblocked")}
												value={mine ? "backlog" : begin}
											>
												<option value="backlog">{t("beginBacklog")}</option>
												<option value="when-unblocked">{t("beginNow")}</option>
											</select>
										</div>
									) : (
										<div className={editStyles.formField}>
											<label className={editStyles.formLabel} htmlFor="task-modal-status">
												{t("statusField")}
											</label>
											<select
												className={editStyles.formSelect}
												data-task-modal-status=""
												disabled={isParent || reachableStatuses.length <= 1}
												id="task-modal-status"
												onChange={(event) => setStatusId(event.target.value)}
												value={statusId}
											>
												{reachableStatuses.map((status) => (
													<option key={status.id} value={status.id}>
														{status.name}
													</option>
												))}
											</select>
										</div>
									)}

									{templates.length > 0 &&
									!mine &&
									(editingCard === undefined || editingCard.worker === "agent") ? (
										<div className={editStyles.formField}>
											<label className={editStyles.formLabel} htmlFor="task-modal-template">
												{t("executorField")}
											</label>
											<select
												className={editStyles.formSelect}
												data-task-modal-template=""
												disabled={isParent}
												id="task-modal-template"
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
										</div>
									) : null}

									<div className={editStyles.formField}>
										<span className={editStyles.formLabel}>{t("parentField")}</span>
										<TaskSearchPicker
											allowClear
											byId={byId}
											candidates={parentCandidates}
											clearLabel={t("parentNone")}
											fullWidth
											label={t("parentField")}
											onClear={() => setParentId(null)}
											onPick={(id) => {
												setParentId(id);
												setBlockedBy((prev) => prev.filter((dep) => dep !== id));
												setRequireDone((prev) => prev.filter((dep) => dep !== id));
											}}
											selectedIds={parentId === null ? undefined : new Set([parentId])}
											triggerDataAttr={{ "data-task-modal-parent": "" }}
											triggerLabel={
												selectedParent === undefined
													? t("parentNone")
													: `#${selectedParent.number} ${selectedParent.title}`
											}
										/>
									</div>

									{canEditBranch ? (
										<div className={editStyles.formField}>
											<label className={editStyles.formLabel} htmlFor="task-modal-branch">
												{t("branch")}
											</label>
											<input
												className={editStyles.formInput}
												data-task-modal-branch=""
												id="task-modal-branch"
												maxLength={BRANCH_MAX}
												onChange={(event) => {
													setBranch(event.target.value);
													setValidationError(undefined);
												}}
												placeholder={t("branchPlaceholder")}
												value={branch}
											/>
										</div>
									) : null}
								</div>
							) : null}

							{canEditFacts ? (
								<div className={editStyles.formField}>
									<span className={editStyles.formLabel}>{t("waitsFor")}</span>
									<div className={editStyles.chipRow}>
										{blockedBy.map((depId) => {
											const dep = byId.get(depId);
											if (dep === undefined) return null;
											const strict = strictSet.has(depId);
											return (
												<span className={styles.label} key={depId}>
													<StageGlyph byId={byId} card={dep} size={12} />
													<span>
														#{dep.number} {dep.title}
													</span>
													<button
														className={styles.depMode}
														data-require-done={strict ? "" : undefined}
														onClick={() => toggleStrict(depId)}
														title={t("depToggleTip")}
														type="button"
													>
														{strict ? t("stage_done") : t("stage_review")}
													</button>
													<button
														aria-label={t("removeBlocker", dep.title)}
														onClick={() => toggleBlocker(depId)}
														type="button"
													>
														<CloseSmallIcon />
													</button>
												</span>
											);
										})}
										<TaskSearchPicker
											byId={byId}
											candidates={blockerCandidates}
											label={t("addDependency")}
											multiple
											onPick={toggleBlocker}
											selectedIds={blockedSet}
											triggerDataAttr={{ "data-task-modal-add-dep": "" }}
											triggerLabel={`+ ${t("addDependency")}`}
										/>
									</div>
								</div>
							) : null}

							{canEditFacts ? (
								<div className={editStyles.formField}>
									<label className={editStyles.formLabel} htmlFor="task-modal-labels">
										{t("labels")}
									</label>
									<input
										className={editStyles.formInput}
										data-task-modal-labels=""
										id="task-modal-labels"
										onChange={(event) => setLabelsText(event.target.value)}
										placeholder={t("labelsHint")}
										value={labelsText}
									/>
								</div>
							) : null}

							{props.mode === "create" ? (
								<label className={styles.check}>
									<input checked={mine} onChange={(event) => setMine(event.target.checked)} type="checkbox" />
									{t("mineToo")}
								</label>
							) : null}
						</Modal.Body>
						<Modal.Actions className={editStyles.modalFooter}>
							<div className={editStyles.modalFooterGrow}>
								<ErrorLine text={validationError ?? action.error} />
							</div>
							<Button density="compact" hierarchy="tertiary" onClick={onClose}>
								{t("cancel")}
							</Button>
							<Button
								data-task-modal-submit=""
								density="compact"
								disabled={title.trim() === "" || action.pending || (canEditBranch && !branchValid)}
								hierarchy="primary"
								onClick={submit}
								pending={action.pending}
							>
								{props.mode === "create" ? t("createTask") : t("saveChanges")}
							</Button>
						</Modal.Actions>
					</Modal.Popup>
				</Modal.Viewport>
			</Modal.Portal>
		</Modal.Root>
	);
}
