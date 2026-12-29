// What a dispatch runs and what it says: the agent CLI table (name → argv, with where the prompt goes) and the prompt
// the card, the template's skills and extra words make up. Pure: the server and the tests read the argv a dispatch
// sends without a Rex or an agent CLI.

import { ISSUES_DIR } from "./domain.ts";

/** One command to run: the program and its arguments, the prompt among them. */
export interface AgentCommand {
	readonly command: string;
	readonly args: readonly string[];
}

/** One piece of thread text that goes to the agent with this dispatch (a comment or a change request). */
export interface PromptNote {
	/** Who wrote it: a person's name, "the board", "the orchestrator". */
	readonly from: string;
	readonly text: string;
}

/** What the prompt is built of: the card, the template's skills and words, and this dispatch's own notes. */
export interface PromptParts {
	readonly task: { readonly number: number; readonly title: string; readonly description: string };
	readonly template: { readonly skills: readonly string[]; readonly prompt: string };
	/** Extra words for this dispatch alone (the dispatch box's note). */
	readonly note?: string;
	/** Thread entries (comments, change requests, hand-backs) that have not reached the agent yet. */
	readonly notes?: readonly PromptNote[];
	/**
	 * The ticket's Markdown file in the project folder, relative to it (`.pi-roam/issues/0007-fix-login.md`), when the
	 * board mirrored its tickets there: the prompt names it instead of pasting the description.
	 */
	readonly issueFile?: string | undefined;
	/**
	 * The worktree the agent works in, when the card has one: its branch and the project's main folder. The agent is
	 * told to commit its work there and leave merging to the board.
	 */
	readonly worktree?: { readonly branch: string; readonly project: string } | undefined;
}

/** The command an agent CLI runs with `prompt`: none for a CLI this build does not know. */
export function agentCommand(agent: string, prompt: string): AgentCommand | undefined {
	switch (agent) {
		case "claude":
			// Claude Code's interactive CLI: `--permission-mode default` keeps its permission prompts (design §6).
			return { command: "claude", args: ["--permission-mode", "default", prompt] };
		case "pi":
			return { command: "pi", args: [prompt] };
		case "agy":
			// Antigravity's interactive CLI: `--prompt-interactive` runs the initial prompt and keeps the session open.
			return { command: "agy", args: ["--prompt-interactive", prompt] };
		default:
			return undefined;
	}
}

/**
 * What a dispatch hands the agent: the template's skills as slash triggers on the first line (a CLI's slash command
 * comes before the prompt), then the card — its `#number title`, then its Markdown description or, when the board
 * mirrored it, the path of its file there and of the board's other tickets — then where it works (its worktree),
 * then the template's extra prompt, then the pending thread entries and this dispatch's note, in that order, each
 * only when it has words.
 */
export function buildDispatchPrompt({ task, template, note, notes = [], issueFile, worktree }: PromptParts): string {
	const parts: string[] = [];
	const skills = template.skills.map(skillTrigger).filter((trigger) => trigger !== "");
	if (skills.length > 0) parts.push(skills.join(" "));
	parts.push(`#${task.number} ${task.title}`);
	const file = (issueFile ?? "").trim();
	if (file !== "") {
		parts.push(
			`The full issue is in \`${file}\` in this folder. Read it before you start.\n\n` +
				`All the board's tickets are mirrored in \`${ISSUES_DIR}/\` (see \`${ISSUES_DIR}/INDEX.md\`); ` +
				`search them with \`grep -rn "<keyword>" ${ISSUES_DIR}\`.`,
		);
	} else {
		const description = task.description.trim();
		if (description !== "") parts.push(description);
	}
	if (worktree !== undefined) parts.push(worktreeWords(worktree.branch, worktree.project));
	const extra = template.prompt.trim();
	if (extra !== "") parts.push(extra);
	for (const said of notes) {
		const text = said.text.trim();
		if (text !== "") parts.push(`${said.from}:\n\n${text}`);
	}
	const said = (note ?? "").trim();
	if (said !== "") parts.push(said);
	return parts.join("\n\n");
}

/** What an agent in a card's worktree is told: where it works and that the board merges. */
export function worktreeWords(branch: string, project: string): string {
	return (
		`You work in a git worktree of your own, on the branch \`${branch}\` (a worktree of ${project}). ` +
		"Commit your work there as you go; the board merges it when a person lands the card. " +
		"Don't merge into the base branch, push, or remove the worktree yourself, and leave the project's main checkout alone. " +
		"If instructions such as AGENTS.md reach you from both folders, your worktree's copy counts."
	);
}

/** A skill as the CLI's trigger: `/pstack:poteto-mode`, whether it was written with its slash or not. */
export function skillTrigger(skill: string): string {
	const trimmed = skill.trim();
	if (trimmed === "") return "";
	return trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
}
