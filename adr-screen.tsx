// The project's Architecture Decision Record (ADR) log: an editorial master-detail reader and writer.
// Wide viewports show a scrollable decision index on the left and a centered reading paper on the right;
// narrow panes (such as a session side tab) transition cleanly between the index and the full-width paper.

import { MarkdownBlock, MarkdownRoot, useMarkdownBlocks } from "@earendil-works/elanor-markdown/react";
import {
	Button,
	Chip,
	Dropdown,
	EmptyState,
	Field,
	IconButton,
	Input,
	Search,
	Stack,
	Tooltip,
} from "@earendil-works/elanor-react";
import type { Context } from "@earendil-works/pi-roam/v1";
import {
	AddIcon,
	ArrowBackIcon,
	ConfirmPopover,
	DeleteIcon,
	EditIcon,
	ErrorLine,
	SheetFrame,
	type ThingViewProps,
	useAction,
	useMessages,
	usePopup,
	useSheet,
} from "@earendil-works/pi-roam/v1/web";
import { useMemo, useState } from "react";
import styles from "./adr.module.css";
import {
	ADR_BODY_MAX,
	ADR_STATUSES,
	ADR_TITLE_MAX,
	type AdrStatus,
	adrExcerpt,
	adrFileOf,
	adrStatusCounts,
	compareAdrsAscending,
	compareAdrsNewestFirst,
	formatAdrNumber,
	matchesAdrQuery,
	supersedesOf,
} from "./adr-domain.ts";
import type { ADR_READ, Adr, AdrKind } from "./contract.ts";
import { ageOf } from "./domain.ts";
import { ADR_STATUS_LABEL } from "./labels.ts";
import { MarkdownEditor } from "./markdown-editor.tsx";
import { messages } from "./messages.ts";

/** What an ADR log's writer is: the write tick's methods, undefined for a reader. */
type AdrWrite = NonNullable<ThingViewProps<typeof AdrKind, typeof ADR_READ>["held"]["can"]["write"]>;

/** A status filter: one ADR status or all decisions. */
type Filter = AdrStatus | "all";

/** Sheet id for creating a new ADR. */
const NEW_SHEET = "adr-new-sheet";

