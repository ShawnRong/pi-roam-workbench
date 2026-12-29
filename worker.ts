// The plugin in a session: the board's tools, what the session's agent is told of its card or its board, and the way
// words reach it.

import { contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import { WorkerRuntime } from "@earendil-works/pi-roam/v1/worker";
import { thingHarness, thingTools } from "@earendil-works/pi-roam/v1/worker/harness";
import { BoardKind } from "./contract.ts";
import { workbenchPlugin } from "./plugin.ts";
import { orchestratorSection } from "./shared/orchestrator.ts";
import { serveAdrTools } from "./worker/adr-tools.ts";
import { serveCardAgent } from "./worker/card-agent.ts";
import { attach, attachment, card, cards, comment, create, edit, make, start, templates } from "./worker/card-tools.ts";
import { answer, landFor, note, run, sendBack } from "./worker/orchestrator-tools.ts";

export default defineFacet((host, self) => {
	serveCardAgent(host);
	contribute(host, workbenchPlugin.id("section"), (part) => {
		const session = part.registry(WorkerRuntime).value.session;
		thingHarness(part, BoardKind, (things) => {
			/** What the orchestrator goes by, in every request: its memory is the board, not the conversation. */
			const leading = (): string | undefined => {
				for (const { ref, thing } of things) {
					const { orchestrator, cards, runs, info } = ref;
					if (orchestrator?.value.session !== session || cards === undefined) continue;
					return orchestratorSection({
						board: thing,
						guide: orchestrator.value.guide,
						runs: runs?.value ?? [],
						cards: cards.value,
						mayLand: info?.value.config.agentsLand === true,
						templates: info?.value.config.templates ?? [],
						defaultTemplate: info?.value.config.defaultTemplate ?? "",
					});
				}
				return undefined;
			};
			return {
				prompt: [{ key: "workbench_orchestrator", render: () => leading() }],
			};
		});
	});
	thingTools(self, BoardKind, {
		description:
			"Workbench boards: plan work as cards people and agents share, and start cards (each is dispatched to an " +
			"agent CLI in a Rex pane, in a git worktree of its own).",
		instructions: INSTRUCTIONS,
		tools: ({ here }) => [
			make(here),
			templates(),
			cards(),
			card(),
			create(),
			edit(),
			start(),
			comment(),
			attach(),
			attachment(),
			run(),
			sendBack(),
			answer(),
			landFor(),
			note(),
		],
	});
	serveAdrTools(self);
});

const INSTRUCTIONS = `A board has four stages: backlog, working, review, done. Starting a card dispatches a specialist agent CLI (chosen by the card's assigned Rex template) in a Rex pane, in a git worktree on a branch of its own; the agent commits there, people look at what it did and land it. A card in the column \`abandoned\` was given up by people: it is over, but not done, and cards waiting for it are broken until unlinked. Leave it alone.

To split up work like a dependency plan, make a parent card (\`begin: "backlog"\`) and its subtasks (\`parent: "#1"\`) in one \`create\` call. Say in each description everything its agent needs: it reads the card, not your conversation. Assign \`template\` (by id or name — inspect them with \`templates\`) to pick specialist roles such as Implementer, Reviewer, or Architect. Use \`blockedBy\` for real dependencies (\`#1\` is the first card of the same call): by default a dependency unblocks as soon as the prerequisite reaches **review** (and a single unmerged prerequisite automatically stacks its branch into the downstream worktree); add an id to \`requireDone\` only when the card must wait until the prerequisite is landed in the base branch. \`begin\` is \`now\`, \`when-unblocked\` or \`backlog\`: choose \`now\` or \`when-unblocked\` only for work you were asked to get done. The board lets only a few agents work at once and queues the rest by itself, so never wait for a place or start cards in portions.

A card's agent reports through its Rex pane (working, blocked on a prompt, finished, failed); when it finishes its card is offered for review. Comment on the card to reach it, \`send-back\` to return work in review, \`answer\` to settle a blocked prompt, and \`land-card\` where the board lets you land.`;
