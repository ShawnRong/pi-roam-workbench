// Shared Typora-like inline Markdown editor: blocks render live as Markdown, clicking any block opens its
// raw source inline at that position, pressing Enter renders completed lines immediately, and blurring
// renders everything back to clean prose. Used by both Task tickets and ADR documents.

import { MarkdownBlock, MarkdownRoot, useMarkdownBlocks } from "@earendil-works/elanor-markdown/react";
import { Field } from "@earendil-works/elanor-react";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { type KeyboardEvent, type MouseEvent, useLayoutEffect, useMemo, useRef, useState } from "react";
import styles from "./markdown-editor.module.css";
import { messages } from "./messages.ts";

/** Where the block being written sits in the text: from its first character to where its source ends. */
interface Written {
	readonly start: number;
	readonly end: number;
}

export interface MarkdownEditorProps {
	readonly label: string;
	readonly placeholder: string;
	readonly value: string;
	readonly maxLength: number;
	readonly editable: boolean;
	readonly disabled: boolean;
	readonly autoEdit?: boolean;
	readonly boxProps?: Record<string, string | undefined>;
	readonly inputProps?: Record<string, string | undefined>;
	readonly onChange: (next: string) => void;
	readonly onSubmit?: () => void;
	readonly onEscape?: () => void;
	readonly onPasteFiles?: (files: readonly File[]) => void;
}

/** Inline Typora-like Markdown field: rendered blocks, click-to-edit source, and character count footer. */
export function MarkdownEditor({
	label,
	placeholder,
	value,
	maxLength,
	editable,
	disabled,
	autoEdit,
	boxProps,
	inputProps,
	onChange,
	onSubmit,
	onEscape,
	onPasteFiles,
}: MarkdownEditorProps) {
	const { t } = useMessages(messages);
	return (
		<Field.Root>
			<Field.Label>{label}</Field.Label>
			<div className={styles.markdownBox} data-task-editable={editable ? "" : undefined}>
				<MarkdownRoot breaks>
					<EditorBlocks
						autoEdit={autoEdit}
						boxProps={boxProps}
						disabled={disabled}
						editable={editable}
						inputProps={inputProps}
						label={label}
						maxLength={maxLength}
						placeholder={placeholder}
						value={value}
						onChange={onChange}
						onEscape={onEscape}
						onPasteFiles={onPasteFiles}
						onSubmit={onSubmit}
					/>
				</MarkdownRoot>
				{editable ? (
					<div className={styles.markdownFoot}>
						<span className={styles.markdownCount}>{t("descriptionCount", value.length, maxLength)}</span>
					</div>
				) : null}
			</div>
		</Field.Root>
	);
}

function EditorBlocks({
	label,
	placeholder,
	value,
	maxLength,
	editable,
	disabled,
	autoEdit,
	boxProps,
	inputProps,
	onChange,
	onSubmit,
	onEscape,
	onPasteFiles,
}: MarkdownEditorProps) {
	const [written, setWritten] = useState<Written | null>(() =>
		autoEdit && editable && !disabled ? { start: 0, end: value.length } : null,
	);
	const body = useRef<HTMLDivElement>(null);

	const writeAtEnd = () => {
		const blocks = [...(body.current?.querySelectorAll<HTMLElement>("[data-md-start]") ?? [])];
		const last = blocks.at(-1) ?? null;
		setWritten(
			last === null
				? { start: value.length, end: value.length }
				: { start: Number(last.dataset.mdStart), end: Number(last.dataset.mdEnd) },
		);
	};

	const pressWriting = (event: MouseEvent<HTMLDivElement>) => {
		if (!editable || disabled) return;
		const pressed = event.target instanceof HTMLElement ? event.target : null;
		if (pressed === null || pressed.closest("textarea") !== null) return;
		const hit = pressed.closest<HTMLElement>("[data-md-start]");
		if (hit === null) {
			if (written !== null) return;
			event.preventDefault();
			writeAtEnd();
			return;
		}
		event.preventDefault();
		setWritten({ start: Number(hit.dataset.mdStart), end: Number(hit.dataset.mdEnd) });
	};

	const openWithKey = (event: KeyboardEvent<HTMLDivElement>) => {
		if (!editable || disabled || written !== null) return;
		if (event.key !== "Enter" && event.key !== " ") return;
		event.preventDefault();
		writeAtEnd();
	};

	return (
		// biome-ignore lint/a11y/useSemanticElements: renders live Markdown blocks with click-to-edit inline textarea.
		<div
			aria-label={label}
			aria-multiline
			aria-readonly={editable ? undefined : true}
			className={styles.markdownBody}
			ref={body}
			role="textbox"
			tabIndex={editable && !disabled ? 0 : undefined}
			{...boxProps}
			onKeyDown={editable ? openWithKey : undefined}
			onMouseDown={editable ? pressWriting : undefined}
		>
			{written === null ? (
				value.trim() === "" ? (
					<p className={styles.markdownEmpty}>{placeholder}</p>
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
						label={label}
						maxLength={maxLength}
						text={value.slice(written.start, written.end)}
						onChange={(text, atEnd) => {
							onChange(`${value.slice(0, written.start)}${text}${value.slice(written.end)}`);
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
							onEscape?.();
						}}
						onPasteFiles={onPasteFiles}
						onSubmit={onSubmit}
					/>
					<RenderedBlocks from={written.end} text={value.slice(written.end)} />
				</>
			)}
		</div>
	);
}

function RenderedBlocks({ text, from }: { readonly text: string; readonly from: number }) {
	const { settled, open } = useMarkdownBlocks(text);
	const blocks = useMemo(() => [...settled, ...open], [settled, open]);
	return (
		<>
			{blocks.map((block) => (
				<div
					className={styles.markdownBlock}
					data-md-end={from + block.start + block.source.length}
					data-md-start={from + block.start}
					key={from + block.start}
				>
					<MarkdownBlock block={block} />
				</div>
			))}
		</>
	);
}

function SourceField({
	text,
	disabled,
	maxLength,
	inputProps,
	label,
	onChange,
	onDone,
	onEscape,
	onSubmit,
	onPasteFiles,
}: {
	readonly text: string;
	readonly disabled: boolean;
	readonly maxLength: number;
	readonly inputProps?: Record<string, string | undefined>;
	readonly label: string;
	readonly onChange: (next: string, atEnd: boolean) => void;
	readonly onDone: () => void;
	readonly onEscape: () => void;
	readonly onSubmit?: () => void;
	readonly onPasteFiles?: (files: readonly File[]) => void;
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
			disabled={disabled}
			maxLength={maxLength}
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
				if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && onSubmit !== undefined) {
					event.preventDefault();
					onSubmit();
					return;
				}
				if (event.key !== "Escape") return;
				event.preventDefault();
				onEscape();
			}}
			onPaste={(event) => {
				if (onPasteFiles === undefined) return;
				const files = [...(event.clipboardData.files ?? [])];
				if (files.length === 0) return;
				event.preventDefault();
				onPasteFiles(files);
			}}
		/>
	);
}
