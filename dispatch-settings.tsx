// The Dispatch settings sheet: the dispatch templates the board keeps — each an agent CLI, the skills to invoke and
// words to add after the ticket — and which one a dispatch picks when none is chosen. A template's skills are edited
// as one comma-separated line and kept as the list the server builds the prompt from.

import { Button, Dropdown, Field, IconButton, Input, Stack, Text, TextArea } from "@earendil-works/elanor-react";
import {
	AddIcon,
	ConfirmPopover,
	DeleteIcon,
	ErrorLine,
	RowList,
	SwitchRow,
	useAction,
	useMessages,
	usePopup,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import type { DispatchTemplate } from "./contract.ts";
import {
	AGENT_CLIS,
	agentCliLabel,
	formatSkills,
	parseSkills,
	TEMPLATE_NAME_MAX,
	TEMPLATE_PROMPT_MAX,
} from "./domain.ts";
import { messages } from "./messages.ts";
import styles from "./task.module.css";
import type { TaskWrite } from "./task-form.tsx";

/** A template as the sheet edits it: its skills as the field's text until saved. */
interface Draft {
	readonly id: string;
	readonly name: string;
	readonly agent: string;
	readonly skills: string;
	readonly prompt: string;
}

/** How many templates this page has made: the id's tail, so each new one has its own key. */
let made = 0;

function newTemplateId(): string {
	made += 1;
	return `template-${Date.now().toString(36)}-${made}`;
}

/** The dispatch settings sheet: the template list, the one being edited, and the default's switch. */
export function DispatchSettingsSheet({
	templates,
	defaultTemplate,
	write,
	onClose,
}: {
	readonly templates: readonly DispatchTemplate[];
	readonly defaultTemplate: string;
	readonly write: TaskWrite;
	readonly onClose: () => void;
}) {
	const { t } = useMessages(messages);
	const action = useAction(write);
	const [drafts, setDrafts] = useState<Draft[]>(() =>
		templates.map((template) => ({
			id: template.id,
			name: template.name,
			agent: template.agent,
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
	const named = drafts.every((draft) => draft.name.trim() !== "");

	const add = () => {
		const id = newTemplateId();
		setDrafts((before) => [...before, { id, name: "", agent: AGENT_CLIS[0].id, skills: "", prompt: "" }]);
		setSelectedId(id);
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
		const next: DispatchTemplate[] = drafts.map((draft) => ({
			id: draft.id,
			name: draft.name.trim(),
			agent: draft.agent,
			skills: parseSkills(draft.skills),
			prompt: draft.prompt.trim(),
		}));
		const result = await action.run((ctx) =>
			write.saveDispatchTemplates({ templates: next, defaultTemplate: defaultId }, ctx),
		);
		if (result.kind === "done") onClose();
	};

	return (
		<Stack align="stretch" className={styles.form} gap="medium">
			<Text className={styles.settingsHint} data-task-settings-hint="">
				{t("dispatchSettingsHint")}
			</Text>
			<div className={styles.templateList} data-task-template-list="">
				{drafts.length === 0 ? (
					<Text className={styles.settingsHint} data-task-templates-empty="">
						{t("noTemplates")}
					</Text>
				) : (
					drafts.map((draft) => (
						<div
							className={styles.templateRow}
							data-task-template={draft.id}
							data-task-template-selected={draft.id === (selected?.id ?? "") ? "" : undefined}
							key={draft.id}
						>
							<button
								className={styles.templatePick}
								data-task-template-pick={draft.id}
								onClick={() => setSelectedId(draft.id)}
								type="button"
							>
								<span className={styles.templateName}>
									{draft.name.trim() === "" ? t("untitledTemplate") : draft.name.trim()}
								</span>
								<span className={styles.templateMeta}>
									{[agentCliLabel(draft.agent), formatSkills(parseSkills(draft.skills))]
										.filter((part) => part !== "")
										.join(" · ")}
								</span>
							</button>
							{draft.id === defaultId ? (
								<span className={styles.defaultChip} data-task-template-default-badge={draft.id}>
									{t("templateDefault")}
								</span>
							) : null}
							<ConfirmPopover
								act={t("deleteAction")}
								data={{ "data-task-template-confirm": draft.id }}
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
										data-task-template-remove={draft.id}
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
				<Button data-task-template-add="" hierarchy="secondary" iconStart={<AddIcon />} onClick={add}>
					{t("addTemplate")}
				</Button>
			</div>
			{selected === undefined ? null : (
				<div className={styles.templateEditor} data-task-template-editor={selected.id}>
					<Field.Root>
						<Field.Label>{t("templateNameField")}</Field.Label>
						<Input
							aria-label={t("templateNameField")}
							data-task-template-name=""
							disabled={busy}
							maxLength={TEMPLATE_NAME_MAX}
							placeholder={t("untitledTemplate")}
							value={selected.name}
							onChange={(event) => change({ name: event.currentTarget.value })}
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
								data-task-template-skills=""
								disabled={busy}
								placeholder={t("templateSkillsPlaceholder")}
								value={selected.skills}
								onChange={(event) => change({ skills: event.currentTarget.value })}
							/>
						</Field.Root>
					</div>
					<Field.Root>
						<Field.Label>{t("templatePromptField")}</Field.Label>
						<TextArea
							aria-label={t("templatePromptField")}
							data-task-template-prompt=""
							disabled={busy}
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
							data={{ "data-task-template-default": "" }}
							disabled={busy}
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
				<Button data-task-settings-cancel="" disabled={busy} hierarchy="tertiary" onClick={onClose}>
					{t("cancel")}
				</Button>
				<Button
					data-task-settings-save=""
					disabled={busy || !named}
					hierarchy="primary"
					pending={busy}
					onClick={() => void save()}
				>
					{t("save")}
				</Button>
			</div>
		</Stack>
	);
}

/** The agent CLI picker: Elanor's dropdown over the CLIs a dispatch knows, showing the picked one first. */
function AgentPick({ value, onChange }: { readonly value: string; readonly onChange: (agent: string) => void }) {
	const { t } = useMessages(messages);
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
			<Dropdown.Trigger aria-label={t("templateAgentField")} data-task-template-agent="">
				<Dropdown.Value />
				<Dropdown.Icon />
			</Dropdown.Trigger>
			<Dropdown.Portal>
				<Dropdown.Positioner>
					<Dropdown.Popup>
						<Dropdown.List>
							{options.map((option) => (
								<Dropdown.Item
									data-task-template-agent-option={option.value}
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
