# Dispatching a task to an agent in a Rex session

A ticket on the board is handed to a coding agent CLI — Claude Code, Pi, … — running in a Rex terminal,
and the ticket's status follows what that agent does: it runs, it waits for the person, it finishes, it
fails or it goes quiet. This document is the design. All of it is built (§8): the dispatch templates and their
settings, the Dispatch box on a task's sheet, the prompt and agent command (`agents.ts`), opening the agent's pane
in the Rex session of the project folder (`rex.ts`, `dispatch.ts`), the listener that folds the agent's program
status into the task's status (`watch.ts`, `dispatch-watch.ts`), cancelling, the stall rule, the agents' tools and
the card's blocked message. The facts about Rex and Claude Code were measured on the machine (Rex 1.0.1, api rev 31,
Claude Code 2.1.345); what was measured is in [What the proof of concept showed](#9-what-the-proof-of-concept-showed).

## The mechanism in one picture

```text
person / board                    workbench server                 Rex                        agent CLI
   │ Dispatch a task #12 ───────▶ pick agent + cwd + prompt
   │                                rex run --json -s <session> ───▶ new block, PTY ──────────▶ claude "…"
   │                                record { sessionId, blockId } ──▶ block_id
   │                                listen: rex events --all --json ◀── block_event …
   │                                fold program status per block            program_status_changed
   │  board shows the status ────── ticket status / phase / msg        (OSC 7501: working, blocked, done,
   │                                                                     error; kind permission|question|auth)
   │ Answer a question ──────────▶ rex send -b <block> … + send-key enter ──────────────────▶ answer typed
   │  board shows it again ───────  state leaves blocked → working
   │                                done → the result waits for a look ─────────────────────▶ turn finished
```

## 1. What Rex gives (all verified)

**Dispatch** — one block in one session:

```sh
rex run --json -s <session> --cwd <project dir> --label <label> --focus=false -- claude --permission-mode default "<prompt>"
# → {"window_id":"window:…","block_ids":["block:…"],"revision":2}
```

A session is made with `rex new <label> --json` (its id), or one is reused; `rex run` opens a new window in it
unless `-b <anchor> --split=below` puts the block beside another. A block that was created to run a program closes
when the program exits, and the window closes with its last block. **The session stays**, empty, until someone
destroys it.

**Status** — the Program Status Protocol (OSC 7501). An agent that adopts it writes escape sequences into its
terminal; Rex stores a record per `id` and exposes it two ways:

- a stream: `rex events --all --json` (NDJSON, flushed per event; `-s <session>` narrows it),
- a snapshot: `rex block call -b <block> program_status` →
  `{"records":[{"state":"blocked","kind":"permission","msg":"approve Write: /…/hello.txt","app":"claude-code","effective_app":"claude-code","updated_at":"…"}]}`.

A record: `state` ∈ `idle · working · done · blocked · error`, and with `blocked` a `kind` ∈
`permission · question · auth` and a one-line `msg` already decoded; `progress` (0–100) optional. Claude Code reports
`idle` for an instant at startup (before its first `working`), when the person interrupts a turn in the pane with Esc
(`working` → `idle`; the next message the person types goes back to `working`), and never after `done` (Esc at the
finished prompt leaves it `done`). Records are cleared
by `clear`, by a soft reset of the terminal, and when the terminal's program exits or a new shell prompt starts
(`working`/`blocked` go, `done`/`error` survive) — the terminal decides the rest.

**Events** — the stream is a stream of sessions, each with events; the block events that matter here are:

| `event` (in `payload.event`) | Payload | What it means |
| --- | --- | --- |
| `block_event` → `name: "program_status_changed"` | `{ id, record, reason }` | The agent reported a state |
| `block_event` → `name: "program_status_removed"` | `{ ids, reason }` | Records cleared (e.g. `[""]`, the root) |
| `block_event` → `name: "child_exited"` | `{ exit_code, error? }` | The program exited |
| `block_event` → `name: "bell"` / `"desktop_notification"` | `{}` / `{title, body}` | Softer attention hints |
| `block_event` → `name: "process_changed"` | `{ foreground }` | The foreground program changed |
| `session_event` → `block_closed` | `{ block_id, reason }` | `reason`: `request` (someone closed it), `exit` (program exited), `session` |

Only `creator_name: "com.superlogical.terminal"` block events are relevant. Other sessions on the same machine
emit them too — a listener matches on its own `block_id`s.

**Answering a pending agent** — whatever a person would do at the keyboard:
`rex send -b <block> "<text>"` types, `rex send-key -b <block> enter` presses. In a permission dialog Enter takes
the highlighted row (`1. Yes`); `2` picks "yes, allow this for the session" where that row exists (a Read of a file
outside the project, or a Bash command, asks per directory/pattern). A question dialog (AskUserQuestion) takes Enter
on the highlighted option. `rex capture -b <block> --trim` reads the screen when the script needs more than `msg`.

**Cancelling** — `rex block close <block>` closes the block and ends its program, `rex session kill <session>`
(API `session.destroy`) destroys the session and everything in it.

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

Ties go to the most recently updated record. A phase change is a transition; the blocked phase carries `kind` and
`msg`. `rex events` is the source of transitions, `program_status` is the snapshot that rebuilds them after a
restart (records outlive the listener, and `done`/`error` outlive the process). The snapshot's records carry no
`id` (measured: `{records:[{state, kind?, msg?, app, effective_app, updated_at, owner}]}`), so its first record is
taken as the root and the rest numbered; the stream's `program_status_changed` does carry `id`.

`idle` is not a phase of its own: an `idle` report says nothing at a fresh start or after a finished turn, but an
`idle` after the block was `working` or `blocked` is the person interrupting the agent (Esc in the Rex pane): the fold
answers `blocked` with the message `interrupted in Rex`, and the next `working` report resumes the run. The snapshot
of a block that was interrupted reads `idle` alone, so after a restart the board keeps the phase it already wrote.

A phase that stops moving is not an event but the fold × a clock: remember `lastEventAt` per block and call it
stalled when `now − lastEventAt` passes a threshold while the phase is `working` (not while `blocked`: that is the
agent waiting for a person, not a hang). The workbench's threshold is `DISPATCH_STALL_MS`, 10 minutes, checked
every 30 seconds; the stall is an `error` whose message says how long it was quiet, and a late event replaces it. `bell` and `desktop_notification` are the fallback hints for an agent that
does not report status (a `claude -p` run, say).

## 3. Mapping to the board's statuses

The board's five statuses already say what a run is doing. The phase decides the status; the person can always
move a card by hand afterwards.

| What Rex reports | Phase | Ticket status | Kept on the ticket |
| --- | --- | --- | --- |
| Dispatch accepted (`block_id` in hand) | – | `in_progress` (sets `startedAt`) | dispatch record |
| `program_status_changed` → `working` | running | `in_progress` | `lastEventAt` |
| `→ blocked` (`permission`, `question`, `auth`) | blocked | `pending` | `blockedKind`, `message` (the `msg`) |
| `→ done` | finished | `in_review` | `finishedAt` |
| `→ error` | failed | `stuck` | `message` |
| `→ idle` after `working`/`blocked` (Esc in Rex) | interrupted | `pending` | `message` ("interrupted in Rex") |
| `child_exited` ≠ 0, or the block closed while `in_progress` | ended | `stuck` | exit code / close reason |
| Nothing for the stall threshold while `working` | stalled | `stuck` | `lastEventAt` |
| Dispatch cancelled by the person (`rex session kill` / `rex block close`) | – | `todo` | the dispatch record is dropped |

`in_review` is the end of a dispatch: the agent stopped, the result waits for a look. The board has no `done`; a
person reviewing the result moves the task where it belongs.

The same signals in the OAR-style vocabulary, for reference:

| Reference (OAR-style) | Rex signal |
| --- | --- |
| `turn_started` / running | `program_status_changed` → `working` (snapshot: `program_status`) |
| retry | not exposed; visible as `working` that does not move |
| blocked / waiting on a person | `state=blocked` + `kind` + `msg` |
| `turn_ended` completed | `state=done` |
| failed | `state=error`, or `child_exited` ≠ 0 |
| cancelled | `program_status_removed`, `block_closed`, `session_destroyed` |
| stalled | the fold × clock (no event for the threshold) |

## 4. The dispatch record a task keeps

A task row today is `{ number, title, status, description, agent, tokens, startedAt, createdAt, updatedAt }`. A
dispatch adds one more field to the row (a new version of `workbench.task`, the stored board is the same value plus
the new column):

```ts
dispatch: {
  agent: string,        // the CLI it runs: "claude", "pi", …
  sessionId: string,    // "session:…"
  blockId: string,      // "block:…"
  windowId?: string,
  phase: "starting" | "working" | "blocked" | "done" | "error",
  blockedKind?: "permission" | "question" | "auth",
  message?: string,     // the last msg, for a person reading the card
  dispatchedAt: number,
  lastEventAt: number,  // the clock the stall rule reads
  finishedAt?: number,
  exitCode?: number,
}
```

It is the ticket's link to its Rex session and its last known phase: the listener rebuilds the phase from the
snapshot and rewrites it, the card shows it (a blocked card says what it waits for; a running card shows how long),
and a second dispatch is refused while one is live. The `agent` field names the CLI; `tokens` stays 0 until a source
for it exists (see Open questions).

## 5. Lifecycle

1. **Dispatch.** A person presses Dispatch on the task's sheet (or an agent tool calls it). The board takes the
   task's number, its title and its Markdown description; picks the agent CLI, the project folder as `cwd` and the
   Rex session (`new` or reuse); writes the row's `dispatch`, sets the status `in_progress` and `startedAt`.
2. **Run.** `rex run --json` puts the block in the session; the listener is already streaming, or starts now and
   reads the snapshot for the new block.
3. **Pending.** A `blocked` record flips the ticket to `pending` and stores `blockedKind` + `msg` ("approve Write:
   …/hello.txt", "answer: Which fruit do you prefer? (Apple · Banana)"). The person answers in the Rex pane, or the
   board sends the answer itself (`rex send` + `rex send-key enter`). The state leaving `blocked` is the only
   confirmation there is.
4. **Complete.** `done` → `in_review`, `finishedAt` set. The session stays: the person can read the pane, and the
   result waits for a look.
4b. **Interrupt.** The person presses Esc in the pane while the agent works: it reports `idle`, which flips the ticket
   to `pending` with `message: "interrupted in Rex"`. The dispatch stays live: typing a new message in the pane (or
   through the board) reports `working` again and the run carries on; cancelling the dispatch still ends it.
5. **Fail.** `error` → `stuck` with the message; a non-zero `child_exited`, or a block closed while `in_progress` →
   `stuck` with the exit code or the close reason.
6. **Stall.** No event for the threshold while `working` → `stuck` (the dispatch keeps its `blockId`, so a late
   event still reaches the ticket).
7. **Cancel.** `rex session kill` / `rex block close` → the dispatch record goes, the ticket returns to `todo`.
8. **Restart.** Rex keeps the session and its records; the listener re-reads `program_status` for every live
   dispatch on start and carries on. A dispatch whose session is gone (`session_destroyed`, or `rex block ls` does not
   find the block) becomes `stuck` with that reason.

After a dispatch completes the board may destroy the session (the person chose to be done with it) or leave it for
the review; by default, leave it — the pane is the evidence.

## 6. Agents: what to run and what each reports

The board's `agent` field names a CLI. The dispatch resolves the name to a command:

| Agent | Command | Status it reports |
| --- | --- | --- |
| `claude` | `claude [--permission-mode default] "<prompt>"` (and a skill trigger before the prompt, below) | The full OSC 7501 status — `idle`, `working`, `blocked` (permission/question), `done` |
| `claude -p` (headless, one-shot) | `claude -p "<prompt>"` | **Nothing**: no `working`/`blocked`/`done` at all; the program exits when the turn ends. `child_exited` is the only completion signal, so no pending is observable |
| `pi` | not measured yet | unknown — same contract expected: report OSC 7501, and it shows up in the events unchanged |

So a dispatch that wants the pending state must run the interactive CLI. A one-shot dispatch is fine for a task
that never asks anything: it ends when the process ends (and `rex wait <block> --json` / `child_exited` tells you).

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

The prompt is the ticket: its number and title first, then its Markdown description (the workbench's template —
Problem Statement, Solution, User Stories, Implementation Decisions, Testing Decisions, Out of Scope, Further
Notes). Three optional parts, kept in the board's **dispatch templates** (Settings, top right of the board):

- **agent CLI** — Claude Code (`claude --permission-mode default "<prompt>"`) or Pi (`pi "<prompt>"`);
- **skills** — the triggers put first, before the ticket (`pstack:poteto-mode` → `/pstack:poteto-mode`), comma
  separated in the template's field, joined on the prompt's first line;
- **extra prompt** — words the template adds after the ticket;
- and, per dispatch, an **extra note** — words the person adds to this dispatch only.

One template is the board's default and is picked for the Dispatch box's dropdown; another can be chosen there for
one dispatch. `cwd` is the project folder the board lives in (its nearest session defaults' folder); the pane's
label is the ticket's (`#12 keep-the-board-in-step` or the like), so the session picker reads like the board.

## 8. Where this goes in the workbench plugin

**Built** (0.4.0):

- `contract.ts` — `workbench.task` version 5: the `dispatch` field on a task row (with its `blockedKind` and
  `exitCode`), the board's `templates` and `defaultTemplate` state, and under Write `saveDispatchTemplates`,
  `dispatchTask` (refused while the task has a live dispatch), `applyDispatch` (the listener's write: phase, blocked
  kind, message, exit code) and `cancelDispatch`. The board value is version 3 (migrating versions 1 and 2).
- `agents.ts` — the agent command table (name → argv, where the prompt goes) and the prompt builder; pure.
- `rex.ts` — the Rex CLI runner: `session ls`, `block ls`, `block call … com.superlogical.terminal.pwd`,
  `block call … program_status`, `events --all --json` (a stream), `new`, `split`, `run`, `block close`,
  `session kill`; and where `rex` is looked for (`REX_BIN_DIR`, `PATH`, the app's copy).
- `dispatch.ts` — which session the agent runs in: the sessions the board's earlier dispatches opened (remembered from
  every task's `dispatch.sessionId`, alive in `rex session ls`), then any other session with a pane working in the
  same folder; a new pane splits below that pane (`rex split --split=below`) and a session with no pane gets a window
  (`rex run`); no session working there makes one (`rex new --cwd <folder> -- <agent> …`).
- `dispatch-watch.ts` — the fold, pure: a block's program status records (OSC 7501) to one phase
  (`blocked > error > working > done > idle`, ties to the latest record; `idle` after working or blocked is an
  interruption, `blocked` with the message `interrupted in Rex`), the lines of `rex events --json` to what
  they say of a block, the ends (exit 0 → done, non-zero → error with its code, the pane closed or the session gone →
  error) and the stall (`DISPATCH_STALL_MS`, 10 minutes of silence while working).
- `watch.ts` — the listener, a local object of the plugin's server facet, live for the plugin's life: the blocks
  watched in a table (`add`/`remove` from the board), one `rex events --all --json` stream while any is watched,
  the `program_status` snapshot for each block as the stream starts (a restart or reload catches up there), and each
  phase change written back to the task through `applyDispatch`. A block's end drops nothing here: the watch stays
  until the dispatch is cancelled, the block closes or the session goes, so a late word still reaches the ticket.
- `server.ts` — wires `saveDispatchTemplates`, `dispatchTask` (registers the new block with the listener),
  `applyDispatch` (phase → status: `working` in progress, `blocked` pending, `done` in review, `error` stuck, with
  the kind, the message and the end's time) and `cancelDispatch` (forgets the block, closes its Rex pane, drops the
  record and puts the task back in `todo`). The folder is the board's project folder from its nearest session
  defaults (the call may name `folder`).
- `worker.ts` — the agents' tools `dispatch` and `cancel` beside `list`, `read`, `add` and `update`; `read`
  answers the task's dispatch (phase, blocked kind, message).
- `task-screen.tsx`, `task-parts.tsx`, `dispatch-settings.tsx`, `task-form.tsx` — the Settings button and its sheet
  (templates: agent CLI, skills, extra prompt, default), the Dispatch box on a task's sheet (template dropdown, note,
  Dispatch — and Cancel while the dispatch is live, with its phase and message), and the card: a blocked or failed
  dispatch says what the agent waits for.
- Tests: the agent table, the prompt builder, the fold and `readRexEvent` and `resolveRex` pure; the Rex runner and
  session choice against a faux `rex` on the path; the server's templates, dispatch, listener (status events, a
  non-zero exit, cancel) and the worker's tool list on server stand-ins; the Settings sheet, Dispatch box, Cancel and
  the card's blocked message on page stand-ins.

**Not yet**: tokens stay 0 (Rex has no count); `pi` as an agent CLI is unmeasured (it would report program status the
same way or look like `claude -p`); what a person's own status drag does while a dispatch is live (§10).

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
- **Pi.** Not measured. The dispatch needs the same OSC 7501 reports; until then `pi` would look like `claude -p`
  (no events beyond `child_exited`), unless a wrapper reports status. (`child_exited` 0 is read as `done`, so a
  one-shot run at least ends in `in_review`.)
- **A second question while blocked.** No request ids: two dialogs in a row are two `blocked` transitions, and the
  board cannot tell which answer settled which. Reading the screen (`capture`) is the only way to say what is being
  asked beyond `msg`.
- **Which session.** Answered for a dispatch: a session per project folder. The dispatch checks the sessions earlier
  dispatches on the board opened, then Rex's other sessions, for a pane working in the same folder and splits a new
  pane below it there; only when none works in the folder does it open a new session.
- **Closing.** After `in_review`, does the board close the session for the person (and when), or leave it? The POC
  left the decision to the person and destroyed the session by hand.
- **The board's own status edits vs. phase.** A person dragging a `pending` card to `in_progress` while the agent
  is still blocked: the phase overwrites the drag, or the drag cancels the dispatch. To decide.