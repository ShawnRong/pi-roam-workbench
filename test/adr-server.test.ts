// Server facet tests for `AdrKind` (`workbench.adr`): add, update, delete, validation, and Viewer permissions.

import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, until } from "@earendil-works/pi-roam/v1";
import { type KindServer, kindServer, refused, within } from "@earendil-works/pi-roam/v1/testing";
import { AdrKind } from "../contract.ts";
import { workbenchPlugin } from "../plugin.ts";
import workbenchServer from "../server.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

let k: KindServer<typeof AdrKind>;
beforeEach(async () => {
	k = await kindServer({ name: workbenchPlugin.name, root: ROOT, server: workbenchServer }, AdrKind, context);
});
afterEach(() => {
	k.close();
});

it("adds, updates, supersedes, and deletes ADRs in sequential order", async () => {
	const ann = await k.person("Ann");
	const log = await k.thingIn(k.pi, "ADR");
	await k.role(k.pi, log, { kind: "person", person: ann.person }, "participant");
	await k.holding(ann, k.pi, log, async (ref, ctx) => {
		await until(ref.adrs!, (rows) => rows.length === 0, within("empty ADR log", ctx));

		assert.deepEqual(
			await ref.addAdr!({ title: "  Use SQLite for local cache  ", body: "Fast embedded reads." }, ctx),
			{ number: 1 },
		);
		assert.deepEqual(
			await ref.addAdr!(
				{ title: "Switch to Postgres", status: "proposed", body: "Need concurrent multi-writer transactions." },
				ctx,
			),
			{ number: 2 },
		);

		await ref.updateAdr!({ number: 2, status: "accepted" }, ctx);
		await ref.updateAdr!({ number: 1, status: "superseded", supersededBy: 2 }, ctx);

		const rows = await until(
			ref.adrs!,
			(all) => all.length === 2 && all[0]?.status === "superseded" && all[0]?.supersededBy === 2,
			within("updated ADRs", ctx),
		);
		assert.equal(rows[0]?.title, "Use SQLite for local cache");
		assert.equal(rows[1]?.status, "accepted");
		await until(ref.nextNumber!, (n) => n === 3, within("next ADR number", ctx));

		// Deleting ADR #2 clears the dangling `supersededBy` on ADR #1.
		await ref.deleteAdr!({ number: 2 }, ctx);
		const afterDelete = await until(
			ref.adrs!,
			(all) => all.length === 1 && all[0]?.supersededBy === undefined,
			within("after delete", ctx),
		);
		assert.equal(afterDelete[0]?.number, 1);
	});
});

it("refuses empty titles, missing ADRs, and self-superseding", async () => {
	const ann = await k.person("Ann");
	const log = await k.thingIn(k.pi, "ADR");
	await k.role(k.pi, log, { kind: "person", person: ann.person }, "participant");
	await k.holding(ann, k.pi, log, async (ref, ctx) => {
		await refused(ref.addAdr!({ title: "   " }, ctx), "invalid", "adrTitleRequired");
		await refused(ref.updateAdr!({ number: 99, title: "Nope" }, ctx), "invalid", "adrNotFound");
		await refused(ref.deleteAdr!({ number: 99 }, ctx), "invalid", "adrNotFound");

		const { number } = await ref.addAdr!({ title: "Keep things simple" }, ctx);
		await refused(
			ref.updateAdr!({ number, status: "superseded", supersededBy: number }, ctx),
			"invalid",
			"adrSupersededSelf",
		);
		await refused(
			ref.updateAdr!({ number, status: "superseded", supersededBy: 42 }, ctx),
			"invalid",
			"adrSupersededMissing",
		);
	});
});

it("lets a Viewer read ADRs and change nothing", async () => {
	const ann = await k.person("Ann");
	const bob = await k.person("Bob");
	const log = await k.thingIn(k.pi, "ADR");
	await k.role(k.pi, log, { kind: "person", person: ann.person }, "participant");
	await k.role(k.pi, log, { kind: "person", person: bob.person }, "viewer");
	await k.holding(ann, k.pi, log, async (ref, ctx) => {
		await ref.addAdr!({ title: "Public decision" }, ctx);
	});
	await k.holding(bob, k.pi, log, async (ref, ctx) => {
		const rows = await until(ref.adrs!, (all) => all.length === 1, within("viewer sees ADR", ctx));
		assert.equal(rows[0]?.title, "Public decision");
		assert.equal(ref.addAdr, undefined);
		assert.equal(ref.updateAdr, undefined);
		assert.equal(ref.deleteAdr, undefined);
	});
});
