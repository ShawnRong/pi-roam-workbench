# Dispatching a task to an agent in a Rex session

> **Note (Workbench 0.5.0):** this document describes the Rex dispatch rules, kept as they are. Since 0.5.0 the board
> around them is Kanbanestrator's: a dispatch belongs to a **card** (not a numbered task on a board value), it runs in
> the card's **git worktree**, and its phase maps onto the card's state — `working`/`starting` → Working and busy,
> `blocked` → **asking** (with the message and the reply controls), `done` → the card is offered for **review**,
> `error` (including a stall) → a problem on the card, a person's stop → stopped. Deliveries (comments, request
> changes, landing hand-backs) go into the same pane with `rex send`; when the pane is gone a fresh dispatch carries
> them in its prompt. Reviews are the board's own state, not Pi requests. `task` below reads `card` throughout.
A ticket on the board is handed to a coding agent CLI — Claude Code, Pi, Antigravity — running in a Rex terminal,
and the ticket's status follows what that agent does: it runs, it waits for the person, it finishes, it
fails or it goes quiet. This document is the design and matches the current implementation (§8): dispatch templates and
their settings, ticket mirroring to `.pi-roam/issues/` (`issues.ts`), the Dispatch box and interactive prompt controls
on a task's sheet (`task-form.tsx`, `dispatch-prompt.ts`), the prompt and agent command (`agents.ts`), opening the
agent's tab in the Rex session of the project folder (`rex.ts`, `dispatch.ts`), the listener that folds the agent's
program status into the task's status (`watch.ts`, `dispatch-watch.ts`), answering blocked prompts (`captureDispatch`,
`replyDispatch`), cancelling, the stall rule, the agents' tools and the card's blocked/failed message. The facts about
Rex and Claude Code were measured on the machine (Rex 1.0.1, api rev 31, Claude Code 2.1.345); what was measured is in
[What the proof of concept showed](#9-what-the-proof-of-concept-showed).

## The mechanism in one picture

```text
person / board                    workbench server                 Rex                        agent CLI
   │ Dispatch task #12 ─────────▶ mirror .pi-roam/issues/
   │                                pick agent + cwd + prompt
   │                                rex run / rex new --json ────▶ new block, PTY ──────────▶ claude "…"
   │                                record { sessionId, blockId } ──▶ block_id
   │                                listen: rex events --all --json ◀── block_event …
   │                                fold program status per block            program_status_changed
   │  board shows the status ────── ticket status / phase / msg        (OSC 7501: working, blocked, done,
   │                                                                     error; kind permission|question|auth)
   │  sheet reads blocked prompt ── rex capture --trim ──────────▶ parse numbered options
   │ Answer from sheet or Rex ────▶ rex send / rex send-key ───────────────────────────────▶ answer typed
   │  board shows it again ───────  state leaves blocked → working
   │                                done → the result waits for a look ─────────────────────▶ turn finished
```

## 1. What Rex gives (all verified)

**Dispatch** — one block in one session:

```sh
rex run -s <session> --cwd <project dir> --label <label> --focus=false --json -- claude --permission-mode default "<prompt>"
# → {"window_id":"window:…","block_ids":["block:…"],"revision":2}
```

A new session is created with `rex new <label> --cwd <project dir> --json -- <command> …`, or an existing session is
reused with `rex run` (opening a new tab/window; `rex split -b <anchor> --split=below` is also supported by `rex.ts`
when splitting beside an anchor). A block created to run a program closes when the program exits, and the window closes
with its last block. **The session stays**, empty, until someone destroys it.

**Status** — the Program Status Protocol (OSC 7501). An agent that adopts it writes escape sequences into its
terminal; Rex stores a record per `id` and exposes it two ways:

- a stream: `rex events --all --json` (NDJSON, flushed per event; `-s <session>` narrows it),
- a snapshot: `rex block call -s <session> -b <block> program_status` →
  `{"records":[{"state":"blocked","kind":"permission","msg":"approve Write: /…/hello.txt","app":"claude-code","effective_app":"claude-code","updated_at":"…"}]}`.

A record: `state` ∈ `idle · working · done · blocked · error`, and with `blocked` a `kind` ∈
`permission · question · auth` and a one-line message already decoded (`msg`; the reader also accepts `message` when
`msg` is absent, both in snapshots and in event records); `progress` (0–100) optional. Claude Code reports
`idle` for an instant at startup (before its first `working`), when the person interrupts a turn in the pane with Esc
(`working` → `idle`; the next message the person types goes back to `working`), and never after `done` (Esc at the
finished prompt leaves it `done`). Records are cleared
by `clear`, by a soft reset of the terminal, and when the terminal's program exits or a new shell prompt starts
(`working`/`blocked` go, `done`/`error` survive) — the terminal decides the rest.

**Events** — the stream is a stream of sessions, each with events; the block and session events that matter here are:

| `event` (in `payload.event`, or top-level) | Payload | What it means |
| --- | --- | --- |
| `block_event` → `name: "program_status_changed"` | `{ id, record, reason }` | The agent reported a state |
| `block_event` → `name: "program_status_removed"` | `{ ids, reason }` | Records cleared (e.g. `[""]`, the root) |
| `block_event` → `name: "child_exited"` | `{ exit_code, error? }` | The program exited |
| `block_event` → `name: "bell"` / `"desktop_notification"` | `{}` / `{title, body}` | Softer attention hints (not currently folded by the listener) |
| `block_event` → `name: "process_changed"` | `{ foreground }` | The foreground program changed (not currently folded) |
| `session_event` → `block_closed` | `{ block_id, reason }` | `reason`: `request` (someone closed it), `exit` (program exited), `session` |
| top-level `session_destroyed` | `{ session_id }` | The session was destroyed |

Only `creator_name: "com.superlogical.terminal"` block events are relevant. Other sessions on the same machine
emit them too — a listener matches on its own `block_id`s (and `session_id` for `session_destroyed`).

**Answering a pending agent** — whatever a person would do at the keyboard:
`rex send -s <session> -b <block> -- "<text>"` types exact text, `rex send-key -s <session> -b <block> <key>` presses a
key (`enter`, `escape`, `tab`, `up`, `down`, `ctrl+c`, `1`–`9`). In a permission dialog Enter takes
the highlighted row (`1. Yes`); `2` picks "yes, allow this for the session" where that row exists (a Read of a file
outside the project, or a Bash command, asks per directory/pattern). A question dialog (`AskUserQuestion`) takes a digit
or Enter on the highlighted option. `rex capture -s <session> -b <block> --trim` reads the screen when the UI needs
more than `msg`.

**Cancelling** — `rex block close -s <session> <block>` closes the block and ends its program,
`rex session kill <session>` (API `session.destroy`) destroys the session and everything in it.

**Closing the session when the agent is done** — not automatic: after the program exits the block and its window go,
the session stays. Someone has to destroy it: the script (`rex session kill`), or a Lua listener
(`rex call("session.destroy", { session_id = ctx.session_id })` from a `rex.on("terminal.program_status_changed")`
handler — note `rex.session.destroy{}` is not on the Lua table), or the Rex app's own setting
*Settings > Interface > Closing tabs > Closing last tab = close_session* (client action
`client.setting.interface.tab_closing.last_tab`), which applies when the last tab closes and when its program exits.

**Where `rex` is.** Rex puts its own directory at the front of `PATH` and sets `REX_BIN_DIR` in every terminal it
opens (rex docs: automate/cli#path); the Pi server is no Rex terminal, so neither is set for it. `rex.ts` looks for
the CLI itself, at every call: `REX_BIN_DIR/rex` when set, then `rex` on `PATH`, then the copy inside the app
(`/Applications/Rex.app/Contents/Helpers/Rex Server.rex/Contents/MacOS/rex`, or under `~/Applications`). A startup
file that sets `PATH` to a fixed list, or a server started by launchd, therefore needs no change.

**What Rex does not give.** No request ids: an `app_request` has no `requestId` to pair an answer with — an answer is
visible only as the state leaving `blocked` (`working`, or another `blocked` for the next prompt). No file-change
list (no `fileChanges`; the screen or a diff of the project is the source). No token accounting — `progress` is a
percentage an agent may or may not report.

## 2. Reading the agent's status (the fold)

Per dispatched block, keep the records by `id` and fold them to one phase, the same order Rim uses:

```
blocked  >  error  >  working  >  done  >  idle
```

Ties go to the most recently updated record (`updated_at`). A phase change is a transition; the blocked phase carries
`kind` and `msg`. `rex events` is the source of transitions, `program_status` is the snapshot that rebuilds them after a
restart (records outlive the listener, and `done`/`error` outlive the process). The snapshot's records carry no
`id` (measured: `{records:[{state, kind?, msg?, app, effective_app, updated_at, owner}]}`), so its first record is
taken as the root (`""`) and the rest numbered (`#1`, `#2`, …); the stream's `program_status_changed` does carry `id`.

`idle` is not a phase of its own: an `idle` report says nothing at a fresh start or after a finished turn, but an
`idle` after the block was `working` or `blocked` is the person interrupting the agent (Esc in the Rex pane): the fold
answers `blocked` with the message `interrupted in Rex`, and the next `working` report resumes the run. The snapshot
of a block that was interrupted reads `idle` alone, so after a restart the board keeps the phase it already wrote.

Terminal ends (`child_exited`, `block_closed`, `session_destroyed`) fix the block's phase: `child_exited` with code 0
folds to `done` (`exitCode: 0`); non-zero folds to `error` (`exit code <N>`, `exitCode: <N>`). A `block_closed` or
`session_destroyed` folds to `error` (`the pane closed` / `the session is gone`) only if the block has not already
reached `done` or `error`.

A phase that stops moving is not an event but the fold × a clock: the listener remembers when it last heard an event
for each block and marks it stalled when `now − lastHeard` passes `DISPATCH_STALL_MS` (10 minutes, checked every 30
seconds) while the phase is `working` (not while `blocked`: that is the agent waiting for a person, not a hang). The
stall folds to `error` (`no word from the agent for 10m`), and a late `program_status_changed` replaces it.

## 3. Mapping to the board's statuses

The board's five statuses (`todo`, `in_progress`, `pending`, `in_review`, `done`) already say what a run is doing. The
phase decides the status (`statusForPhase` in `domain.ts`); the person can always move a card by hand afterwards.

| What Rex reports | Folded phase | Ticket status | Kept on the ticket |
| --- | --- | --- | --- |
| Dispatch accepted (`block_id` in hand) | `starting` | `in_progress` (sets `startedAt`) | dispatch record |
| `program_status_changed` → `working` | `working` | `in_progress` | `lastEventAt` |
| `→ blocked` (`permission`, `question`, `auth`) | `blocked` | `pending` | `blockedKind`, `message` (the `msg`) |
| `→ done`, or `child_exited` = 0 | `done` | `in_review` | `finishedAt` (and `exitCode: 0` on exit) |
| `→ error` | `error` | `pending` | `message`, `finishedAt` |
| `→ idle` after `working`/`blocked` (Esc in Rex) | `blocked` | `pending` | `message` (`"interrupted in Rex"`) |
| `child_exited` ≠ 0, or `block_closed` / `session_destroyed` before end | `error` | `pending` | `exitCode` / close reason, `finishedAt` |
| Nothing for `DISPATCH_STALL_MS` while `working` | `error` | `pending` | `message` (stall duration), `finishedAt` |
| Dispatch cancelled by the person (`cancelDispatch` → `rex block close`) | – | `todo` | the dispatch record is dropped |

`in_review` is the end of a dispatch: the agent stopped, the result waits for a look. A person reviewing the result moves the task to `done` (or back to `todo`).

The same signals in the OAR-style vocabulary, for reference:

| Reference (OAR-style) | Rex signal |
| --- | --- |
| `turn_started` / running | `program_status_changed` → `working` (snapshot: `program_status`) |
| retry | not exposed; visible as `working` that does not move |
| blocked / waiting on a person | `state=blocked` + `kind` + `msg` |
| `turn_ended` completed | `state=done` (or `child_exited` = 0) |
| failed | `state=error`, or `child_exited` ≠ 0 |
| cancelled | `program_status_removed`, `block_closed`, `session_destroyed` |
| stalled | the fold × clock (no event for the threshold) |

## 4. The dispatch record a task keeps

A task row is `{ number, title, status, description, agent, tokens, startedAt, createdAt, updatedAt, dispatch? }`. The
optional `dispatch` field holds the run's state (`DispatchSchema` in `contract.ts`):

```ts
dispatch: {
  agent: string,        // the CLI it runs: "claude", "pi", "agy"
  template: string,     // id of the dispatch template used
  sessionId: string,    // "session:…"
  blockId: string,      // "block:…"
  windowId: string,     // "window:…" ("" if none)
  phase: "starting" | "working" | "blocked" | "done" | "error",
  blockedKind?: "permission" | "question" | "auth",
  message: string,      // the last msg ("" when empty), for a person reading the card
  dispatchedAt: number,
  lastEventAt: number,  // ms since epoch of the last status update written to the board
  finishedAt: number,   // 0 while live; ms since epoch when phase reaches done or error
  exitCode?: number,
  pane?: {              // read when the run blocks or stalls; shown to people, never used for the phase
    foreground?: string, // process.foreground's program name or command
    title?: string,      // the pane title
    inputMode?: string,  // e.g. "echo=on canonical=off signals=on"
    readAt: number,      // ms since epoch
  },
}
```

It is the ticket's link to its Rex session and its last known phase: the listener rebuilds the phase from the
snapshot and rewrites it, the card shows it (a blocked or failed card says what it waits for; a running card shows how
long; when blocked or stalled, a quiet line names the pane's foreground, title and input modes), and a second dispatch is refused while one is live (`starting`, `working`, or `blocked`). The `agent` field
names the CLI; `tokens` stays 0 until a source for it exists (see Open questions).

## 5. Lifecycle

1. **Dispatch.** A person presses Dispatch on the task's sheet (or an agent tool calls `dispatch`). The server mirrors
   all board tickets into `<cwd>/.pi-roam/issues/` (`issues.ts`), builds the prompt and CLI argv (`agents.ts`), chooses
   a Rex session (`dispatch.ts`: a still-alive session remembered from earlier dispatches on the board, then any Rex
   session with a pane working in `cwd` up to 64 panes probed, opening a new tab with `rex run`; otherwise `rex new`),
   writes the row's `dispatch` (`phase: "starting"`), sets `status: "in_progress"` and `startedAt`, refreshes the
   ticket mirror, and registers the block with `DispatchWatch`.
2. **Run.** The listener is already streaming `rex events --all --json` or starts now, reads the `program_status`
   snapshot for each watched block, and writes phase changes back through `applyDispatch`.
3. **Pending.** A `blocked` record flips the ticket to `pending` and stores `blockedKind` + `msg` ("approve Write:
   …/hello.txt", "answer: Which fruit do you prefer? (Apple · Banana)"). The person can answer in the Rex pane or
   directly from the task sheet: while `phase === "blocked"`, the sheet calls `captureDispatch` (`rex capture --trim`),
   parses any contiguous numbered choice menu with a cursor marker (`❯`, `>`, `▸`) into clickable option buttons
   (`dispatch-prompt.ts`), and provides a text reply bar (`replyDispatch` → `rex send` + `rex send-key enter`), an
   `Esc` button (`rex send-key escape`), and a `Refresh` button. The state leaving `blocked` is the only confirmation.
4. **Complete.** `done` (or `child_exited` = 0) → `in_review`, `finishedAt` set. The session stays: the person can read
   the pane, and the result waits for a look. The watch remains active until the dispatch is cancelled, the block
   closes, or the session is destroyed, so a follow-up turn in the same pane still updates the ticket.
4b. **Interrupt.** The person presses Esc in the pane (or clicks `Esc` on the sheet) while the agent works: it reports
   `idle`, which flips the ticket to `pending` with `message: "interrupted in Rex"`. The dispatch stays live: typing a
   new message in the pane (or through the sheet's reply bar) reports `working` again and the run carries on; cancelling
   the dispatch still ends it.
5. **Fail.** `error` → `pending` with the message; a non-zero `child_exited`, or a `block_closed` / `session_destroyed`
   before `done`/`error` → `pending` with the exit code or close reason. When a block closes or its session is
   destroyed, the listener drops it from the watched table.
6. **Stall.** No event for `DISPATCH_STALL_MS` (10 minutes) while `working` → `error` → `pending` (the dispatch keeps
   its `blockId` and stays watched, so a late event still reaches the ticket).
7. **Cancel.** `cancelDispatch` removes the block from `DispatchWatch` first (so closing the pane is not misread as an
   error), calls `rex block close` (ignoring errors if the pane is already gone), drops the `dispatch` record, sets
   `status: "todo"` and `startedAt: 0`, and refreshes the ticket mirror.
8. **Restart.** Rex keeps the session and its records; `DispatchWatch` persists watched blocks in its `Watched` table
   and re-reads `program_status` for every watched block on start of each stretch. When the `rex events --all --json`
   stream exits unexpectedly, the listener waits 2 seconds, bumps its wake-up so the outer loop ends that stretch and
   starts the next: it reconciles every watched session with `rex block ls`, reads the snapshots again, and starts a
   fresh stream. A watcher whose block is no longer in `block ls`, or whose `program_status` answers `not found`, is
   folded as `the pane closed` (or keeps `done`/`error` if it already reached one) and leaves the watch; a block list
   or status that fails for another reason decides nothing, so a temporarily unavailable Rex closes no cards.

After a dispatch completes the board leaves the Rex session open by default — the pane is the evidence.

## 6. Agents: what to run and what each reports

The template's `agent` field names a CLI (`AGENT_CLIS` in `domain.ts`). `agentCommand` in `agents.ts` resolves the name
to a command:

| Agent | Command | Status it reports |
| --- | --- | --- |
| `claude` (Claude Code) | `claude --permission-mode default "<prompt>"` | The full OSC 7501 status — `idle`, `working`, `blocked` (permission/question), `done` |
| `pi` (Pi) | `pi "<prompt>"` | Not measured yet — same OSC 7501 contract expected; without it, `child_exited` is the completion signal |
| `agy` (Antigravity) | `agy --prompt-interactive "<prompt>"` | Not measured yet — runs the initial prompt interactively and keeps the session open; same OSC 7501 contract expected |
| `claude -p` (reference, not in picker) | `claude -p "<prompt>"` | **Nothing**: no `working`/`blocked`/`done` at all; the program exits when the turn ends. `child_exited` is the only completion signal, so no pending is observable |

So a dispatch that wants the pending state must run an interactive CLI that emits OSC 7501. A one-shot dispatch is fine
for a task that never asks anything: it ends when the process ends (`child_exited` 0 → `done` → `in_review`).

Flags and gotchas seen with Claude Code:

- The machine's `~/.claude/settings.json` runs Claude Code in **auto mode**, which lets it act without asking.
  Use `--permission-mode default` to get the permission prompts (and so the `pending` state).
- A folder Claude Code does not trust blocks at once: `blocked kind=permission msg="trust this folder"`.
- Claude Code takes `/pstack:poteto-help …` and other plugin skills as the prompt — that is the skill trigger.
- The Rex agent skill tells an agent to name its session (`rex session rename <label>`), which in default
  permission mode is itself a permission prompt at the start.
- `rex wait <block>` follows the process, not the turn: on an interactive agent that has finished a turn it just
  times out; `rex wait <session>` returns when the session is destroyed.

## 7. What the prompt is

`buildDispatchPrompt` (`agents.ts`) joins these non-empty parts with blank lines:

1. **skills** — the template's skill triggers on the first line (`pstack:poteto-mode` → `/pstack:poteto-mode`,
   space-joined; edited comma- or newline-separated in Settings);
2. **ticket heading** — `#<number> <title>`;
3. **ticket body** — when the board mirrored its tickets in the project folder (`issues.ts`), a short instruction naming
   the ticket's file (`.pi-roam/issues/0007-fix-login.md`) plus `.pi-roam/issues/INDEX.md` and `grep -rn` for searching
   all tickets; when the folder cannot be written, the task's Markdown description inline (Problem Statement, Solution,
   User Stories, Implementation Decisions, Testing Decisions, Out of Scope, Further Notes);
4. **extra prompt** — words the template adds after the ticket;
5. **extra note** — optional words the person (or agent tool) adds for this dispatch alone.

Templates live on the board (Settings icon button at the top right of the board): each has a name, an **agent CLI**
(`claude`, `pi`, or `agy`), **skills**, and an **extra prompt**. One template can be marked as the board's default and
is preselected in the Dispatch box's dropdown; another can be chosen there for a single dispatch. `cwd` is the project
folder the board lives in (its nearest session defaults' folder, unless `folder` is passed to `dispatchTask`); the
pane's label is `#<number> <title>` (single line, capped at 120 chars), so the session picker reads like the board.

## 8. Where this goes in the workbench plugin

**Built** (0.4.0):

- `contract.ts` — `workbench.task` version 6: `DispatchSchema` (`agent`, `template`, `sessionId`, `blockId`,
  `windowId`, `phase`, `blockedKind?`, `message`, `dispatchedAt`, `lastEventAt`, `finishedAt`, `exitCode?`), board
  `templates` and `defaultTemplate`, `captureDispatch` under Read, and `saveDispatchTemplates`, `dispatchTask` (refused
  while the task has a live dispatch), `applyDispatch`, `cancelDispatch`, and `replyDispatch` under Write.
- `domain.ts` — pure rules and bounds: `TASK_STATUSES` (`todo`, `in_progress`, `pending`, `in_review`, `done`),
  `DISPATCH_PHASES`, `BLOCKED_KINDS`, `DISPATCH_KEYS`, `DISPATCH_STALL_MS` (10 min), `AGENT_CLIS` (`claude`, `pi`,
  `agy`), `ISSUES_DIR` (`.pi-roam/issues`), `isLivePhase`, and `statusForPhase`.
- `agents.ts` — the agent command table (`claude`, `pi`, `agy`) and `buildDispatchPrompt` (with `issueFile` mirror
  reference or inline description fallback) + `skillTrigger`; pure.
- `issues.ts` — the read-only ticket mirror: `issueFileName`, `issueMarkdown`, `indexMarkdown`, and `materializeIssues`
  writing `.pi-roam/issues/`, `INDEX.md`, and `.pi-roam/.gitignore` (`*`), refreshed on every task write and dispatch.
- `dispatch-prompt.ts` — pure parser for captured terminal screens: `trimCapture` (16k char cap) and
  `parseDispatchPrompt` (28-line tail and contiguous numbered option menus carrying a `❯`/`>`/`▸` cursor marker).
- `rex.ts` — the Rex CLI runner: `session ls`, `block ls` (and `listWatchedBlocks`, which tells an unreadable list
  from an empty one), `block call … process` (falling back to `pwd`), `block call … program_status` (a discriminated
  snapshot: records, `not_found`, or another error), `block call … title` / `input_mode` / `process` for optional pane
  details, `events --all --json` (stream), `new`, `split`, `run`, `capture --trim`, `send`, `send-key`, `block close`,
  `session kill`; and `resolveRex` (`REX_BIN_DIR`, `PATH`, the Rex app bundle).
- `dispatch.ts` — which session the agent runs in: remembered sessions from any task's `dispatch.sessionId` that are
  still alive in `rex session ls`, then any other session with a pane working in the same folder (up to 64 panes
  probed); reusing a session opens a new tab (`rex run`), and only when none match does it create a new session
  (`rex new --cwd <folder> -- <agent> …`).
- `dispatch-watch.ts` — the fold, pure: program status records (OSC 7501) to one phase
  (`blocked > error > working > done > idle`, ties to the latest record; `idle` after working or blocked is an
  interruption, `blocked` with `"interrupted in Rex"`), `readRexEvent` for `rex events --json`, terminal ends (exit 0
  → `done`, non-zero → `error` with exit code, pane closed or session destroyed → `error`), and stall.
- `watch.ts` — the listener (`DispatchWatch`), a local object of the server facet backed by the `Watched` table:
  one `rex events --all --json` stream while any block is watched; a stream that ends by itself wakes the outer loop
  after 2 seconds so the next stretch reconciles each session with `rex block ls`, reads `program_status` snapshots
  (telling `ok`, `not_found` and other errors apart), and starts a fresh stream. A block missing from `block ls` or
  answering `not_found` folds as closed and leaves the watch; read failures leave the last fold alone. Also a 30s
  stall timer (`DISPATCH_STALL_MS`), phase writes carrying `blockId` (stale writes are dropped), and optional pane
  details (`process`, `title`, `input_mode`) read when a run blocks or stalls. Blocks stay watched across turns until
  cancelled, closed, or their session is destroyed.
- `server.ts` — `Board` value version 4 (migrating v1–v3, folding `stuck` into `pending` and adding `done`), ticket
  mirroring (`mirrorTickets`), and handlers for `saveDispatchTemplates`, `dispatchTask`, `applyDispatch`,
  `cancelDispatch`, `captureDispatch`, and `replyDispatch`.
- `worker.ts` — the agents' tools `dispatch` and `cancel` beside `list`, `read`, `add` and `update`; `read`
  returns the task's `dispatch` summary (`agent`, `template`, `phase`, `blockedKind`, `message`, `lastEventAt`,
  `finishedAt`).
- `task-screen.tsx`, `task-parts.tsx`, `dispatch-settings.tsx`, `task-form.tsx` — the Settings button (`RexIcon`) and
  template sheet, the Dispatch box on a task's sheet (template dropdown, note, Dispatch/Cancel, status notice, and
  interactive prompt controls when blocked: numbered option buttons, text reply, Esc, Refresh), and the card/row
  badges and blocked/failed message.
- Tests: `agents.test.ts`, `dispatch-watch.test.ts`, `dispatch-prompt.test.ts`, `issues.test.ts`, `server.test.ts`
  (against a faux `rex` in `fake-rex.ts`), `worker.test.ts`, `task.test.tsx`, `task-pane.test.tsx`.

**Not yet**: tokens stay 0 (Rex has no count); `pi` and `agy` OSC 7501 reporting are unmeasured; what a person's own
status drag does while a dispatch is live (§10).

## 9. What the proof of concept showed

Three cases, each a Rex session with one Claude Code block, watched through `rex events --all --json`:

1. **A skill.** `/pstack:poteto-help what is the Laziness Protocol? Answer in three bullets.` — Claude Code took
   the slash command, loaded the skill, read `principle-laziness-protocol/SKILL.md` and answered citing it. The
   monitor saw `working` → `blocked kind=permission msg="approve Read: …/pstack/0.15.51/docs/harness/claude-code.md"`
   → (answered) → `working` → … → `done`.
2. **Pending.**
   - permission: `blocked kind=permission msg="approve Bash: rex session rename create-hello-txt"`, then
     `blocked kind=permission msg="approve Write: /private/tmp/rex-dispatch-test/proj/hello.txt"`;
   - question: `blocked kind=question msg="answer: Which fruit do you prefer? (Apple · Banana)"`.
3. **Complete.** After the answer: `working` → `done`. `done` stays in the block's records and is still readable
   from `program_status` later; the next message flips it back to `working`.

Also verified: a Lua listener (`rex do closer.lua -s <session> --for 60s`) destroying the session on `done`; the
session surviving a program's exit; `rex wait` returning `{"exit_code":0}` for a one-shot program, timing out on a
live interactive agent, and `{"session_id":…}` when a session is destroyed; `claude -p` emitting no program status.

## 10. Open questions

- **Tokens.** The board keeps a `tokens` count. Rex has none and the program status protocol has no such field;
  the source would be the CLI's own accounting (Claude Code's session files or its telemetry), or the field stays 0
  for dispatches.
- **Pi and Antigravity (`agy`).** Not measured. Both need OSC 7501 reports for live `working`/`blocked`/`done`
  transitions; until then they behave like `claude -p` (no events beyond `child_exited`, where exit 0 is read as `done`
  → `in_review` and non-zero as `error` → `pending`).
- **A second question while blocked.** No request ids: two dialogs in a row are two `blocked` transitions, and the
  board cannot tell which answer settled which. The task sheet mitigates this by re-capturing the screen
  (`captureDispatch` → `rex capture --trim`) whenever `lastEventAt` or `message` changes or the person clicks Refresh,
  and parsing the last highlighted numbered menu (`dispatch-prompt.ts`).
- **Disappeared blocks across restarts (resolved).** On every stretch of the listener (start, list change, stream
  restart) `watch.ts` reconciles each watched session with `rex block ls`. A block not in the list is folded as
  `closed` (`the pane closed`); one whose `program_status` answers `not found` is too. A block that already reached
  `done` or `error` before vanishing keeps that fold (so a `done` block still goes to review). When the block list or
  snapshot fails for another reason (Rex down, connection refused), nothing is judged gone and the last fold stays;
  the next stretch tries again.
- **Closing.** After `in_review`, does the board close the session for the person (and when), or leave it? Currently
  left to the person so the pane remains available for review.
- **The board's own status edits vs. phase.** `updateTask` changes `status` without touching `dispatch`, so a person
  dragging a `pending` card to `in_progress` while the agent is still blocked will be overwritten on the next
  `applyDispatch`. Decide whether a manual drag should cancel or detach the dispatch, or stay advisory.
