// Pi's Inbox in the app: every request waiting for the reader, answered right here with the form its plugin gives it,
// and those already closed — and beside them, the cards offered for review: land one, or say what to change. Review
// waits are the board's own state (a card in Review, not landed), so they can never be stale.

import { Markdown } from "@earendil-works/elanor-markdown/react";
import { Button, EmptyState, IconButton, Skeleton } from "@earendil-works/elanor-react";
import { type RequestId, RequestInbox, type RequestView } from "@earendil-works/pi-roam/v1";
import {
	ArrowBackIcon,
	ErrorLine,
	InboxIcon,
	NotAvailable,
	RequestSheet,
	useAction,
	useHeld,
	useLinks,
	useNarrowViewport,
	useRequest,
} from "@earendil-works/pi-roam/v1/web";
import { useEffect, useRef, useState } from "react";
import type { Card } from "../../contract.ts";
import { BoardApp } from "../../contract.ts";
import { isDone } from "../../shared/cards.ts";
import styles from "../board.module.css";
import type { Boards, Found } from "../boards.tsx";
import { Changes } from "../card/card-panel.tsx";
import { ago, useT } from "../card-state.ts";
import { Choice } from "../parts/choice.tsx";
import { useNow } from "./me.ts";

const REVISION = ["revision"] as const;
const PAGE = 50;

type Page = { readonly rows: readonly RequestView[]; readonly next?: RequestId | undefined };

function useInboxHold() {
	const hold = useHeld(RequestInbox, {}, REVISION);
	const held = hold.kind === "ready" ? hold.held : undefined;
	return { hold, held, plain: held?.plain, revision: held?.data.revision };
}

/** How many requests wait for the reader. */
export function useInboxCount(): number {
	const { held, plain, revision } = useInboxHold();
	const [count, setCount] = useState(0);
	const action = useAction(held);
	const run = useRef(action.overlap);
	run.current = action.overlap;
	// biome-ignore lint/correctness/useExhaustiveDependencies: a new revision says to count again.
	useEffect(() => {
		if (plain === undefined) return;
		let current = true;
		void run
			.current((ctx) => plain.count({}, ctx))
			.then((result) => {
				if (current && result.kind === "done") setCount(result.value);
			});
		return () => {
			current = false;
		};
	}, [plain, revision]);
	return count;
}

/** Every card offered for review across all boards the reader may see. */
export function waitingReviewsOf(all: Boards): { readonly board: Found; readonly card: Card }[] {
	return all.boards.flatMap((board) =>
		board.held.data.cards
			.filter(
				(card) =>
					!card.archived && card.stage === "review" && card.job === null && card.problem === null && !isDone(card),
			)
			.map((card) => ({ board, card })),
	);
}

