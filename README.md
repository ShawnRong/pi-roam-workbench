# Workbench

A development workflow workbench for Pi Roam: a **Task** board in every project, agent tools for turning conversations into structured tickets, and optional dispatch to coding agent CLIs in Rex.

> [!NOTE]
> **Experimental:** This plugin is still experimental — I'm actively dogfooding it in my own workflow. Expect rough edges and breaking changes as it evolves.

## Install

Into a running Pi: open **Plugins → Add plugin** and enter this repository's URL (`https://github.com/ShawnRong/pi-roam-workbench`), or install it from a terminal on the Pi's machine:

```sh
pi-roam plugin install https://github.com/ShawnRong/pi-roam-workbench
```

The plugin has no runtime npm dependencies (Pi Roam, React, and Elanor are provided by the running Pi). Dispatching tasks to external agent CLIs requires [Rex](https://github.com/earendil-works/rex) on the Pi's machine; the task board and agent tools work without it.

## Task board

Each workspace manages its own independent **Task** board (`workbench.task`) — its tasks, ticket numbers, and dispatch templates live on that workspace's board. Every project workspace below Pi automatically gets one, shown at the top of the project in the coding rail above its sessions (new projects created while Pi is open receive one automatically).

- **Board & List views:** Switch between a 5-column Kanban board (**To do**, **In progress**, **Pending**, **In review**, **Done**) and a grouped list with status filter chips, search (`#number` or title), and configurable Display fields.
- **Drag & drop + keyboard:** Drag cards across columns to update status, or edit from a task's sheet. Tasks in progress show live elapsed run time.
- **Session Task pane:** Open **Task** from any session's tab `+` menu (`workbench.pane`) to view the project's board side-by-side with your chat without losing board state when switching tabs.

![Task board view](docs/1-board.png)

![Task list view](docs/2-list.png)

## Tickets and agent tools

Click any card or row to open its sheet, with an in-place rendered Markdown description, status/agent fields, and a Dispatch box.

![Task sheet with Markdown ticket and Dispatch box](docs/3-task-sheet.png)

Sessions below a board automatically receive Code Mode tools on the `workbench.task` kind, gated by the board's own ticks (**Read** for `list`/`read`, **Write** for `add`/`update`/`dispatch`/`cancel`):

- `workbench__task__list` and `workbench__task__read` — inspect the board and read full ticket details (including live dispatch status).
- `workbench__task__add` and `workbench__task__update` — create and update tickets. Once you've settled on requirements in a conversation, ask the agent to add a task and it writes a structured Markdown ticket (*Problem Statement, Solution, User Stories, Implementation Decisions, Testing Decisions, Out of Scope, Further Notes*).
- `workbench__task__dispatch` and `workbench__task__cancel` — hand a task off to a configured agent CLI or cancel a live dispatch.

Leaving out `task` defaults to the nearest board coming down to the session (the project's board, or the workspace's above it).

### Project ticket mirror for agent CLIs

On every task write and before dispatch, task content is automatically mirrored as read-only Markdown files under the project folder at `<project>/.pi-roam/issues/` — one file per ticket (e.g. `0007-fix-login.md`) plus an `INDEX.md` overview. `.pi-roam/.gitignore` contains `*` so git stays clean. External coding agent CLIs (Claude Code, Pi, etc.) can read and grep tickets directly from disk while the board's store in Pi Roam remains the source of truth.

## Dispatching to agent CLIs (Rex)

> **Why Rex instead of Herdr?** Rex is my favorite app for orchestrating multiple coding agent CLIs — I really love its design philosophy.

Click the **Rex** icon in the board header to configure dispatch templates (**Claude Code** or **Pi**, skills to invoke such as `pstack:poteto-mode`, an extra prompt, and a default template). Templates live on the board itself.

![Dispatch settings](docs/4-dispatch-settings.png)

- **Dispatch from the sheet:** Pick a template, add an optional one-off note, and click **Dispatch**. Workbench launches the agent CLI in a Rex pane (splitting a pane in an existing Rex session for the project folder if one is open, or creating a new session) and moves the task to **In progress**.
- **Live status tracking:** The server streams `rex events --all --json` and folds OSC 7501 program status records into the task's status — **In progress** while working, **Pending** when blocked on a permission prompt, question, sign-in, interruption (`Esc`), error, or 10-minute stall, and **In review** when done. Watched blocks survive server restarts.
- **Interactive replies:** When a dispatched agent is waiting on input, you can capture its terminal screen and send a reply or keypress directly from the task sheet.
- **Prompting via the local mirror:** Dispatch prompts point the agent CLI at the mirrored ticket file (`.pi-roam/issues/0007-fix-login.md`) and `INDEX.md` instead of pasting the full description inline (falling back to inline text if the project folder can't be written).
- **Rex discovery:** Looks for `rex` via `REX_BIN_DIR`, then `PATH`, then the bundled copy inside `Rex.app`.

For architecture and protocol details, see [docs/rex-dispatch.md](docs/rex-dispatch.md).

## Files

| File | What it holds |
| --- | --- |
| `plugin.ts` | The maker of the plugin's names (`workbench`). |
| `contract.ts` | The `workbench.task` kind (tasks, dispatch templates, and methods, versions 1 to 6), its view, and the projects selection. |
| `contract.web.ts` | The `workbench.pane` side entry token: the Task pane in a session's area. |
| `domain.ts` | Pure board rules: statuses, ordering, counts, search, tokens, elapsed runs, ages, and dispatch template limits. |
| `labels.ts` | Message keys for statuses, dispatch phases, and blocked kinds. |
| `messages.ts` | Localized UI strings (`en`, `de`). |
| `server.ts` | Server facet: per-board versioned value, task & dispatch methods, and the projects selection. |
| `agents.ts` | Agent CLI table (Claude Code, Pi) and pure dispatch prompt builder. |
| `issues.ts` | Ticket mirror: file naming, Markdown formatting, `INDEX.md`, and `materializeIssues` for `.pi-roam/issues/`. |
| `rex.ts` | Rex CLI runner: sessions, blocks, pane folders, program status snapshots, event stream, and binary lookup. |
| `dispatch.ts` | Rex session selection: reuses a session working in the project folder or creates a new one. |
| `dispatch-prompt.ts` | Capturing and parsing interactive prompts from dispatched Rex panes. |
| `dispatch-watch.ts` | Pure fold of OSC 7501 program status records and `rex events --json` into dispatch phases and stalls. |
| `watch.ts` | Server listener: persisted watched-blocks table, `rex events --all --json` stream, and task status updates. |
| `worker.ts` | Agent tools on `workbench.task`: `list`, `read`, `add`, `update`, `dispatch`, and `cancel`. |
| `web.tsx` | Page facet: kind view registration, `KeepTasks` page hold, and `SessionParts` Task pane. |
| `task-pane.tsx` | The Task pane shown inside a session's tab area. |
| `task-screen.tsx` | The Task view: header, List and Board modes, search, Display picker, and card drag-and-drop. |
| `task-parts.tsx` | Status/agent badges, task cards, and task rows. |
| `task-form.tsx` | New task and edit task sheets: Markdown editor, Dispatch box, and interactive reply controls. |
| `dispatch-settings.tsx` | Dispatch settings sheet for managing board templates and the default template. |
| `task.module.css` | Styles in Elanor design tokens. |

## Develop

```sh
pnpm install                      # Node >=26.15.1
pnpm run format
pnpm run check
pnpm test                         # server, agent tool, and harness tests
pnpm run test:page                # page view tests on stand-ins
```
