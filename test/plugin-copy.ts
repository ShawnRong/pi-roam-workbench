// A copy of this plugin's folder for the tests that build the plugin (`testPlugin`, `testServer`): Pi Roam's
// built-in plugins and its test model provider lie in this repository's `node_modules`, and discovery refuses a plugin
// lying inside another (plugins never lie inside one another), so those tests load a copy outside the repository, one
// copy per test process.

import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

let copy: Promise<string> | undefined;

/** The plugin's folder, copied outside the repository and without its `node_modules`; the same copy each call. */
export function pluginCopy(): Promise<string> {
	if (copy === undefined) {
		copy = (async () => {
			const dir = join(await mkdtemp(join(tmpdir(), "workbench-plugin-")), "workbench");
			await cp(ROOT, dir, {
				recursive: true,
				filter: (path) => !path.includes("node_modules") && !path.includes(`${sep}.git`),
			});
			return dir;
		})();
	}
	return copy;
}

/** Removes the copy `pluginCopy` made: the test file's `after`. */
export async function removePluginCopy(): Promise<void> {
	if (copy === undefined) return;
	await rm(join(await copy, ".."), { recursive: true, force: true });
	copy = undefined;
}
