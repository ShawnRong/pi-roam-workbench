// `SessionParts` on page stand-ins: the real page has the transcript plugin serving the registry, a page with this
// plugin's facet alone has none, and a contribution to a registry no plugin declares is reported (`registry_undeclared`).
// This serves it as the transcript plugin does: every plugin's parts in plugin order.

import { defineFacet } from "@earendil-works/pi-roam/v1";
import { SessionParts } from "@earendil-works/pi-roam/v1/web/transcript";

/** The transcript plugin's side of the page, for the tests of what this plugin contributes to `SessionParts`. */
export const transcriptStandIn = defineFacet((host) => {
	host.serve(SessionParts, { compose: (table) => table.flatMap(({ value }) => value) });
});
