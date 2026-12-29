// Gets the viewer when someone first looks at changes: a script of its own, as a plugin's page code can't load more.

import { VIEWER, type ViewerApi } from "../../viewer/api.ts";
import { VIEWER_PATH } from "../../viewer/path.ts";

let loading: Promise<ViewerApi> | undefined;

/** The viewer; a failed load is tried again by the next look. */
export function loadViewer(): Promise<ViewerApi> {
	loading ??= load().catch((error: unknown) => {
		loading = undefined;
		throw error;
	});
	return loading;
}

async function load(): Promise<ViewerApi> {
	const response = await fetch(`${VIEWER_PATH}/version`);
	if (!response.ok) throw new Error("The viewer's script didn't load.");
	const version = (await response.text()).trim();
	return new Promise<ViewerApi>((resolve, reject) => {
		const script = document.createElement("script");
		script.type = "module";
		script.src = `${VIEWER_PATH}/${version}/viewer.js`;
		script.onload = () => {
			const api = (globalThis as unknown as Record<symbol, ViewerApi | undefined>)[Symbol.for(VIEWER)];
			if (api === undefined) reject(new Error("The viewer's script did nothing."));
			else resolve(api);
		};
		script.onerror = () => reject(new Error("The viewer's script didn't load."));
		document.head.append(script);
	});
}
