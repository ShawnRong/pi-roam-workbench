// Shared Linear/Eta-inspired geometric stage glyphs for column headers, list rows, Plan nodes, pickers, and cards.

import type { Card, CardId } from "../../contract.ts";
import { graphOf, isAbandoned, isDone } from "../../shared/cards.ts";
import styles from "../board/plan.module.css";

/** Geometric stage glyph for column headers, pickers, and task cards. */
export function ColumnStageGlyph({
	stage,
	waiting = false,
	size = 14,
}: {
	readonly stage: "backlog" | "working" | "review" | "done" | "failed" | "abandoned";
	readonly waiting?: boolean;
	readonly size?: number;
}) {
	return (
		<span aria-hidden className={styles.glyph} data-kind={stage}>
			<svg fill="none" height={size} viewBox="0 0 16 16" width={size}>
				<title>{stage}</title>
				{stage === "done" ? (
					<>
						<circle cx="8" cy="8" fill="currentColor" r="6.25" />
						<path
							d="M5.3 8.1 7.1 9.9 10.7 6"
							stroke="var(--semantic-color-background-canvas)"
							strokeLinecap="round"
							strokeLinejoin="round"
							strokeWidth="1.6"
						/>
					</>
				) : stage === "review" ? (
					<>
						<circle cx="8" cy="8" r="5.75" stroke="currentColor" strokeWidth="1.5" />
						<circle cx="8" cy="8" fill="currentColor" r="2.5" />
					</>
				) : stage === "working" ? (
					<>
						<circle cx="8" cy="8" r="5.75" stroke="currentColor" strokeWidth="1.5" />
						<path d="M8 2.25a5.75 5.75 0 0 1 0 11.5V2.25Z" fill="currentColor" />
					</>
				) : stage === "failed" ? (
					<>
						<circle cx="8" cy="8" r="5.75" stroke="currentColor" strokeWidth="1.5" />
						<path
							d="M5.8 5.8 10.2 10.2M10.2 5.8 5.8 10.2"
							stroke="currentColor"
							strokeLinecap="round"
							strokeWidth="1.5"
						/>
					</>
				) : stage === "abandoned" ? (
					<>
						<circle cx="8" cy="8" r="5.75" stroke="currentColor" strokeWidth="1.4" />
						<path d="M5.4 10.6 10.6 5.4" stroke="currentColor" strokeLinecap="round" strokeWidth="1.4" />
					</>
				) : (
					<circle
						cx="8"
						cy="8"
						r="5.75"
						stroke="currentColor"
						strokeDasharray={waiting ? "2.2 2.2" : undefined}
						strokeWidth="1.5"
					/>
				)}
			</svg>
		</span>
	);
}

/** Compact status glyph representing a card's workflow stage/health. */
export function StageGlyph({
	card,
	byId,
	size = 14,
}: {
	readonly card: Card;
	readonly byId: ReadonlyMap<CardId, Card>;
	readonly size?: number;
}) {
	const kind =
		card.problem !== null
			? "failed"
			: isAbandoned(card)
				? "abandoned"
				: isDone(card)
					? "done"
					: card.stage === "review"
						? "review"
						: card.stage === "working" || card.run === "busy"
							? "working"
							: "backlog";
	const waiting = kind === "backlog" && graphOf(byId).gate(card.id).state !== "resolved";
	return <ColumnStageGlyph size={size} stage={kind} waiting={waiting} />;
}
