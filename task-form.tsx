// The task sheets: New task (its title, status, agent and description) and a task's own sheet (the same fields,
// edited live). A form lives in the open sheet, so each opening starts clean; a save closes it once the write is in.

import { Button, Dropdown, Input, Stack, Text, TextArea } from "@earendil-works/elanor-react";
import { ErrorLine, type ThingViewProps, useAction, useMessages, usePopup } from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import type { TASK_READ, TaskKind } from "./contract.ts";
import { type BoardTask, TASK_STATUSES, type TaskStatus } from "./domain.ts";
import { STATUS_LABEL } from "./labels.ts";
import { messages } from "./messages.ts";
import styles from "./task.module.css";

/** What a task board's writer is: the tick's methods, none for a reader. */
export type TaskWrite = NonNullable<ThingViewProps<typeof TaskKind, typeof TASK_READ>["held"]["can"]["write"]>;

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
	const action = useAction(write);
	const [title, setTitle] = useState("");
	const [status, setStatus] = useState<TaskStatus>(initialStatus);
	const [agent, setAgent] = useState("");
	const [description, setDescription] = useState("");
	if (write === undefined) return null;
	const create = async () => {
		const asked = title.trim();
		if (asked === "") return;
		const result = await action.run((ctx) =>
			write.addTask({ title: asked, status, agent: agent.trim(), description: description.trim() }, ctx),
		);
		if (result.kind === "done") onClose();
	};
	return (
		<Stack gap="medium">
			<Stack gap="xSmall">
				<Text className={styles.fieldLabel}>{t("titleField")}</Text>
				<Input
					aria-label={t("titleField")}
					data-task-new-title=""
					disabled={action.pending}
					placeholder={t("titlePlaceholder")}
					value={title}
					onChange={(event) => setTitle(event.currentTarget.value)}
				/>
			</Stack>
			<Stack gap="xSmall">
				<Text className={styles.fieldLabel}>{t("statusField")}</Text>
				<StatusPick label={t("statusField")} marker="new" value={status} onPick={setStatus} />
			</Stack>
			<Stack gap="xSmall">
				<Text className={styles.fieldLabel}>{t("agentField")}</Text>
				<Input
					aria-label={t("agentField")}
					data-task-new-agent=""
					disabled={action.pending}
					placeholder={t("agentPlaceholder")}
					value={agent}
					onChange={(event) => setAgent(event.currentTarget.value)}
				/>
			</Stack>
			<Stack gap="xSmall">
				<Text className={styles.fieldLabel}>{t("descriptionField")}</Text>
				<TextArea
					aria-label={t("descriptionField")}
					data-task-new-description=""
					disabled={action.pending}
					placeholder={t("descriptionPlaceholder")}
					rows={4}
					value={description}
					onChange={(event) => setDescription(event.currentTarget.value)}
				/>
			</Stack>
			<Button
				data-task-new-submit=""
				disabled={title.trim() === ""}
				hierarchy="primary"
				pending={action.pending}
				onClick={() => void create()}
			>
				{t("create")}
			</Button>
			<ErrorLine text={action.error} />
		</Stack>
	);
}

/** A task's own sheet: its fields, changed with Save for a writer, or shown plain to a reader. */
export function TaskForm({
	task,
	write,
	onClose,
}: {
	readonly task: BoardTask;
	readonly write: TaskWrite | undefined;
	readonly onClose: () => void;
}) {
	const { t } = useMessages(messages);
	const action = useAction(write);
	const [title, setTitle] = useState(task.title);
	const [status, setStatus] = useState<TaskStatus>(task.status);
	const [agent, setAgent] = useState(task.agent);
	const [description, setDescription] = useState(task.description);
	const editable = write !== undefined;
	const save = async () => {
		if (write === undefined) return;
		const asked = title.trim();
		if (asked === "") return;
		const result = await action.run((ctx) =>
			write.updateTask(
				{
					number: task.number,
					title: asked,
					status,
					agent: agent.trim(),
					description: description.trim(),
				},
				ctx,
			),
		);
		if (result.kind === "done") onClose();
	};
	return (
		<Stack gap="medium">
			<Stack gap="xSmall">
				<Text className={styles.fieldLabel}>{t("titleField")}</Text>
				<Input
					aria-label={t("titleField")}
					data-task-edit-title=""
					disabled={!editable || action.pending}
					placeholder={t("titlePlaceholder")}
					value={title}
					onChange={(event) => setTitle(event.currentTarget.value)}
				/>
			</Stack>
			<Stack gap="xSmall">
				<Text className={styles.fieldLabel}>{t("statusField")}</Text>
				{editable ? (
					<StatusPick label={t("statusField")} marker="edit" value={status} onPick={setStatus} />
				) : (
					<Text data-task-edit-status={task.status}>{t(STATUS_LABEL[task.status])}</Text>
				)}
			</Stack>
			<Stack gap="xSmall">
				<Text className={styles.fieldLabel}>{t("agentField")}</Text>
				<Input
					aria-label={t("agentField")}
					data-task-edit-agent=""
					disabled={!editable || action.pending}
					placeholder={t("agentPlaceholder")}
					value={agent}
					onChange={(event) => setAgent(event.currentTarget.value)}
				/>
			</Stack>
			<Stack gap="xSmall">
				<Text className={styles.fieldLabel}>{t("descriptionField")}</Text>
				<TextArea
					aria-label={t("descriptionField")}
					data-task-edit-description=""
					disabled={!editable || action.pending}
					placeholder={t("descriptionPlaceholder")}
					rows={5}
					value={description}
					onChange={(event) => setDescription(event.currentTarget.value)}
				/>
			</Stack>
			{editable ? (
				<Button
					data-task-save=""
					disabled={title.trim() === ""}
					hierarchy="primary"
					pending={action.pending}
					onClick={() => void save()}
				>
					{t("save")}
				</Button>
			) : null}
			<ErrorLine text={action.error} />
		</Stack>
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
	readonly marker: string;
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
