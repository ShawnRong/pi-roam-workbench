// The task board on the server: its kind's declaration (no store of its own: its state is the base's) and the
// projects selection the page reads to keep a Task thing in every project.

import { defineFacet } from "@earendil-works/pi-roam/v1";
import { serveSelections, thingServer } from "@earendil-works/pi-roam/v1/server";
import { Projects, TaskKind } from "./contract.ts";

export default defineFacet((host) => {
	thingServer(host, TaskKind, {
		implement: () => ({}),
	});
	serveSelections(host, [Projects]);
});
