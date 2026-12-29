// The Rex dispatch on a card's sheet: the template to hand the card to (the board's default picked first), words for
// this dispatch alone, the button that opens the agent in a Rex pane, and — while the agent is blocked — the
// interactive prompt controls (numbered choices from its screen, a reply bar, Esc, Refresh).

import { Button, Dropdown, Field, Input, Notice, Text } from "@earendil-works/elanor-react";
import { BoltIcon, ErrorLine, SheetFrame, useAction, usePopup, useSheet } from "@earendil-works/pi-roam/v1/web";
import { WorkingMark } from "@earendil-works/pi-roam/v1/web/transcript";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { skillTrigger } from "../../agents.ts";
import type { Card, DispatchTemplate } from "../../contract.ts";
import { parseDispatchPrompt } from "../../dispatch-prompt.ts";
import {
	agentCliLabel,
	DISPATCH_NOTE_MAX,
	DISPATCH_REPLY_MAX,
	type DispatchKey,
	isLivePhase,
	paneLine,
} from "../../domain.ts";
import { PHASE_LABEL } from "../../labels.ts";
import { graphOf } from "../../shared/cards.ts";
import type { BoardHeld } from "../board-hold.ts";
import { byIdOf } from "../card/actions.tsx";
import { useT } from "../card-state.ts";
import styles from "./dispatch.module.css";
import { DispatchSettings } from "./settings.tsx";

/** The sheet id of the dispatch settings opened above a card's Rex tab. */
const SETTINGS_SHEET = "workbench-dispatch-settings";

/** The board's dispatch settings: its templates and the default one. */
export type DispatchTemplates = {
	readonly templates: readonly DispatchTemplate[];
	readonly defaultTemplate: string;
};

/**
 * The Dispatch box a card's sheet carries: the template to dispatch the card with (the default's picked first), words
 * for this dispatch alone, and the button that opens the agent's pane in Rex. A live dispatch can be stopped here.
 */
