// The plugin on the server: its store, its files, the board kind, the ADR log, the engine and the Rex listener.
import { defineFacet } from "@earendil-works/pi-roam/v1";
import { serveSelections } from "@earendil-works/pi-roam/v1/server";
import { CardSessions, Projects } from "./contract.ts";
import { RexCli } from "./rex.ts";
import { serveAdrs } from "./server/adrs-object.ts";
import { serveBoards } from "./server/board-object.ts";
import { type PhaseChange, serveEngine } from "./server/engine.ts";
import { serveFiles } from "./server/files.ts";
import { serveStore } from "./server/store.ts";
import { serveViewer } from "./server/viewer-route.ts";
import { serveDispatchWatch } from "./watch.ts";

export default defineFacet((host, _self) => {
	const rex = new RexCli();
	let sink: PhaseChange | undefined;
	serveStore(host);
	serveFiles(host);
	serveBoards(host, rex);
	serveAdrs(host);
	serveSelections(host, [CardSessions, Projects]);
	serveEngine(host, rex, (change) => {
		sink = change;
	});
	serveDispatchWatch(host, rex, (row, folded, pane, meta) => sink?.(row, folded, pane, meta));
	serveViewer(host);
});
