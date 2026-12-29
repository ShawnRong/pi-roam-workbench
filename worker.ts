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
import { attach, attachment, card, cards, comment, create, edit, make, start } from "./worker/card-tools.ts";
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

const INSTRUCTIONS = `A board has four stages: backlog, working, review, done. Starting a card dispatches an agent CLI to it in a Rex pane, in a git worktree on a branch of its own; the agent commits there, people look at what it did and land it. A card in the column \`abandoned\` was given up by people: it is over, but not done, and cards waiting for it still wait. Leave it alone.

To split up work, make several cards in one create call. Say in each description everything its agent needs: it reads the card, not your conversation. Use blockedBy for real dependencies only (\`#1\` is the first card of the same call); a card starts from what its blockers landed. begin is \`now\`, \`when-unblocked\` or \`backlog\` (a person decides): choose \`now\` only for work you were asked to get done. The board lets only a few agents work at once and queues the rest by itself, so never wait for a place or start cards in portions.

A card's agent reports through its Rex pane (working, blocked on a prompt, finished, failed); when it finishes its card is offered for review. Comment on the card to reach it, \`send-back\` to return work in review, \`answer\` to settle a blocked prompt, and \`land-card\` where the board lets you land.`;