export function DispatchBox({ held, card }: { readonly held: BoardHeld; readonly card: Card }) {
	const t = useT();
	const sheet = useSheet();
	const action = useAction(held);
	const settings = held.can.settings;
	const write = held.can.write;
	const templates = held.data.info.config.templates;
	const defaultTemplate = held.data.info.config.defaultTemplate;
	const [picked, setPicked] = useState<string | undefined>(undefined);
	const [note, setNote] = useState("");
	const busy = action.pending;
	const isParent = graphOf(byIdOf(held)).hasChildren(card.id);
	const fallback =
		templates.find((template) => template.id === card.template)?.id ??
		templates.find((template) => template.id === defaultTemplate)?.id ??
		templates[0]?.id ??
		"";
	const chosen =
		templates.find((template) => template.id === picked) ?? templates.find((template) => template.id === fallback);
	const current = card.dispatch;
	// One dispatch at a time: a live one can only be stopped from here, until its agent ends or it is stopped.
	const live = current !== null && isLivePhase(current.phase);
	const paneText =
		current !== null && current.pane !== undefined && (current.phase === "blocked" || current.phase === "error")
			? paneLine(current.pane)
			: "";
	const off = isParent || write === undefined || card.archived || card.job !== null || card.stage === "done";
	const start = async () => {
		if (write === undefined || chosen === undefined) return;
		const said = note.trim();
		const result = await action.run((ctx) =>
			write.dispatchCard({ card: card.id, template: chosen.id, ...(said === "" ? {} : { note: said }) }, ctx),
		);
		if (result.kind === "done") setNote("");
	};
	const stop = async () => {
		if (write === undefined) return;
		await action.run((ctx) => write.stop({ card: card.id }, ctx));
	};
	const focus = async () => {
		if (write === undefined) return;
		await action.run((ctx) => write.focusDispatch({ card: card.id }, ctx));
	};
	return (
		<>
			<div className={styles.dispatchBox} data-dispatch="">
				<span className={styles.dispatchHead}>{t("dispatchSection")}</span>
				{templates.length === 0 ? (
					<>
						<Text className={styles.settingsHint} data-dispatch-empty="">
							{t("dispatchNoTemplates")}
						</Text>
						{settings === undefined ? null : (
							<button
								className={styles.dispatchAddTemplate}
								data-dispatch-add-template=""
								onClick={() => sheet.open(SETTINGS_SHEET)}
								type="button"
							>
								{t("dispatchAddTemplate")}
							</button>
						)}
					</>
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
									data-dispatch-note=""
									disabled={busy || off}
									maxLength={DISPATCH_NOTE_MAX}
									placeholder={t("dispatchNotePlaceholder")}
									value={note}
									onChange={(event) => setNote(event.currentTarget.value)}
								/>
							</Field.Root>
						</div>
						{current === null ? null : (
							<Notice.Root
								active={current.phase === "starting" || current.phase === "working"}
								data-dispatch-state={current.phase}
								live={false}
								semantic={
									current.phase === "blocked"
										? "warning"
										: current.phase === "error"
											? "negative"
											: "information"
								}
							>
								<Notice.Icon />
								<Notice.Title>
									{[t(PHASE_LABEL[current.phase]), current.message].filter((part) => part !== "").join(" · ")}
								</Notice.Title>
							</Notice.Root>
						)}
						{paneText === "" ? null : (
							<span className={styles.dispatchPane} data-dispatch-pane="">
								{paneText}
							</span>
						)}
						{current !== null &&
						current.phase === "blocked" &&
						write !== undefined &&
						held.can.read !== undefined ? (
							<DispatchInteractive
								card={card.id}
								held={held}
								lastEventAt={current.lastEventAt}
								message={current.message}
							/>
						) : null}
						<div className={styles.dispatchFoot}>
							{chosen === undefined ? null : (
								<span className={styles.dispatchHint} data-dispatch-summary="">
									{[
										agentCliLabel(chosen.agent),
										(chosen.summary ?? "").trim(),
										chosen.skills.map(skillTrigger).join(" "),
									]
										.filter((part) => part !== "")
										.join(" · ")}
								</span>
							)}
							{action.error === undefined ? null : (
								<div className={styles.formError}>
									<ErrorLine text={action.error} />
								</div>
							)}
							{current !== null && write !== undefined ? (
								<Button
									data-dispatch-focus=""
									disabled={busy}
									hierarchy="tertiary"
									onClick={() => void focus()}
								>
									{t("openInRex")}
								</Button>
							) : null}
							{live && write !== undefined ? (
								<Button
									data-dispatch-cancel=""
									disabled={busy}
									hierarchy="secondary"
									pending={busy}
									onClick={() => void stop()}
								>
									{t("dispatchCancel")}
								</Button>
							) : (
								<Button
									data-dispatch-submit=""
									disabled={busy || off || chosen === undefined}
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
			{sheet.isOpen(SETTINGS_SHEET) ? (
				<SheetFrame
					onClose={() => {
						if (sheet.isOpen(SETTINGS_SHEET)) sheet.close();
					}}
					title={t("dispatchSettings")}
				>
					<DispatchSettings
						held={held}
						onSaved={() => {
							if (sheet.isOpen(SETTINGS_SHEET)) sheet.close();
						}}
					/>
				</SheetFrame>
			) : null}
		</>
	);
}

/**
 * The interactive prompt controls shown when a dispatched agent is blocked: reads the Rex pane to pull out any
 * numbered choices as clickable buttons, and lets the person send text or Esc directly to the Rex pane.
 */
function DispatchInteractive({
	card,
	held,
	lastEventAt,
	message,
}: {
	readonly card: Card["id"];
	readonly held: BoardHeld;
	readonly lastEventAt: number;
	readonly message: string;
}) {
	const t = useT();
	const capture = useAction(held);
	const reply = useAction(held);
	const write = held.can.write;
	const read = held.can.read;
	const captureOverlap = capture.overlap;
	const [screen, setScreen] = useState<string | undefined>(undefined);
	const [updatedAt, setUpdatedAt] = useState<string | undefined>(undefined);
	const [draft, setDraft] = useState("");
	const seq = useRef(0);

	const refresh = useCallback(async () => {
		if (read?.captureDispatch === undefined) return;
		const token = ++seq.current;
		const result = await captureOverlap((ctx) => read.captureDispatch({ card }, ctx));
		if (token !== seq.current) return;
		if (result.kind === "done") {
			setScreen(result.value.screen);
			setUpdatedAt(result.value.updatedAt);
		}
	}, [captureOverlap, card, read]);

	const refreshRef = useRef(refresh);
	refreshRef.current = refresh;

	// Re-capture only when the card or its blocked prompt actually changes (never on action/write identity churn).
	useEffect(() => {
		void card;
		void lastEventAt;
		void message;
		void refreshRef.current();
	}, [card, lastEventAt, message]);

	const parsed = useMemo(() => parseDispatchPrompt(screen ?? ""), [screen]);
	const sending = reply.pending;

	const sendKey = async (key: DispatchKey, verify = false) => {
		if (write === undefined) return;
		const result = await reply.run((ctx) =>
			write.replyDispatch(
				{
					card,
					key,
					...(verify && screen !== undefined ? { expectedScreen: screen } : {}),
					...(verify && updatedAt !== undefined ? { expectedUpdatedAt: updatedAt } : {}),
				},
				ctx,
			),
		);
		if (result.kind === "done" || verify) void refresh();
	};

	const sendText = async () => {
		if (write === undefined) return;
		const text = draft.trim();
		if (text === "") return;
		const result = await reply.run((ctx) => write.replyDispatch({ card, text, key: "enter" }, ctx));
		if (result.kind === "done") {
			setDraft("");
			void refresh();
		}
	};

	return (
		<div className={styles.dispatchInteractive} data-dispatch-interactive="">
			{parsed.options.length > 0 ? (
				<div className={styles.dispatchOptions} data-dispatch-options="">
					{parsed.options.map((option) => (
						<Button
							className={styles.dispatchOption}
							data-dispatch-option={option.key}
							disabled={sending || option.own === true}
							hierarchy={option.selected ? "primary" : "secondary"}
							key={option.key}
							onClick={() => void sendKey(option.key, true)}
							title={option.own === true ? t("dispatchPromptComplex") : undefined}
						>
							{`${option.key}. ${option.label}`}
						</Button>
					))}
				</div>
			) : screen === undefined && capture.pending ? (
				<span className={styles.dispatchLoading}>
					<WorkingMark working />
					{t("dispatchLoadingScreen")}
				</span>
			) : (
				<>
					{parsed.truncated || parsed.multiSelect ? (
						<span className={styles.dispatchHint} data-dispatch-complex="">
							{t("dispatchPromptComplex")}
						</span>
					) : null}
					<pre className={styles.dispatchScreen} data-dispatch-screen="" data-selectable="">
						{screen === undefined || screen.trim() === "" ? t("dispatchScreenEmpty") : parsed.tail}
					</pre>
				</>
			)}
			<div className={styles.dispatchReplyRow} data-dispatch-reply-bar="">
				<Input
					aria-label={t("dispatchReplyPlaceholder")}
					className={styles.dispatchReplyInput}
					data-dispatch-reply=""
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
					data-dispatch-send=""
					disabled={sending || draft.trim() === ""}
					hierarchy="secondary"
					pending={sending}
					onClick={() => void sendText()}
				>
					{t("dispatchSend")}
				</Button>
				<Button data-dispatch-esc="" disabled={sending} hierarchy="tertiary" onClick={() => void sendKey("escape")}>
					{t("dispatchEsc")}
				</Button>
				<Button
					data-dispatch-refresh=""
					disabled={capture.pending || sending}
					hierarchy="tertiary"
					pending={capture.pending}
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
export function TemplatePick({
	templates,
	value,
	onPick,
}: {
	readonly templates: readonly DispatchTemplate[];
	readonly value: string;
	readonly onPick: (templateId: string) => void;
}) {
	const t = useT();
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
			<Dropdown.Trigger aria-label={t("dispatchTemplateField")} data-dispatch-template="">
				<Dropdown.Value />
				<Dropdown.Icon />
			</Dropdown.Trigger>
			<Dropdown.Portal>
				<Dropdown.Positioner>
					<Dropdown.Popup>
						<Dropdown.List>
							{options.map((option) => (
								<Dropdown.Item
									data-dispatch-template-option={option.value}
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