export function InboxScreen({
	all,
	request,
	onPick,
}: {
	readonly all: Boards;
	readonly request: RequestId | undefined;
	readonly onPick: (request: RequestId | undefined) => void;
}) {
	const t = useT();
	const narrow = useNarrowViewport();
	const { hold, held, plain, revision } = useInboxHold();
	const [closed, setClosed] = useState(false);
	const [page, setPage] = useState<{ readonly closed: boolean; readonly value: Page }>();
	const action = useAction(held);
	const run = useRef(action.overlap);
	run.current = action.overlap;
	/** Rows already loaded are read again whole, so More stays opened up through a new revision. */
	const wanted = useRef(PAGE);
	const load = (closed: boolean) => {
		if (plain === undefined) return () => {};
		let current = true;
		void run
			.current(async (ctx) => {
				const rows: RequestView[] = [];
				let next: RequestId | undefined;
				do {
					const after = next === undefined ? {} : { after: next };
					const got: Page = closed
						? await plain.page({ closed: true, limit: PAGE, ...after }, ctx)
						: await plain.actionablePage({ limit: PAGE, ...after }, ctx);
					rows.push(...got.rows);
					next = got.next;
				} while (next !== undefined && rows.length < wanted.current);
				return { rows, next };
			})
			.then((result) => {
				if (current && result.kind === "done") setPage({ closed, value: result.value });
			});
		return () => {
			current = false;
		};
	};
	const loads = useRef(load);
	loads.current = load;
	// biome-ignore lint/correctness/useExhaustiveDependencies: a new revision says to read the list again.
	useEffect(() => loads.current(closed), [plain, revision, closed]);
	const state = useRequest(request);
	const now = useNow();
	const [review, setReview] = useState<string | undefined>(undefined);
	/** The cards waiting for review, across every board the reader may see. */
	const waiting = closed ? [] : waitingReviewsOf(all);
	const offered = waiting.find((each) => keyOf(each.board, each.card) === review);
	const shown = review !== undefined && offered !== undefined;
	if (hold.kind === "failed") return <ErrorLine text={hold.error} />;
	if (hold.kind === "unavailable") return <NotAvailable />;
	if (hold.kind === "loading") return <Skeleton data-inbox-loading="" />;
	const rows = page?.closed === closed ? page.value.rows : undefined;
	return (
		<div className={styles.todo} data-kanban-inbox="">
			{narrow && (request !== undefined || shown) ? null : (
				<div className={styles.todoList}>
					<h1>{t("inbox")}</h1>
					<Choice
						label={t("inbox")}
						options={[
							{ value: "waiting", label: t("inboxWaiting") },
							{ value: "closed", label: t("inboxClosed") },
						]}
						value={closed ? "closed" : "waiting"}
						onChange={(next) => {
							wanted.current = PAGE;
							setClosed(next === "closed");
							onPick(undefined);
						}}
					/>
					<ErrorLine text={action.error} />
					{closed || waiting.length === 0 ? null : (
						<ol data-inbox-reviews="">
							{waiting.map((each) => (
								<li key={keyOf(each.board, each.card)}>
									<button
										aria-current={review === keyOf(each.board, each.card) ? "true" : undefined}
										className={styles.todoRow}
										data-review={each.card.id}
										onClick={() => {
											onPick(undefined);
											setReview(keyOf(each.board, each.card));
										}}
										type="button"
									>
										<span className={styles.todoHead}>
											<InboxIcon />
											<span className={styles.quiet}>
												{each.board.place} #{each.card.number}
											</span>
											<span className={styles.grow} />
											<span className={styles.quiet}>{ago(each.card.changedAt, now, t)}</span>
										</span>
										<b>{t("inboxReview", each.card.title)}</b>
									</button>
								</li>
							))}
						</ol>
					)}
					{rows?.length === 0 && waiting.length === 0 ? (
						<EmptyState.Root>
							<EmptyState.Body>
								<EmptyState.Copy>
									<EmptyState.Title level={2}>{t(closed ? "inboxNoClosed" : "todoEmpty")}</EmptyState.Title>
								</EmptyState.Copy>
							</EmptyState.Body>
						</EmptyState.Root>
					) : null}
					<ol>
						{rows?.map((row) => {
							const Icon = state.iconFor(row) ?? InboxIcon;
							return (
								<li key={row.request}>
									<button
										aria-current={row.request === request ? "true" : undefined}
										className={styles.todoRow}
										data-request={row.request}
										onClick={() => {
											setReview(undefined);
											onPick(row.request);
										}}
										type="button"
									>
										<span className={styles.todoHead}>
											<Icon />
											<span className={styles.quiet}>{sourceOf(row, all)}</span>
											<span className={styles.grow} />
											<span className={styles.quiet}>{ago(row.outcome?.at ?? row.raisedAt, now, t)}</span>
										</span>
										<b>{state.renderDescription(row)}</b>
										{row.outcome === null ? null : (
											<span className={styles.cardLine}>{t(`outcome_${row.outcome.kind}`)}</span>
										)}
									</button>
								</li>
							);
						})}
					</ol>
					{page?.closed === closed && page.value.next !== undefined ? (
						<button
							className={styles.textButton}
							onClick={() => {
								wanted.current += PAGE;
								loads.current(closed);
							}}
							type="button"
						>
							{t("moreSessions")}
						</button>
					) : null}
				</div>
			)}
			{shown && offered !== undefined ? (
				<ReviewPanel
					key={keyOf(offered.board, offered.card)}
					board={offered.board}
					card={offered.card}
					onClose={() => setReview(undefined)}
				/>
			) : null}
			{request === undefined ? null : (
				<section className={styles.panel} data-inbox-request={request}>
					<header className={styles.panelHead}>
						<IconButton
							aria-label={t("close")}
							density="compact"
							hierarchy="tertiary"
							type="button"
							onClick={() => onPick(undefined)}
						>
							<ArrowBackIcon />
						</IconButton>
						{state.shown === undefined ? null : <Origin all={all} view={state.shown} />}
					</header>
					<div className={styles.details}>
						{state.unavailable ? (
							<p className={styles.empty}>{t("inboxGone")}</p>
						) : (
							<RequestSheet requester={null} state={state} />
						)}
					</div>
				</section>
			)}
		</div>
	);
}

