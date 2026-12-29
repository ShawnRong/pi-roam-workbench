// The tools of every agent near a board: its cards, their files, and starting cards.

import {
	arr,
	bool,
	lastName,
	obj,
	opt,
	str,
	until,
	type WorkspaceId,
	WorkspaceId as WorkspaceIdSchema,
} from "@earendil-works/pi-roam/v1";
import { chord, type ExecutionEnv } from "@earendil-works/pi-roam/v1/worker";
import {
	answered,
	defineTool,
	MAKER_NOTE,
	makeAsAgents,
	type SessionObjects,
	WORKSPACE_FROM,
} from "@earendil-works/pi-roam/v1/worker/harness";
import {
	BoardId,
	BoardKind,
	Card,
	CardChange,
	CardDetail,
	CardId,
	CHUNK,
	DispatchTemplateSchema,
	FILE_MAX,
	type FileId,
	IMAGE_TYPES,
	NewCard,
} from "../contract.ts";
import {
	type Board,
	board,
	CARD_FROM,
	downloaded,
	FROM,
	oneCard,
	PICTURE_MAX,
	type Root,
	read,
	write,
} from "./access.ts";

export function make(here: SessionObjects["here"]) {
	return defineTool({
		name: "make",
		description: `Makes the board of a place (${WORKSPACE_FROM}; one per place), for the repository in \`folder\` (a full path; left out: the project's own folder). Answers \`{ board }\`. ${MAKER_NOTE}`,
		parameters: obj({
			workspace: opt(WorkspaceIdSchema),
			name: str({ min: 1, max: 200 }),
			location: opt(obj({ machine: str({ min: 1 }), folder: str({ min: 1 }) })),
		}),
		structuredOutputSchema: obj({ board: BoardId }),
		execute: async ({ workspace, name, location }, _api, context) =>
			answered({
				board: await chord(
					(ctx) =>
						makeAsAgents(
							here,
							workspace as WorkspaceId | undefined,
							BoardKind,
							{ name, input: location === undefined ? {} : { location: location as never } },
							ctx,
						),
					context,
				),
			}),
	});
}

export function templates() {
	return defineTool({
		name: "templates",
		description:
			`Lists the board's Rex dispatch templates (specialist executor roles such as Implementer, Reviewer) and the default template (${FROM}). ` +
			"Pass a template's id or name in `create`/`edit` to assign which specialist executes a card.",
		parameters: obj(board),
		structuredOutputSchema: obj({ templates: arr(DispatchTemplateSchema), defaultTemplate: str() }),
		replay: "safe",
		execute: async ({ board: id }, _api, context) =>
			answered(
				await chord(async (ctx) => {
					const info = await until((await read(id, ctx)).info, () => true, ctx);
					return { templates: info.config.templates, defaultTemplate: info.config.defaultTemplate };
				}, context),
			),
	});
}

export function cards() {
	return defineTool({
		name: "cards",
		description: `Lists a board's cards (${FROM}), archived ones left out. Answers \`{ cards }\`.`,
		parameters: obj(board),
		structuredOutputSchema: obj({ cards: arr(Card) }),
		replay: "safe",
		execute: async ({ board: id }, _api, context) =>
			answered({
				cards: await chord(async (ctx) => {
					const all = await until((await read(id, ctx)).cards, () => true, ctx);
					return all.filter((each) => !each.archived);
				}, context),
			}),
	});
}

export function card() {
	return defineTool({
		name: "card",
		description: `Reads a card's description, thread and attachments (${FROM}; ${CARD_FROM}).`,
		parameters: obj(oneCard),
		structuredOutputSchema: CardDetail,
		replay: "safe",
		execute: async ({ board: id, card: which }, _api, context) =>
			answered(await chord(async (ctx) => (await read(id, ctx)).card({ card: which }, ctx), context)),
	});
}

export function create() {
	return defineTool({
		name: "create",
		description:
			`Makes cards, all or none (${FROM}). Supports parent/subtask plans (\`parent: "#1"\`), dependency edges (\`blockedBy\`, ` +
			"unblocking at review by default, plus `requireDone` for done-only), and specialist executor assignment (`template` by id or name). " +
			"Each says when it begins (`begin`). Answers their ids in order.",
		parameters: obj({ ...board, cards: arr(NewCard, { min: 1, max: 50 }) }),
		structuredOutputSchema: obj({ cards: arr(CardId) }),
		execute: async ({ board: id, cards: made }, _api, context) =>
			answered({ cards: await chord(async (ctx) => (await write(id, ctx)).create({ cards: made }, ctx), context) }),
	});
}

export function edit() {
	return defineTool({
		name: "edit",
		description: `Changes a card's title, description, labels, parent, blockers (\`blockedBy\`/\`requireDone\`), or assigned executor template (${FROM}; ${CARD_FROM}); what you leave out stays.`,
		parameters: obj({ ...oneCard, change: CardChange }),
		structuredOutputSchema: obj({}),
		execute: async ({ board: id, card: which, change }, _api, context) => {
			await chord(async (ctx) => (await write(id, ctx)).change({ card: which, change }, ctx), context);
			return answered({});
		},
	});
}

