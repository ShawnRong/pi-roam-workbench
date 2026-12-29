// The plugin's own contract between its server and its part in a session (the board's orchestrator): put words and
// pictures in front of the agent. Only the server holds it.

import { arr, method, obj, Session, SessionId, str } from "@earendil-works/pi-roam/v1";
import { InputAuthor } from "@earendil-works/pi-roam/v1/harness";
import { BoardId } from "./contract.ts";
import { workbenchPlugin } from "./plugin.ts";

/** A picture to put in a message: its file on the board. */
export const Picture = obj({ id: str(), name: str(), mime: str() });

export const CardAgent = workbenchPlugin.remote("card-agent", {
	version: 3,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	methods: {
		/** Places a message by `author`; one with the same `requestId` is placed once. */
		say: method(obj({ board: BoardId, author: InputAuthor, text: str(), pictures: arr(Picture), requestId: str() })),
	},
});
