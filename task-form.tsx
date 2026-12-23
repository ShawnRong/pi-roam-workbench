// The task sheets: New task (its title, description, status and agent) and a task's own sheet (the same fields,
// edited live), drawn by one form. A form lives in the open sheet, so each opening starts clean; a save closes it once
// the write is in.
//
// The description is Markdown read in place, as Typora writes it: its blocks show rendered, and a block pressed opens
// as its source to write; leaving it reads it rendered again. A reader sees it rendered with nothing to press.

import { MarkdownBlock, MarkdownRoot, useMarkdownBlocks } from "@earendil-works/elanor-markdown/react";
import { Button, Dropdown, Field, Input, Notice, Stack, Text } from "@earendil-works/elanor-react";
import type { Context } from "@earendil-works/pi-roam/v1";
import {
	BoltIcon,
	ErrorLine,
	type ThingViewProps,
	useAction,
	useMessages,
	usePopup,
} from "@earendil-works/pi-roam/v1/web";
import {
	type KeyboardEvent,
	type MouseEvent,
	useCallback,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { skillTrigger } from "./agents.ts";
import type { DispatchTemplate, TASK_READ, TaskKind } from "./contract.ts";
import { parseDispatchPrompt } from "./dispatch-prompt.ts";
import {
	AGENT_MAX,
	agentCliLabel,
	type BoardDispatch,
	type BoardTask,
	DESCRIPTION_MAX,
	DISPATCH_NOTE_MAX,
	DISPATCH_REPLY_MAX,
	type DispatchKey,
	isLivePhase,
	TASK_STATUSES,
	type TaskStatus,
	TITLE_MAX,
} from "./domain.ts";
import { PHASE_LABEL, STATUS_LABEL } from "./labels.ts";
import { messages } from "./messages.ts";
import styles from "./task.module.css";

/** What a task board's writer is: the tick's methods, none for a reader. */
export type TaskWrite = NonNullable<ThingViewProps<typeof TaskKind, typeof TASK_READ>["held"]["can"]["write"]>;

/** A task as its sheet holds it while it is open: its four fields. */
interface Draft {
	readonly title: string;
	readonly status: TaskStatus;
	readonly agent: string;
	readonly description: string;
}

/** Which sheet draws a task's fields: New task's (`data-task-new-…`) or a task's own (`data-task-edit-…`). */
type Marker = "new" | "edit";

/** New task: the fields a new task starts with, its status picked (a column's + names one). */
export function NewTaskForm({
	status: initialStatus,
	write,
	onClose,
}: {
	readonly status: TaskStatus;
	readonly write: TaskWrite | undefined;
	readonly onClose: () => void;
}) {
	const { t } = useMessages(messages);
	if (write === undefined) return null;
	return (
		<TaskSheet
			editable
			initial={{ title: "", status: initialStatus, agent: "", description: "" }}
			marker="new"
			submitLabel={t("create")}
			write={write}
			onClose={onClose}
			onSubmit={(board, draft, ctx) =>
				board.addTask(
					{
						title: draft.title,
						status: draft.status,
						agent: draft.agent,
						description: draft.description,
					},
					ctx,
				)
			}
		/>
	);
}

/** A task's own sheet: its fields, changed with Save for a writer, or shown plain to a reader. */
export function TaskForm({
	task,
	templates,
	defaultTemplate,
	write,
	onClose,
	onDispatched,
}: {
	readonly task: BoardTask;
	readonly templates: readonly DispatchTemplate[];
	readonly defaultTemplate: string;
	readonly write: TaskWrite | undefined;
	readonly onClose: () => void;
	readonly onDispatched?: () => void;
}) {
	const { t } = useMessages(messages);
	return (
		<TaskSheet
			editable={write !== undefined}
			initial={{ title: task.title, status: task.status, agent: task.agent, description: task.description }}
			marker="edit"
			submitLabel={t("save")}
			write={write}
			dispatch={
				write === undefined
					? undefined
					: {
							number: task.number,
							templates,
							defaultTemplate,
							run: task.dispatch,
							onDispatched: onDispatched ?? onClose,
						}
			}
			onClose={onClose}
			onSubmit={(board, draft, ctx) =>
				board.updateTask(
					{
						number: task.number,
						title: draft.title,
						status: draft.status,
						agent: draft.agent,
						description: draft.description,
					},
					ctx,
				)
			}
		/>
	);
}

/** What a task's sheet needs to draw its Dispatch box: the task's number, the templates, its dispatch and the end. */
interface DispatchInfo {
	readonly number: number;
	readonly templates: readonly DispatchTemplate[];
	readonly defaultTemplate: string;
	/** Its dispatch now, when it has one: its phase, and what it waits for while blocked. */
	readonly run?: BoardDispatch | undefined;
	readonly onDispatched: () => void;
}

/** The form both sheets draw: Title and Description above a panel of Status and Agent, the actions at the end. */
function TaskSheet({
	initial,
	marker,
	editable,
	submitLabel,
	write,
	dispatch,
	onSubmit,
	onClose,
}: {
	readonly initial: Draft;
	readonly marker: Marker;
	readonly editable: boolean;
	readonly submitLabel: string;
	readonly write: TaskWrite | undefined;
	readonly dispatch?: DispatchInfo | undefined;
	readonly onSubmit: (board: TaskWrite, draft: Draft, ctx: Context) => Promise<unknown>;
	readonly onClose: () => void;
}) {
	const { t } = useMessages(messages);
	const action = useAction(write);
	const [title, setTitle] = useState(initial.title);
	const [status, setStatus] = useState(initial.status);
	const [agent, setAgent] = useState(initial.agent);
	const [description, setDescription] = useState(initial.description);
	const busy = action.pending;
	const locked = !editable || busy;
	// Each sheet's own marks, so a page test (and a reader of the DOM) tells the new task's fields from a task's own.
	const titleData = marker === "new" ? { "data-task-new-title": "" } : { "data-task-edit-title": "" };
	const agentData = marker === "new" ? { "data-task-new-agent": "" } : { "data-task-edit-agent": "" };
	const descriptionData =
		marker === "new" ? { "data-task-new-description": "" } : { "data-task-edit-description": "" };
	const submitData = marker === "new" ? { "data-task-new-submit": "" } : { "data-task-save": "" };
	const submit = async () => {
		if (write === undefined) return;
		const asked = title.trim();
		if (asked === "") return;
		const draft: Draft = {
			title: asked,
			status,
			agent: agent.trim(),
			description: description.trim(),
		};
		const result = await action.run((ctx) => onSubmit(write, draft, ctx));
		if (result.kind === "done") onClose();
	};
	return (
		<Stack align="stretch" className={styles.form} gap="medium">
			<Field.Root>
				<Field.Label>{t("titleField")}</Field.Label>
				<Input
					aria-label={t("titleField")}
					disabled={locked}
					maxLength={TITLE_MAX}
					placeholder={t("titlePlaceholder")}
					value={title}
					{...titleData}
					onChange={(event) => setTitle(event.currentTarget.value)}
				/>
			</Field.Root>
			<DescriptionField
				disabled={locked}
				editable={editable}
				inputProps={descriptionData}
				value={description}
				onChange={setDescription}
			/>
			<div className={styles.formMeta}>
				<Field.Root>
					<Field.Label>{t("statusField")}</Field.Label>
					{editable ? (
						<StatusPick label={t("statusField")} marker={marker} value={status} onPick={setStatus} />
					) : (
						<Text data-task-edit-status={status}>{t(STATUS_LABEL[status])}</Text>
					)}
				</Field.Root>
				<Field.Root>
					<Field.Label>{t("agentField")}</Field.Label>
					<Input
						aria-label={t("agentField")}
						disabled={locked}
						maxLength={AGENT_MAX}
						placeholder={t("agentPlaceholder")}
						value={agent}
						{...agentData}
						onChange={(event) => setAgent(event.currentTarget.value)}
					/>
				</Field.Root>
			</div>
			{dispatch === undefined ? null : <DispatchBox dispatch={dispatch} write={write} />}
			<div className={styles.formActions}>
				<div className={styles.formError}>
					<ErrorLine text={action.error} />
				</div>
				<Button data-task-cancel="" disabled={busy} hierarchy="tertiary" onClick={onClose}>
					{t(editable ? "cancel" : "close")}
				</Button>
				{editable ? (
					<Button
						disabled={title.trim() === ""}
						hierarchy="primary"
						pending={busy}
						{...submitData}
						onClick={() => void submit()}
					>
						{submitLabel}
					</Button>
				) : null}
			</div>
		</Stack>
	);
}

/** The description: Markdown read rendered, a block of it pressed open as its source, and the count under it. */
function DescriptionField({
	value,
	editable,
	disabled,
	inputProps,
	onChange,
}: {
	readonly value: string;
	readonly editable: boolean;
	readonly disabled: boolean;
	readonly inputProps: { readonly [K in `data-task-${Marker}-description`]?: string };
	readonly onChange: (next: string) => void;
}) {
	const { t } = useMessages(messages);
	return (
		<Field.Root>
			<Field.Label>{t("descriptionField")}</Field.Label>
			<div className={styles.markdownBox} data-task-editable={editable ? "" : undefined}>
				<MarkdownRoot breaks>
					<DescriptionBlocks
						disabled={disabled}
						editable={editable}
						inputProps={inputProps}
						value={value}
						onChange={onChange}
					/>
				</MarkdownRoot>
				{editable ? (
					<div className={styles.markdownFoot}>
						<span className={styles.markdownCount} data-task-description-count="">
							{t("descriptionCount", value.length, DESCRIPTION_MAX)}
						</span>
					</div>
				) : null}
			</div>
		</Field.Root>
	);
}

/** Where the block being written sits in the text: from its first character to where its source ends. */
interface Written {
	readonly start: number;
	readonly end: number;
}

/**
 * What the description shows: the text above the block being written and below it read rendered, the block itself as
 * its source. A line finished with Enter reads rendered at once (the caret waits on the line under it), so writing
 * one reads as one writes; a press on a block opens that block, and leaving it (or Escape) reads the rest rendered.
 */
function DescriptionBlocks({
	value,
	editable,
	disabled,
	inputProps,
	onChange,
}: {
	readonly value: string;
	readonly editable: boolean;
	readonly disabled: boolean;
	readonly inputProps: { readonly [K in `data-task-${Marker}-description`]?: string };
	readonly onChange: (next: string) => void;
}) {
	const { t } = useMessages(messages);
	const [written, setWritten] = useState<Written | null>(null);
	const body = useRef<HTMLDivElement>(null);
	/** Opens the last block (an empty line at the end while there is none): what is written goes on from there. */
	const writeAtEnd = () => {
		const blocks = [...(body.current?.querySelectorAll<HTMLElement>("[data-task-md-start]") ?? [])];
		const last = blocks.at(-1) ?? null;
		setWritten(
			last === null
				? { start: value.length, end: value.length }
				: { start: Number(last.dataset.taskMdStart), end: Number(last.dataset.taskMdEnd) },
		);
	};
	/**
	 * A press on a block opens that block, its source taking the caret (`preventDefault`: the press leaves the focus to
	 * the source, so the block opened before does not read itself rendered first). A press on the empty space ends the
	 * writing where a block was written, and writes at the end where the description was read.
	 */
	const pressWriting = (event: MouseEvent<HTMLDivElement>) => {
		if (!editable || disabled) return;
		const pressed = event.target instanceof HTMLElement ? event.target : null;
		if (pressed === null || pressed.closest("textarea") !== null) return;
		const hit = pressed.closest<HTMLElement>("[data-task-md-start]");
		if (hit === null) {
			if (written !== null) return;
			event.preventDefault();
			writeAtEnd();
			return;
		}
		event.preventDefault();
		setWritten({ start: Number(hit.dataset.taskMdStart), end: Number(hit.dataset.taskMdEnd) });
	};
	const openWithKey = (event: KeyboardEvent<HTMLDivElement>) => {
		if (!editable || disabled || written !== null) return;
		if (event.key !== "Enter" && event.key !== " ") return;
		event.preventDefault();
		writeAtEnd();
	};
	return (
		// biome-ignore lint/a11y/useSemanticElements: the description reads rendered Markdown blocks, a block opening as its own textarea; the field is no plain <textarea>.
		<div
			aria-label={t("descriptionField")}
			aria-multiline
			aria-readonly={editable ? undefined : true}
			className={styles.markdownBody}
			data-task-description=""
			ref={body}
			role="textbox"
			tabIndex={editable && !disabled ? 0 : undefined}
			onKeyDown={editable ? openWithKey : undefined}
			onMouseDown={editable ? pressWriting : undefined}
		>
			{written === null ? (
				value.trim() === "" ? (
					<p className={styles.markdownEmpty} data-task-description-empty="">
						{t("descriptionPlaceholder")}
					</p>
				) : (
					<RenderedBlocks from={0} text={value} />
				)
			) : (
				<>
					<RenderedBlocks from={0} text={value.slice(0, written.start)} />
					<SourceField
						disabled={disabled}
						inputProps={inputProps}
						key={written.start}
						label={t("descriptionField")}
						text={value.slice(written.start, written.end)}
						onChange={(text, atEnd) => {
							onChange(`${value.slice(0, written.start)}${text}${value.slice(written.end)}`);
							// Each line Enter ends reads rendered at once: only the line the caret is on stays its source.
							const cut = atEnd ? text.lastIndexOf("\n") : -1;
							setWritten({
								start: cut === -1 ? written.start : written.start + cut + 1,
								end: written.start + text.length,
							});
						}}
						onDone={() => setWritten(null)}
						onEscape={() => {
							setWritten(null);
							body.current?.focus();
						}}
					/>
					<RenderedBlocks from={written.end} text={value.slice(written.end)} />
				</>
			)}
		</div>
	);
}

/** A piece of the description read rendered: its blocks, each carrying where it sits in the whole text. */
function RenderedBlocks({ text, from }: { readonly text: string; readonly from: number }) {
	const { settled, open } = useMarkdownBlocks(text);
	const blocks = useMemo(() => [...settled, ...open], [settled, open]);
	return (
		<>
			{blocks.map((block) => (
				<div
					className={styles.markdownBlock}
					data-task-md-end={from + block.start + block.source.length}
					data-task-md-start={from + block.start}
					key={from + block.start}
				>
					<MarkdownBlock block={block} />
				</div>
			))}
		</>
	);
}

/**
 * The block being written: its source, in its place in the read text. It takes the caret at its end when it opens
 * (each block its own, by its key), so what was there before is where writing goes on from.
 */
function SourceField({
	text,
	disabled,
	inputProps,
	label,
	onChange,
	onDone,
	onEscape,
}: {
	readonly text: string;
	readonly disabled: boolean;
	readonly inputProps: { readonly [K in `data-task-${Marker}-description`]?: string };
	readonly label: string;
	readonly onChange: (next: string, atEnd: boolean) => void;
	readonly onDone: () => void;
	readonly onEscape: () => void;
}) {
	const field = useRef<HTMLTextAreaElement>(null);
	useLayoutEffect(() => {
		const element = field.current;
		if (element === null) return;
		element.focus();
		element.setSelectionRange(element.value.length, element.value.length);
	}, []);
	return (
		<textarea
			aria-label={label}
			className={styles.markdownSource}
			data-task-writing=""
			disabled={disabled}
			maxLength={DESCRIPTION_MAX}
			ref={field}
			rows={Math.max(1, text.split("\n").length)}
			value={text}
			{...inputProps}
			onBlur={onDone}
			onChange={(event) => {
				const { value, selectionStart } = event.currentTarget;
				onChange(value, selectionStart === value.length);
			}}
			onKeyDown={(event) => {
				if (event.key !== "Escape") return;
				event.preventDefault();
				onEscape();
			}}
		/>
	);
}

/** The status picker: Elanor's dropdown over the board's statuses, showing the picked one first. */
function StatusPick({
	label,
	marker,
	value,
	onPick,
}: {
	readonly label: string;
	readonly marker: Marker;
	readonly value: TaskStatus;
	readonly onPick: (value: TaskStatus) => void;
}) {
	const popup = usePopup();
	const { t } = useMessages(messages);
	const options = TASK_STATUSES.map((status) => ({ value: status, label: t(STATUS_LABEL[status]) }));
	return (
		<Dropdown.Root<string>
			items={options}
			open={popup.open}
			onOpenChange={popup.onOpenChange}
			value={value}
			onValueChange={(next) => {
				if (next !== null && next !== value) onPick(next as TaskStatus);
			}}
		>
			<Dropdown.Trigger aria-label={label} data-task-status-pick={marker}>
				<Dropdown.Value />
				<Dropdown.Icon />
			</Dropdown.Trigger>
			<Dropdown.Portal>
				<Dropdown.Positioner>
					<Dropdown.Popup>
						<Dropdown.List>
							{options.map((option) => (
								<Dropdown.Item data-task-status-option={option.value} key={option.value} value={option.value}>
									<Dropdown.ItemText>{option.label}</Dropdown.ItemText>
									<Dropdown.ItemIndicator />
								</Dropdown.Item>
							))}
						</Dropdown.List>
					</Dropdown.Popup>
				</Dropdown.Positioner>
			</Dropdown.Portal>
		</Dropdown.Root>
	);
}

/**
 * The Dispatch box a task's sheet carries: the template to hand the task to (the default's picked first), words for
 * this dispatch alone, and the button that opens the agent's pane in Rex and moves the task to progress.
 */
function DispatchBox({ dispatch, write }: { readonly dispatch: DispatchInfo; readonly write: TaskWrite | undefined }) {
	const { t } = useMessages(messages);
	const action = useAction(write);
	const [picked, setPicked] = useState<string | undefined>(undefined);
	const [note, setNote] = useState("");
	const busy = action.pending;
	const { number, templates, defaultTemplate, run: current, onDispatched } = dispatch;
	const fallback = templates.find((template) => template.id === defaultTemplate)?.id ?? templates[0]?.id ?? "";
	const chosen =
		templates.find((template) => template.id === picked) ?? templates.find((template) => template.id === fallback);
	// One dispatch at a time: a live one can only be cancelled from here, until its agent ends or it is cancelled.
	const live = current !== undefined && isLivePhase(current.phase);
	const start = async () => {
		if (write === undefined || chosen === undefined) return;
		const said = note.trim();
		const result = await action.run((ctx) =>
			write.dispatchTask({ number, template: chosen.id, ...(said === "" ? {} : { note: said }) }, ctx),
		);
		if (result.kind === "done") onDispatched();
	};
	const cancel = async () => {
		if (write === undefined) return;
		const result = await action.run((ctx) => write.cancelDispatch({ number }, ctx));
		if (result.kind === "done") onDispatched();
	};
	return (
		<div className={styles.dispatchBox} data-task-dispatch="">
			<span className={styles.dispatchHead}>{t("dispatchSection")}</span>
			{templates.length === 0 ? (
				<Text className={styles.settingsHint} data-task-dispatch-empty="">
					{t("dispatchNoTemplates")}
				</Text>
			) : (
				<>
					<div className={styles.formMeta}>
						<Field.Root>
							<Field.Label>{t("dispatchTemplateField")}</Field.Label>
							<TemplatePick templates={templates} value={chosen?.id ?? ""} onPick={setPicked} />
						</Field.Root>
						<Field.Root>
							<Field.Label>{t("dispatchNoteField")}</Field.Label>
							<Input
								aria-label={t("dispatchNoteField")}
								data-task-dispatch-note=""
								disabled={busy}
								maxLength={DISPATCH_NOTE_MAX}
								placeholder={t("dispatchNotePlaceholder")}
								value={note}
								onChange={(event) => setNote(event.currentTarget.value)}
							/>
						</Field.Root>
					</div>
					{chosen === undefined ? null : (
						<span className={styles.dispatchHint} data-task-dispatch-summary="">
							{[agentCliLabel(chosen.agent), chosen.skills.map(skillTrigger).join(" ")]
								.filter((part) => part !== "")
								.join(" · ")}
						</span>
					)}
					{current === undefined ? null : (
						<Notice.Root
							active={current.phase === "starting" || current.phase === "working"}
							data-task-dispatch-state={current.phase}
							live={false}
							semantic={
								current.phase === "blocked" ? "warning" : current.phase === "error" ? "negative" : "information"
							}
						>
							<Notice.Icon />
							<Notice.Title>
								{[t(PHASE_LABEL[current.phase]), current.message].filter((part) => part !== "").join(" · ")}
							</Notice.Title>
						</Notice.Root>
					)}
					{current !== undefined && current.phase === "blocked" && write !== undefined ? (
						<DispatchInteractive
							lastEventAt={current.lastEventAt}
							message={current.message}
							number={number}
							write={write}
						/>
					) : null}
					<div className={styles.formActions}>
						<div className={styles.formError}>
							<ErrorLine text={action.error} />
						</div>
						{live ? (
							<Button
								data-task-dispatch-cancel=""
								disabled={busy}
								hierarchy="secondary"
								pending={busy}
								onClick={() => void cancel()}
							>
								{t("dispatchCancel")}
							</Button>
						) : (
							<Button
								data-task-dispatch-submit=""
								disabled={busy || chosen === undefined}
								hierarchy="secondary"
								iconStart={<BoltIcon />}
								pending={busy}
								onClick={() => void start()}
							>
								{t("dispatchAction")}
							</Button>
						)}
					</div>
				</>
			)}
		</div>
	);
}

/**
 * The interactive prompt controls shown when a dispatched agent is blocked: reads the Rex pane to pull out any
 * numbered choices as clickable buttons, and lets the person send text or Esc directly to the Rex session.
 */
function DispatchInteractive({
	number,
	lastEventAt,
	message,
	write,
}: {
	readonly number: number;
	readonly lastEventAt: number;
	readonly message: string;
	readonly write: TaskWrite;
}) {
	const { t } = useMessages(messages);
	const capture = useAction(write);
	const reply = useAction(write);
	const captureOverlap = capture.overlap;
	const [screen, setScreen] = useState<string | undefined>(undefined);
	const [draft, setDraft] = useState("");
	const seq = useRef(0);

	const refresh = useCallback(async () => {
		const token = ++seq.current;
		const result = await captureOverlap((ctx) => write.captureDispatch({ number }, ctx));
		if (token !== seq.current) return;
		if (result.kind === "done") setScreen(result.value.screen);
	}, [captureOverlap, number, write]);

	const refreshRef = useRef(refresh);
	refreshRef.current = refresh;

	// Re-capture only when the task or its blocked prompt actually changes (never on action/write identity churn).
	useEffect(() => {
		void number;
		void lastEventAt;
		void message;
		void refreshRef.current();
	}, [number, lastEventAt, message]);

	const parsed = useMemo(() => parseDispatchPrompt(screen ?? ""), [screen]);
	const sending = reply.pending;

	const sendKey = async (key: DispatchKey) => {
		const result = await reply.run((ctx) => write.replyDispatch({ number, key }, ctx));
		if (result.kind === "done") void refresh();
	};

	const sendText = async () => {
		const text = draft.trim();
		if (text === "") return;
		const result = await reply.run((ctx) => write.replyDispatch({ number, text, key: "enter" }, ctx));
		if (result.kind === "done") {
			setDraft("");
			void refresh();
		}
	};

	return (
		<div className={styles.dispatchInteractive} data-task-dispatch-interactive="">
			{parsed.options.length > 0 ? (
				<div className={styles.dispatchOptions} data-task-dispatch-options="">
					{parsed.options.map((option) => (
						<Button
							className={styles.dispatchOption}
							data-task-dispatch-option={option.key}
							disabled={sending}
							hierarchy={option.selected ? "primary" : "secondary"}
							key={option.key}
							onClick={() => void sendKey(option.key)}
						>
							{`${option.key}. ${option.label}`}
						</Button>
					))}
				</div>
			) : screen === undefined && capture.pending ? (
				<span className={styles.dispatchHint}>{t("dispatchLoadingScreen")}</span>
			) : null}
			<div className={styles.dispatchReplyRow} data-task-dispatch-reply-bar="">
				<Input
					aria-label={t("dispatchReplyPlaceholder")}
					className={styles.dispatchReplyInput}
					data-task-dispatch-reply=""
					disabled={sending}
					maxLength={DISPATCH_REPLY_MAX}
					placeholder={t("dispatchReplyPlaceholder")}
					value={draft}
					onChange={(event) => setDraft(event.currentTarget.value)}
					onKeyDown={(event) => {
						if (event.key !== "Enter") return;
						event.preventDefault();
						void sendText();
					}}
				/>
				<Button
					data-task-dispatch-send=""
					disabled={sending || draft.trim() === ""}
					hierarchy="secondary"
					pending={sending}
					onClick={() => void sendText()}
				>
					{t("dispatchSend")}
				</Button>
				<Button
					data-task-dispatch-esc=""
					disabled={sending}
					hierarchy="tertiary"
					onClick={() => void sendKey("escape")}
				>
					{t("dispatchEsc")}
				</Button>
				<Button
					data-task-dispatch-refresh=""
					disabled={capture.pending || sending}
					hierarchy="tertiary"
					onClick={() => void refresh()}
				>
					{t("dispatchRefresh")}
				</Button>
			</div>
			<ErrorLine text={reply.error ?? capture.error} />
		</div>
	);
}

/** The template picker: Elanor's dropdown over the board's dispatch templates, showing the picked one first. */
function TemplatePick({
	templates,
	value,
	onPick,
}: {
	readonly templates: readonly DispatchTemplate[];
	readonly value: string;
	readonly onPick: (templateId: string) => void;
}) {
	const { t } = useMessages(messages);
	const popup = usePopup();
	const options = templates.map((template) => ({
		value: template.id,
		label: template.name.trim() === "" ? t("untitledTemplate") : template.name.trim(),
	}));
	return (
		<Dropdown.Root<string>
			items={options}
			open={popup.open}
			onOpenChange={popup.onOpenChange}
			value={value}
			onValueChange={(next) => {
				if (next !== null && next !== value) onPick(next);
			}}
		>
			<Dropdown.Trigger aria-label={t("dispatchTemplateField")} data-task-dispatch-template="">
				<Dropdown.Value />
				<Dropdown.Icon />
			</Dropdown.Trigger>
			<Dropdown.Portal>
				<Dropdown.Positioner>
					<Dropdown.Popup>
						<Dropdown.List>
							{options.map((option) => (
								<Dropdown.Item
									data-task-dispatch-template-option={option.value}
									key={option.value}
									value={option.value}
								>
									<Dropdown.ItemText>{option.label}</Dropdown.ItemText>
									<Dropdown.ItemIndicator />
								</Dropdown.Item>
							))}
						</Dropdown.List>
					</Dropdown.Popup>
				</Dropdown.Positioner>
			</Dropdown.Portal>
		</Dropdown.Root>
	);
}
