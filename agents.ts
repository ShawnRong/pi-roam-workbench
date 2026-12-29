// What a dispatch runs and what it says: the agent CLI table (name → argv, with where the prompt goes) and the prompt
// the card, the template's role boundaries, skills, parent/upstream context, worktree, and notes make up.
// Pure: the server and the tests read the argv a dispatch sends without a Rex or an agent CLI.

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

/** One resolved prerequisite card (in Review or Done) handed as context to a card that waited for it. */
export interface PromptBefore {
	readonly number: number;
	readonly title: string;
	readonly summary: string;
	/** Stage of the prerequisite when this card started (`review` or `done`). */
	readonly stage?: string | undefined;
	/** Upstream git branch name when still live (e.g. in Review). */
	readonly branch?: string | undefined;
	/** True when this card's worktree branched directly from this upstream card's branch. */
	readonly branchedFrom?: boolean | undefined;
}

/** Parent plan/stage context when the dispatched card is a subtask. */
export interface PromptParent {
	readonly number: number;
	readonly title: string;
	readonly description?: string | undefined;
	readonly siblings?:
		| readonly { readonly number: number; readonly title: string; readonly stage: string }[]
		| undefined;
}

/** Role-card metadata from the assigned Rex dispatch template (Eta-style specialist boundaries). */
export interface PromptRole {
	readonly name?: string | undefined;
	readonly summary?: string | undefined;
	readonly owns?: readonly string[] | undefined;
	readonly doesNotOwn?: readonly string[] | undefined;
	readonly needsApproval?: readonly string[] | undefined;
}

/** One attachment materialized on disk so the external agent CLI can read it directly. */
export interface PromptAttachment {
	readonly name: string;
	readonly path: string;
	readonly mime: string;
}

/** Optional Rex 1.1 companion bridge block coordinates so the agent can report progress/ready/block/finish/attach. */
export interface PromptBridge {
	readonly sessionId: string;
	readonly blockId: string;
	readonly card: string;
}

