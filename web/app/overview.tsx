// Every board in a glance.

import { useLinks } from "@earendil-works/pi-roam/v1/web";
import { ABANDONED, type Card, STAGES } from "../../contract.ts";
import { WorkbenchIcon } from "../../icon.tsx";
import { inColumn, markOf } from "../../shared/cards.ts";
import { ColumnStageGlyph } from "../board/plan-view.tsx";
import styles from "../board.module.css";
import type { Boards, Found } from "../boards.tsx";
import { byIdOf } from "../card/actions.tsx";
import { MarkBadge } from "../card/mark.tsx";
import { shownOf, useT } from "../card-state.ts";
import { AddBoardButton } from "./add-board-button.tsx";

/** Every board as a row: how many cards each stage has, and those that move or need someone. */
export function Overview({ all }: { all: Boards }) {
	const t = useT();
	const links = useLinks();
	if (all.boards.length === 0)
		return (
			<div className={styles.nothing}>
				<WorkbenchIcon size={48} />
				<h1>{t("noBoards")}</h1>
				<p className={styles.quiet}>{t("noBoardsMore")}</p>
				<AddBoardButton />
			</div>
		);
	const live = (board: Found): Card[] => {
		const byId = byIdOf(board.held);
		return board.held.data.cards
			.filter((card) => !card.archived && card.stage !== "done" && !["none", "blocked"].includes(markOf(card, byId)))
			.slice(0, 12);
	};
	return (
		<div className={styles.overview}>
			<h1>{t("overview")}</h1>
			{all.boards.map((board) => {
				const target = { kind: "thing", workspace: board.workspace, thing: board.thing } as const;
				const byId = byIdOf(board.held);
				return (
					<section key={board.thing}>
						<header>
							<h2>
								<a href={links.href(target, { kind: "piece", piece: [] })}>{board.place}</a>
							</h2>
							{STAGES.map((stage) => (
								<span className={styles.overviewStat} key={stage}>
									<ColumnStageGlyph size={12} stage={stage} />
									<span>{t(`stage_${stage}`)}</span>
									<span className={styles.columnCount}>
										{board.held.data.info.statuses
											.filter((status) => status.stage === stage && status.id !== ABANDONED)
											.reduce((sum, status) => sum + inColumn(board.held.data.cards, status.id).length, 0)}
									</span>
								</span>
							))}
						</header>
						<div className={styles.liveCards}>
							{live(board).map((card) => {
								const state = shownOf(card, byId, t);
								return (
									<a
										className={styles.liveCard}
										href={links.href(target, { kind: "piece", piece: ["~card", card.id] })}
										key={card.id}
									>
										<span className={styles.todoHead}>
											{state.label === undefined ? (
												<span aria-hidden className={styles.spinner} />
											) : (
												<MarkBadge label={state.label} mark={state.mark} tone={state.tone} />
											)}
											<span className={styles.quiet}>#{card.number}</span>
										</span>
										<b>{card.title}</b>
										<span className={styles.cardLine}>{state.line}</span>
									</a>
								);
							})}
						</div>
					</section>
				);
			})}
		</div>
	);
}
