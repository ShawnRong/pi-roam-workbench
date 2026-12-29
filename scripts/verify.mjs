// Pre-flight verification for this Pi Roam plugin — catches what `tsc` and `biome` can't, before an Apply on the
// Plugins page (or `pi__control__plugins__apply`) fails in the server log with `web_plugin_failed` / failed steps:
//
//   1. `pi-roam plugin check .`: the repository rules (manifest, names, package.json, tsconfig, CHANGELOG…).
//   2. Builds and evaluates the plugin's server, worker and web facets the way Pi Roam builds them:
//        - a facet that fails to build (e.g. `data:` URL in a CSS module's `url()` — the build treats `url()` as an
//          asset path; a bad import; an import outside the plugin);
//        - a facet that throws while it is evaluated / loaded in its host (e.g. a page slot named `listGroup` — short
//          names must be kebab-case: `list-group`; a contract declared wrongly; a missing export).
//
// Usage: `npm run verify` (needs Node >= 26.15.1, Pi Roam's own requirement). Exit 0 when everything is good.
//
// How: the script uses Pi Roam's own build pipeline — chord's `buildFacet` / `evaluateFacet` with the host packages
// and API of each facet kind, and `discoverOneRepository` to find the plugin as Pi Roam discovers it. Those live in
// `@earendil-works/pi-roam`'s `dist/src` (not exported subpaths): after upgrading `@earendil-works/pi-roam`, re-check
// that the internal files this script names still exist (`verify: could not read Pi Roam's build modules`).

import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const dir = dirname(dirname(fileURLToPath(import.meta.url)));

// ---- Node version (Pi Roam needs >= 26.15.1) -------------------------------------------------------------------

const [major, minor, patch] = process.versions.node.split(".").map(Number);
if (major < 26 || (major === 26 && (minor < 15 || (minor === 15 && patch < 1)))) {
	console.error(
		`verify: needs Node 26.15.1 or newer; this is Node ${process.versions.node}. ` +
			"Pi Roam's own engine refuses older ones (with mise: `mise use node@26.15.1`).",
	);
	process.exit(2);
}

// ---- The installed @earendil-works/pi-roam package ------------------------------------------------------------

/** The folder of the installed @earendil-works/pi-roam package (its exports define no ./package.json subpath). */
function packageDir(start) {
	for (let at = start; ; at = dirname(at)) {
		if (existsSync(join(at, "package.json"))) return at;
		if (dirname(at) === at) throw new Error(`no package.json above ${start}`);
	}
}

const roamDir = packageDir(dirname(fileURLToPath(import.meta.resolve("@earendil-works/pi-roam/v1"))));

let failed = 0;

function fail(subject, text) {
	failed += 1;
	console.error(`verify: ${subject}\n${String(text).replace(/^/gm, "  ")}`);
}

// ---- 1. `pi-roam plugin check .` (static repository rules) -----------------------------------------------------

try {
	const manifest = JSON.parse(await readFile(join(roamDir, "package.json"), "utf8"));
	execFileSync(process.execPath, [join(roamDir, manifest.bin["pi-roam"]), "plugin", "check", dir], {
		stdio: "inherit",
	});
} catch {
	failed += 1;
}

// ---- 2. Build and evaluate the facets as Pi Roam does ----------------------------------------------------------

const { BACKGROUND_CONTEXT: context } = await import("@earendil-works/pi-roam/v1");

/** A module under Pi Roam's `dist/src` (not an exported subpath: the package publishes no build pipeline entry). */
const importDist = (path) => import(pathToFileURL(join(roamDir, "dist/src", path)).href);

