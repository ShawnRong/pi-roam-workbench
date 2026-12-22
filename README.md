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

## Files

| File | What it holds |
| --- | --- |
| `plugin.ts` | The maker of the plugin's names. |
| `contract.ts` | The `workbench.task` kind (its tasks and methods, versions 1 to 3), its view and the projects selection. |
| `contract.web.ts` | The `workbench.pane` side entry's token: the Task pane in a session's area. |
| `domain.ts` | The board's pure rules: statuses, order, counts, search, tokens, elapsed runs and ages. |
| `labels.ts` | The message key each status goes by. |
| `messages.ts` | Every text the plugin says. |
| `server.ts` | The kind on the server: its tasks in a value per board, `addTask` and `updateTask`, the selection. |
| `worker.ts` | The kind's tools for agents: `list`, `read`, `add` and `update`, and how a conversation becomes a task. |
| `web.tsx` | The page's registrations: the kind's view, the page hold that keeps a Task thing in every project, the Task pane in a session's "+" menu. |
| `task-pane.tsx` | The Task pane: the board of the project the session works in. |
| `task-screen.tsx` | The Task view: its header, List, Board and Plan, search, Display and the board's card drags. |
| `task-parts.tsx` | The status mark and badge, the agent mark, a card and a row. |
| `task-form.tsx` | New task's sheet and a task's own sheet: their fields, the Markdown description read in place and the actions. |
| `task.module.css` | The board's look, in Elanor's tokens. |

## Develop

```sh
pnpm install                      # with mise's node
pnpm run format
pnpm run check
pnpm test                         # the board's server, agent tool and harness tests
pnpm run test:page                # the view on page stand-ins
```
