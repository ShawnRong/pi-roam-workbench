# Workbench

> **Requires [Rex](https://www.superlogical.com/rex) Server 1.1 (Public Preview)** for the full Rex dispatch feature set
> (bracketed-paste replies via `com.superlogical.terminal.input`, active-viewport screen capture via `format`,
> TOCTOU-safe choice replies, one-click **Open in Rex**, background subagent progress, automatic recap summaries, and
> the optional `rex-plugin/workbench.lua` companion bridge block for `progress`/`ready`/`finish`/`block`/`attach` and
> live Rex TUI sync).
>
> - **macOS:** Rex → *Settings → Server → Server Version* → click the info button next to *Installed* → select **Preview**.
> - **Linux:** `curl -fsSL https://pkgs.superlogical.com/rex/install.sh | sh -s -- --channel preview`
> - **Rex 1.0 fallback:** basic dispatch, OSC 7501 status folding, `capture`, and `send`/`send-key` still degrade
>   gracefully on Rex 1.0; the board, cards, and ADR log also work without Rex installed.
> - **One-click "Open in Rex":** enable **Remote Control** in Rex (*Settings → General*).

A development workflow workbench for Pi Roam: run a project from its Kanban **Board**, keep its **ADRs** (Architecture
Decision Records), and dispatch every started card to a coding agent CLI (**Claude Code**, **Pi**, **Antigravity**) in
a [Rex](https://www.superlogical.com/rex) pane, in a git worktree of its own. Mirrors mitsuhiko's
[pi-kanban-orchestrator](https://github.com/mitsuhiko/pi-kanban-orchestrator) (Kanbanestrator v0.6.0) — boards, cards,
worktrees, landing, changes, notes, runs, mobile/touch UX, and the orchestrator — with the workbench's own **Rex
dispatch** (powered by **Rex Server 1.1 Public Preview**) in place of Kanbanestrator's per-card Pi Roam agent sessions.

## Design

- **The card is the durable object.** Its session, branch and worktree are resources a card holds for a while.
- **Store facts, derive the rest.** "Blocked", "running", "asking" and "in review" are computed, never typed in.
- **The server does mechanical work, agents do judgment.** The server runs git (worktrees, landing, checks) with fixed
  steps; the agent commits its work in its worktree and the board lands it.
- **Dispatch is Rex.** Starting a card hands it to an agent CLI running in a Rex pane whose folder is the card's
  worktree. What the agent reports through Rex's Program Status Protocol (OSC 7501) and `rex events --json` drives the
  card: working (busy), blocked (asking you, with the prompt's message and interactive replies), done (offered for
  review), error (failed), or stalled after ten silent minutes.

![Workbench board](screenshots/board.png)

## Install

Into a running Pi: open **Plugins → Add plugin** and enter this repository's URL
(`https://github.com/ShawnRong/pi-roam-workbench`), or from a terminal on the Pi's machine:

```sh
pi-roam plugin install https://github.com/ShawnRong/pi-roam-workbench
```

Dispatching cards requires **Rex Server 1.1 (Public Preview)** on the Pi's machine (`REX_BIN_DIR`, then `PATH`, then
Rex 1.1's `~/Library/Application Support/com.superlogical.rex/RexServer/Versions/Current/…`, then the bundled copy
inside `Rex.app`); the board, cards and ADR log work without it.

### Optional: Rex 1.1 companion bridge plugin (`rex-plugin/workbench.lua`)

To let agent CLIs in Rex panes call structured board actions (`progress`, `ready` with summary & screenshots, `finish`,
`block`, `attach`) via `rex block call`, and to view/navigate/approve cards directly inside a live Rex TUI block, load
`rex-plugin/workbench.lua` in `~/.config/rex/init.lua`:

```lua
if rex.plugin then -- requires Rex Server 1.1 (Public Preview)
  local dir = "/path/to/pi-roam-workbench/rex-plugin"
  package.path = package.path .. ";" .. dir .. "/?.lua"
  rex.plugin({ name = "workbench.bridge", module = "workbench" })
end
```

Reload Rex (`rex config reload`) and open a `workbench.bridge` block in your project's Rex session. Workbench
auto-discovers the bridge block, injects the `rex block call` instructions into every dispatched card's prompt, syncs
board cards into the Rex TUI (`h/j/k/l` move, `enter` jumps to the worker pane, `a` approves & lands a review card),
and ingests agent reports and worktree screenshots back onto the board.

## The board

- **To do** collects what needs you: cards offered for review, agents blocked on a prompt (asking), failed or stalled
  cards, and your own cards. **Overview** lists every board; **Sessions** the Pi sessions that belong to no board.
- **Columns belong to four fixed stages** — Backlog, Working, Review, Done — plus the **Abandoned** column for cards
  given up. Columns can be renamed, added and removed in the board's settings without touching the automation.
- **Dependencies, labels, archive:** cards wait for other cards (`blockedBy`, no cycles), carry labels, and can be
  archived (asking first when work never landed).
- **Queue and limit:** at most three agents of a board work at once (changeable); starting more puts cards in the queue
  and the board starts them in column order as places free up. **Queue all** does a whole column.
- **Orchestrator:** one long Pi Roam session per board to talk to beside it, with instructions people write. It makes
  cards and works through them in **runs**: the board starts them, a few at once, and tells it when one is offered,
  asks, gets stuck or is done. It may send work back (three times, then a person looks), answer blocked agents and land
  cards where the board lets agents land.

## A card's life

1. **Backlog** — nothing exists yet but the card. Write what should be done; the first line is the title, the rest the
   description. Paste screenshots into it.
2. **Start** (or ⌘ Enter) — the server makes a branch `card/<number>-<slug>` and a git **worktree** (`.worktrees/…` by
   default, kept out of `git status`), runs the board's setup commands, mirrors the board's cards to
   `<folder>/.pi-roam/issues/` (`INDEX.md` + one Markdown file per card), and opens a **Rex pane** in the worktree
   running the board's dispatch template. The card is **Working**.
3. **While it works** — Rex's program status is folded per block: `working` keeps the card busy (with active background
   subagent records surfaced into the card's live progress line); `blocked` (permission, question, sign-in) marks it
   **asking** with the agent's message, and the card sheet captures the active viewport (`com.superlogical.terminal.format`
   on Rex 1.1, falling back to `rex capture --trim`), parses numbered choices (with TOCTOU screen/timestamp verification
   before pressing a digit, rejecting truncated or multi-select prompts), sends replies via Rex 1.1 bracketed paste
   (`com.superlogical.terminal.input`), offers **Open in Rex** to jump straight to the live pane, plus Esc and Refresh;
   when `done` arrives (or exit 0), Workbench also inspects the agent's local transcript (Claude Code `away_summary` /
   last message, or Pi session) to auto-populate the review **summary** and catch turns that ended on a natural-language
   question (keeping them **asking** instead of prematurely moving to Review); `error` (or a non-zero exit, a closed
   pane, a gone session, or ten quiet minutes while working) marks it failed. A **stop** closes the pane and leaves the
   worktree for a retry.
