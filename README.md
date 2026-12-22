# Workbench

My development workflow workbench: a **Task** board in every project.

- The thing kind `workbench.task` with its view `workbench.task` (Tasks).
- The page hold keeps one `Task` thing in every project below Pi (the `workbench.projects` selection); a project made
  while the page is open gets its row too. A thing kind with a view is its level's content in the coding rail, so each
  project draws its Task row at the top of its level, above its sessions.
- The Task view is the project's place for the workbench's tasks (empty for now).

## Develop

```sh
pnpm install                      # with mise's node
pnpm run format
pnpm run check
pnpm run test:page
```
