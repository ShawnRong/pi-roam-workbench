// The plugin on the page: the Workbench app (To do, boards, Inbox, overview, sessions), the board as a view of its
// own (in Coding and anywhere else), the ADR log's view, its pane in a session's area, its tile on Home, and the hold
// that keeps an ADR thing in every project.

import { defineFacet, PI_WORKSPACE, Translations, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	appView,
	homePath,
	MenuBookIcon,
	pageHold,
	type ThingSettingsProps,
	type ThingViewProps,
	thingPage,
	useAction,
	useHost,
	useMakeIn,
	useSelection,
	useThings,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { type HomeTileProps, homePart, type PixelGlyph } from "@earendil-works/pi-roam/v1/web/home";
import { SessionParts, sidePart } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useLayoutEffect } from "react";
import { AdrPaneView } from "./adr-pane.tsx";
import { AdrScreen } from "./adr-screen.tsx";
import { ADR_READ, AdrKind, AdrView, BoardApp, BoardKind, BoardView, Projects } from "./contract.ts";
import { AdrPane } from "./contract.web.ts";
import { WorkbenchIcon } from "./icon.tsx";
import { messages } from "./messages.ts";
import { workbenchPlugin } from "./plugin.ts";
import { BoardsApp } from "./web/app/app.tsx";
import { Board } from "./web/app/board-page.tsx";
import { type AppRoute, appRoute } from "./web/app/route.ts";
import { BoardMake, BoardSettings } from "./web/board/settings.tsx";
import { BOARD_READ } from "./web/board-hold.ts";
import { useT } from "./web/card-state.ts";

export { WorkbenchIcon } from "./icon.tsx";

export default defineFacet((_host, self) => {
	appView(self, {
		id: BoardApp,
		title: messages.message("app"),
		icon: WorkbenchIcon,
		component: BoardsApp,
		route: appRoute,
		settingsPiece: { kind: "settings" },
	});
	thingPage(self, BoardKind, {
		title: messages.message("kindTitle"),
		icon: WorkbenchIcon,
		views: [
			{
				id: BoardView,
				title: messages.message("view"),
				area: "main",
				component: BoardInView,
				route: appRoute,
				read: BOARD_READ,
			},
		],
		make: { component: BoardMake },
		settings: { component: SettingsPart, read: BOARD_READ },
	});
	thingPage(self, AdrKind, {
		title: messages.message("adrKind"),
		icon: MenuBookIcon,
		views: [{ id: AdrView, title: messages.message("adrView"), area: "main", component: AdrScreen, read: ADR_READ }],
	});
	pageHold(self, KeepWorkbenchThings);
	self.contribute(SessionParts, [
		sidePart({
			token: AdrPane,
			title: messages.message("adrPane"),
			icon: MenuBookIcon,
			component: AdrPaneView,
			keepMounted: true,
		}),
	]);
	homePart(self, { slot: "tile", part: workbenchPlugin.id("app"), component: BoardTile });
	self.contribute(Translations, messages.translations);
});

function BoardInView({ workspace, thing, held, route }: ThingViewProps<typeof BoardKind, typeof BOARD_READ, AppRoute>) {
	const place = useWorkspace(workspace, ["info"]);
	const name = place.kind === "ready" ? place.held.data.info.name : "";
	return <Board held={held} name={name} route={route} thing={thing} workspace={workspace} />;
}

function SettingsPart({ workspace, held }: ThingSettingsProps<typeof BoardKind, typeof BOARD_READ>) {
	return <BoardSettings held={held} workspace={workspace} />;
}

/** Three columns on Home's five-row grid, a gutter between each so the stacks stay apart while the tile is
 * grey. One colour a column: coral backlog (5), yellow working (3), blue in review (2). The same drawing is `icon.svg`. */
const GLYPH: PixelGlyph = {
	columns: 5,
	cells: [
		[0, 0, "coral"],
		[1, 0, "coral"],
		[2, 0, "coral"],
		[3, 0, "coral"],
		[4, 0, "coral"],
		[0, 2, "yellow"],
		[1, 2, "yellow"],
		[2, 2, "yellow"],
		[0, 4, "blue"],
		[1, 4, "blue"],
	],
};

/** Home's tile, for whoever is present at Pi: the app shows what they may see. */
function BoardTile({ onTile }: HomeTileProps) {
	const title = useT()("app");
	const here = useWorkspace(PI_WORKSPACE, ["info"]).kind === "ready";
	useLayoutEffect(() => {
		onTile(here ? { title, glyph: GLYPH, path: homePath([], BoardApp) } : null);
	}, [onTile, here, title]);
	return null;
}

/**
 * The page's hold: every project below Pi gets one `ADR` thing, made once its things are read and it has none (as the
 * signed-in person, as the add sheet would). The make is live: a project made meanwhile gets its row too.
 */
function KeepWorkbenchThings() {
	const projects = useSelection(Projects, { workspace: PI_WORKSPACE });
	if (projects.kind !== "ready") return null;
	return (
		<>
			{projects.rows.map((row) => (
				<KeepAdr key={row.row} project={row.row} />
			))}
		</>
	);
}

/**
 * Tracks `(project, kind)` pairs for which this host has already initiated a `makeThing` call, preventing duplicate
 * creation across React StrictMode double-mounts or hold remounts while the first RPC is still in flight.
 */
const askedByHost = new WeakMap<object, Set<string>>();

function claimMake(host: object, key: string): boolean {
	let asked = askedByHost.get(host);
	if (asked === undefined) {
		asked = new Set();
		askedByHost.set(host, asked);
	}
	if (asked.has(key)) return false;
	asked.add(key);
	return true;
}

/** One project: makes its ADR thing once, when its own things are read and none is there. */
function KeepAdr({ project }: { readonly project: WorkspaceId }) {
	const host = useHost();
	const adrs = useThings(project, { kind: AdrKind, from: "here" });
	const make = useMakeIn();
	const action = useAction();
	const ready = adrs.kind === "ready";
	const has = ready && adrs.rows.length > 0;
	useEffect(() => {
		if (!ready || has) return;
		if (!claimMake(host, `${project}:${AdrKind.name}`)) return;
		void action.run((ctx) => make(project, AdrKind, { name: "ADR", input: {} }, ctx));
	}, [action, has, host, make, project, ready]);
	return null;
}
