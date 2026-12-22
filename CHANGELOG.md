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
