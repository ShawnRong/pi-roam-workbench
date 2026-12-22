// The words a status goes by: the message key each one has (`messages.ts`). Pure data: the page reads it.

import type { TaskStatus } from "./domain.ts";

/** Each status's message key. */
export const STATUS_LABEL = {
	todo: "statusTodo",
	in_progress: "statusInProgress",
	in_review: "statusInReview",
	stuck: "statusStuck",
	pending: "statusPending",
} as const satisfies Record<TaskStatus, string>;
