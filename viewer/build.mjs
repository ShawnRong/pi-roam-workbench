// Builds `viewer.ts` into `dist/`, which is not committed. `npm run viewer` writes it; the server runs this when
// `dist/` is missing or these inputs changed: this file, `viewer.ts`, `api.ts`, and the libraries it bundles.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = dirname(fileURLToPath(import.meta.url));

/** The languages colored, by Shiki's ids: others show plain. Every one is a file of its own, loaded when used. */
const LANGUAGES =
	"angular-html astro bash bat c clojure cmake cpp csharp css csv dart diff docker elixir elm erlang fish fsharp gleam glsl go graphql groovy haskell haml handlebars hcl html html-derivative http ini java javascript jinja json json5 jsonc jsonl jsx julia kotlin latex less liquid log lua make markdown matlab mdx nginx nim nix objective-c ocaml pascal perl php postcss powershell prisma proto pug puppet python r razor regex ruby rust sass scala scheme scss shellscript solidity sql stylus svelte swift systemverilog tcl terraform tex toml ts-tags tsx twig typescript vb verilog vhdl viml vue wasm wgsl xml yaml zig".split(
		" ",
	);

/** Changes one file of a dependency; fails when the text it changes is gone, so an update can't drop it silently. */
function patched(filter, changes) {
	return {
		name: `patch ${filter}`,
		setup: ({ onLoad }) =>
			onLoad({ filter }, async ({ path }) => {
				let contents = await readFile(path, "utf8");
				for (const [from, to] of changes) {
					if (!contents.includes(from)) throw new Error(`${basename(path)} no longer has: ${from}`);
					contents = contents.replaceAll(from, to);
				}
				return { contents, loader: "js" };
			}),
	};
}

/** What a rebuild follows: the sources, and the version of each library the bundle is made from. */
function inputStamp() {
	const hash = createHash("sha256");
	for (const name of ["build.mjs", "viewer.ts", "api.ts"]) {
		hash.update(name);
		hash.update(readFileSync(join(ROOT, name)));
	}
	for (const specifier of ["esbuild", "@pierre/diffs", "@earendil-works/elanor-code-themes/shiki", "shiki"]) {
		let dir = dirname(fileURLToPath(import.meta.resolve(specifier)));
		let version = "";
		for (;;) {
			try {
				const json = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
				if (typeof json.name === "string" && typeof json.version === "string") {
					version = `${json.name}@${json.version}`;
					break;
				}
			} catch {
				// not this directory
			}
			const parent = dirname(dir);
			if (parent === dir) throw new Error(`no package for ${specifier}`);
			dir = parent;
		}
		hash.update(version);
	}
	return hash.digest("hex").slice(0, 16);
}

export async function buildViewer() {
	const { build } = await import("esbuild");
	const result = await build({
		absWorkingDir: ROOT,
		entryPoints: { viewer: "viewer.ts" },
		outdir: "dist",
		bundle: true,
		splitting: true,
		format: "esm",
		target: "es2023",
		minify: true,
		legalComments: "none",
		entryNames: "[name]",
		chunkNames: "[name]-[hash]",
		define: { "process.env.NODE_ENV": '"production"' },
		write: false,
		logLevel: "error",
		plugins: [
			// Markup without `style` attributes and elements: the page's CSP refuses both (`styled` in `viewer.ts`).
			patched(/diffs\/dist\/utils\/hastToHtml\.js$/, [
				['style: "style"', 'style: "data-s"'],
				['attribute = `style="', 'attribute = `data-s="'],
			]),
			patched(/diffs\/dist\/utils\/(hostTheme|createUnsafeCSSStyleNode)\.js$/, [
				['document.createElement("style")', 'Object.assign(document.createElement("kb-style"), { hidden: true })'],
			]),
			{
				name: "fewer languages",
				setup: ({ onLoad }) =>
					onLoad(
						{ filter: /shiki\/dist\/langs-bundle-full[^/]*\.mjs$|shiki\/dist\/langs\.mjs$/ },
						async ({ path }) => {
							const text = await readFile(path, "utf8");
							if (!text.includes("import(")) return undefined;
							const wanted = new Set(LANGUAGES);
							// Each entry is `{ "id": "x", …, "import": (() => import("@shikijs/langs/x")) }`.
							const contents = text.replace(
								/import\((["'])@shikijs\/langs\/([^"']+)\1\)/g,
								(whole, _quote, id) => (wanted.has(id) ? whole : "Promise.resolve({ default: [] })"),
							);
							return { contents, loader: "js", resolveDir: dirname(path) };
						},
					),
			},
		],
	});
	return result.outputFiles.map(({ path, contents }) => ({ name: basename(path), contents }));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const stamp = inputStamp();
	const folder = join(ROOT, "dist");
	let fresh = false;
	try {
		fresh = (await readFile(join(folder, ".stamp"), "utf8")) === stamp;
		if (fresh) await readFile(join(folder, "viewer.js"));
	} catch {
		fresh = false;
	}
	if (!fresh) {
		const files = await buildViewer();
		await rm(folder, { recursive: true, force: true });
		await mkdir(folder, { recursive: true });
		for (const { name, contents } of files) await writeFile(join(folder, name), contents);
		// After the files: a stamp without `viewer.js` would be treated as done.
		await writeFile(join(folder, ".stamp"), stamp);
		const size = files.reduce((sum, { contents }) => sum + contents.length, 0);
		console.log(`${files.length} files, ${(size / 1e6).toFixed(1)} MB`);
	}
}
