// The board's dispatch templates: the list, the one being edited (an agent CLI, the skills to invoke and words to add
// after the ticket), and which one a dispatch picks when none is chosen. Saved together with its button.

import { Button, Dropdown, Field, IconButton, Input, Text, TextArea } from "@earendil-works/elanor-react";
import {
	AddIcon,
	ConfirmPopover,
	DeleteIcon,
	ErrorLine,
	RowList,
	SwitchRow,
	useAction,
	usePopup,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import type { DispatchTemplate } from "../../contract.ts";
import {
	AGENT_CLIS,
	agentCliLabel,
	formatLines,
	formatSkills,
	parseLines,
	parseSkills,
	TEMPLATE_NAME_MAX,
	TEMPLATE_PRESETS,
	TEMPLATE_PROMPT_MAX,
	TEMPLATE_SUMMARY_MAX,
	type TemplatePreset,
} from "../../domain.ts";
import type { BoardHeld } from "../board-hold.ts";
import { useT } from "../card-state.ts";
import styles from "./dispatch.module.css";

/** A template as the section edits it: its skills and role rules as text until saved. */
interface Draft {
	readonly id: string;
	readonly name: string;
	readonly agent: string;
	readonly summary: string;
	readonly owns: string;
	readonly doesNotOwn: string;
	readonly needsApproval: string;
	readonly skills: string;
	readonly prompt: string;
}

/** How many templates this page has made: the id's tail, so each new one has its own key. */
let made = 0;

function newTemplateId(): string {
	made += 1;
	return `template-${Date.now().toString(36)}-${made}`;
}

/** The dispatch templates section of a board's settings. */
export function DispatchSettings({
	held,
	onSaved,
}: {
	readonly held: BoardHeld;
	/** Called once the templates are saved, e.g. to close the sheet they were opened in. */
	readonly onSaved?: (() => void) | undefined;
}) {
	const t = useT();
	const action = useAction(held);
	const edit = held.can.settings;
	const templates = held.data.info.config.templates;
	const defaultTemplate = held.data.info.config.defaultTemplate;
	const [drafts, setDrafts] = useState<Draft[]>(() =>
		templates.map((template) => ({
			id: template.id,
			name: template.name,
			agent: template.agent,
			summary: template.summary ?? "",
			owns: formatLines(template.owns),
			doesNotOwn: formatLines(template.doesNotOwn),
			needsApproval: formatLines(template.needsApproval),
			skills: formatSkills(template.skills),
			prompt: template.prompt,
		})),
	);
	const [defaultId, setDefaultId] = useState(defaultTemplate);
	const [selectedId, setSelectedId] = useState(() => {
		if (defaultTemplate !== "" && templates.some((template) => template.id === defaultTemplate))
			return defaultTemplate;
		return templates[0]?.id ?? "";
	});
	const selected = drafts.find((draft) => draft.id === selectedId) ?? drafts[0];
	const busy = action.pending;
	const off = edit === undefined || edit.saveDispatchTemplates === undefined;
	const named = drafts.every((draft) => draft.name.trim() !== "");

	const add = () => {
		const id = newTemplateId();
		setDrafts((before) => [
			...before,
			{
				id,
				name: "",
				agent: AGENT_CLIS[0].id,
				summary: "",
				owns: "",
				doesNotOwn: "",
				needsApproval: "",
				skills: "",
				prompt: "",
			},
		]);
		setSelectedId(id);
	};
	const addPreset = (preset: TemplatePreset) => {
		const existing = drafts.find((draft) => draft.id === preset.id);
		if (existing !== undefined) {
			setSelectedId(existing.id);
			return;
		}
		const next: Draft = {
			id: preset.id,
			name: preset.name,
			agent: preset.agent,
			summary: preset.summary,
			owns: formatLines(preset.owns),
			doesNotOwn: formatLines(preset.doesNotOwn),
			needsApproval: formatLines(preset.needsApproval),
			skills: formatSkills(preset.skills),
			prompt: preset.prompt,
		};
		setDrafts((before) => [...before, next]);
		setSelectedId(preset.id);
		if (defaultId === "" && preset.id === "implementer") setDefaultId(preset.id);
	};
	const change = (patch: Partial<Omit<Draft, "id">>) => {
		if (selected === undefined) return;
		setDrafts((before) => before.map((draft) => (draft.id === selected.id ? { ...draft, ...patch } : draft)));
	};
	const remove = (id: string) => {
		const left = drafts.filter((draft) => draft.id !== id);
		setDrafts(left);
		if (defaultId === id) setDefaultId("");
		if (selectedId === id) setSelectedId(left[0]?.id ?? "");
	};
	const save = async () => {
		if (edit?.saveDispatchTemplates === undefined) return;
		const next: DispatchTemplate[] = drafts.map((draft) => {
			const summary = draft.summary.trim();
			const owns = parseLines(draft.owns);
			const doesNotOwn = parseLines(draft.doesNotOwn);
			const needsApproval = parseLines(draft.needsApproval);
			return {
				id: draft.id,
				name: draft.name.trim(),
				agent: draft.agent,
				skills: parseSkills(draft.skills),
				prompt: draft.prompt.trim(),
				...(summary === "" ? {} : { summary }),
				...(owns.length === 0 ? {} : { owns }),
				...(doesNotOwn.length === 0 ? {} : { doesNotOwn }),
				...(needsApproval.length === 0 ? {} : { needsApproval }),
			};
		});
		const result = await action.run((ctx) =>
			edit.saveDispatchTemplates({ templates: next, defaultTemplate: defaultId }, ctx),
		);
		if (result.kind === "done") onSaved?.();
	};

	return (
		<section className={styles.dispatchSettings} data-dispatch-settings="">
			<Text className={styles.settingsHint} data-dispatch-settings-hint="">
				{t("dispatchSettingsHint")}
			</Text>
			<div className={styles.templateList} data-template-list="">
				{drafts.length === 0 ? (
					<Text className={styles.settingsHint} data-template-templates-empty="">
						{t("noTemplates")}
					</Text>
				) : (
					drafts.map((draft) => (
						<div
							className={styles.templateRow}
							data-template={draft.id}
							data-template-selected={draft.id === (selected?.id ?? "") ? "" : undefined}
							key={draft.id}
						>
							<button
								className={styles.templatePick}
								data-template-pick={draft.id}
								onClick={() => setSelectedId(draft.id)}
								type="button"
							>
								<span className={styles.templateName}>
									{draft.name.trim() === "" ? t("untitledTemplate") : draft.name.trim()}
								</span>
								<span className={styles.templateMeta}>
									{[agentCliLabel(draft.agent), draft.summary.trim(), formatSkills(parseSkills(draft.skills))]
										.filter((part) => part !== "")
										.join(" · ")}
								</span>
							</button>
							{draft.id === defaultId ? (
								<span className={styles.defaultChip} data-template-default-badge={draft.id}>
									{t("templateDefault")}
								</span>
							) : null}
							<ConfirmPopover
								act={t("deleteAction")}
								data={{ "data-template-confirm": draft.id }}
								text={t("deleteTemplateText")}
								title={t(
									"deleteTemplateTitle",
									draft.name.trim() === "" ? t("untitledTemplate") : draft.name.trim(),
								)}
								trigger={
									<IconButton
										aria-label={t(
											"deleteTemplate",
											draft.name.trim() === "" ? t("untitledTemplate") : draft.name.trim(),
										)}
										data-template-remove={draft.id}
										density="compact"
										hierarchy="tertiary"
									>
										<DeleteIcon />
									</IconButton>
								}
								onConfirm={async () => {
									remove(draft.id);
								}}
							/>
						</div>
					))
				)}
			</div>
			<div className={styles.templateAdd}>
				<Button data-template-add="" disabled={off} hierarchy="secondary" iconStart={<AddIcon />} onClick={add}>
					{t("addTemplate")}
				</Button>
				{off ? null : (
					<div className={styles.presetRow} data-template-presets="">
						<span className={styles.presetLabel}>{t("templatePresetsHeading")}:</span>
						{TEMPLATE_PRESETS.map((preset) => {
							const has = drafts.some((draft) => draft.id === preset.id);
							return (
								<button
									className={styles.presetChip}
									data-preset={preset.id}
									data-preset-added={has ? "" : undefined}
									key={preset.id}
									onClick={() => addPreset(preset)}
									title={preset.summary}
									type="button"
								>
									{has ? preset.name : `+ ${preset.name}`}
								</button>
							);
						})}
					</div>
				)}
			</div>
			{selected === undefined ? null : (
				<div className={styles.templateEditor} data-template-editor={selected.id}>
					<Field.Root>
						<Field.Label>{t("templateNameField")}</Field.Label>
						<Input
							aria-label={t("templateNameField")}
							data-template-name=""
							disabled={busy || off}
							maxLength={TEMPLATE_NAME_MAX}
							placeholder={t("untitledTemplate")}
							value={selected.name}
							onChange={(event) => change({ name: event.currentTarget.value })}
						/>
					</Field.Root>
					<Field.Root>
						<Field.Label>{t("templateSummaryField")}</Field.Label>
						<Input
							aria-label={t("templateSummaryField")}
							data-template-summary=""
							disabled={busy || off}
							maxLength={TEMPLATE_SUMMARY_MAX}
							placeholder={t("templateSummaryPlaceholder")}
							value={selected.summary}
							onChange={(event) => change({ summary: event.currentTarget.value })}
						/>
					</Field.Root>
					<div className={styles.formMeta}>
						<Field.Root>
							<Field.Label>{t("templateAgentField")}</Field.Label>
							<AgentPick value={selected.agent} onChange={(agent) => change({ agent })} />
						</Field.Root>
						<Field.Root>
							<Field.Label>{t("templateSkillsField")}</Field.Label>
							<Input
								aria-label={t("templateSkillsField")}
								data-template-skills=""
								disabled={busy || off}
								placeholder={t("templateSkillsPlaceholder")}
								value={selected.skills}
								onChange={(event) => change({ skills: event.currentTarget.value })}
							/>
						</Field.Root>
					</div>
					<div className={styles.formMeta}>
						<Field.Root>
							<Field.Label>{t("templateOwnsField")}</Field.Label>
							<TextArea
								aria-label={t("templateOwnsField")}
								data-template-owns=""
								disabled={busy || off}
								placeholder={t("templateOwnsPlaceholder")}
								rows={3}
								value={selected.owns}
								onChange={(event) => change({ owns: event.currentTarget.value })}
							/>
						</Field.Root>
						<Field.Root>
							<Field.Label>{t("templateDoesNotOwnField")}</Field.Label>
							<TextArea
								aria-label={t("templateDoesNotOwnField")}
								data-template-does-not-own=""
								disabled={busy || off}
								placeholder={t("templateDoesNotOwnPlaceholder")}
								rows={3}
								value={selected.doesNotOwn}
								onChange={(event) => change({ doesNotOwn: event.currentTarget.value })}
							/>
						</Field.Root>
					</div>
					<Field.Root>
						<Field.Label>{t("templateNeedsApprovalField")}</Field.Label>
						<TextArea
							aria-label={t("templateNeedsApprovalField")}
							data-template-needs-approval=""
							disabled={busy || off}
							placeholder={t("templateNeedsApprovalPlaceholder")}
							rows={2}
							value={selected.needsApproval}
							onChange={(event) => change({ needsApproval: event.currentTarget.value })}
						/>
					</Field.Root>
					<Field.Root>
						<Field.Label>{t("templatePromptField")}</Field.Label>
						<TextArea
							aria-label={t("templatePromptField")}
							data-template-prompt=""
							disabled={busy || off}
							maxLength={TEMPLATE_PROMPT_MAX}
							placeholder={t("templatePromptPlaceholder")}
							rows={4}
							value={selected.prompt}
							onChange={(event) => change({ prompt: event.currentTarget.value })}
						/>
					</Field.Root>
					<RowList>
						<SwitchRow
							checked={defaultId === selected.id}
							data={{ "data-template-default": "" }}
							disabled={busy || off}
							label={t("templateDefaultLabel")}
							onChange={(on) => setDefaultId(on ? selected.id : "")}
						/>
					</RowList>
				</div>
			)}
			<div className={styles.formActions}>
				<div className={styles.formError}>
					<ErrorLine text={action.error} />
				</div>
				<Button
					data-template-save=""
					disabled={busy || off || !named}
					hierarchy="primary"
					pending={busy}
					onClick={() => void save()}
				>
					{t("save")}
				</Button>
			</div>
		</section>
	);
}

/** The agent CLI picker: Elanor's dropdown over the CLIs a dispatch knows, showing the picked one first. */
function AgentPick({ value, onChange }: { readonly value: string; readonly onChange: (agent: string) => void }) {
	const t = useT();
	const popup = usePopup();
	const options = AGENT_CLIS.map((cli) => ({ value: cli.id, label: cli.label }));
	return (
		<Dropdown.Root<string>
			items={options}
			open={popup.open}
			onOpenChange={popup.onOpenChange}
			value={value}
			onValueChange={(next) => {
				if (next !== null && next !== value) onChange(next);
			}}
		>
			<Dropdown.Trigger aria-label={t("templateAgentField")} data-template-agent="">
				<Dropdown.Value />
				<Dropdown.Icon />
			</Dropdown.Trigger>
			<Dropdown.Portal>
				<Dropdown.Positioner>
					<Dropdown.Popup>
						<Dropdown.List>
							{options.map((option) => (
								<Dropdown.Item
									data-template-agent-option={option.value}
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
