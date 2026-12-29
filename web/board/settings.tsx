// A board's settings: its folder, how cards land, what runs around that, and its columns. Each change is written as it is
// made; a text once its field is left. Also the form that makes a board.

import { Button, Field, IconButton, Input, TextArea } from "@earendil-works/elanor-react";
import { uuidv7, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { Location } from "@earendil-works/pi-roam/v1/harness";
import {
	AddIcon,
	CheckRow,
	CloseSmallIcon,
	ConfirmPopover,
	ErrorLine,
	type MakeProps,
	PickRow,
	RowHeading,
	RowList,
	RowNote,
	useAction,
	useMakeState,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { LocationPicker } from "@earendil-works/pi-roam/v1/web/sessions";
import { useState } from "react";
import { ABANDONED, AT_ONCE_MAX, type BoardInput, type Config, STAGES, type Status } from "../../contract.ts";
import { messages } from "../../messages.ts";
import styles from "../board.module.css";
import type { BoardHeld } from "../board-hold.ts";
import { useT } from "../card-state.ts";
import { DispatchSettings } from "../rex/settings.tsx";

export function BoardMake({ workspace, onState, blocked }: MakeProps<BoardInput>) {
	const t = useT();
	const [location, setLocation] = useState<Location | null>(null);
	// A board without a folder is a board too: its cards get sessions and no worktrees.
	useMakeState(onState, () => ({ kind: "ready", input: location === null ? {} : { location } }), [location]);
	return (
		<div inert={blocked}>
			<RowList>
				<ValueRow
					control={
						<div className={styles.picker}>
							<LocationPicker
								empty={messages.message("chooseFolder")}
								look="row"
								onChange={setLocation}
								value={location}
								workspace={workspace}
							/>
						</div>
					}
					description={t("folderHelp")}
					label={t("folder")}
				/>
			</RowList>
		</div>
	);
}

export function BoardSettings({ workspace, held }: { workspace: WorkspaceId; held: BoardHeld }) {
	const t = useT();
	const action = useAction(held);
	const { config, location, statuses } = held.data.info;
	const edit = held.can.settings;
	const off = edit === undefined;
	const set = (change: Partial<Config>) => {
		if (edit !== undefined) void action.overlap((ctx) => edit.configure({ config: { ...config, ...change } }, ctx));
	};
	const setStatuses = (next: readonly Status[]) => {
		if (edit !== undefined) void action.overlap((ctx) => edit.configure({ statuses: [...next] }, ctx));
	};
	return (
		<div className={styles.settings} data-kanban-settings="">
			<ErrorLine text={action.error} />
			<section className={styles.block}>
				<RowHeading>{t("dispatchSection")}</RowHeading>
				<DispatchSettings held={held} key={`dispatch-${config.templates.length}-${config.defaultTemplate}`} />
			</section>
			<section className={styles.block}>
				<Field.Root>
					<Field.Label>{t("guide")}</Field.Label>
					<Field.Description>{t("guideHelp")}</Field.Description>
					<CommitText
						disabled={off}
						label={t("guide")}
						lines
						value={held.data.orchestrator.guide}
						onDone={(guide) => {
							if (edit !== undefined) void action.overlap((ctx) => edit.setGuide({ guide }, ctx));
						}}
					/>
				</Field.Root>
			</section>
			<RowList>
				<ValueRow
					control={
						<div className={styles.picker}>
							<LocationPicker
								empty={messages.message("chooseFolder")}
								look="row"
								{...(edit === undefined
									? {}
									: {
											onChange: (picked: Location | null) => {
												if (picked !== null)
													void action.overlap((ctx) => edit.configure({ location: picked }, ctx));
											},
										})}
								value={location}
								workspace={workspace}
							/>
						</div>
					}
					description={t("folderHelp")}
					label={t("folder")}
				/>
				<ValueRow
					control={
						<CommitText
							disabled={off}
							label={t("atOnce")}
							max={AT_ONCE_MAX}
							min={1}
							type="number"
							value={String(held.data.atOnce)}
							onDone={(text) => {
								const atOnce = Math.min(AT_ONCE_MAX, Math.max(1, Math.round(Number(text))));
								if (edit !== undefined && Number.isFinite(atOnce))
									void action.overlap((ctx) => edit.setAtOnce({ atOnce }, ctx));
							}}
						/>
					}
					description={t("atOnceHelp")}
					label={t("atOnce")}
				/>
				<CheckRow
					checked={config.paused}
					description={t("pauseHelp")}
					disabled={off}
					label={t("pause")}
					onChange={(paused) => set({ paused })}
				/>
				<ValueRow
					control={
						<CommitText
							disabled={off}
							label={t("base")}
							placeholder={t("baseDefault")}
							value={config.base}
							onDone={(base) => set({ base: base.trim() })}
						/>
					}
					label={t("base")}
				/>
				<PickRow
					label={t("shape")}
					options={(["squash", "merge", "rebase"] as const).map((value) => ({
						value,
						label: t(`shape_${value}`),
					}))}
					pending={action.pending}
					presentation="dropdown"
					value={config.shape}
					{...(off ? {} : { onPick: (shape: Config["shape"]) => set({ shape }) })}
				/>
				<PickRow
					label={t("publish")}
					options={(["local", "push", "pr"] as const).map((value) => ({
						value,
						label: t(`publish_${value}`),
					}))}
					pending={action.pending}
					presentation="dropdown"
					value={config.publish}
					{...(off ? {} : { onPick: (publish: Config["publish"]) => set({ publish }) })}
				/>
				<CheckRow
					checked={config.agentsLand}
					description={t("agentsLandHelp")}
					disabled={off}
					label={t("agentsLand")}
					onChange={(agentsLand) => set({ agentsLand })}
				/>
				<CheckRow
					checked={config.archiveSessions}
					disabled={off}
					label={t("archiveSessions")}
					onChange={(archiveSessions) => set({ archiveSessions })}
				/>
				<ValueRow
					control={
						<CommitText
							disabled={off}
							label={t("worktrees")}
							value={config.worktrees}
							onDone={(text) => set({ worktrees: text.trim() || ".worktrees" })}
						/>
					}
					description={t("worktreesHelp")}
					label={t("worktrees")}
				/>
			</RowList>
			<section className={styles.block}>
				<Field.Root>
					<Field.Label>{t("setup")}</Field.Label>
					<Field.Description>{t("setupHelp")}</Field.Description>
					<CommitText
						disabled={off}
						label={t("setup")}
						lines
						value={config.setup.join("\n")}
						onDone={(text) => set({ setup: linesOf(text) })}
					/>
				</Field.Root>
			</section>
			<section className={styles.block}>
				<Field.Root>
					<Field.Label>{t("checks")}</Field.Label>
					<Field.Description>{t("checksHelp")}</Field.Description>
					<CommitText
						disabled={off}
						label={t("checks")}
						lines
						value={config.checks.join("\n")}
						onDone={(text) => set({ checks: linesOf(text) })}
					/>
				</Field.Root>
			</section>
			<section className={styles.block}>
				<RowHeading>{t("columns")}</RowHeading>
				<RowNote>{t("columnsHelp")}</RowNote>
				{STAGES.map((stage) => {
					const mine = statuses.filter((status) => status.stage === stage);
					const columns = mine.filter((status) => status.id !== ABANDONED).length;
					return (
						<div className={styles.stage} key={stage}>
							<span>
								<span className={styles.stageDot} data-stage={stage} /> {t(`stage_${stage}`)}
							</span>
							<div>
								{mine.map((status) => (
									<span className={styles.columnName} key={status.id}>
										<CommitText
											disabled={off}
											label={t("columnName")}
											value={status.name}
											onDone={(name) => {
												if (name.trim() !== "")
													setStatuses(
														statuses.map((each) =>
															each.id === status.id ? { ...each, name: name.trim().slice(0, 60) } : each,
														),
													);
											}}
										/>
										{off || status.id === ABANDONED || columns === 1 ? null : (
											<ConfirmPopover
												act={t("deleteAction")}
												text={t("removeColumnText")}
												title={t("removeColumnTitle", status.name)}
												trigger={
													<IconButton
														aria-label={t("removeColumn", status.name)}
														density="compact"
														hierarchy="tertiary"
														semantic="negative"
														type="button"
													>
														<CloseSmallIcon />
													</IconButton>
												}
												onConfirm={async () => {
													setStatuses(statuses.filter((each) => each.id !== status.id));
												}}
											/>
										)}
									</span>
								))}
								{off ? null : (
									<Button
										density="compact"
										hierarchy="tertiary"
										iconStart={<AddIcon />}
										onClick={() =>
											setStatuses([...statuses, { id: uuidv7(), name: t(`stage_${stage}`), stage }])
										}
									>
										{t("addColumn")}
									</Button>
								)}
							</div>
						</div>
					);
				})}
			</section>
		</div>
	);
}

function linesOf(text: string): string[] {
	return text.split("\n").flatMap((line) => (line.trim() === "" ? [] : [line.trim()]));
}

/** A field written once it is left. Escape puts the saved text back. */
function CommitText({
	value,
	onDone,
	lines,
	label,
	type,
	min,
	max,
	...rest
}: {
	value: string;
	onDone: (text: string) => void;
	lines?: boolean;
	label: string;
	disabled: boolean;
	placeholder?: string;
	type?: "text" | "number";
	min?: number;
	max?: number;
}) {
	const [text, setText] = useState<string>();
	const shown = text ?? value;
	const commit = () => {
		if (text !== undefined && text !== value) onDone(text);
		setText(undefined);
	};
	const shared = {
		...rest,
		"aria-label": label,
		className: styles.commit,
		value: shown,
		onBlur: commit,
		onChange: (event: { currentTarget: { value: string } }) => setText(event.currentTarget.value),
	};
	if (type === "number") {
		return (
			<Field.Root className={styles.commit}>
				<Field.Control
					aria-label={label}
					disabled={rest.disabled}
					max={max}
					min={min}
					type="number"
					value={shown}
					onBlur={commit}
					onChange={(event) => setText(event.currentTarget.value)}
					onKeyDown={(event) => {
						if (event.key === "Enter") event.currentTarget.blur();
						if (event.key === "Escape") {
							event.preventDefault();
							setText(undefined);
						}
					}}
				/>
			</Field.Root>
		);
	}
	return lines ? (
		<TextArea
			{...shared}
			rows={Math.max(2, shown.split("\n").length)}
			onKeyDown={(event) => {
				if (event.key === "Escape") {
					event.preventDefault();
					setText(undefined);
				}
			}}
		/>
	) : (
		<Input
			{...shared}
			onKeyDown={(event) => {
				if (event.key === "Enter") event.currentTarget.blur();
				if (event.key === "Escape") {
					event.preventDefault();
					setText(undefined);
				}
			}}
		/>
	);
}