/** What the prompt is built of: the card, the template's role/skills/words, parent & upstream context, and notes. */
export interface PromptParts {
	readonly task: { readonly number: number; readonly title: string; readonly description: string };
	readonly template: {
		readonly name?: string | undefined;
		readonly summary?: string | undefined;
		readonly owns?: readonly string[] | undefined;
		readonly doesNotOwn?: readonly string[] | undefined;
		readonly needsApproval?: readonly string[] | undefined;
		readonly skills: readonly string[];
		readonly prompt: string;
	};
	/** Extra words for this dispatch alone (the dispatch box's note). */
	readonly note?: string;
	/** Thread entries (comments, change requests, hand-backs) that have not reached the agent yet. */
	readonly notes?: readonly PromptNote[];
	/** Resolved prerequisite cards this card depended on (`blockedBy`, in Review or Done). */
	readonly before?: readonly PromptBefore[];
	/** Parent task context when this card is a subtask of a larger plan/epic. */
	readonly parent?: PromptParent | undefined;
	/** Card/comment attachments materialized inside `.pi-roam/attachments/` (gitignored). */
	readonly attachments?: readonly PromptAttachment[];
	/** Rex 1.1 bridge block when the companion Lua plugin is loaded in Rex. */
	readonly bridge?: PromptBridge | undefined;
	/**
	 * The ticket's Markdown file in the project folder, relative to it (`.pi-roam/issues/0007-fix-login.md`), when the
	 * board mirrored its tickets there: the prompt names it instead of pasting the description.
	 */
	readonly issueFile?: string | undefined;
	/**
	 * The worktree the agent works in, when the card has one: its branch, the project's main folder, and optional
	 * upstream branch it branched from (for stacked review dependencies).
	 */
	readonly worktree?:
		| { readonly branch: string; readonly project: string; readonly fromBranch?: string | undefined }
		| undefined;
	/** True when re-dispatching a card that already ran before (Eta carry-on framing). */
	readonly carryOn?: boolean | undefined;
	/** True to include Eta-style verification and reporting invariants (set by server dispatches). */
	readonly includeReportingInvariants?: boolean | undefined;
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

/** Eta-inspired verification and reporting invariants for delegated tasks. */
const REPORTING_INVARIANTS = [
	"## Verification & reporting",
	"",
	"- Verify each acceptance item using a concrete command, test, or inspection and report PASS, ISSUES, or BLOCKED with observed evidence; explicitly mark anything unverified as a GAP (a GAP never counts as PASS).",
	"- When reviewing or checking work, list every provable issue in one pass rather than stopping at the first one.",
	"- Keep your final summary concise and structured (what changed, how verified, any decisions or GAPs); do not retry the same failing path indefinitely — after one failed retry, record the exact blocker and stop.",
].join("\n");

/** Formats the specialist role section when the template defines a role card (`summary`, `owns`, `doesNotOwn`, `needsApproval`). */
function roleWords(
	template: PromptRole,
	task: { readonly number: number; readonly title: string },
	carryOn: boolean,
): string {
	const name = (template.name ?? "").trim();
	const summary = (template.summary ?? "").trim();
	const owns = (template.owns ?? []).map((item) => item.trim()).filter(Boolean);
	const doesNotOwn = (template.doesNotOwn ?? []).map((item) => item.trim()).filter(Boolean);
	const needsApproval = (template.needsApproval ?? []).map((item) => item.trim()).filter(Boolean);
	const hasRoleCard = summary !== "" || owns.length > 0 || doesNotOwn.length > 0 || needsApproval.length > 0;
	if (!hasRoleCard && !carryOn) return "";

	const lines: string[] = [];
	const identity = name === "" ? `the executor of task #${task.number}` : `${name} (executor of task #${task.number})`;
	if (carryOn) {
		lines.push(
			`You are ${identity}, resuming “${task.title}”. Check existing commits and files in this worktree before re-reading the whole repository, and address the follow-up feedback below without redoing completed work.`,
		);
	} else {
		lines.push(
			`You are ${identity}, “${task.title}”. This is an isolated run: you have no memory of the coordinator's chat, and everything you need is in this brief and the ticket files.`,
		);
	}
	if (summary !== "") lines.push("", `**Role:** ${summary}`);
	if (owns.length > 0) lines.push("", "**Owns:**", ...owns.map((item) => `- ${item}`));
	if (doesNotOwn.length > 0) lines.push("", "**Does not own:**", ...doesNotOwn.map((item) => `- ${item}`));
	if (needsApproval.length > 0) {
		lines.push("", "**Ask before acting on:**", ...needsApproval.map((item) => `- ${item}`));
	}
	return lines.join("\n");
}

/** Formats parent plan & sibling subtask context when this card is part of a larger task. */
function parentWords(parent: PromptParent): string {
	const lines = [`## Part of #${parent.number} ${parent.title}`];
	const desc = (parent.description ?? "").trim();
	if (desc !== "") {
		const clipped = desc.length > 800 ? `${desc.slice(0, 799)}…` : desc;
		lines.push("", clipped);
	}
	const siblings = parent.siblings ?? [];
	if (siblings.length > 0) {
		lines.push(
			"",
			"Other subtasks in this plan:",
			...siblings.map((sib) => `- #${sib.number} [${sib.stage}] ${sib.title}`),
		);
	}
	return lines.join("\n");
}

/**
 * What a dispatch hands the agent: the template's skills as slash triggers on the first line (a CLI's slash command
 * comes before the prompt), then optional role/carry-on framing, then the card (`#number title` + mirror path or
 * description), parent plan context, resolved upstream prerequisites (in Review or Done), materialized attachments,
 * worktree & stacked branch rules, Rex bridge instructions, verification invariants, the template's extra prompt,
 * pending thread comments/change requests, and this dispatch's one-off note.
 */
export function buildDispatchPrompt({
	task,
	template,
	note,
	notes = [],
	before = [],
	parent,
	attachments = [],
	bridge,
	issueFile,
	worktree,
	carryOn = false,
	includeReportingInvariants = false,
}: PromptParts): string {
	const parts: string[] = [];
	const skills = template.skills.map(skillTrigger).filter((trigger) => trigger !== "");
	if (skills.length > 0) parts.push(skills.join(" "));

	const role = roleWords(template, task, carryOn);
	if (role !== "") parts.push(role);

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
	if (parent !== undefined) parts.push(parentWords(parent));
	if (before.length > 0) {
		const lines = before.map((other) => {
			const summary = other.summary.trim();
			const meta: string[] = [];
			if (other.stage === "review") meta.push("in review");
			if (other.branch && other.branch.trim() !== "") {
				meta.push(other.branchedFrom ? `branched from \`${other.branch}\`` : `branch \`${other.branch}\``);
			}
			const tag = meta.length > 0 ? ` (${meta.join(", ")})` : "";
			return summary === ""
				? `- #${other.number} ${other.title}${tag}`
				: `- #${other.number} ${other.title}${tag}: ${summary}`;
		});
		const heading = before.some((other) => other.stage === "review")
			? "Prerequisite cards (in review or completed):"
			: "Completed prerequisite cards:";
		parts.push(`${heading}\n${lines.join("\n")}`);
	}
	if (attachments.length > 0) {
		const lines = attachments.map((item) => `- ${item.name} (${item.mime}): \`${item.path}\``);
		parts.push(`Attachments on this card (read them before starting):\n${lines.join("\n")}`);
	}
	if (worktree !== undefined) parts.push(worktreeWords(worktree.branch, worktree.project, worktree.fromBranch));
	if (bridge !== undefined) parts.push(bridgeWords(bridge));
	if (includeReportingInvariants) parts.push(REPORTING_INVARIANTS);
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

/** Instructions for reporting back through the Rex 1.1 companion bridge block (`rex block call`). */
export function bridgeWords(bridge: PromptBridge): string {
	const base = `rex block call -s ${bridge.sessionId} -b ${bridge.blockId}`;
	const id = JSON.stringify(bridge.card);
	return (
		`Workbench Rex bridge is active for card ${bridge.card}. You can report back to the board with \`rex block call\`:\n` +
		`- Progress: \`${base} progress '{"card":${id},"text":"<one short line>"}'\`\n` +
		`- Offer for review (after committing): \`${base} ready '{"card":${id},"summary":"<what changed and how tested>","screenshots":["<optional path>"]}'\`\n` +
		`- Done with no code changes: \`${base} finish '{"card":${id},"summary":"<result>"}'\`\n` +
		`- Wait on another card: \`${base} block '{"card":${id},"on":["<card-id>"]}'\`\n` +
		`- Attach a file: \`${base} attach '{"card":${id},"paths":["<path>"],"text":"<optional note>"}'\``
	);
}

/** What an agent in a card's worktree is told: where it works, optional stacked upstream branch, and landing rules. */
export function worktreeWords(branch: string, project: string, fromBranch?: string): string {
	const stacked =
		fromBranch !== undefined && fromBranch.trim() !== ""
			? ` This branch started from upstream branch \`${fromBranch}\` (currently in review), so its commits are already in your tree.`
			: "";
	return (
		`You work in a git worktree of your own, on the branch \`${branch}\` (a worktree of ${project}).${stacked} ` +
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
