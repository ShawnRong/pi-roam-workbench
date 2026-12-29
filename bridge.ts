// Shared contract for the Rex 1.1 companion Lua block (`rex-plugin/workbench.lua`): parses structured reports pushed
// by agent CLIs (`rex block call ... progress|ready|finish|block|attach`) or by a person pressing `a` (approve) in the
// Rex Kanban TUI block. Pure: no Pi Roam or filesystem imports.

/** The `creator_name` / block flavor registered by `rex-plugin/workbench.lua` on Rex Server 1.1 (Public Preview). */
export const BRIDGE_BLOCK_TYPE = "workbench.bridge";

export type BridgeReport =
	| { readonly seq: number; readonly kind: "progress"; readonly card: string; readonly text: string }
	| {
			readonly seq: number;
			readonly kind: "ready";
			readonly card: string;
			readonly summary: string;
			readonly screenshots: readonly string[];
	  }
	| { readonly seq: number; readonly kind: "finish"; readonly card: string; readonly summary: string }
	| { readonly seq: number; readonly kind: "block"; readonly card: string; readonly on: readonly string[] }
	| {
			readonly seq: number;
			readonly kind: "attach";
			readonly card: string;
			readonly paths: readonly string[];
			readonly text: string;
	  }
	| { readonly seq: number; readonly kind: "approve"; readonly card: string };

/** Parses one report object returned by `workbench.bridge`'s `drain` method (or a block event payload). */
export function parseBridgeReport(value: unknown): BridgeReport | undefined {
	if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
	const one = value as Record<string, unknown>;
	const seq = typeof one.seq === "number" && Number.isInteger(one.seq) && one.seq >= 0 ? one.seq : 0;
	const kind = typeof one.kind === "string" ? one.kind : "";
	const card = typeof one.card === "string" ? one.card.trim() : "";
	if (card === "") return undefined;
	switch (kind) {
		case "progress": {
			const text = typeof one.text === "string" ? one.text.trim() : "";
			return text === "" ? undefined : { seq, kind: "progress", card, text: text.slice(0, 500) };
		}
		case "ready": {
			const summary = typeof one.summary === "string" ? one.summary.trim() : "";
			const screenshots = stringList(one.screenshots, 20);
			return { seq, kind: "ready", card, summary: summary.slice(0, 20_000), screenshots };
		}
		case "finish": {
			const summary = typeof one.summary === "string" ? one.summary.trim() : "";
			return { seq, kind: "finish", card, summary: summary.slice(0, 20_000) };
		}
		case "block": {
			const on = stringList(one.on, 50);
			return on.length === 0 ? undefined : { seq, kind: "block", card, on };
		}
		case "attach": {
			const paths = stringList(one.paths, 20);
			const text = typeof one.text === "string" ? one.text.trim() : "";
			return paths.length === 0 ? undefined : { seq, kind: "attach", card, paths, text: text.slice(0, 50_000) };
		}
		case "approve":
			return { seq, kind: "approve", card };
		default:
			return undefined;
	}
}

/** Extracts an array of reports from a `workbench.bridge` `drain` response (`{ reports: [...] }`). */
export function parseBridgeDrain(payload: unknown): BridgeReport[] {
	if (typeof payload !== "object" || payload === null || Array.isArray(payload)) return [];
	const reports = (payload as { reports?: unknown }).reports;
	if (!Array.isArray(reports)) return [];
	const out: BridgeReport[] = [];
	for (const item of reports) {
		const parsed = parseBridgeReport(item);
		if (parsed !== undefined) out.push(parsed);
	}
	return out;
}

function stringList(value: unknown, max: number): string[] {
	if (!Array.isArray(value)) return [];
	const out: string[] = [];
	for (const item of value) {
		if (typeof item !== "string") continue;
		const trimmed = item.trim();
		if (trimmed !== "") out.push(trimmed);
		if (out.length >= max) break;
	}
	return out;
}
