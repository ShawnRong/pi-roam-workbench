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