// Shared Eta-style interactive pickers for tasks:
// - StatusPicker: inline column/stage switcher right in the card header (mirrors Eta's NextTaskStatusPicker)
// - TaskSearchPicker: searchable task selector popover for dependencies, parent ("Part of"), and broken-wait replacement.

import { Popover } from "@earendil-works/elanor-react";
import { Menu } from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, useMemo, useState } from "react";
import { ABANDONED, type Card, type CardId, STAGES, type Status } from "../../contract.ts";
import { graphOf, isAbandoned } from "../../shared/cards.ts";
import type { BoardHeld } from "../board-hold.ts";
import { useT } from "../card-state.ts";
import { mayMove, type Run } from "./actions.tsx";
import { ColumnStageGlyph, StageGlyph } from "./stage-glyph.tsx";
import editStyles from "./task-edit.module.css";

/** Compact inline status selector popover for the card detail header. */
export function StatusPicker({
	held,
	card,
	byId,
	run,
}: {
	readonly held: BoardHeld;
	readonly card: Card;
	readonly byId: ReadonlyMap<CardId, Card>;
	readonly run: Run;
}) {
	const t = useT();
	const write = held.can.write;
	const isParent = graphOf(byId).hasChildren(card.id);
	const statuses = useMemo(
		() => STAGES.flatMap((stage) => held.data.info.statuses.filter((status) => status.stage === stage)),
		[held.data.info.statuses],
	);
	const current = statuses.find((status) => status.id === card.status);
	const reachable = useMemo(
		() => statuses.filter((status) => status.id === card.status || mayMove(card, status, held)),
		[statuses, card, held],
	);
	const regular = reachable.filter((status) => status.id !== ABANDONED);
	const abandonedStatus = reachable.find((status) => status.id === ABANDONED);
	const editable = write !== undefined && !card.archived && !isParent && reachable.length > 1;
	const label = current?.name ?? (isAbandoned(card) ? t("abandoned") : t(`stage_${card.stage}`));

	if (!editable) {
		return (
			<button
				aria-label={t("statusField")}
				className={editStyles.statusTrigger}
				data-status-picker=""
				disabled
				title={isParent ? t("parentStatusDerived") : label}
				type="button"
			>
				<StageGlyph byId={byId} card={card} />
				<span>{label}</span>
			</button>
		);
	}

	const selectStatus = (target: Status) => {
		if (target.id === card.status) return;
		run((ctx) => write.move({ card: card.id, status: target.id, before: "" }, ctx));
	};

	const renderOption = (status: Status) => {
		const active = status.id === card.status;
		const glyphStage = status.id === ABANDONED ? "abandoned" : status.stage;
		return (
			<Menu.Item data-status-option={status.id} key={status.id} onClick={() => selectStatus(status)}>
				<span className={editStyles.statusMenuItem}>
					<span className={editStyles.statusMenuLabel}>
						<ColumnStageGlyph stage={glyphStage} />
						<span>{status.name}</span>
					</span>
					{active ? <span className={editStyles.statusCheck}>✓</span> : null}
				</span>
			</Menu.Item>
		);
	};

	return (
		<Menu.Root>
			<Menu.Trigger
				render={
					<button
						aria-label={t("changeStatus")}
						className={editStyles.statusTrigger}
						data-status-picker=""
						type="button"
					>
						<StageGlyph byId={byId} card={card} />
						<span>{label}</span>
						<ChevronDown />
					</button>
				}
			/>
			<Menu.Portal>
				<Menu.Positioner align="start" sideOffset={4}>
					<Menu.Popup data-status-picker-popup="">
						{regular.map(renderOption)}
						{abandonedStatus === undefined ? null : (
							<>
								{regular.length > 0 ? <div className={editStyles.statusDivider} /> : null}
								{renderOption(abandonedStatus)}
							</>
						)}
					</Menu.Popup>
				</Menu.Positioner>
			</Menu.Portal>
		</Menu.Root>
	);
}

