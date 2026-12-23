## [Unreleased]

### Added

- **Architecture Decision Records (ADR)** (`workbench.adr`, `adr-domain.ts`, `adrs.ts`, `adr-screen.tsx`, `adr-pane.tsx`,
  `adr.module.css`, `markdown-editor.tsx`): every project workspace automatically gets an **ADR** entry beside **Task**
  in the coding rail and in any session's tab `+` menu (`workbench.adr-pane`, `keepMounted: true`).
  - **Editorial document reader & writer:** A responsive master-detail layout with a status-coded decision index on the
    left (`accepted`, `proposed`, `deprecated`, `superseded`) and a reading paper on the right (stacking cleanly with a
    back button in narrow session panes). Supports status filter chips, search (`ADR-0001`, `#1`, title or body),
    clickable `Superseded by` / `Supersedes` navigation links, and in-place Typora-style live Markdown editing
    (`markdown-editor.tsx`).
  - **Local Markdown mirror:** Every ADR write (`addAdr`, `updateAdr`, `deleteAdr`) automatically mirrors decisions to
    `<project>/.pi-roam/adr/` as `0001-slug.md` (with YAML `status` / `date` / `updated` frontmatter) plus `INDEX.md`,
    reusing `.pi-roam/.gitignore` and cleaning up stale or renamed files.
  - **Agent tools (`workbench__adr__*`):** `list`, `read`, `add`, `update`, and `delete` under `worker.ts`, guided by
    lightweight ADR criteria (hard to reverse, surprising without context, result of a real trade-off).
- Interactive dispatch replies (`dispatch-prompt.ts`, `task-form.tsx`, `rex.ts`): while a dispatched agent is `blocked`,
  the task sheet's Dispatch box reads the Rex pane (`rex capture --trim`), extracts any numbered interactive menu
  (a contiguous `1., 2., …` list with a selection marker `❯`, `>` or `▸`) into clickable option buttons, and lets the
  person send text or key presses (`enter`, `escape`, `tab`, `up`, `down`, `ctrl+c`, `1`–`9`, including an **Esc**
  button) directly to the pane via `rex send` and `rex send-key`. `workbench.task` version 6 adds `captureDispatch`
  under Read and `replyDispatch` under Write; `rex.ts` adds `captureBlock`, `sendText` and `sendKey`.
- Antigravity CLI (`agy`) as a dispatch agent (`agents.ts`, `domain.ts`), invoked as `agy --prompt-interactive <prompt>`.
- **Done** status (`done`) on the Task board (with a check icon), reordering the columns to **Todo**, **In Progress**,
  **Pending**, **In Review** and **Done**.
- Ticket files for the agent CLIs a dispatch runs (`issues.ts`): the board mirrors its tickets as Markdown in the
  project folder at `.pi-roam/issues/` — each `0007-fix-login.md` with `#number title`, a status line and the
  description, beside an `INDEX.md` listing them — on every task write (`addTask`, `updateTask`, `applyDispatch`,
  `cancelDispatch`) and before a dispatch. `.pi-roam/.gitignore` holds `*` so the folder ignores itself; tickets gone
  from the board, renamed files and interrupted writes' leftovers are removed. The board's value in the store stays
  the source of truth (shared, backed up); the files are a read-only mirror, and a folder that can't be written fails
  nothing. A dispatch's prompt names the task's file (`.pi-roam/issues/0007-fix-login.md`) and the board's index
  instead of pasting the description, so the agent reads and greps any ticket (the description stays inline when the
  mirror couldn't be written).
- Updated `README.md` (with screenshots under `docs/`) and `docs/rex-dispatch.md` for the current statuses, Antigravity
  CLI, tab reuse and interactive dispatch replies.

### Changed

- Merged `stuck` into `pending`: failed or stalled dispatches (`error` phase) now move the task to **Pending** and show
  a **Failed** badge on the card and row. The board value is version 4 and migrates existing `stuck` tasks to `pending`.
- Reusing a Rex session (`dispatch.ts`) now opens a new tab (window) in the remembered or folder-matching session
  instead of splitting a pane below an existing one, and raises the pane probe limit from 24 to 64.
- `rex.ts` detects a pane's working folder via `block call … process` (foreground, ancestors, then child `cwd`) with a
  fallback to `block call … pwd`, replacing `com.superlogical.terminal.pwd`.

### Removed

- Removed the **Plan** view tab from the Task screen (`task-screen.tsx`), keeping **List** and **Board** (`board-prefs`
  stored slot bumped to version 2).

### Fixed

- Guarded the page hold (`KeepTask` / `KeepAdr` in `web.tsx`) with a per-host in-flight set (`claimMake`) so React
  StrictMode double-mounts or hold remounts never create duplicate `Task` or `ADR` entries in a project.
- Interrupting a dispatched agent in Rex (Esc while it works) now reaches the board: the agent reports program status
  `idle` after `working`/`blocked`, which the listener folds to `blocked` with the message `interrupted in Rex`, moving
  the task to **Pending** instead of leaving it **In progress** until the stall rule fired. `idle` at a fresh start
  (Claude Code reports it for an instant before its first `working`) or after `done` still says nothing; the next
  `working` report (a new message typed in the pane) moves the task back to **In progress**.

## [0.4.0]

### Added

- The dispatch listener (`watch.ts`, `dispatch-watch.ts`): the server streams `rex events --all --json` while blocks
  are watched, folds each block's program status records (OSC 7501) into one phase (`blocked > error > working > done >
  idle`, ties to the latest), and moves the task through `applyDispatch`: In progress while the agent works, Pending
  (with its `blockedKind` and message) while it waits on a person, In review when it is done, Stuck when it fails,
  exits non-zero, loses its pane or goes quiet while working (the stall rule, 10 minutes). Each block's snapshot
  (`program_status`) is read as the stream starts, and the watched blocks live in a table, so a restart or a reload
  catches up and carries on. `workbench.task` version 5 adds `applyDispatch` and `cancelDispatch`; the board value is
  version 3 (dispatches keep `blockedKind` and `exitCode`; older boards migrate).
- Cancelling a dispatch: `cancelDispatch` (and the Dispatch box's **Cancel dispatch** while one is live) forgets the
  block, closes its Rex pane (`rex block close`), drops the dispatch record and puts the task back in To do. A second
  dispatch of the same task is refused while one is live.
- The agents' tools `workbench__task__dispatch` and `workbench__task__cancel`; `read` answers the task's dispatch
  record (agent, template, phase, blocked kind, message, times).
- The card says what a blocked or failed dispatch waits for, and the task's sheet shows its phase and message.
- `rex` is looked for at every call: `REX_BIN_DIR` when set, then `PATH`, then the copy inside the Rex app — a Pi
  server started outside a Rex terminal finds it without `PATH` changes.
- `rex.ts`: the program status snapshot (`block call … program_status`), the event stream (`events --all --json`),
  `block close` and `session kill`.

## [0.3.0]

### Added

- Dispatch settings on the Task board: a **Settings** button at the top right opens the board's dispatch templates — each
  an agent CLI (Claude Code or Pi), the skills to invoke (such as `pstack:poteto-mode`) and an extra prompt — and which
  one is the default. Templates and the default are kept on the board (the board value's version 2 and `workbench.task`
  version 4: `templates` and `defaultTemplate` under Read, `saveDispatchTemplates` under Write); older boards migrate
  their tasks and next number.
- Dispatching a task: a task's sheet carries a Dispatch box with a dropdown of the templates (the default picked first),
  an extra note for that dispatch alone, and **Dispatch**. `dispatchTask` builds the prompt (the template's skills as
  slash triggers first, then the ticket's `#number title` and Markdown description, the template's extra prompt and the
  note), runs the agent CLI with it (`claude --permission-mode default …` or `pi …`), and moves the task to In progress
  with its dispatch record (agent, template, session, block, window, phase `starting`, times).
