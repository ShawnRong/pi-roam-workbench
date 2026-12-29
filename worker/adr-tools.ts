// The ADR log's agent tools on a session's worker: `list`, `read`, `add`, `update` and `delete` on `workbench.adr`,
// behind code mode, each opening the ADR log it acts on for its call and checking its tick then (`getThingWith`).

import {
	agentTool,
	arr,
	type Ctx,
	described,
	type FacetSelf,
	int,
	invalid,
	obj,
	opt,
	type PiRoamPrincipal,
	str,
	ThingsList,
	Workspace,
} from "@earendil-works/pi-roam/v1";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import {
	answered,
	defineTool,
	getThingWith,
	type SessionObjects,
	thingTools,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { ADR_BODY_MAX, ADR_TITLE_MAX, compareAdrsAscending, matchesAdrQuery } from "../adr-domain.ts";
import { type Adr, AdrId, AdrKind, AdrStatusSchema } from "../contract.ts";

/** The ADR tools' one line in every request: the namespace `workbench__adr` (`agentKind(AdrKind.name)`). */
const ADRS_DESCRIPTION =
	"ADRs: Architecture Decision Records for the project (or the workspace above you). Record durable architectural " +
	"decisions when they crystallize: list, read, add, update and delete ADRs.";

/** How to use the ADR tools, on demand (`api("workbench__adr")`): follows the lightweight ADR philosophy. */
const ADRS_INSTRUCTIONS = [
	"An ADR log records a project's Architecture Decision Records — sequentially numbered documents (ADR-0001, ADR-0002, …) " +
		"mirrored as Markdown in `.pi-roam/adr/`. People read and edit the same log in the coding rail and in a session's ADR pane.",
	"Offer or record an ADR sparingly — only when all three criteria hold: (1) Hard to reverse: changing your mind later " +
		"carries real cost; (2) Surprising without context: a future reader will wonder 'why did they do it this way?'; " +
		"(3) The result of a real trade-off: genuine alternatives were weighed and one was picked for specific reasons.",
	"Keep each ADR concise: `title` is a short noun or decision phrase (e.g. 'Event-sourced orders'); `body` is Markdown — " +
		"1–3 sentences covering context, decision and why is often enough. Only add optional sections (Considered Options, " +
		"Consequences) when they add genuine value. `status` is `accepted` (default), `proposed`, `deprecated` or `superseded` " +
		"(with `supersededBy` naming the newer ADR's number).",
	`Use ${agentTool(AdrKind.name, "list")} to browse decisions, ${agentTool(AdrKind.name, "read")} to inspect one's full text, ` +
		`${agentTool(AdrKind.name, "add")} to record a new decision, ${agentTool(AdrKind.name, "update")} to revise or supersede one, ` +
		`and ${agentTool(AdrKind.name, "delete")} to remove an accidental entry. Leave \`adr\` out to act on the nearest ADR log.`,
].join("\n");

const ADR_LOG_ARG = `\`adr\` from ${agentTool(Workspace.name, "things")}, or left out for the nearest ADR log coming down to this session`;
const ADR_LOG_NOTE = `\`adr\` is an ADR log's id from ${agentTool(Workspace.name, "things")}; left out, the nearest ADR log coming down to this session (your project's, or the workspace's above you).`;

const ADR_SUMMARY_FIELDS = {
	number: described(
		int({ min: 1 }),
		"The ADR's sequential number (1 = ADR-0001): pass it to read, update and delete.",
	),
	title: described(str(), "Short title of the decision."),
	status: described(AdrStatusSchema, "Its status: accepted, proposed, deprecated or superseded."),
	supersededBy: opt(described(int({ min: 1 }), "When superseded, the number of the newer ADR that replaced it.")),
	createdAt: described(int({ min: 0 }), "When it was recorded (ms since the epoch)."),
	updatedAt: described(int({ min: 0 }), "When it last changed (ms since the epoch)."),
};

const AdrSummary = obj(ADR_SUMMARY_FIELDS);

const AdrRow = obj({
	number: ADR_SUMMARY_FIELDS.number,
	title: ADR_SUMMARY_FIELDS.title,
	status: ADR_SUMMARY_FIELDS.status,
	body: described(str(), "Its Markdown body: context, decision, why, and optional sections."),
	supersededBy: ADR_SUMMARY_FIELDS.supersededBy,
	createdAt: ADR_SUMMARY_FIELDS.createdAt,
	updatedAt: ADR_SUMMARY_FIELDS.updatedAt,
});

/** Resolves the ADR log thing to act on: explicit `adr` or the nearest `AdrKind` coming down to the session. */
async function adrLogOf(
	here: SessionObjects["here"],
	adr: AdrId | undefined,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<AdrId> {
	if (adr !== undefined) return adr;
	const list = await ctx.get(ThingsList, { workspace: here.info.value.workspace, kind: AdrKind.name, from: "" });
	const watched = await list.list.watch(ctx);
	const rows = watched.value.rows;
	await watched.stop();
	for (let at = rows.length - 1; at >= 0; at--) {
		const row = rows[at];
		if (row === undefined || row.hidden || !row.available || !row.letIn) continue;
		return row.thing as AdrId;
	}
	throw invalid(
		"args",
		`no ADR log comes down to this session: pass \`adr\`, a log's id from ${agentTool(Workspace.name, "things")} ` +
			'({ kind: "workbench__adr" })',
	);
}

function adrSummaryOf(adr: Adr) {
	return {
		number: adr.number,
		title: adr.title,
		status: adr.status,
		...(adr.supersededBy === undefined ? {} : { supersededBy: adr.supersededBy }),
		createdAt: adr.createdAt,
		updatedAt: adr.updatedAt,
	};
}

function adrReadRow(adr: Adr) {
	return {
		number: adr.number,
		title: adr.title,
		status: adr.status,
		body: adr.body,
		...(adr.supersededBy === undefined ? {} : { supersededBy: adr.supersededBy }),
		createdAt: adr.createdAt,
		updatedAt: adr.updatedAt,
	};
}

/** `list`: the project's ADRs in chronological number order, optionally filtered by status or query. */
function adrList(here: SessionObjects["here"]) {
	return defineTool({
		name: "list",
		description:
			"Lists the project's Architecture Decision Records in number order, optionally filtered by `status` or `query` " +
			"(matches `ADR-0001`, `#1`, title or body). Answers `{ adrs }` without bodies; use `read` for the full Markdown. " +
			ADR_LOG_NOTE,
		parameters: obj({
			adr: opt(described(AdrId, ADR_LOG_ARG)),
			status: opt(described(AdrStatusSchema, "Only ADRs in this status.")),
			query: opt(described(str({ min: 1, max: 200 }), "Filter by ADR number, title, or body text.")),
		}),
		structuredOutputSchema: obj({
			adrs: described(arr(AdrSummary), "Matching ADRs in number order."),
		}),
		replay: "safe",
		execute: async ({ adr, status, query }, _api, context) =>
			answered(
				await chord(async (ctx) => {
					const logId = await adrLogOf(here, adr, ctx);
					const open = await getThingWith(AdrKind, logId, "read", ctx);
					const rows = [...open.adrs.value]
						.sort(compareAdrsAscending)
						.filter((one) => status === undefined || one.status === status)
						.filter((one) => query === undefined || matchesAdrQuery(one, query))
						.map((one) => adrSummaryOf(one));
					return { adrs: rows };
				}, context),
			),
	});
}

/** `read`: one ADR by its number, with its full Markdown body. */
function adrRead(here: SessionObjects["here"]) {
	return defineTool({
		name: "read",
		description: `Reads one ADR by its \`number\`, returning its full Markdown body and metadata. ${ADR_LOG_NOTE}`,
		parameters: obj({
			adr: opt(described(AdrId, ADR_LOG_ARG)),
			number: described(int({ min: 1 }), "The ADR's number (1 = ADR-0001)."),
		}),
		structuredOutputSchema: obj({ adr: AdrRow }),
		replay: "safe",
		execute: async ({ adr, number }, _api, context) =>
			answered({
				adr: await chord(async (ctx) => {
					const logId = await adrLogOf(here, adr, ctx);
					const open = await getThingWith(AdrKind, logId, "read", ctx);
					const found = open.adrs.value.find((one) => one.number === number);
					if (found === undefined) {
						throw invalid("args", `no ADR #${number} in this log: list shows the recorded ADRs`);
					}
					return adrReadRow(found);
				}, context),
			}),
	});
}

/** `add`: records a new ADR in the project's decision log. */
function adrAdd(here: SessionObjects["here"]) {
	return defineTool({
		name: "add",
		description:
			"Records a new Architecture Decision Record in the project's ADR log. Provide a concise `title` and a Markdown " +
			"`body` (1–3 sentences of context, decision and why; optional Considered Options or Consequences only when valuable). " +
			"`status` defaults to `accepted`. Answers `{ number }`. " +
			ADR_LOG_NOTE,
		parameters: obj({
			adr: opt(described(AdrId, ADR_LOG_ARG)),
			title: described(str({ min: 1, max: ADR_TITLE_MAX }), "Short title of the decision."),
			body: opt(described(str({ max: ADR_BODY_MAX }), "Markdown body: context, decision, why.")),
			status: opt(described(AdrStatusSchema, "Its status; defaults to `accepted`.")),
			supersededBy: opt(described(int({ min: 1 }), "If `superseded`, the number of the superseding ADR.")),
		}),
		structuredOutputSchema: obj({
			number: described(int({ min: 1 }), "The sequential number assigned to the new ADR."),
		}),
		execute: async ({ adr, ...input }, _api, context) =>
			answered({
				number: await chord(async (ctx) => {
					const logId = await adrLogOf(here, adr, ctx);
					const write = await getThingWith(AdrKind, logId, "write", ctx);
					const { number } = await write.addAdr(input, ctx);
					return number;
				}, context),
			}),
	});
}

/** `update`: revises an existing ADR's title, body, status or superseding link. */
function adrUpdate(here: SessionObjects["here"]) {
	return defineTool({
		name: "update",
		description:
			"Updates an existing ADR by `number`. Only provided fields change. Pass `supersededBy: 0` to clear a superseding link. " +
			"Answers `{}`. " +
			ADR_LOG_NOTE,
		parameters: obj({
			adr: opt(described(AdrId, ADR_LOG_ARG)),
			number: described(int({ min: 1 }), "The ADR's number."),
			title: opt(described(str({ min: 1, max: ADR_TITLE_MAX }), "A new title.")),
			body: opt(described(str({ max: ADR_BODY_MAX }), "A new Markdown body.")),
			status: opt(described(AdrStatusSchema, "A new status.")),
			supersededBy: opt(described(int({ min: 0 }), "Superseding ADR number, or `0` to clear.")),
		}),
		structuredOutputSchema: obj({}),
		execute: async ({ adr, ...input }, _api, context) => {
			await chord(async (ctx) => {
				const logId = await adrLogOf(here, adr, ctx);
				await (await getThingWith(AdrKind, logId, "write", ctx)).updateAdr(input, ctx);
			}, context);
			return answered({});
		},
	});
}

/** `delete`: removes an ADR from the log. */
function adrDelete(here: SessionObjects["here"]) {
	return defineTool({
		name: "delete",
		description: `Deletes an ADR by \`number\` from the log and its local mirror. Answers \`{}\`. ${ADR_LOG_NOTE}`,
		parameters: obj({
			adr: opt(described(AdrId, ADR_LOG_ARG)),
			number: described(int({ min: 1 }), "The ADR's number to delete."),
		}),
		structuredOutputSchema: obj({}),
		execute: async ({ adr, number }, _api, context) => {
			await chord(async (ctx) => {
				const logId = await adrLogOf(here, adr, ctx);
				await (await getThingWith(AdrKind, logId, "write", ctx)).deleteAdr({ number }, ctx);
			}, context);
			return answered({});
		},
	});
}

/** The ADR log's tools and what they say, for every session near a board. */
export function serveAdrTools(self: FacetSelf): void {
	thingTools(self, AdrKind, {
		description: ADRS_DESCRIPTION,
		instructions: ADRS_INSTRUCTIONS,
		tools: ({ here }) => [adrList(here), adrRead(here), adrAdd(here), adrUpdate(here), adrDelete(here)],
	});
}
