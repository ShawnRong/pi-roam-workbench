// What the board tells a card's agent by itself: the words sent into its Rex pane when landing hands the work back.
// Pure: the engine builds the message, the Rex dispatch sends it.

/** What an agent is told when landing hands the card back. */
export function handedBack(why: "conflict" | "checks" | "dirty", base: string, text: string): string {
	switch (why) {
		case "conflict":
			return `Landing stopped: ${text}\n\nMerge \`${base}\` into your branch, resolve the conflicts so that both changes keep working, test, and commit. The work is then offered for review again.`;
		case "checks":
			return `Landing stopped because a check failed on the result merged with \`${base}\` (your branch now contains it):\n\n${text}\n\nFix it, commit, and the work is offered for review again.`;
		case "dirty":
			return `Landing stopped. ${text}\n\nCommit what belongs to the card, remove what doesn't, and the work is offered for review again.`;
	}
}
