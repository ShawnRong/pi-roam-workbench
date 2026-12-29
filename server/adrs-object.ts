// The ADR log on the server: one value per project (its decisions and next number), its methods, and the read-only
// Markdown mirror under `<project>/.pi-roam/adr/`.

import {
	type Ctx,
	type FacetHost,
	invalid,
	type PiRoamPrincipal,
	type Static,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { nearestDefaults } from "@earendil-works/pi-roam/v1/server/sessions";
import { materializeAdrs } from "../adrs.ts";
import { type Adr, AdrKind, AdrLogSchema, type AdrStatusSchema, EMPTY_ADR_LOG } from "../contract.ts";
import { messages } from "../messages.ts";
import { workbenchPlugin } from "../plugin.ts";

/** A project's ADR log, one value per ADR thing: the base stores, versions and retires it with the thing. */
export const AdrLog = workbenchPlugin.thingValue(AdrKind, "adr-data", {
	version: 1,
	schema: AdrLogSchema,
	empty: EMPTY_ADR_LOG,
});

/** Now, as an ADR keeps its times (milliseconds since the epoch). */
const now = (): number => Date.now();

/** A status as the methods read it. */
type Status = Static<typeof AdrStatusSchema>;

/** The folder the project's workspace works in, from its nearest session defaults; none when it has no folder. */
async function projectFolder(workspace: WorkspaceId, ctx: Ctx<PiRoamPrincipal>): Promise<string | undefined> {
	try {
		const defaults = await nearestDefaults(workspace, ctx);
		return defaults.location?.kind === "folder" ? defaults.location.location.folder : undefined;
	} catch {
		return undefined;
	}
}

export function serveAdrs(host: FacetHost<PiRoamPrincipal>): void {
	/** Mirrors the project's ADRs as Markdown in `<folder>/.pi-roam/adr/` for coding agent CLIs and editors. */
	const mirrorAdrs = async (folder: string | undefined, adrs: readonly Adr[]): Promise<void> => {
		if (folder === undefined || folder.trim() === "") return;
		try {
			await materializeAdrs(folder, adrs);
		} catch {
			// Best-effort mirror; the store value remains the source of truth.
		}
	};

	thingServer(host, AdrKind, {
		values: [AdrLog],
		implement: ({ thing, workspace, self }) => {
			const log = AdrLog.at(self, thing);
			return {
				adrs: () => self.derive([log.value], ([value]) => value.adrs),
				nextNumber: () => self.derive([log.value], ([value]) => value.nextNumber),
				addAdr: async ({ title, status, body, supersededBy }, ctx) => {
					const trimmed = title.trim();
					if (trimmed === "") {
						throw invalid("args", "workbench: an ADR needs a title", {
							message: messages.message("adrTitleRequired"),
						});
					}
					let number = 0;
					let adrs: Adr[] = [];
					await log.update((value) => {
						const at = now();
						number = value.nextNumber;
						const nextStatus: Status = status ?? "accepted";
						if (supersededBy !== undefined) {
							if (supersededBy === number) {
								throw invalid("args", "workbench: an ADR cannot supersede itself", {
									message: messages.message("adrSupersededSelf"),
								});
							}
							if (!value.adrs.some((one) => one.number === supersededBy)) {
								throw invalid("args", "workbench: superseding ADR not found", {
									message: messages.message("adrSupersededMissing"),
								});
							}
						}
						const next: Adr = {
							number,
							title: trimmed,
							status: nextStatus,
							body: body ?? "",
							...(nextStatus === "superseded" && supersededBy !== undefined ? { supersededBy } : {}),
							createdAt: at,
							updatedAt: at,
						};
						adrs = [...value.adrs, next];
						return { ...value, adrs, nextNumber: value.nextNumber + 1 };
					}, ctx);
					await mirrorAdrs(await projectFolder(workspace, ctx), adrs);
					return { number };
				},
				updateAdr: async (patch, ctx) => {
					let adrs: Adr[] = [];
					await log.update((value) => {
						const at = now();
						const index = value.adrs.findIndex((one) => one.number === patch.number);
						const existing = value.adrs[index];
						if (existing === undefined) {
							throw invalid("args", "workbench: no ADR with that number", {
								message: messages.message("adrNotFound"),
							});
						}
						const title = patch.title === undefined ? existing.title : patch.title.trim();
						if (title === "") {
							throw invalid("args", "workbench: an ADR needs a title", {
								message: messages.message("adrTitleRequired"),
							});
						}
						const nextStatus: Status = patch.status ?? existing.status;
						let nextSupersededBy: number | undefined;
						if (patch.supersededBy === 0) {
							nextSupersededBy = undefined;
						} else if (patch.supersededBy !== undefined) {
							if (patch.supersededBy === existing.number) {
								throw invalid("args", "workbench: an ADR cannot supersede itself", {
									message: messages.message("adrSupersededSelf"),
								});
							}
							if (!value.adrs.some((one) => one.number === patch.supersededBy)) {
								throw invalid("args", "workbench: superseding ADR not found", {
									message: messages.message("adrSupersededMissing"),
								});
							}
							nextSupersededBy = patch.supersededBy;
						} else if (nextStatus === "superseded") {
							nextSupersededBy = existing.supersededBy;
						} else {
							nextSupersededBy = undefined;
						}
						const next: Adr = {
							number: existing.number,
							title,
							status: nextStatus,
							body: patch.body === undefined ? existing.body : patch.body,
							...(nextStatus === "superseded" && nextSupersededBy !== undefined
								? { supersededBy: nextSupersededBy }
								: {}),
							createdAt: existing.createdAt,
							updatedAt: at,
						};
						adrs = [...value.adrs];
						adrs[index] = next;
						return { ...value, adrs };
					}, ctx);
					await mirrorAdrs(await projectFolder(workspace, ctx), adrs);
					return null;
				},
				deleteAdr: async ({ number }, ctx) => {
					let adrs: Adr[] = [];
					await log.update((value) => {
						if (!value.adrs.some((one) => one.number === number)) {
							throw invalid("args", "workbench: no ADR with that number", {
								message: messages.message("adrNotFound"),
							});
						}
						adrs = value.adrs
							.filter((one) => one.number !== number)
							.map((one) => {
								if (one.supersededBy !== number) return one;
								const { supersededBy: _dropped, ...rest } = one;
								return rest;
							});
						return { ...value, adrs };
					}, ctx);
					await mirrorAdrs(await projectFolder(workspace, ctx), adrs);
					return null;
				},
			};
		},
	});
}