let pi;
let chord;
try {
	pi = {
		KINDS: (await importDist("app.js")).KINDS,
		PLUGIN_API: (await importDist("install.js")).PLUGIN_API,
		discoverOneRepository: (await importDist("repository-discovery.js")).discoverOneRepository,
		SERVER_MODULES: (await importDist("server.js")).SERVER_MODULES,
		WORKER_MODULES: (await importDist("worker.js")).WORKER_MODULES,
		WEB_MODULES: (await importDist("web/web-modules.js")).WEB_MODULES,
		HOST_EXPORTS: (await importDist("api/v1/testing/host-exports.js")).HOST_EXPORTS,
	};
	chord = await import("@earendil-works/chord/plugins");
} catch (error) {
	fail("could not read Pi Roam's build modules", error);
	process.exit(failed > 0 ? 1 : 2);
}

const KIND_MODULES = { server: pi.SERVER_MODULES, worker: pi.WORKER_MODULES, web: pi.WEB_MODULES };

/**
 * The `@earendil-works/pi-roam/v1/<subpath>` modules the plugin imports (the built-in plugins' contracts, e.g.
 * `.../v1/coding`). A Pi Roam build copies those files from its own install; here the install is this repo's own
 * `node_modules`, inside the plugin's root, where the builder would refuse the copy — so they are handed to the build
 * as host packages instead (the contracts bind by name, version and fingerprint, so the facet behaves the same).
 */
async function piRoamSubpathImports(root) {
	const found = new Set();
	async function walk(at) {
		for (const entry of await readdir(at, { withFileTypes: true })) {
			if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
			const path = join(at, entry.name);
			if (entry.isDirectory()) {
				if (entry.name !== "test") await walk(path);
			} else if (/\.(ts|tsx)$/.test(entry.name)) {
				const text = await readFile(path, "utf8");
				for (const match of text.matchAll(/["'](@earendil-works\/pi-roam\/v1\/[a-z0-9/-]+)["']/g)) {
					found.add(match[1]);
				}
			}
		}
	}
	await walk(root);
	return found;
}

const modules = { ...pi.WEB_MODULES, ...pi.SERVER_MODULES, ...pi.WORKER_MODULES };
const hosts = new Set([
	...pi.KINDS.web.hostPackages,
	...pi.KINDS.server.hostPackages,
	...pi.KINDS.worker.hostPackages,
	...Object.keys(modules),
]);
for (const specifier of await piRoamSubpathImports(dir)) {
	if (hosts.has(specifier)) continue;
	try {
		modules[specifier] = await import(specifier);
		hosts.add(specifier);
	} catch (error) {
		fail(`cannot import ${specifier}`, error);
	}
}

const kinds = Object.keys(pi.KINDS);
const discovery = await pi.discoverOneRepository(dir, kinds, context);
for (const problem of discovery.problems) fail("plugin discovery", problem.error ?? problem);
const plugin = discovery.plugins.find((each) => each.dir === dir) ?? discovery.plugins[0];
if (plugin === undefined) {
	fail("plugin discovery", `${dir} is no plugin repository Pi Roam would load`);
} else {
	for (const kind of kinds) {
		const hostModules = { ...KIND_MODULES[kind] };
		for (const [name, mod] of Object.entries(modules)) hostModules[name] ??= mod;
		const options = {
			hostPackages: Object.keys(hostModules),
			platform: pi.KINDS[kind].platform,
			plugins: discovery.plugins,
			api: { ...pi.PLUGIN_API, files: undefined },
			hostExports: pi.HOST_EXPORTS,
		};
		try {
			const built = await chord.buildFacet(plugin, kind, options, context);
			if (built.kind === "failed") {
				fail(`${kind} facet fails to build`, built.errors.join("\n\n"));
				continue;
			}
			chord.evaluateFacet(built, { hostPackages: hostModules, plugin });
			console.log(`verify: ${kind} facet builds and loads`);
		} catch (error) {
			fail(`${kind} facet fails to load`, error instanceof Error ? error.message : error);
		}
	}
}

if (failed > 0) {
	console.error(`verify: ${failed} check(s) failed — an Apply would fail or the plugin would not load`);
	process.exit(1);
}
console.log(`verify: all good (${relative(process.cwd(), dir) || "."})`);
