# Workbench

My development workflow workbench: a **Task** board in every project.

- The thing kind `workbench.task` with its view `workbench.task` (Tasks).
- The page hold keeps one `Task` thing in every project below Pi (the `workbench.projects` selection); a project made
  while the page is open gets its row too. A thing kind with a view is its level's content in the coding rail, so each
  project draws its Task row at the top of its level, above its sessions.
- The Task view is the project's task board: its tasks kept in the project's Task thing (list, board and plan views;
  search, Display and New; tasks added and edited in a sheet). On the board a writer drags a card onto another column
  to move its task to that status; the task's own sheet changes it too, from the keyboard.
- A session's area offers the board too: **Task** in the "+" menu of its tabs opens the board of the project the
  session works in (the project's Task thing, drawn by the kind's own view) beside its chat.
- Tasks go through five statuses — To do, In progress, In review, Stuck, Pending — and keep a title, description, agent,
  token count and times. A task in progress shows how long it has run.
- The task board's tools for agents (`worker.ts`): `workbench__task__list`, `__read`, `__add` and `__update`, behind code
  mode, each with a structured answer so a script can call and compose them. They are the `workbench.task` kind's tools,
  so every session the board comes down to gets them: a board living at a workspace reaches every session below it,
  and a project's board the sessions working in it. The board's own ticks gate them: Read lists and reads a task, Write
  (a Participant) adds and changes one.
- Turning a conversation into a task: once the person has settled what they want, the agent writes the ticket itself (a
  short imperative title, and the workbench's Markdown template — Problem Statement, Solution, User Stories,
  Implementation Decisions, Testing Decisions, Out of Scope, Further Notes — in the description) and `add` fills in its
  fields: status and agent too. `task` names the board; left out, the tools take the nearest board coming down to the
  session, so summarizing a demand is one call.
- Dispatch settings (the **Settings** button at the board's top right): the board's dispatch templates, each an agent
  CLI (Claude Code or Pi), the skills to invoke (e.g. `pstack:poteto-mode`) and an extra prompt, and which template is
  the default. Templates and the default live on the board.
- Dispatching a task: a task's sheet has a Dispatch box — a dropdown of the templates (the default picked first), a
  note for that dispatch alone, and **Dispatch**. It opens the agent CLI in a Rex pane with the prompt built from the
  template and the ticket, and moves the task to In progress with its dispatch record. When a Rex session already works
  in the project folder (a pane's working directory), the agent opens as a new pane split below it instead of a new
  session; otherwise a session is made there.
- The agent's status follows on the board: the server's listener streams `rex events --all --json`, folds each
  dispatched block's program status records (OSC 7501) into one phase — working, blocked (a permission prompt, a
  question, a sign-in), done, error — and moves the task: In progress while it works, Pending with what it waits for
  while blocked (or `interrupted in Rex` when the person presses Esc in the pane; a new message resumes it), In review
  when it is done, Stuck when it fails, exits non-zero, loses its pane or goes quiet while working (10 minutes). The watched blocks and their program status snapshots survive a restart. A blocked or failed
  task's card says what the agent waits for; a live dispatch can be cancelled from its sheet (**Cancel dispatch**:
  the Rex pane closes, the record goes, the task returns to To do).
- Agents can dispatch and cancel too: `workbench__task__dispatch` and `workbench__task__cancel` beside `list`,
  `read`, `add` and `update`; `read` answers a task's dispatch record (phase, blocked kind, message).
- Ticket files for the agent: the board mirrors its tickets as Markdown in the project folder, `.pi-roam/issues/` —
  each `0007-fix-login.md` with `#number title`, a status line and the description, plus `INDEX.md` — refreshed on
  every task write and before a dispatch. `.pi-roam/.gitignore` holds `*`, so the folder ignores itself and git stays
  clean. The board's value in the store is the source of truth (shared and backed up); the files are a read-only
  mirror. A dispatch's prompt names the task's file (`.pi-roam/issues/0007-fix-login.md`) and the board's index
  instead of pasting the description, so the agent CLI reads and greps any ticket; when the folder can't be written
  (no project folder), the description stays in the prompt.
- Rex is looked for where Rex puts it: `REX_BIN_DIR` when set, then `PATH`, then the copy inside the Rex app (Rex sets
  those for the terminals it opens; a Pi server started elsewhere has neither, so the app's copy is the fallback).

## Files

| File | What it holds |
| --- | --- |
| `plugin.ts` | The maker of the plugin's names. |
| `contract.ts` | The `workbench.task` kind (its tasks, dispatch templates and methods, versions 1 to 5), its view and the projects selection. |
| `contract.web.ts` | The `workbench.pane` side entry's token: the Task pane in a session's area. |
| `domain.ts` | The board's pure rules: statuses, order, counts, search, tokens, elapsed runs, ages, and the agent CLIs and skills a template keeps. |
| `labels.ts` | The message key each status goes by. |
| `messages.ts` | Every text the plugin says. |
| `server.ts` | The kind on the server: its tasks and templates in a value per board, `addTask`, `updateTask`, `saveDispatchTemplates` and `dispatchTask`, the selection. |
| `agents.ts` | The agent CLI table (Claude Code, Pi) and the dispatch prompt builder; pure. |
| `issues.ts` | The ticket mirror: file names, a ticket's Markdown, the board's index, and `materializeIssues` writing `.pi-roam/issues/` in the project folder. |
| `rex.ts` | The Rex CLI runner: sessions, blocks, a pane's folder, a new session and a new pane, the program status snapshot, the event stream, closing a block or a session, and where `rex` is found (`REX_BIN_DIR`, `PATH`, the app's copy). |
| `dispatch.ts` | Which Rex session a dispatch runs in: the remembered or folder-matching session gets a new pane, else a new session. |
| `dispatch-watch.ts` | The fold, pure: program status records to one phase, the lines of `rex events --json` to what they say of a block, the ends and the stall. |
| `watch.ts` | The listener: the watched blocks table, `rex events --all --json`, the snapshots, and the phase changes written to the tasks. |
| `worker.ts` | The kind's tools for agents: `list`, `read`, `add`, `update`, `dispatch` and `cancel`, and how a conversation becomes a task. |
| `web.tsx` | The page's registrations: the kind's view, the page hold that keeps a Task thing in every project, the Task pane in a session's "+" menu. |
| `task-pane.tsx` | The Task pane: the board of the project the session works in. |
| `task-screen.tsx` | The Task view: its header, List, Board and Plan, search, Display and the board's card drags. |
| `task-parts.tsx` | The status mark and badge, the agent mark, a card and a row. |
| `task-form.tsx` | New task's sheet and a task's own sheet: their fields, the Markdown description read in place, the Dispatch box and the actions. |
| `dispatch-settings.tsx` | The Dispatch settings sheet: the board's dispatch templates and the default one. |
| `task.module.css` | The board's look, in Elanor's tokens. |

## Develop

```sh
pnpm install                      # with mise's node
pnpm run format
pnpm run check
pnpm test                         # the board's server, agent tool and harness tests
pnpm run test:page                # the view on page stand-ins
```
