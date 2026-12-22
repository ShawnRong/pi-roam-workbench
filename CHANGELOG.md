## [0.1.0]

### Added

- The task board: the `workbench.task` kind and its view, one `Task` thing kept in every project, its row at the top of the project in the coding rail.
- The Task view draws the project's tasks as a board (a column per status), a list (filter chips and collapsible
  groups) and a plan (every status as a stage), with the status marks, the running time, tokens, agent and age.
- Search by `#number` or title, Display's switches for the columns and card fields, and New's sheet; a card or row
  opens a task's own sheet to change its title, status, agent and description.
- The Task kind's version 2: `workbench.task` keeps its tasks and next number, with `addTask` and `updateTask`
  behind Write; Read gives `tasks` and `nextNumber`.
