// The words a status goes by: the message key each one has (`messages.ts`). Pure data: the page reads it.

import type { BlockedKind, DispatchPhase, TaskStatus } from "./domain.ts";

/** Each status's message key. */
export const STATUS_LABEL = {
	todo: "statusTodo",
	in_progress: "statusInProgress",
	in_review: "statusInReview",
	stuck: "statusStuck",
	pending: "statusPending",
} as const satisfies Record<TaskStatus, string>;

/** Each blocked kind's message key. */
export const BLOCKED_LABEL = {
	permission: "blockedPermission",
	question: "blockedQuestion",
	auth: "blockedAuth",
} as const satisfies Record<BlockedKind, string>;

/** Each dispatch phase's message key. */
export const PHASE_LABEL = {
	starting: "dispatchPhaseStarting",
	working: "dispatchPhaseWorking",
	blocked: "dispatchPhaseBlocked",
	done: "dispatchPhaseDone",
	error: "dispatchPhaseError",
} as const satisfies Record<DispatchPhase, string>;
