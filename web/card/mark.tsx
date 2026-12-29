// A card's highlighted mark as one pill — its word, its tone, and for a card waiting in review the quiet outline
// clock that says it is a person's turn. One component so the board, the card panel, To do, the overview and the
// changes page always draw the same mark.

import type { Mark } from "../../shared/cards.ts";
import styles from "../board.module.css";
import type { Tone } from "../card-state.ts";

/** The outline clock of a card in review: the same quiet mark the ADR log and task boards used. */
function ReviewClock() {
	return (
		<svg aria-hidden="true" fill="none" height="12" viewBox="0 0 16 16" width="12">
			<circle cx="8" cy="8" r="5.8" stroke="currentColor" strokeWidth="1.6" />
			<path d="M8 5.2V8l2 1.3" stroke="currentColor" strokeLinecap="round" strokeWidth="1.6" />
		</svg>
	);
}

/** One card mark: its label in a tone pill, with the review clock when the card waits in review. */
export function MarkBadge({ label, mark, tone }: { readonly label: string; readonly mark: Mark; readonly tone: Tone }) {
	return (
		<span className={styles.mark} data-mark={mark} data-tone={tone}>
			{mark === "review" ? <ReviewClock /> : null}
			{label}
		</span>
	);
}
