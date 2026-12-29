// Page tests for the ADR log (`AdrScreen`) and ADR session pane (`AdrPaneView`). Run with `pnpm run test:page`.

import assert from "node:assert/strict";
import { afterEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { ids, targetPath } from "@earendil-works/pi-roam/v1/testing";
import {
	type PageStandIns,
	pageStandIns,
	type StandInThing,
	standIn,
	standInValue,
} from "@earendil-works/pi-roam/v1/testing/page";
import { PageView, useMessageText, usePageView, useRegistry } from "@earendil-works/pi-roam/v1/web";
import { SessionParts } from "@earendil-works/pi-roam/v1/web/transcript";
import { fireEvent, waitFor } from "@testing-library/dom";
import { AdrPaneView } from "../adr-pane.tsx";
import { type Adr, AdrKind, AdrView, BoardKind, Projects } from "../contract.ts";
import workbenchWeb from "../web.tsx";
import { transcriptStandIn } from "./session-parts.ts";

const pi = ids.workspace("pi");
const project = ids.workspace("p1");
const session = ids.session("s1");
const board = ids.thing("board", BoardKind);
const adrLog = ids.thing("adr-log", AdrKind);

const boardThing: StandInThing = { thing: board, kind: BoardKind.name, name: "Board", ticks: ["read", "write"] };
const adrThing: StandInThing = { thing: adrLog, kind: AdrKind.name, name: "ADR", ticks: ["read", "write"] };

let page: PageStandIns | undefined;
afterEach(() => {
	page?.close(context);
	page = undefined;
});

function Page() {
	return <PageView current page={usePageView()} />;
}

function adr(fields: Partial<Adr> & Pick<Adr, "number" | "title">): Adr {
	const now = Date.now();
	return {
		number: fields.number,
		title: fields.title,
		status: fields.status ?? "accepted",
		body: fields.body ?? "",
		...(fields.supersededBy === undefined ? {} : { supersededBy: fields.supersededBy }),
		createdAt: fields.createdAt ?? now,
		updatedAt: fields.updatedAt ?? now,
	};
}

async function opened(
	initial: readonly Adr[] = [],
	ticks: readonly string[] = ["read", "write"],
): Promise<PageStandIns> {
	let current = [...initial];
	let next = Math.max(0, ...current.map((one) => one.number)) + 1;
	const values = standInValue<Adr[]>(current);
	const nextNumber = standInValue<number>(next);
	const serve = [
		standIn(AdrKind, ({ self }) => ({
			adrs: () => values.watch(self),
			nextNumber: () => nextNumber.watch(self),
			addAdr: async (args: { title: string; status?: Adr["status"]; body?: string; supersededBy?: number }) => {
				const at = Date.now();
				const made: Adr = {
					number: next,
					title: args.title.trim(),
					status: args.status ?? "accepted",
					body: args.body ?? "",
					...(args.status === "superseded" && args.supersededBy !== undefined
						? { supersededBy: args.supersededBy }
						: {}),
					createdAt: at,
					updatedAt: at,
				};
				current = [...current, made];
				next += 1;
				values.set(current);
				nextNumber.set(next);
				return { number: made.number };
			},
			updateAdr: async (args: {
				number: number;
				title?: string;
				status?: Adr["status"];
				body?: string;
				supersededBy?: number;
			}) => {
				const at = Date.now();
				current = current.map((one) => {
					if (one.number !== args.number) return one;
					const status = args.status ?? one.status;
					const supersededBy =
						args.supersededBy === 0
							? undefined
							: args.supersededBy !== undefined
								? args.supersededBy
								: status === "superseded"
									? one.supersededBy
									: undefined;
					return {
						number: one.number,
						title: args.title === undefined ? one.title : args.title.trim(),
						status,
						body: args.body === undefined ? one.body : args.body,
						...(status === "superseded" && supersededBy !== undefined ? { supersededBy } : {}),
						createdAt: one.createdAt,
						updatedAt: at,
					};
				});
				values.set(current);
				return null;
			},
			deleteAdr: async (args: { number: number }) => {
				current = current.filter((one) => one.number !== args.number);
				values.set(current);
				return null;
			},
		})),
	];
	page = await pageStandIns(
		{
			as: { person: ids.person("anna"), name: "Anna", owner: true },
			tree: {
				workspace: pi,
				kind: ids.kind("pi.things.pi"),
				name: "Root",
				children: [
					{
						workspace: project,
						kind: Project.name,
						name: "Pi Workbench",
						makes: [BoardKind.name, AdrKind.name],
						things: [boardThing, { ...adrThing, ticks }],
						children: [{ workspace: session, kind: SessionWorkspace.name, name: "S1" }],
					},
				],
			},
			kinds: [BoardKind, AdrKind],
			workspaceKinds: [Project, SessionWorkspace],
			selections: [{ selection: Projects, workspace: pi, rows: [project] }],
			serve,
			builtIns: ["things"],
			facets: [
				{ name: "transcript", facet: transcriptStandIn },
				{ name: "workbench", facet: workbenchWeb },
			],
			address: targetPath(
				[pi, project],
				{ kind: "thing", workspace: project, thing: adrLog },
				{ kind: "view", view: AdrView },
			),
		},
		context,
	);
	page.render(<Page />);
	return page;
}

it("offers ADR in the session area's '+' menu and renders the project's ADR log in AdrPaneView", async () => {
	function Parts() {
		const parts = useRegistry(SessionParts) ?? [];
		const text = useMessageText();
		return (
			<ul>
				{parts.map((part) => (
					<li data-session-part={part.part} key={part.part}>
						{part.slot === "side" ? `${text(part.title)} · ${part.opens}` : part.slot}
					</li>
				))}
			</ul>
		);
	}
	const on = await opened([adr({ number: 1, title: "Use Postgres", body: "ACID guarantees." })]);
	on.render(
		<>
			<Parts />
			<AdrPaneView session={session} />
		</>,
	);
	await waitFor(() => assert.ok(document.querySelector('[data-session-part="workbench.adr-pane"]')));
	assert.equal(document.querySelector('[data-session-part="workbench.adr-pane"]')?.textContent, "ADR · menu");
	await waitFor(() => assert.ok(document.querySelector('[data-adr-paper="1"]')));
	assert.equal(document.querySelector("[data-adr-doc-title]")?.textContent, "Use Postgres");
});

it("creates an ADR from the New sheet, renders its Markdown, filters, searches, and edits in-place", async () => {
	await opened([]);
	await waitFor(() => assert.ok(document.querySelector("[data-adr-empty]")));

	fireEvent.click(document.querySelector("[data-adr-new]")!);
	await waitFor(() => assert.ok(document.querySelector("[data-adr-criteria]")));

	fireEvent.change(document.querySelector("[data-adr-new-title]")!, {
		target: { value: "Event-sourced orders" },
	});
	// Click the Typora-like Markdown box to open the inline source field, then write Markdown.
	fireEvent.mouseDown(document.querySelector('[data-adr-body="new"]')!);
	const bodySource = await waitFor(() => {
		const field = document.querySelector<HTMLTextAreaElement>("[data-adr-new-body]");
		assert.ok(field, "inline Markdown source opens on press");
		return field;
	});
	fireEvent.change(bodySource, {
		target: {
			value: "## Context\n\nWe store every order mutation as an immutable event.\n\n- Full auditability\n- Replayable state",
		},
	});
	fireEvent.blur(bodySource);
	fireEvent.click(document.querySelector("[data-adr-new-submit]")!);

	await waitFor(() => assert.ok(document.querySelector('[data-adr-paper="1"]')));
	assert.equal(document.querySelector("[data-adr-code]")?.textContent, "ADR-0001");
	assert.equal(document.querySelector("[data-adr-doc-title]")?.textContent, "Event-sourced orders");
	assert.equal(document.querySelector("[data-adr-prose] h2")?.textContent, "Context");
	assert.deepEqual(
		[...document.querySelectorAll("[data-adr-prose] li")].map((item) => item.textContent),
		["Full auditability", "Replayable state"],
	);

	// Edit in-place
	fireEvent.click(document.querySelector("[data-adr-edit]")!);
	await waitFor(() => assert.ok(document.querySelector('[data-adr-editing="1"]')));
	fireEvent.change(document.querySelector("[data-adr-edit-title]")!, {
		target: { value: "Event-sourced order ledger" },
	});
	fireEvent.click(document.querySelector("[data-adr-edit-submit]")!);
	await waitFor(() =>
		assert.equal(document.querySelector("[data-adr-doc-title]")?.textContent, "Event-sourced order ledger"),
	);
});

it("navigates superseded links and shows Viewer read-only view without edit controls", async () => {
	await opened(
		[
			adr({ number: 1, title: "Use REST", status: "superseded", supersededBy: 2, body: "Initial API." }),
			adr({ number: 2, title: "Adopt GraphQL", status: "accepted", body: "Typed client queries." }),
		],
		["read"],
	);
	// Newest-first selects ADR-0002 initially, showing a Supersedes ADR-0001 button.
	await waitFor(() => assert.ok(document.querySelector('[data-adr-paper="2"]')));
	assert.equal(document.querySelector("[data-adr-new]"), null, "viewer has no New button");
	assert.equal(document.querySelector("[data-adr-edit]"), null, "viewer has no Edit button");

	fireEvent.click(document.querySelector('[data-adr-supersedes-jump="1"]')!);
	await waitFor(() => assert.ok(document.querySelector('[data-adr-paper="1"]')));
	assert.ok(document.querySelector("[data-adr-superseded-banner]"));

	fireEvent.click(document.querySelector('[data-adr-superseded-jump="2"]')!);
	await waitFor(() => assert.ok(document.querySelector('[data-adr-paper="2"]')));
});