/** Formats a timestamp as a concise calendar date (e.g. "Dec 23, 2026"). */
function formatShortDate(ms: number): string {
	return new Date(ms).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

/** The project's ADR log view. */
export function AdrScreen({ workspace, held }: ThingViewProps<typeof AdrKind, typeof ADR_READ>) {
	const { t } = useMessages(messages);
	const adrs = held.data.adrs;
	const write = held.can.write;
	const sheet = useSheet();
	const [query, setQuery] = useState("");
	const [filter, setFilter] = useState<Filter>("all");
	const [selectedNumber, setSelectedNumber] = useState<number | null>(null);
	const [narrowOpen, setNarrowOpen] = useState(false);
	const [editingNumber, setEditingNumber] = useState<number | null>(null);

	const searched = useMemo(
		() => adrs.filter((adr) => matchesAdrQuery(adr, query)).sort(compareAdrsNewestFirst),
		[adrs, query],
	);
	const counts = useMemo(() => adrStatusCounts(searched), [searched]);
	const visible = useMemo(
		() => (filter === "all" ? searched : searched.filter((adr) => adr.status === filter)),
		[searched, filter],
	);

	// Keep selection valid: prefer the chosen ADR if still visible, otherwise the first visible ADR.
	const selected = useMemo(() => {
		if (selectedNumber !== null) {
			const match = visible.find((one) => one.number === selectedNumber);
			if (match !== undefined) return match;
		}
		return visible[0];
	}, [selectedNumber, visible]);

	const editing = selected !== undefined && editingNumber === selected.number;

	const openNew = () => sheet.open(NEW_SHEET);
	const closeNew = () => {
		if (sheet.isOpen(NEW_SHEET)) sheet.close();
	};

	const selectAdr = (number: number) => {
		setSelectedNumber(number);
		setNarrowOpen(true);
		setEditingNumber(null);
	};

	/** Navigates to a linked ADR (e.g., superseding or superseded), clearing filters if needed so it is visible. */
	const jumpToAdr = (number: number) => {
		if (!visible.some((one) => one.number === number)) {
			setFilter("all");
			setQuery("");
		}
		setSelectedNumber(number);
		setNarrowOpen(true);
		setEditingNumber(null);
	};

	return (
		<div className={styles.screen} data-adr-screen={workspace}>
			<header className={styles.bar}>
				<div className={styles.barStart}>
					<h1 className={styles.title}>{t("adrView")}</h1>
					<span className={styles.subtitle}>
						{adrs.length === 0 ? t("adrSubtitle") : t("adrCountSummary", adrs.length)}
					</span>
				</div>
				<div className={styles.barEnd}>
					<Search
						aria-label={t("adrSearchPlaceholder")}
						data-adr-search=""
						density="compact"
						placeholder={t("adrSearchPlaceholder")}
						rootClassName={styles.search}
						value={query}
						onValueChange={setQuery}
					/>
					{write === undefined ? null : (
						<Button
							data-adr-new=""
							density="compact"
							hierarchy="primary"
							iconStart={<AddIcon />}
							onClick={openNew}
						>
							{t("newTask")}
						</Button>
					)}
				</div>
			</header>

			{adrs.length === 0 ? (
				<div className={styles.emptyWrap}>
					<EmptyState.Root data-adr-empty="">
						<EmptyState.Body>
							<EmptyState.Copy>
								<EmptyState.Title level={2}>{t("adrEmptyTitle")}</EmptyState.Title>
								<EmptyState.Description>{t("adrEmpty")}</EmptyState.Description>
							</EmptyState.Copy>
							{write === undefined ? null : (
								<EmptyState.Actions>
									<Button hierarchy="primary" iconStart={<AddIcon />} onClick={openNew}>
										{t("adrNew")}
									</Button>
								</EmptyState.Actions>
							)}
						</EmptyState.Body>
					</EmptyState.Root>
				</div>
			) : (
				<>
					<div className={styles.filters} data-adr-filters="">
						<Chip.Root
							aria-pressed={filter === "all"}
							data-adr-filter="all"
							render={<button type="button" onClick={() => setFilter("all")} />}
							variant={filter === "all" ? "soft" : "outline"}
						>
							<Chip.Label>{t("all")}</Chip.Label>
							<span className={styles.chipCount} data-adr-filter-count="all">
								{searched.length}
							</span>
						</Chip.Root>
						{ADR_STATUSES.map((status) => (
							<Chip.Root
								aria-pressed={filter === status}
								data-adr-filter={status}
								key={status}
								render={<button type="button" onClick={() => setFilter(status)} />}
								variant={filter === status ? "soft" : "outline"}
							>
								<Chip.Label>{t(ADR_STATUS_LABEL[status])}</Chip.Label>
								<span className={styles.chipCount} data-adr-filter-count={status}>
									{counts[status]}
								</span>
							</Chip.Root>
						))}
					</div>

					{visible.length === 0 ? (
						<div className={styles.emptyWrap}>
							<EmptyState.Root data-adr-no-matches="">
								<EmptyState.Body>
									<EmptyState.Copy>
										<EmptyState.Title level={2}>{t("adrNoMatchesTitle")}</EmptyState.Title>
										<EmptyState.Description>{t("adrNoMatches")}</EmptyState.Description>
									</EmptyState.Copy>
								</EmptyState.Body>
							</EmptyState.Root>
						</div>
					) : (
						<div className={styles.split} data-adr-narrow-open={narrowOpen ? "true" : "false"}>
							<nav aria-label={t("adrView")} className={styles.index} data-adr-index="">
								{visible.map((adr) => {
									const isSelected = selected?.number === adr.number;
									const excerpt = adrExcerpt(adr.body);
									return (
										<button
											className={styles.item}
											data-adr-item={adr.number}
											data-adr-selected={isSelected ? "" : undefined}
											data-adr-status={adr.status}
											key={adr.number}
											type="button"
											onClick={() => selectAdr(adr.number)}
										>
											<span aria-hidden="true" className={styles.itemAccent} data-adr-status={adr.status} />
											<span className={styles.itemBody}>
												<span className={styles.itemTop}>
													<span className={styles.code}>{formatAdrNumber(adr.number)}</span>
													<StatusBadge status={adr.status} />
												</span>
												<span className={styles.itemTitle}>{adr.title}</span>
												{excerpt === "" ? null : <span className={styles.itemExcerpt}>{excerpt}</span>}
												<span className={styles.itemFoot}>
													<span>{formatShortDate(adr.createdAt)}</span>
													{adr.status === "superseded" && adr.supersededBy !== undefined ? (
														<span className={styles.itemLinkHint}>
															→ {formatAdrNumber(adr.supersededBy)}
														</span>
													) : null}
												</span>
											</span>
										</button>
									);
								})}
							</nav>

							<section className={styles.readerWrap} data-adr-reader="">
								<div className={styles.backRow}>
									<Button
										data-adr-back=""
										density="compact"
										hierarchy="tertiary"
										iconStart={<ArrowBackIcon />}
										onClick={() => setNarrowOpen(false)}
									>
										{t("adrBack")}
									</Button>
								</div>
								{selected === undefined ? null : editing && write !== undefined ? (
									<div className={styles.paper} data-adr-editing={selected.number}>
										<AdrEditor
											adrs={adrs}
											excludeNumber={selected.number}
											initial={{
												title: selected.title,
												status: selected.status,
												body: selected.body,
												supersededBy: selected.supersededBy,
											}}
											marker="edit"
											submitLabel={t("save")}
											write={write}
											onCancel={() => setEditingNumber(null)}
											onSubmit={async (log, draft, ctx) => {
												await log.updateAdr(
													{
														number: selected.number,
														title: draft.title,
														status: draft.status,
														body: draft.body,
														supersededBy: draft.status === "superseded" ? (draft.supersededBy ?? 0) : 0,
													},
													ctx,
												);
												setEditingNumber(null);
											}}
										/>
									</div>
								) : (
									<AdrPaper
										adr={selected}
										adrs={adrs}
										write={write}
										onDeleted={() => {
											setSelectedNumber(null);
											setNarrowOpen(false);
										}}
										onEdit={() => setEditingNumber(selected.number)}
										onJump={jumpToAdr}
									/>
								)}
							</section>
						</div>
					)}
				</>
			)}

			{sheet.isOpen(NEW_SHEET) && write !== undefined ? (
				<SheetFrame title={t("adrNewTitle")} onClose={closeNew}>
					<Stack align="stretch" gap="medium">
						<div className={styles.criteriaBox} data-adr-criteria="">
							<span className={styles.criteriaHeading}>{t("adrCriteriaHeading")}</span>
							<p className={styles.criteriaText}>{t("adrCriteriaHint")}</p>
						</div>
						<AdrEditor
							adrs={adrs}
							initial={{ title: "", status: "accepted", body: "", supersededBy: undefined }}
							marker="new"
							submitLabel={t("create")}
							write={write}
							onCancel={closeNew}
							onSubmit={async (log, draft, ctx) => {
								const { number } = await log.addAdr(
									{
										title: draft.title,
										status: draft.status,
										body: draft.body,
										...(draft.status === "superseded" && draft.supersededBy !== undefined
											? { supersededBy: draft.supersededBy }
											: {}),
									},
									ctx,
								);
								setFilter("all");
								setQuery("");
								setSelectedNumber(number);
								setNarrowOpen(true);
								closeNew();
							}}
						/>
					</Stack>
				</SheetFrame>
			) : null}
		</div>
	);
}

/** The reading paper: hero metadata header, superseding callouts, and rendered Markdown prose. */
function AdrPaper({
	adr,
	adrs,
	write,
	onEdit,
	onDeleted,
	onJump,
}: {
	readonly adr: Adr;
	readonly adrs: readonly Adr[];
	readonly write: AdrWrite | undefined;
	readonly onEdit: () => void;
	readonly onDeleted: () => void;
	readonly onJump: (number: number) => void;
}) {
	const { t } = useMessages(messages);
	const removeAction = useAction(write);
	const code = formatAdrNumber(adr.number);
	const supersededByTarget =
		adr.status === "superseded" && adr.supersededBy !== undefined
			? adrs.find((one) => one.number === adr.supersededBy)
			: undefined;
	const supersedes = useMemo(() => supersedesOf(adrs, adr.number), [adrs, adr.number]);
	const age = ageOf(adr.updatedAt, Date.now());
	const updatedLabel =
		age.unit === "now"
			? t("justNow")
			: age.unit === "minute"
				? t("minutesAgo", age.n)
				: age.unit === "hour"
					? t("hoursAgo", age.n)
					: t("daysAgo", age.n);

	return (
		<article className={styles.paper} data-adr-paper={adr.number}>
			<div className={styles.docTop}>
				<div className={styles.docEyebrow}>
					<span className={styles.codePill} data-adr-code="">
						{code}
					</span>
					<StatusBadge status={adr.status} />
					<span className={styles.filePill} title={adrFileOf(adr)}>
						{adrFileOf(adr)}
					</span>
				</div>
				{write === undefined ? null : (
					<div className={styles.docActions}>
						<Tooltip.Root>
							<Tooltip.Trigger
								render={
									<IconButton
										aria-label={t("adrEdit")}
										data-adr-edit=""
										density="compact"
										hierarchy="tertiary"
										onClick={onEdit}
									>
										<EditIcon />
									</IconButton>
								}
							/>
							<Tooltip.Portal>
								<Tooltip.Positioner>
									<Tooltip.Popup>{t("adrEdit")}</Tooltip.Popup>
								</Tooltip.Positioner>
							</Tooltip.Portal>
						</Tooltip.Root>
						<ConfirmPopover
							act={t("deleteAction")}
							data={{ "data-adr-delete-confirm": String(adr.number) }}
							text={t("adrDeleteText")}
							title={t("adrDeleteTitle", code)}
							trigger={
								<IconButton
									aria-label={t("adrDeleteTitle", code)}
									data-adr-delete=""
									density="compact"
									hierarchy="tertiary"
								>
									<DeleteIcon />
								</IconButton>
							}
							onConfirm={async () => {
								const result = await removeAction.run((ctx) => write.deleteAdr({ number: adr.number }, ctx));
								if (result.kind === "done") onDeleted();
							}}
						/>
					</div>
				)}
			</div>

			<h2 className={styles.docTitle} data-adr-doc-title="">
				{adr.title}
			</h2>

			<div className={styles.docMeta}>
				<span>{t("adrCreated", formatShortDate(adr.createdAt))}</span>
				<span aria-hidden="true" className={styles.metaDot}>
					·
				</span>
				<span>{t("adrUpdated", updatedLabel)}</span>
			</div>

			{adr.status === "superseded" && adr.supersededBy !== undefined ? (
				<div className={styles.supersededBanner} data-adr-superseded-banner="">
					{supersededByTarget === undefined ? (
						<span>{t("adrSupersededBannerPlain", formatAdrNumber(adr.supersededBy))}</span>
					) : (
						<button
							className={styles.supersededLink}
							data-adr-superseded-jump={supersededByTarget.number}
							type="button"
							onClick={() => onJump(supersededByTarget.number)}
						>
							{t("adrSupersededBanner", formatAdrNumber(supersededByTarget.number), supersededByTarget.title)}
						</button>
					)}
				</div>
			) : null}

			{supersedes.length === 0 ? null : (
				<div className={styles.supersedesRow} data-adr-supersedes="">
					<span className={styles.supersedesLabel}>{t("adrSupersedesLabel")}:</span>
					{supersedes.map((older) => (
						<button
							className={styles.supersedesLink}
							data-adr-supersedes-jump={older.number}
							key={older.number}
							title={older.title}
							type="button"
							onClick={() => onJump(older.number)}
						>
							{formatAdrNumber(older.number)}
						</button>
					))}
				</div>
			)}

			<ErrorLine text={removeAction.error} />
			<hr className={styles.divider} />

			<div className={styles.prose} data-adr-prose="">
				{adr.body.trim() === "" ? (
					<p className={styles.proseEmpty}>{t("adrEmptyBody")}</p>
				) : (
					<RenderedMarkdown text={adr.body} />
				)}
			</div>
		</article>
	);
}

/** Renders Markdown blocks using Elanor's Markdown engine. */
function RenderedMarkdown({ text }: { readonly text: string }) {
	return (
		<MarkdownRoot breaks>
			<RenderedMarkdownBlocks text={text} />
		</MarkdownRoot>
	);
}

function RenderedMarkdownBlocks({ text }: { readonly text: string }) {
	const { settled, open } = useMarkdownBlocks(text);
	const blocks = useMemo(() => [...settled, ...open], [settled, open]);
	return (
		<>
			{blocks.map((block) => (
				<MarkdownBlock block={block} key={block.start} />
			))}
		</>
	);
}

/** A status pill with its colored dot. */
function StatusBadge({ status }: { readonly status: AdrStatus }) {
	const { t } = useMessages(messages);
	return (
		<span className={styles.badge} data-adr-badge={status} data-adr-status={status}>
			<span aria-hidden="true" className={styles.badgeDot} />
			{t(ADR_STATUS_LABEL[status])}
		</span>
	);
}

/** Draft values held while creating or editing an ADR. */
interface AdrDraft {
	readonly title: string;
	readonly status: AdrStatus;
	readonly body: string;
	readonly supersededBy: number | undefined;
}

/** Shared ADR form used for both creating (in SheetFrame) and editing (in-place on the paper). */
function AdrEditor({
	adrs,
	excludeNumber,
	initial,
	marker,
	submitLabel,
	write,
	onCancel,
	onSubmit,
}: {
	readonly adrs: readonly Adr[];
	readonly excludeNumber?: number | undefined;
	readonly initial: AdrDraft;
	readonly marker: "new" | "edit";
	readonly submitLabel: string;
	readonly write: AdrWrite;
	readonly onCancel: () => void;
	readonly onSubmit: (write: AdrWrite, draft: AdrDraft, ctx: Context) => Promise<void>;
}) {
	const { t } = useMessages(messages);
	const action = useAction(write);
	const [title, setTitle] = useState(initial.title);
	const [status, setStatus] = useState<AdrStatus>(initial.status);
	const [supersededBy, setSupersededBy] = useState<number | undefined>(initial.supersededBy);
	const [body, setBody] = useState(initial.body);
	const busy = action.pending;

	const candidates = useMemo(
		() => adrs.filter((one) => one.number !== excludeNumber).sort(compareAdrsAscending),
		[adrs, excludeNumber],
	);

	const titleData = marker === "new" ? { "data-adr-new-title": "" } : { "data-adr-edit-title": "" };
	const bodyData = marker === "new" ? { "data-adr-new-body": "" } : { "data-adr-edit-body": "" };
	const submitData = marker === "new" ? { "data-adr-new-submit": "" } : { "data-adr-edit-submit": "" };

	const submit = async () => {
		const trimmed = title.trim();
		if (trimmed === "") return;
		await action.run((ctx) =>
			onSubmit(
				write,
				{
					title: trimmed,
					status,
					body: body.trim(),
					supersededBy: status === "superseded" ? supersededBy : undefined,
				},
				ctx,
			),
		);
	};

	return (
		<div className={styles.form}>
			<Field.Root>
				<Field.Label>{t("adrTitleField")}</Field.Label>
				<Input
					aria-label={t("adrTitleField")}
					disabled={busy}
					maxLength={ADR_TITLE_MAX}
					placeholder={t("adrTitlePlaceholder")}
					value={title}
					{...titleData}
					onChange={(event) => setTitle(event.currentTarget.value)}
				/>
			</Field.Root>

			<div className={styles.formMeta}>
				<Field.Root>
					<Field.Label>{t("adrStatusField")}</Field.Label>
					<AdrStatusPick label={t("adrStatusField")} marker={marker} value={status} onPick={setStatus} />
				</Field.Root>

				{status === "superseded" && candidates.length > 0 ? (
					<Field.Root>
						<Field.Label>{t("adrSupersededByField")}</Field.Label>
						<SupersededByPick
							candidates={candidates}
							label={t("adrSupersededByField")}
							marker={marker}
							value={supersededBy}
							onPick={setSupersededBy}
						/>
					</Field.Root>
				) : null}
			</div>

			<MarkdownEditor
				boxProps={{ "data-adr-body": marker }}
				disabled={busy}
				editable
				inputProps={bodyData}
				label={t("adrBodyField")}
				maxLength={ADR_BODY_MAX}
				placeholder={t("adrBodyPlaceholder")}
				value={body}
				onChange={setBody}
			/>

			<div className={styles.formActions}>
				<div className={styles.formError}>
					<ErrorLine text={action.error} />
				</div>
				<Button data-adr-cancel="" disabled={busy} hierarchy="tertiary" onClick={onCancel}>
					{t("cancel")}
				</Button>
				<Button
					disabled={title.trim() === ""}
					hierarchy="primary"
					pending={busy}
					{...submitData}
					onClick={() => void submit()}
				>
					{submitLabel}
				</Button>
			</div>
		</div>
	);
}

/** Status dropdown picker for an ADR. */
function AdrStatusPick({
	label,
	marker,
	value,
	onPick,
}: {
	readonly label: string;
	readonly marker: "new" | "edit";
	readonly value: AdrStatus;
	readonly onPick: (next: AdrStatus) => void;
}) {
	const { t } = useMessages(messages);
	const popup = usePopup();
	const triggerData = marker === "new" ? { "data-adr-new-status": "" } : { "data-adr-edit-status": "" };
	return (
		<Dropdown.Root
			open={popup.open}
			value={value}
			onOpenChange={popup.onOpenChange}
			onValueChange={(next) => {
				if (next !== null) onPick(next as AdrStatus);
			}}
		>
			<Dropdown.Trigger aria-label={label} {...triggerData}>
				<Dropdown.Value>{t(ADR_STATUS_LABEL[value])}</Dropdown.Value>
				<Dropdown.Icon />
			</Dropdown.Trigger>
			<Dropdown.Portal>
				<Dropdown.Positioner>
					<Dropdown.Popup>
						{ADR_STATUSES.map((status) => (
							<Dropdown.Item data-adr-status-option={status} key={status} value={status}>
								<Dropdown.ItemText>{t(ADR_STATUS_LABEL[status])}</Dropdown.ItemText>
							</Dropdown.Item>
						))}
					</Dropdown.Popup>
				</Dropdown.Positioner>
			</Dropdown.Portal>
		</Dropdown.Root>
	);
}

/** Optional dropdown picker for which ADR supersedes this one. */
function SupersededByPick({
	candidates,
	label,
	marker,
	value,
	onPick,
}: {
	readonly candidates: readonly Adr[];
	readonly label: string;
	readonly marker: "new" | "edit";
	readonly value: number | undefined;
	readonly onPick: (next: number | undefined) => void;
}) {
	const { t } = useMessages(messages);
	const popup = usePopup();
	const current = value === undefined ? undefined : candidates.find((one) => one.number === value);
	const triggerData = marker === "new" ? { "data-adr-new-superseded-by": "" } : { "data-adr-edit-superseded-by": "" };
	return (
		<Dropdown.Root
			open={popup.open}
			value={value === undefined ? "0" : String(value)}
			onOpenChange={popup.onOpenChange}
			onValueChange={(next) => {
				if (next === null || next === "0") onPick(undefined);
				else onPick(Number(next));
			}}
		>
			<Dropdown.Trigger aria-label={label} {...triggerData}>
				<Dropdown.Value>
					{current === undefined
						? t("adrSupersededByNone")
						: `${formatAdrNumber(current.number)}: ${current.title}`}
				</Dropdown.Value>
				<Dropdown.Icon />
			</Dropdown.Trigger>
			<Dropdown.Portal>
				<Dropdown.Positioner>
					<Dropdown.Popup>
						<Dropdown.Item data-adr-superseded-option="0" value="0">
							<Dropdown.ItemText>{t("adrSupersededByNone")}</Dropdown.ItemText>
						</Dropdown.Item>
						{candidates.map((candidate) => (
							<Dropdown.Item
								data-adr-superseded-option={candidate.number}
								key={candidate.number}
								value={String(candidate.number)}
							>
								<Dropdown.ItemText>
									{formatAdrNumber(candidate.number)}: {candidate.title}
								</Dropdown.ItemText>
							</Dropdown.Item>
						))}
					</Dropdown.Popup>
				</Dropdown.Positioner>
			</Dropdown.Portal>
		</Dropdown.Root>
	);
}
