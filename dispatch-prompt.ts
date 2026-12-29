// Parsing a dispatched Rex pane's captured screen: trims the tail shown in the task sheet and pulls out numbered
// interactive choices (such as Claude Code's permission and question prompts) so a person can answer from the sheet.

import { DISPATCH_CAPTURE_MAX, type DispatchKey } from "./domain.ts";

/** How many lines from the end of a captured terminal screen the task sheet shows. */
const TAIL_LINES = 28;

/** One numbered choice seen in an interactive prompt on the terminal screen (e.g. `❯ 1. Yes`). */
export interface PromptOption {
	/** The digit key to press (`"1"`..`"9"`). */
	readonly key: DispatchKey;
	/** The option's label, without its marker or number. */
	readonly label: string;
	/** Whether the terminal's cursor marker (`❯`, `>`, `▸`) highlights this row. */
	readonly selected: boolean;
	/** Whether this choice opens a free-text entry ("Type something", "Other", "Chat about...") instead of confirming. */
	readonly own?: boolean;
}

/** What the task sheet renders from a captured Rex pane: the trimmed tail and any numbered choices. */
export interface ParsedDispatchPrompt {
	readonly tail: string;
	readonly options: readonly PromptOption[];
	/** True when the prompt shows signs of truncation (`… +`, `N more line`, `to expand`) so a digit could be unsafe. */
	readonly truncated: boolean;
	/** True when the prompt is multi-select (`[ ]`/`[x]` checkboxes) or multi-question (`to switch`/`to toggle`). */
	readonly multiSelect: boolean;
}

const OPTION_LINE = /^\s*([❯>▸])?\s*([1-9])\.\s+(.+?)\s*$/;
const CHECKBOX_LABEL = /^\[.?.?.?\]/;
const OWN_WORDS = /^(?:type something|other|chat about)\b/i;
const TRUNCATED_LINE = /\d+\s+more\s+line|…\s*\+|to expand/i;
const MULTI_FOOTER = /to switch|to toggle/i;

/** Trims a raw `rex capture --trim` output to its non-empty tail, capped to `maxChars` at a line boundary. */
export function trimCapture(raw: string, maxChars = DISPATCH_CAPTURE_MAX): string {
	const lines = raw.replace(/\r\n?/g, "\n").split("\n");
	let start = 0;
	while (start < lines.length && lines[start]?.trim() === "") start++;
	let end = lines.length;
	while (end > start && lines[end - 1]?.trim() === "") end--;
	let text = lines.slice(start, end).join("\n");
	if (text.length <= maxChars) return text;
	const slice = text.slice(text.length - maxChars);
	const nl = slice.indexOf("\n");
	text = nl >= 0 && nl < slice.length - 1 ? slice.slice(nl + 1) : slice;
	return text;
}

/**
 * Extracts the tail of a captured terminal screen and any interactive numbered menu near its bottom.
 *
 * Only recognizes a contiguous menu starting at `1.` where at least one row carries a selection marker (`❯`, `>`, `▸`),
 * so ordinary numbered lists in tool output are not mistaken for interactive prompts.
 */
export function parseDispatchPrompt(screen: string): ParsedDispatchPrompt {
	const normalized = trimCapture(screen);
	if (normalized === "") return { tail: "", options: [], truncated: false, multiSelect: false };
	const allLines = normalized.split("\n");
	const tailLines = allLines.slice(-TAIL_LINES);
	let first = 0;
	while (first < tailLines.length && tailLines[first]?.trim() === "") first++;
	const shown = tailLines.slice(first);
	const truncated = shown.some((line) => TRUNCATED_LINE.test(line));
	const footerMulti = shown.slice(-3).some((line) => MULTI_FOOTER.test(line));
	const extracted = extractOptions(shown);
	const multiSelect = footerMulti || extracted.hasCheckbox;
	return {
		tail: shown.join("\n"),
		options: truncated || multiSelect ? [] : extracted.options,
		truncated,
		multiSelect,
	};
}

function extractOptions(lines: readonly string[]): { options: PromptOption[]; hasCheckbox: boolean } {
	// Walk every contiguous `1., 2., ...` block in the tail and keep the last one that has a selection marker.
	let found: PromptOption[] = [];
	let current: PromptOption[] = [];
	let hasCheckbox = false;
	let currentCheckbox = false;
	let expected = 1;
	const commit = () => {
		if (current.length > 0 && current.some((opt) => opt.selected)) {
			found = current;
			hasCheckbox = currentCheckbox;
		}
		current = [];
		currentCheckbox = false;
		expected = 1;
	};
	for (const line of lines) {
		const match = OPTION_LINE.exec(line);
		if (match !== null) {
			const marker = match[1];
			const digit = Number(match[2]);
			const label = match[3] ?? "";
			const isBox = CHECKBOX_LABEL.test(label);
			const own = OWN_WORDS.test(label);
			const option: PromptOption = {
				key: String(digit) as DispatchKey,
				label,
				selected: marker !== undefined,
				...(own ? { own: true } : {}),
			};
			if (digit === 1) {
				commit();
				current = [option];
				currentCheckbox = isBox;
				expected = 2;
				continue;
			}
			if (digit === expected && digit <= 9) {
				current.push(option);
				if (isBox) currentCheckbox = true;
				expected++;
				continue;
			}
		}
		if (current.length > 0) commit();
	}
	commit();
	return { options: found, hasCheckbox };
}
