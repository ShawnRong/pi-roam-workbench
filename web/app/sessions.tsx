// The sessions of Pi that belong to no card.

import { Button, EmptyState, Skeleton } from "@earendil-works/elanor-react";
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	ErrorLine,
	NotAvailable,
	SearchField,
	TitleRow,
	useAction,
	useLinks,
	useSelection,
} from "@earendil-works/pi-roam/v1/web";
import { useMemo, useState } from "react";
import { CardSessions } from "../../contract.ts";
import styles from "../board.module.css";
import type { Boards } from "../boards.tsx";
import { ago, useT } from "../card-state.ts";
import { useNow } from "./me.ts";

/** The sessions of Pi that no card has, to look something up: the board shows the others. */
export function Sessions({ all, root }: { all: Boards; root: WorkspaceId }) {
	const t = useT();
	const links = useLinks();
	const list = useSelection(CardSessions, { workspace: root });
	const action = useAction(undefined);
	const now = useNow();
	const [text, setText] = useState("");
	const mine = useMemo(
		() => new Set(all.boards.flatMap((board) => [board.held.data.orchestrator.session as string | null])),
		[all],
	);
	const placeOf = useMemo(() => new Map(all.boards.map((board) => [board.workspace, board.place])), [all]);
	if (list.kind === "failed") return <ErrorLine text={list.error} />;
	if (list.kind === "unavailable") return <NotAvailable />;
	if (list.kind !== "ready") return <Skeleton data-sessions-loading="" />;
	const wanted = text.trim().toLowerCase();
	const rows = list.rows.filter((row) => !mine.has(row.row) && row.name.toLowerCase().includes(wanted));
	return (
		<div className={styles.todoList} data-kanban-sessions="">
			<TitleRow
				level={2}
				line={<span className={styles.quiet}>{t("otherSessionsMore")}</span>}
				name={t("otherSessions")}
			/>
			<SearchField
				autoFocus={false}
				clearLabel={t("clearSearch")}
				onChange={setText}
				placeholder={t("searchSessions")}
				value={text}
			/>
			{rows.length === 0 ? (
				<EmptyState.Root>
					<EmptyState.Body>
						<EmptyState.Copy>
							<EmptyState.Title level={2}>
								{wanted === "" ? t("noSessions") : t("noSessionMatches")}
							</EmptyState.Title>
						</EmptyState.Copy>
					</EmptyState.Body>
				</EmptyState.Root>
			) : null}
			<ol>
				{rows.map((row) => (
					<li key={row.row}>
						<a className={styles.todoRow} href={links.href({ kind: "workspace", workspace: row.row })}>
							<span className={styles.todoHead}>
								{row.attention === "working" ? <span aria-hidden className={styles.liveDot} /> : null}
								<b className={styles.grow}>{row.name}</b>
								<span className={styles.quiet}>{ago(row.touchedAt, now, t)}</span>
							</span>
							{placeOf.get(row.parent) === undefined ? null : (
								<span className={styles.quiet}>{placeOf.get(row.parent)}</span>
							)}
						</a>
					</li>
				))}
			</ol>
			{list.moreAfter ? (
				<Button
					density="compact"
					hierarchy="tertiary"
					pending={action.pending}
					onClick={() => void action.run((ctx) => list.more(ctx))}
				>
					{t("moreSessions")}
				</Button>
			) : null}
		</div>
	);
}