4. **Review** — the card waits in **Review** (in To do and in the app's **Inbox**, counted in the sidebar badge). A
   person **lands** it (squash, merge or rebase; locally, pushed, or as a GitHub pull request — after the board's
   checks), or **requests changes**: the words and line comments (plus any newly attached files materialized under
   `.pi-roam/attachments/`) go atomically to the same Rex pane via bracketed paste, or, if the pane is gone, a fresh
   dispatch carries them in its prompt.
5. **Done** — landing merges the branch, then cleanup closes the pane and removes the worktree and branch. Work that
   didn't land stays on its branch when a card is abandoned, and taking the card up again goes on from there.

### Dispatch templates

Each board keeps dispatch **templates** (the Dispatch section of its settings): a name, an **agent CLI**
(`claude --permission-mode default`, `pi`, `agy --prompt-interactive`), **skills** to invoke first (entered comma- or
newline-separated, sent as slash triggers such as `/pstack:poteto-mode`), and an **extra prompt** added after the
ticket. One template is the board's default; another can be picked per dispatch from the card's **Rex** tab, together
with an optional note for that dispatch alone.

The prompt a dispatch sends joins, with blank lines: the template's skills, `#<number> <title>`, the path of the card's
mirror file (or the description inline when the folder can't be written), summaries of completed prerequisite cards
(`blockedBy`), materialized attachment paths (`.pi-roam/attachments/<number>/…`, gitignored), the worktree's branch and
rules (commit there, the board merges; don't merge, push or remove the worktree), `rex block call` bridge instructions
(when a Rex 1.1 `workbench.bridge` block is open in the session), the template's extra prompt, then undelivered
comments (including backlog comments) and the dispatch's note.

### Rex session choice

A dispatch opens its pane in a Rex session that is still alive from earlier dispatches of the board, else in any Rex
session with a pane working in the project (or the card's worktree) — up to 64 panes probed — as a new tab, and only
when none matches creates a new session (`rex new`). The pane's label is `#<number> <title>`.

## Changes and comments on lines

The numbers on a card (files +added −removed) open everything it changed on one page — uncommitted work included, side
by side or in one column, by file. Press **+** beside a line, or drag over several, to comment. Comments wait until
you **Request changes** (or answer the card in any other way) and go to the agent together; the orchestrator can note
lines too (`note`). **Viewed** folds a file until it changes again. After landing, the same page shows what landed.

## ADR log

Each project automatically gets an **ADR** log (`workbench.adr`), shown in the coding rail and in any session's tab
`+` menu (`workbench.adr-pane`): a split master-detail reader (status filters, search, clickable supersede links,
in-place Markdown editing), mirrored to `<project>/.pi-roam/adr/`. Sessions get `workbench__adr__list/read/add/
update/delete` tools with the lightweight ADR philosophy (record only what is hard to reverse, surprising without
context, and a real trade-off).

## For agents

Sessions at or below a board get tools on its kind: `make`, `cards`, `card`, `create`, `edit`, `start`, `comment`,
`attach`, `attachment`; in the board's orchestrator: `run`, `send-back`, `note`, `answer`, `land-card`. (Card agents
run in Rex panes and report through Rex's program status, not through board tools.)

## Limits

- **Review waits are the board's own state** (a card in Review), not Pi Roam requests: they show in the app's To do and
  Inbox (with sidebar count) and are never stale; Pi's global Request Inbox does not list them.
- Card agents in Rex do not hold Pi Roam worker tools directly; to call `progress`, `ready` (with screenshots), `finish`,
  `block`, or `attach`, load the optional Rex 1.1 companion plugin (`rex-plugin/workbench.lua`). Without it, Workbench
  still reads OSC 7501 status, background task progress, and Claude Code / Pi local session recaps automatically.
- **Tokens** are not counted (Rex has none); `agy` program-status reporting is unmeasured, so for it process exit is the
  completion signal unless it emits OSC 7501.
- A worktree is no sandbox; files live in Pi's data folder; descriptions are edited by one person at a time.

## Files

| File | What it holds |
| --- | --- |
| `plugin.ts` | The maker of the plugin's names (`workbench`). |
| `contract.ts` | `workbench.board` (the board kind), its cards/config/statuses, the dispatch templates, the ADR kinds and the selections. |
| `contract.web.ts` | The `workbench.adr-pane` side entry token in a session's area. |
| `domain.ts` | Pure dispatch rules: phases, blocked kinds, limits, agent CLIs, elapsed/age formatting. |
| `adr-domain.ts`, `adrs.ts`, `adr-screen.tsx`, `adr-pane.tsx`, `adr.module.css` | The ADR log: rules, Markdown mirror, reader/editor, pane. |
| `agents.ts` | Agent CLI command table and the dispatch prompt builder. |
| `issues.ts` | Ticket mirror: file naming, Markdown, `INDEX.md`, `materializeIssues` for `.pi-roam/issues/`. |
| `rex.ts` | Rex CLI runner: sessions, blocks (list, creator names, reconciliation), folders, program status snapshots (with `owner.pid`, `id`, `title`), optional pane details, event stream, Rex 1.1 active-viewport `format` capture / `input` bracketed paste / `focusPane` (with Rex 1.0 fallback), custom `callBlock`, close, binary lookup (including Rex 1.1 Preview). |
| `agent-transcript.ts` | Local session transcript reader (Claude Code `away_summary` & last message, Pi session matching) and implicit-question detector. |
| `bridge.ts`, `rex-plugin/workbench.lua` | Rex Server 1.1 Public Preview companion Lua block (`workbench.bridge`): agent RPC (`progress`/`ready`/`finish`/`block`/`attach`) and live Rex Kanban TUI (`enter` jump, `a` approve). |
| `dispatch.ts` | Rex session selection for a dispatch (remembered, project folder, or new). |
| `dispatch-prompt.ts` | Parsing captured Rex pane screens: tail and numbered option menus. |
| `dispatch-watch.ts` | Pure fold of OSC 7501 records and `rex events --json` into phases and stalls. |
| `watch.ts` | Server listener: watched-blocks table, `rex events --all --json` stream with 2s restart and `block ls` reconciliation on each stretch, stall clock, phase writes (with pane details when blocked or stalled) to the engine. |
| `own.ts` | The plugin's own remote contract (`CardAgent.say`: words to the orchestrator's session). |
| `server.ts` | Server facet wiring: store, files, board, ADR log, engine, Rex listener, viewer route. |
| `server/store.ts` | Durable tables: boards, cards, entries, files, runs, orchestrators, changes, notes. |
| `server/board-object.ts` | The board kind's methods (cards, moves, dispatch, review, land, archive, notes, runs, templates, capture/reply). |
| `server/engine.ts` | Jobs (start → worktree/setup/dispatch, land, pr, cleanup, archive), deliveries to Rex panes, review offers, change counts, run news to orchestrator. |
| `server/git.ts`, `server/diff.ts`, `server/changes.ts`, `server/machine.ts`, `server/files.ts` | Worktrees, landing, diffs and notes, commands on the machine, stored attachments. |
| `server/adrs-object.ts` | ADR log value, methods and mirror. |
| `server/viewer-route.ts`, `viewer/` | The changes viewer bundle and its route. |
| `worker.ts`, `worker/` | Worker facets: board tools, orchestrator tools, ADR tools, the session's `CardAgent.say`, orchestrator prompt section. |
| `web.tsx`, `web/` | The page: app (To do, board, card, changes, Inbox, overview, sessions, orchestrator, settings), ADR views/panes, dispatch box and templates UI. |
| `icon.svg`, `icon.tsx` | System-adaptive Pi Mosaic & Wire mark (standalone 64×64 SVG and theme-adaptive `WorkbenchIcon` React component). |
| `shared/` | Pure rules: cards, notes, orchestrator words/prompt section, hand-back text. |
| `messages.ts` | Localized UI strings. |

## Develop

```sh
pnpm install                      # Node >=26.15.1
pnpm run format
pnpm run check
pnpm test                         # store, board/Rex dispatch, git, changes, ADR, dispatch fold and prompt tests
pnpm run test:page                # page view tests on stand-ins
pnpm run viewer                   # optional: build viewer/dist (gitignored) before the first Changes view
```