/** The key of a review under way: its board and its card. */
function keyOf(board: Found, card: Card): string {
	return `${board.thing}:${card.id}`;
}

/** The board whose orchestrator session a request comes from; none for any other. */
function boardOf(view: RequestView, all: Boards): Found | undefined {
	const session = view.conversation?.session;
	if (session === undefined) return undefined;
	return all.boards.find((board) => board.held.data.orchestrator.session === session);
}

function sourceOf(view: RequestView, all: Boards): string {
	const board = boardOf(view, all);
	return board === undefined ? view.asker : `${board.place} · orchestrator`;
}

/** Where the question comes from: the board whose orchestrator asked, else its session, both in this app. */
function Origin({ view, all }: { view: RequestView; all: Boards }) {
	const t = useT();
	const links = useLinks();
	const board = boardOf(view, all);
	if (board !== undefined)
		return (
			<a
				className={styles.link}
				href={links.href(
					{ kind: "thing", workspace: board.workspace, thing: board.thing },
					{ kind: "piece", piece: ["~orchestrator"] },
				)}
			>
				{board.place} · {t("orchestrator")}
			</a>
		);
	const session = view.conversation?.session;
	return session === undefined ? (
		<span className={styles.quiet}>{view.asker}</span>
	) : (
		<a className={styles.link} href={links.href({ kind: "workspace", workspace: session })}>
			{t("openSession")}
		</a>
	);
}

/** A card offered for review: its words, and the two answers a person gives — land it, or say what to change. */
function ReviewPanel({
	board,
	card,
	onClose,
}: {
	readonly board: Found;
	readonly card: Card;
	readonly onClose: () => void;
}) {
	const t = useT();
	const links = useLinks();
	const action = useAction(board.held);
	const manage = board.held.can.manage;
	const write = board.held.can.write;
	const [asking, setAsking] = useState(false);
	return (
		<section className={styles.panel} data-inbox-review={card.id}>
			<header className={styles.panelHead}>
				<IconButton aria-label={t("close")} density="compact" hierarchy="tertiary" type="button" onClick={onClose}>
					<ArrowBackIcon />
				</IconButton>
				<span className={styles.quiet}>
					{board.place} #{card.number}
				</span>
			</header>
			<div className={styles.details}>
				<h2 className={styles.title} data-selectable="">
					{card.title}
				</h2>
				{card.summary === "" ? null : (
					<div className={styles.words} data-selectable="">
						<Markdown text={card.summary} />
					</div>
				)}
				{asking ? (
					<Changes card={card} close={() => setAsking(false)} held={board.held} />
				) : (
					<div className={styles.buttons}>
						{card.job === null && manage !== undefined ? (
							<Button
								data-land=""
								disabled={action.pending}
								hierarchy="primary"
								pending={action.pending}
								onClick={() => void action.run((ctx) => manage.land({ card: card.id }, ctx))}
							>
								{t(card.branch === "" ? "markDone" : "landIt")}
							</Button>
						) : null}
						{write === undefined ? null : (
							<Button data-changes="" hierarchy="secondary" onClick={() => setAsking(true)}>
								{t("requestChanges")}
							</Button>
						)}
						<a
							className={styles.link}
							href={links.href(
								{ kind: "thing", workspace: board.workspace, thing: board.thing },
								{ kind: "app", app: BoardApp, piece: ["~changes", card.id] },
							)}
						>
							{t("seeChanges")}
						</a>
					</div>
				)}
				<ErrorLine text={action.error} />
			</div>
		</section>
	);
}