export function start() {
	return defineTool({
		name: "start",
		description: `Starts a card: an agent CLI is dispatched to it in a Rex pane (in a git worktree of its own), or the card is queued until the board has room (it limits how many work at once) (${FROM}; ${CARD_FROM}).`,
		parameters: obj(oneCard),
		structuredOutputSchema: obj({}),
		execute: async ({ board: id, card: which }, _api, context) => {
			await chord(async (ctx) => (await write(id, ctx)).start({ card: which }, ctx), context);
			return answered({});
		},
	});
}

export function comment() {
	return defineTool({
		name: "comment",
		description:
			`Writes a comment on a card (${FROM}; ${CARD_FROM}): decisions and findings worth keeping, not progress. ` +
			"`toAgent`: also put it in front of that card's agent; use it only when the agent must act on it.",
		parameters: obj({ ...oneCard, text: str({ min: 1, max: 50_000 }), toAgent: opt(bool()) }),
		structuredOutputSchema: obj({}),
		execute: async ({ board: id, card: which, text, toAgent }, _api, context) => {
			await chord(
				async (ctx) => (await write(id, ctx)).comment({ card: which, text, toAgent: toAgent === true }, ctx),
				context,
			);
			return answered({});
		},
	});
}

/** Reads `path` where the agent works and puts it on the board; its id. */
async function uploaded(
	target: Board["upload"],
	env: ExecutionEnv | undefined,
	path: string,
	ctx: Root,
): Promise<FileId> {
	if (env === undefined) throw new Error("You work on no machine here, so there is no file to attach.");
	const info = await env.fileInfo(path, ctx);
	if (!info.ok) throw new Error(`${path}: ${info.error.message}`);
	if (info.value.size > FILE_MAX) throw new Error(`${path} is larger than 100 MB.`);
	const data = await env.readBinaryFile(path, ctx);
	if (!data.ok) throw new Error(`${path}: ${data.error.message}`);
	if (target === undefined) throw new Error("You may not write to this board.");
	const name = lastName(path);
	const mime = typeOf(name);
	let file: FileId | undefined;
	let offset = 0;
	do {
		const piece = data.value.subarray(offset, offset + CHUNK);
		const done = offset + piece.length >= data.value.length;
		file = await target({ ...(file === undefined ? {} : { file }), name, mime, offset, data: piece, done }, ctx);
		offset += piece.length;
	} while (offset < data.value.length);
	return file;
}

const TYPES: Readonly<Record<string, string>> = {
	png: "image/png",
	jpg: "image/jpeg",
	jpeg: "image/jpeg",
	gif: "image/gif",
	webp: "image/webp",
	mp4: "video/mp4",
	webm: "video/webm",
	mov: "video/quicktime",
	pdf: "application/pdf",
	txt: "text/plain",
	log: "text/plain",
	md: "text/markdown",
	json: "application/json",
};

function typeOf(name: string): string {
	return TYPES[name.split(".").at(-1)?.toLowerCase() ?? ""] ?? "application/octet-stream";
}

const Paths = arr(str({ min: 1 }), { max: 20 });

export function attach() {
	return defineTool({
		name: "attach",
		description: `Attaches files from where you work (\`paths\`) to a card, with a comment (${FROM}; ${CARD_FROM}). Screenshots show on the card.`,
		parameters: obj({ ...oneCard, paths: Paths, text: opt(str({ max: 50_000 })) }),
		structuredOutputSchema: obj({ files: arr(str()) }),
		execute: async ({ board: id, card: which, paths, text }, api, context) =>
			answered({
				files: await chord(async (ctx) => {
					const target = await write(id, ctx);
					const files: FileId[] = [];
					for (const path of paths) files.push(await uploaded(target.upload, api.env, path, ctx));
					await target.comment({ card: which, text: text ?? "", files, toAgent: false }, ctx);
					return files;
				}, context),
			}),
	});
}

export function attachment() {
	return defineTool({
		name: "attachment",
		description:
			`Opens an attachment of a card (${FROM}; \`file\` from card or a message): shows you a picture; anything else is ` +
			"copied to a temporary folder where you work and its path answered.",
		parameters: obj({ ...board, file: str({ min: 1 }) }),
		structuredOutputSchema: obj({ name: str(), path: opt(str()) }),
		execute: async ({ board: id, file }, api, context) => {
			const { info, data } = await chord(
				async (ctx) => downloaded(await read(id, ctx), file, FILE_MAX, ctx),
				context,
			);
			if (data === undefined) throw new Error("The file is too large.");
			if (IMAGE_TYPES.includes(info.mime) && data.length <= PICTURE_MAX)
				return {
					output: [
						{ type: "image" as const, data: data.toString("base64"), mimeType: info.mime },
						{ type: "text" as const, text: info.name },
					],
					structuredOutput: { name: info.name },
				};
			if (api.env === undefined) throw new Error("You work on no machine here, so the file can't be copied.");
			const folder = await api.env.createTempDir("kanban-", context);
			if (!folder.ok) throw folder.error;
			// The name is someone's words: only its last part, and never a hidden or parent folder.
			const path = await api.env.joinPath(
				[folder.value, lastName(info.name).replace(/^\.+/, "") || "file"],
				context,
			);
			if (!path.ok) throw path.error;
			const written = await api.env.writeFile(path.value, data, context);
			if (!written.ok) throw written.error;
			return answered({ name: info.name, path: path.value });
		},
	});
}