/** Searchable popover for picking a single task (or toggling multiple tasks) by `#number` or title. */
export function TaskSearchPicker({
	label,
	triggerLabel,
	triggerDataAttr,
	fullWidth = false,
	candidates,
	byId,
	selectedIds,
	multiple = false,
	allowClear = false,
	clearLabel,
	onPick,
	onClear,
	children,
}: {
	readonly label: string;
	readonly triggerLabel?: string;
	readonly triggerDataAttr?: Record<string, string | undefined>;
	readonly fullWidth?: boolean;
	readonly candidates: readonly Card[];
	readonly byId: ReadonlyMap<CardId, Card>;
	readonly selectedIds?: ReadonlySet<CardId>;
	readonly multiple?: boolean;
	readonly allowClear?: boolean;
	readonly clearLabel?: string;
	readonly onPick: (cardId: CardId) => void;
	readonly onClear?: () => void;
	readonly children?: ReactNode;
}) {
	const t = useT();
	const [open, setOpen] = useState(false);
	const [query, setQuery] = useState("");
	const filtered = useMemo(() => {
		const q = query.trim().toLowerCase();
		const sorted = [...candidates].sort((a, b) => b.number - a.number);
		if (q === "") return sorted;
		return sorted.filter((card) => `#${card.number}`.includes(q) || card.title.toLowerCase().includes(q));
	}, [candidates, query]);

	return (
		<Popover.Root
			open={open}
			onOpenChange={(next) => {
				setOpen(next);
				if (!next) setQuery("");
			}}
		>
			<Popover.Trigger
				render={
					<button
						aria-label={label}
						className={
							fullWidth
								? `${editStyles.pickerTrigger} ${editStyles.pickerTriggerFull}`
								: editStyles.pickerTrigger
						}
						type="button"
						{...triggerDataAttr}
					>
						{children ?? <span className={editStyles.pickerTriggerText}>{triggerLabel ?? label}</span>}
						{fullWidth ? <ChevronDown /> : null}
					</button>
				}
			/>
			<Popover.Portal>
				<Popover.Positioner align="start" sideOffset={4}>
					<Popover.Popup className={editStyles.pickerPopup} data-task-picker-popup="">
						<input
							aria-label={t("findTaskPlaceholder")}
							// biome-ignore lint/a11y/noAutofocus: focuses search input when user explicitly opens the picker popover.
							autoFocus
							className={editStyles.pickerSearch}
							data-task-picker-search=""
							onChange={(event) => setQuery(event.target.value)}
							placeholder={t("findTaskPlaceholder")}
							type="search"
							value={query}
						/>
						<div className={editStyles.pickerList} role="listbox">
							{allowClear && onClear !== undefined ? (
								<button
									className={editStyles.pickerOption}
									data-selected={selectedIds === undefined || selectedIds.size === 0 ? "" : undefined}
									data-task-picker-clear=""
									onClick={() => {
										onClear();
										setOpen(false);
									}}
									type="button"
								>
									<span className={editStyles.pickerOptionTitle}>{clearLabel ?? t("parentNone")}</span>
								</button>
							) : null}
							{filtered.length === 0 ? (
								<p className={editStyles.pickerEmpty}>
									{query.trim() === "" ? t("noTasksAvailable") : t("noTasksMatchSearch")}
								</p>
							) : (
								filtered.map((candidate) => {
									const selected = selectedIds?.has(candidate.id) ?? false;
									return (
										<button
											aria-selected={selected}
											className={editStyles.pickerOption}
											data-selected={selected ? "" : undefined}
											data-task-picker-option={candidate.id}
											key={candidate.id}
											onClick={() => {
												onPick(candidate.id);
												if (!multiple) setOpen(false);
											}}
											role="option"
											type="button"
										>
											<StageGlyph byId={byId} card={candidate} size={13} />
											<span className={editStyles.pickerOptionNum}>#{candidate.number}</span>
											<span className={editStyles.pickerOptionTitle}>{candidate.title}</span>
											{selected ? <span className={editStyles.statusCheck}>✓</span> : null}
										</button>
									);
								})
							)}
						</div>
					</Popover.Popup>
				</Popover.Positioner>
			</Popover.Portal>
		</Popover.Root>
	);
}

function ChevronDown() {
	return (
		<svg aria-hidden className={editStyles.statusCaret} fill="none" height="11" viewBox="0 0 12 12" width="11">
			<title>Choose</title>
			<path
				d="M3 4.5 6 7.5 9 4.5"
				stroke="currentColor"
				strokeLinecap="round"
				strokeLinejoin="round"
				strokeWidth="1.4"
			/>
		</svg>
	);
}
