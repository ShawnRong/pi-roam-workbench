// Pure Architecture Decision Record (ADR) rules, no Pi Roam import: statuses, numbering, ordering, search,
// excerpts and superseding relationships. The contract, server, mirror and page all read this.

/** An ADR's lifecycle status, in the order the filter strip and picker show them. */
export const ADR_STATUSES = ["accepted", "proposed", "deprecated", "superseded"] as const;

export type AdrStatus = (typeof ADR_STATUSES)[number];

/** Bounds on an ADR's fields: shared by the contract, server validation and editor. */
export const ADR_TITLE_MAX = 200;
export const ADR_BODY_MAX = 40_000;
export const ADRS_MAX = 1000;

/**
 * Where in a project folder the ADR log mirrors its decisions as Markdown for agent CLIs and editors
 * (relative to the folder; `adrs.ts` writes it, beside `.pi-roam/issues`).
 */
export const ADRS_DIR = ".pi-roam/adr";

/** An ADR as the domain rules read it. */
export interface AdrRecord {
	readonly number: number;
	readonly title: string;
	readonly status: AdrStatus;
	readonly body: string;
	/** When status is `superseded`, the number of the ADR that replaced this one. */
	readonly supersededBy?: number | undefined;
	readonly createdAt: number;
	readonly updatedAt: number;
}

/** Formats an ADR's number as its canonical code: `ADR-0001`. */
export function formatAdrNumber(number: number): string {
	return `ADR-${String(number).padStart(4, "0")}`;
}

/** Orders ADRs newest-first by number (descending), so recent decisions sit at the top of the decision log. */
export function compareAdrsNewestFirst(a: Pick<AdrRecord, "number">, b: Pick<AdrRecord, "number">): number {
	return b.number - a.number;
}

/** Orders ADRs chronologically by number (ascending), used for the mirror index. */
export function compareAdrsAscending(a: Pick<AdrRecord, "number">, b: Pick<AdrRecord, "number">): number {
	return a.number - b.number;
}

/** How many ADRs each status holds: one count per status, zero where none exist. */
export function adrStatusCounts(adrs: readonly Pick<AdrRecord, "status">[]): Record<AdrStatus, number> {
	const counts: Record<AdrStatus, number> = { accepted: 0, proposed: 0, deprecated: 0, superseded: 0 };
	for (const adr of adrs) counts[adr.status]++;
	return counts;
}

/**
 * Whether an ADR matches a search query: empty matches all; `ADR-0001`, `#1`, or `1` match by number;
 * any other text matches title or body (case-insensitive).
 */
export function matchesAdrQuery(adr: Pick<AdrRecord, "number" | "title" | "body">, query: string): boolean {
	const wanted = query.trim().toLowerCase();
	if (wanted === "") return true;
	const stripped = wanted
		.replace(/^adr[-\s#]*/, "")
		.replace(/^#/, "")
		.trim();
	if (/^\d+$/.test(stripped) && adr.number === Number(stripped)) return true;
	return adr.title.toLowerCase().includes(wanted) || adr.body.toLowerCase().includes(wanted);
}

/**
 * Plain-text preview of an ADR's Markdown body for the decision index: strips headings, fences, links and emphasis,
 * returning the first clean snippet up to `maxChars`.
 */
export function adrExcerpt(body: string, maxChars = 140): string {
	const plain = body
		.replace(/```[\s\S]*?```/g, " ")
		.replace(/^#{1,6}\s+/gm, "")
		.replace(/!\[[^\]]*\]\([^)]*\)/g, "")
		.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
		.replace(/[`*_~>]/g, "")
		.replace(/\s+/g, " ")
		.trim();
	if (plain.length <= maxChars) return plain;
	return `${plain.slice(0, maxChars - 1).trimEnd()}…`;
}

/** Returns the ADRs in `adrs` that were superseded by `number`, ordered ascending by number. */
export function supersedesOf(adrs: readonly AdrRecord[], number: number): AdrRecord[] {
	return adrs.filter((adr) => adr.status === "superseded" && adr.supersededBy === number).sort(compareAdrsAscending);
}

/** How many characters an ADR file's slug keeps. */
const ADR_SLUG_MAX = 48;

/** A title as a file name's slug: letters and digits kept (any script), runs of the rest one `-`, lower case. */
export function adrSlug(title: string): string {
	const runs = title.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
	const slug = runs.join("-").slice(0, ADR_SLUG_MAX).replace(/-+$/, "");
	return slug === "" ? "decision" : slug;
}

/** An ADR's file name in the mirror: `0001-event-sourced-orders.md` (four-digit number + title slug). */
export function adrFileName(adr: Pick<AdrRecord, "number" | "title">): string {
	return `${String(adr.number).padStart(4, "0")}-${adrSlug(adr.title)}.md`;
}

/** An ADR's path relative to the project folder: `.pi-roam/adr/0001-event-sourced-orders.md`. */
export function adrFileOf(adr: Pick<AdrRecord, "number" | "title">): string {
	return `${ADRS_DIR}/${adrFileName(adr)}`;
}
