// Serves the viewer's files to the page, and lets the page run scripts from their address, and no other.
// The build is not in git: the first request runs `viewer/build.mjs` (its own process, so this bundle never
// takes in esbuild) and again when the viewer's sources or libraries change.

import { execFile as execFileCallback } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import { promisify } from "node:util";
import { pluginFile } from "@earendil-works/chord/plugins";
import { contribute, type FacetHost, type PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { Http } from "@earendil-works/pi-roam/v1/server";
import { workbenchPlugin } from "../plugin.ts";
import { VIEWER_PATH } from "../viewer/path.ts";

const execFile = promisify(execFileCallback);

let ready: Promise<void> | undefined;

/** `viewer/dist/`, built when it is missing or stale. A failed build is tried again by the next request. */
function viewerReady(): Promise<void> {
	if (ready !== undefined) return ready;
	const pending = execFile(process.execPath, [pluginFile("viewer/build.mjs")], { timeout: 120_000 }).then(
		() => undefined,
		(error: unknown) => {
			ready = undefined;
			throw error;
		},
	);
	ready = pending;
	return pending;
}

/** Why a build failed, short enough to send. */
function buildFailure(error: unknown): string {
	if (!(error instanceof Error)) return "The viewer didn't build.";
	const stderr = "stderr" in error && typeof error.stderr === "string" ? error.stderr.trim() : "";
	return (stderr || error.message).slice(-2_000);
}

export function serveViewer(host: FacetHost<PiRoamPrincipal>): void {
	contribute(host, workbenchPlugin.id("viewer"), (self) => {
		const folder = pluginFile("viewer/dist");
		let names: Promise<Set<string>> | undefined;
		const fileNames = (): Promise<Set<string>> => {
			names ??= viewerReady()
				.then(() => readdir(folder))
				.then((all) => new Set(all.filter((name) => name.endsWith(".js"))))
				.catch((error: unknown) => {
					names = undefined;
					throw error;
				});
			return names;
		};
		self.contribute(Http, {
			scripts: [`${VIEWER_PATH}/`],
			routes: {
				// Public: a script's request carries no sign-in here, and the files are library code, the same for everyone.
				// `version` changes with the inputs, so a file at `version/name` never does; this address itself does not.
				[`GET ${VIEWER_PATH}/version`]: {
					public: true,
					handler: async () => {
						try {
							await viewerReady();
						} catch (error) {
							return { kind: "error", status: 503, message: buildFailure(error) };
						}
						const data = await readFile(`${folder}/.stamp`);
						return {
							kind: "bytes",
							mime: "text/plain",
							size: data.length,
							read: async (offset, length) => data.subarray(offset, offset + length),
							headers: { "Cache-Control": "private, no-cache" },
						};
					},
				},
				[`GET ${VIEWER_PATH}/:version/:name`]: {
					public: true,
					handler: async ({ params }) => {
						const name = params.name ?? "";
						let known: Set<string>;
						try {
							known = await fileNames();
						} catch (error) {
							return { kind: "error", status: 503, message: buildFailure(error) };
						}
						// Only what the build made: a name from outside never becomes a path.
						if (!known.has(name)) return { kind: "error", status: 404 };
						const data = await readFile(`${folder}/${name}`);
						return {
							kind: "bytes",
							mime: "text/javascript",
							size: data.length,
							read: async (offset, length) => data.subarray(offset, offset + length),
							headers: { "Cache-Control": "private, max-age=31536000, immutable" },
						};
					},
				},
			},
		});
	});
}
