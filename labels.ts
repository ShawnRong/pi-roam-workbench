// The words a status and a dispatch phase go by: the message key each one has (`messages.ts`). Pure data: the page
// reads it.

import type { AdrStatus } from "./adr-domain.ts";
import type { BlockedKind, DispatchPhase } from "./domain.ts";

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

/** Each ADR status's message key. */
export const ADR_STATUS_LABEL = {
	accepted: "adrStatusAccepted",
	proposed: "adrStatusProposed",
	deprecated: "adrStatusDeprecated",
	superseded: "adrStatusSuperseded",
} as const satisfies Record<AdrStatus, string>;
