# Workbench

A development workflow workbench for Pi Roam: a **Task** board and an **ADR** (Architecture Decision Record) log in every project, agent tools for turning conversations into structured tickets and decisions, and optional dispatch to coding agent CLIs in Rex.

> [!NOTE]
> **Experimental:** This plugin is still experimental — I'm actively dogfooding it in my own workflow. Expect rough edges and breaking changes as it evolves.

## Design philosophy

Workbench separates **planning & decision memory** from **code execution**:

- **Plan & decide in Pi Roam:** Requirements, structured tickets (`workbench.task`), and lightweight Architecture Decision Records (`workbench.adr`) live in Pi Roam's shared workspace store as the single source of truth.
- **Implement with any coding agent CLI:** Heavyweight implementation is handed off via [Rex](https://github.com/earendil-works/rex) to your preferred terminal coding agent (**Claude Code**, **Pi**, **Antigravity**, etc.). One-way read-only Markdown mirrors under `<project>/.pi-roam/` let external CLIs read and grep tickets and ADRs directly from disk, while live OSC 7501 status events and interactive replies stream back into the board.

![Workbench design philosophy: plan and decide in Pi Roam, implement with coding agent CLIs in Rex](docs/0-architecture.png)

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

## Architecture Decision Records (ADR)

> **Design inspiration:** Inspired by Matt Pocock's [`domain-modeling`](https://github.com/mattpocock/skills) skill and lightweight ADR philosophy — record decisions sparingly, only when all three hold: **hard to reverse**, **surprising without context**, and **the result of a real trade-off**. A single clear paragraph is often enough; optional sections (*Considered Options*, *Consequences*) are added only when they carry genuine value.

Each project workspace automatically receives an **ADR** log (`workbench.adr`), shown alongside **Task** at the top of the project in the coding rail and available from any session's tab `+` menu (`workbench.adr-pane`).

- **Editorial reader & Typora-style writer:** A split master-detail layout with a status-coded decision index on the left and a Markdown reading paper on the right (automatically stacking with a back button in narrow session panes). Supports status filtering (`accepted`, `proposed`, `deprecated`, `superseded`), full-text/code search (`ADR-0001`), clickable `Superseded by` / `Supersedes` links, and in-place Typora-style live Markdown editing.
- **Agent tools (`workbench__adr__*`):** `list`, `read`, `add`, `update`, and `delete` — instructed with the same 3-criteria lightweight ADR guidelines so agents only propose an ADR when a real architectural trade-off crystallizes.
- **Local Markdown mirror:** Every write automatically mirrors decisions to `<project>/.pi-roam/adr/` (`0001-slug.md` with YAML `status` / `date` / `updated` frontmatter + `INDEX.md`, covered by `.pi-roam/.gitignore`).

![Architecture Decision Records view](docs/5-adr.png)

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
| `contract.ts` | The `workbench.task` kind (versions 1 to 6), the `workbench.adr` kind, their views, and the projects selection. |
| `contract.web.ts` | The `workbench.pane` (Task) and `workbench.adr-pane` (ADR) side entry tokens in a session's area. |
| `domain.ts` | Pure board rules: statuses, ordering, counts, search, tokens, elapsed runs, ages, and dispatch template limits. |
| `adr-domain.ts` | Pure ADR rules: statuses, `ADR-NNNN` formatting, search, excerpts, slugs, and superseding links. |
| `labels.ts` | Message keys for task statuses, ADR statuses, dispatch phases, and blocked kinds. |
| `messages.ts` | Localized UI strings (`en`, `de`). |
| `server.ts` | Server facet: per-board and per-ADR-log versioned values, task/dispatch/ADR methods, and the projects selection. |
| `agents.ts` | Agent CLI table (Claude Code, Pi, Antigravity) and pure dispatch prompt builder. |
| `issues.ts` | Ticket mirror: file naming, Markdown formatting, `INDEX.md`, and `materializeIssues` for `.pi-roam/issues/`. |
| `adrs.ts` | ADR mirror: YAML frontmatter Markdown formatting, `INDEX.md`, and `materializeAdrs` for `.pi-roam/adr/`. |
| `rex.ts` | Rex CLI runner: sessions, blocks, pane folders, program status snapshots, event stream, and binary lookup. |
| `dispatch.ts` | Rex session selection: reuses a session working in the project folder or creates a new one. |
| `dispatch-prompt.ts` | Capturing and parsing interactive prompts from dispatched Rex panes. |
| `dispatch-watch.ts` | Pure fold of OSC 7501 program status records and `rex events --json` into dispatch phases and stalls. |
| `watch.ts` | Server listener: persisted watched-blocks table, `rex events --all --json` stream, and task status updates. |
| `worker.ts` | Agent tools on `workbench.task` (`list`, `read`, `add`, `update`, `dispatch`, `cancel`) and `workbench.adr` (`list`, `read`, `add`, `update`, `delete`). |
| `web.tsx` | Page facet: Task & ADR kind view registrations, `KeepWorkbenchThings` page hold, and `SessionParts` panes. |
| `markdown-editor.tsx` | Shared Typora-style live Markdown editor used by Task tickets and ADR documents. |
| `task-pane.tsx` | The Task pane shown inside a session's tab area. |
| `task-screen.tsx` | The Task view: header, List and Board modes, search, Display picker, and card drag-and-drop. |
| `task-parts.tsx` | Status/agent badges, task cards, and task rows. |
| `task-form.tsx` | New task and edit task sheets: Markdown editor, Dispatch box, and interactive reply controls. |
| `dispatch-settings.tsx` | Dispatch settings sheet for managing board templates and the default template. |
| `task.module.css` | Task board styles in Elanor design tokens. |
| `adr-pane.tsx` | The ADR pane shown inside a session's tab area. |
| `adr-screen.tsx` | The ADR view: split master-detail decision index, reading paper, superseding links, and in-place editor. |
| `adr.module.css` | ADR reader & writer styles in Elanor design tokens. |

## Develop

```sh
pnpm install                      # Node >=26.15.1
pnpm run format
pnpm run check
pnpm test                         # server, agent tool, and harness tests
pnpm run test:page                # page view tests on stand-ins
```