- Reusing the Rex session of the project folder: a dispatch checks the sessions the board's earlier dispatches opened,
  then Rex's other sessions, for a pane working in the same folder (`rex session ls`, `rex block ls`,
  `com.superlogical.terminal.pwd`); when one works there it splits a pane below it instead of opening a new session,
  and otherwise creates a session in the folder (`rex new --cwd <folder> -- <agent> …`).
- The dispatch folder comes from the board project's nearest session defaults (the call may name `folder`).

## [0.2.0]

### Added

- The task board's tools for agents, on the `workbench.task` kind (`worker.ts`): `workbench__task__list`,
  `workbench__task__read`, `workbench__task__add` and `workbench__task__update`, behind code mode, each with a
  structured answer so a script can call and compose them. They come with the board: every session the board thing
  comes down to gets them (a board at a workspace reaches every session below it; a project's board, its sessions), and
  the board's ticks gate them — Read lists and reads a task, Write (a Participant) adds and changes one.
- `task` names the board to act on; left out, a tool takes the nearest `Task` thing coming down to the session (its
  project's, else the workspace's above it), so summarizing a settled demand into a task is one call.
- Turning a conversation into a task: the namespace line and the tools' instructions (`api("workbench__task")`) tell
  agents to add the demand once the person has settled it, filling every field — a short imperative title, status,
  agent, and a Markdown description written as the ticket in the workbench's template (Problem Statement, Solution,
  User Stories, Implementation Decisions, Testing Decisions, Out of Scope, Further Notes).
- The `workbench.task` kind's version 3: `addTask` answers `{ number }`, the number the board gave the task (version 2's
  holders keep its `null`, through `accepts`).

## [0.1.0]

### Added

- The task board: the `workbench.task` kind and its view, one `Task` thing kept in every project, its row at the top of the project in the coding rail.
- The Task pane: a session's area offers it in the "+" menu of its tabs and shows the board of the project the session
  works in, beside its chat.
- The Task view draws the project's tasks as a board (a column per status), a list (filter chips and collapsible
  groups) and a plan (every status as a stage), with the status marks, the running time, tokens, agent and age.
- Search by `#number` or title, Display's switches for the columns and card fields, and New's sheet; a card or row
  opens a task's own sheet to change its title, status, agent and description.
- The task sheets: full-width fields, Status and Agent side by side in a panel, and Cancel beside Create (Save) at the
  end. The description is Markdown read in place, as Typora writes it: its blocks show rendered, a block pressed opens
  as its source to write, leaving it reads it rendered again, and its character count runs under the box; a reader
  sees it rendered with nothing to press.
- Dragging a card of the board onto another column moves its task to that status: the card in hand fades, the column
  under it marks itself as the drop target, and the writer's `updateTask` writes the status alone; a reader drags
  nothing, another part's drag over a column is the browser's own, and a drop on the card's own column writes nothing.
- The Task kind's version 2: `workbench.task` keeps its tasks and next number, with `addTask` and `updateTask`
  behind Write; Read gives `tasks` and `nextNumber`.