## [0.7.0]

### Added

- **Eta-style task views** on the board: a persisted Board / List / Plan switch beside **+ New task**. The List view is a
  compact list of rows grouped by parent plan (**Part of**) or stage, showing the stage glyph, number, title, assigned
  executor pill, subtask/dependency badges, change link and age. The Plan view draws each parent-task plan and
  standalone dependency chain as a layered DAG: Step columns, cubic Bézier dependency curves (toggleable between
  **Unblocks at Review** and **Requires Done**), critical-path emphasis, done/review/working/waiting glyphs,
  drag-from-right-edge or click-to-pick wiring, per-step side-by-side ordering, inline **+ Subtask** and **+ Add a step
  at the end** creation, completed plans folded away, and an unlinked-tasks bucket.
- Board toolbar: task search (`/` to focus, Escape to clear), an Executor-template filter (including board default), a
  **Part of** plan filter, filtered count and Clear filters; the List view adds a grouping choice. Keyboard-first
  navigation: `c` capture, `/` search, arrows or `h`/`j`/`k`/`l` between cards, Alt+arrows to move a card, `s` to start
  the focused card, and `j`/`k` between list rows.
- Parent/subtask hierarchy (`parentId`): cards are created with `parent` (an id or `#1` batch reference); subtasks
  inherit what their parents wait for, a parent card derives its stage from its live subtasks (all done → done; all
  review/done → review; any working or partial review/done → working; else backlog), and parents never run themselves
  (start and dispatch refuse them, they take no concurrency place or queue slot, and orchestrator runs expand a parent
  into its executable leaf subtasks). The card panel shows subtasks, inherited waits (`via #N`) and **Waited on by**
  dependents.
- Per-edge `requireDone`: a `blockedBy` prerequisite unblocks at **Review** by default; listing it in `requireDone`
  makes the card wait for **Done** (landed). The card panel, task modal and Plan view toggle and draw each edge's mode.
- Stacked worktree branches: when a starting leaf card has exactly one direct non-parent prerequisite still unmerged
  (for example in Review) whose branch exists, its worktree is created from that branch (`--no-track`; the landing base
  stays unchanged). Its prompt says it branched from the upstream branch and lists the prerequisite as in review.
- Broken-dependency recovery on the card panel when a prerequisite was abandoned: **Don't wait — start now** (clear
  the broken direct waits), **Wait for another task** (searchable replacement picker), or **Abandon this task**.
- Custom semantic git branch names: `branch` on create and edit (checked by `isValidBranchName`, up to 120 chars),
  editable in backlog before a worktree exists and locked once one is made. Ticket mirrors add `Part of: #n` and
  `Waits for: #n, #m` lines and prefer the assigned template's name as the agent.
- Role-enriched dispatch templates (specialist Rex roles): templates gain `summary`, `owns`, `doesNotOwn` and
  `needsApproval`, edited as text areas in Dispatch settings beside four one-click **Starter roles** (Implementer,
  Reviewer, Architect, QA / Verifier; adding Implementer becomes the default when none is set). Cards carry a persistent
  `template` assignment (id or case-insensitive name) picked in New task, the card's **Executor template** select and
  the capture meta row; dispatch precedence is one-off override → card assignment → board default. A worker `templates`
  tool lists them, the orchestrator section includes the template roster, and orchestrator and worker instructions
  describe plans, subtasks, `requireDone` and specialist assignment.
- Dispatch prompts add delegation framing: role card (identity, summary, owns / does not own / ask before acting),
  carry-on mode when re-dispatching a card that already ran, **Part of #N** parent context with sibling subtasks,
  resolved prerequisites (Review or Done, with branch and branched-from tags), the stacked-worktree note, and
  verification/reporting invariants (PASS / ISSUES / BLOCKED with GAP never counting as PASS; list every provable
  issue in one pass; concise structured final summary).
- Unified Create / Edit task modal (`web/card/task-modal.tsx`): title, live Markdown description, executor, initial
  start (**Stay in backlog** / **Start / queue automatically**), searchable **Part of** parent picker, multi-select
  **Waits for** with per-edge Review/Done toggles, labels, optional branch, and full-form escalation. Opened from
  **+ New task**, the card's edit button and menu, and **Full form…** on the inline subtask row.
- Card panel editing overhaul: inline status picker in the header, parent breadcrumb, Overview / Plan tabs on parent
  cards with an embedded editable DAG, inline **+ Subtask** row with template picker, dependency and dependent
  pickers, inline labels, click-prose-to-edit live Markdown description (drag, drop, paste and attach files;
  ⌘/Ctrl+Enter to save), and a shared geometric stage-glyph set across columns, list rows, Plan nodes, pickers and
  cards.
- Capture composer gains a metadata row (executor, parent, waits-for, mine); **Add & start** queues as when-unblocked
  when a blocker is chosen.
- The desktop rail collapses (`[` shortcut or titlebar toggle, `RailCollapsed` page slot), sidebar counts use urgent
  badges, and run progress draws a custom bar.
- Tests: `test/task-graph.test.ts` for the graph rules and prompts, plan/list/filter/preset page tests
  (`test/plan-page.test.tsx`), task edit/modal/embedded-plan/broken-recovery page tests (`test/task-edit-page.test.tsx`),
  and board integration tests for parent→subtask DAGs with Implementer→Reviewer templates, stacked branch
  inheritance, custom branch locking and prompt content.

### Changed

- Durable migrations: `workbench.boards` config v2 adds the optional template role fields (`ConfigV1` and
  `DispatchTemplateV1Schema` freeze the old shape); `workbench.cards` v3 adds `parentId` (`null`), `requireDone`
  (`[]`) and `template` (`""`), migrated from v2 (`CardV2` frozen for history); `BoardStore` version 5.
- `unblocked`, `takesPlace`, `queueOf`, `markOf`, `todoOf` and `mayMove` are graph-aware through the cached
  `TaskGraph` (`graphOf` in `shared/cards.ts`); the new pure `shared/task-graph.ts` holds `TaskGraph`, graph
  validation (self-parent, parent cycles, dependency cycles through parent/subtask inheritance, abandoned blockers),
  parent stage derivation, stacked-base derivation, Plan DAG projection and layout geometry, and plan grouping.
- Board create/edit validate the graph via `TaskGraph`, resolve templates by id or name (`resolveTemplateId`), keep
  `blockedBy` and `requireDone` consistent, and `startRun` expands parent ids into leaf subtasks.
- `scripts/verify.mjs` preflight (`npm run verify`, now part of `npm run check`): runs `pi-roam plugin check`, then
  builds and loads the server, worker and web facets the way Pi Roam does, with the Node ≥ 26.15.1 guard.
- Changes/diff checks, worktree grounding and "has work" indicators key off `worktree` instead of `branch`, so a card
  with a preselected branch name but no worktree does not look started.
- Markdown editor: auto-edit mode, Enter/⌘Enter submit, Escape callback and paste-file hook; refreshed box styling.

### Fixed

- Web facet build failure (`web_plugin_failed`): the task form's select chevron used a `data:` URL in
  `web/card/task-edit.module.css`, which the plugin facet builder rejects; it now uses the shipped
  `web/chevron-down.svg` like the board's selects.

## [0.6.0]

### Added

- Rex Server 1.1 (Public Preview) dispatch: replies are sent atomically as bracketed paste and key presses through
  `com.superlogical.terminal.input`, and the pane's active viewport is captured with `format`, both falling back to
  Rex 1.0's `capture --trim` and `send`/`send-key`; the CLI lookup also finds Rex 1.1 Preview's server binary.
- **Open in Rex**: the card's dispatch box focuses the running block and switches the connected Rex app to its tab
  (`focusDispatch`; Rex 1.1 with Remote Control).
- Safe answers to numbered prompts: `captureDispatch` also returns the prompt's `updatedAt`, and choosing an option
  re-checks that the block is still `blocked` with the same timestamp and screen before sending the digit (refusing
  a prompt that changed); truncated or multi-select prompts, and options that open free text ("Type something",
  "Other", "Chat about…"), are not offered as one-tap answers.
- Optional Rex 1.1 companion bridge (`rex-plugin/workbench.lua`, a `workbench.bridge` block): agent CLIs report back
  with `rex block call` — `progress`, `ready` (summary and screenshots), `finish`, `block` and `attach` — and the
  block draws a live Kanban view of the board (`h`/`j`/`k`/`l`, `enter` jumps to the worker pane, `a` approves and
  lands). Workbench finds an open bridge block, tells every dispatch how to call it, syncs cards into it and applies
  the reports it drains; files an agent names are copied onto the card from its worktree.
- Local transcript reading for finished turns (`agent-transcript.ts`): Claude Code (`away_summary` or the last
  assistant message, matched by PID) and Pi sessions (matched by cwd and timestamp) fill an empty review summary and
  keep a card **asking** when the agent ended on a natural-language question instead of finishing.
- Background subagent records (non-root status records in `working`) are folded into the card's live progress line.
- Dispatch and change-request prompts now carry summaries of completed prerequisite cards (`blockedBy`), and
  attachments are materialized under `.pi-roam/attachments/<number>/` (gitignored) so the agent CLI can read them;
  undelivered backlog comments are included in the first dispatch.
- Touch and phone UX: a coarse-pointer pass widens tap targets, keeps Enter as a new line and leaves fields
  unfocused; the board scrolls as one sheet with sticky column tabs, opens the column that needs someone (or holds
  work), marks columns needing someone with a dot, and swipes between columns while remembering the shown column.
  The changes list folds on a phone ("Tap a line to comment") and long lines wrap; on devices without hover, tapping
  a line comments on it. To do and the board keep their scroll position.
- Sidebar's **Inbox** badge now counts the boards' cards waiting for review alongside Pi's requests.
- Tests for the bridge and transcript readers, and board tests for Rex 1.1 capture, `input`, TOCTOU refusal and
  `focusDispatch`.

### Changed

- Evolved the `workbench.cards` Durable table from v1 (`CardV1`, without `dispatch.pane`) to v2 (`Card`, with optional
  `dispatch.pane`) via `evolveTable`, migrating existing v1 card rows on read instead of editing v1 in place;
  `CardV1` and `DispatchV1Schema` freeze the old shapes.
- Board methods: `captureDispatch` answers `updatedAt`; `replyDispatch` takes `expectedScreen`/`expectedUpdatedAt`;
  `focusDispatch` is new. Status records keep `id`, `title`, `app`/`effective_app` and `owner.pid`, and block
  listings keep `creator_name`.
- Change requests and replies to a running pane are delivered in one paste plus Enter; attachment words name the
  materialized local path instead of the file id.
- Orchestrator runs are told the blocked kind and message of an asking card and can answer it with
  `workbench__board__answer` (the tool name constant is no longer a placeholder).
- The stale **Archive sessions after landing** toggle left board settings, and `package.json` ships `rex-plugin/`.

### Fixed

- A link on a card tile now follows the link instead of opening the card as well.
- Files an agent asks the bridge to attach are taken only from inside the card's own worktree and under `FILE_MAX`;
  `input` falls back to `send`/`send-key` only when the method is missing, so text is never delivered twice.

## [0.5.0]

### Added

- Rebuilt on mitsuhiko's Kanbanestrator (pi-kanban-orchestrator): boards with columns under four fixed stages
  (Backlog, Working, Review, Done) and Abandoned, cards in Durable tables, dependencies, labels, archive,
  a per-board agent limit with a queue, an orchestrator per board with runs, a Changes page with comments on lines,
  landing (squash / merge / rebase; local, push or pull request) with checks, and attachments.
- When a dispatch enters `blocked` or stalls, the listener reads the pane's `process`, `title` and `input_mode` as
  optional details (`dispatch.pane`), tolerant of single-field failures and never part of the phase. The card's
  dispatch notice shows them on a quiet line; they are dropped once the run moves on.
- Record messages are read from `msg` or `message` (preferring `msg`), both in snapshots and in event records.
- Pi Mosaic & Wire mark (`icon.svg`, `icon.tsx`, Home's tile): a three-column Kanban board stepping down 3-2-1 across
  coral, yellow and blue cells (`5-3-2` on Home's five-row pixel grid). Above 24px `WorkbenchIcon` draws the full
  4-layer 64×64 tile with Pi Roam semantic token / `light-dark()` fallbacks; at 24px and under the tile and corner
  ticks drop away, the wire thickens to 2.2px, and it inherits `currentColor` beside Elanor icons. `icon.svg` is
  shipped in the package and `plugin.json` declares `view_column_2`.

### Changed

- Dispatch keeps the workbench's Rex rules: per-board dispatch templates (agent CLI, skills, extra prompt, default),
  prompts naming the mirrored ticket in `.pi-roam/issues/`, Rex session reuse (remembered, project folder, or new),
  the OSC 7501 status fold (working, blocked, done, error, 10-minute stall), and interactive replies from the card
  sheet (`rex capture`, `rex send`, `rex send-key`).
- A started card gets a branch and git worktree of its own; the Rex pane runs in the worktree (the board merges).
- Reviews are the board's own state: a card the agent finished waits in Review, shown in To do and the app's Inbox
  with Land / Request changes (no longer Pi requests).
- Cards' agent sessions are gone: card agents run in Rex panes and report through Rex's program status.
- Stage and status model replace the old five fixed task columns; the ticket mirror is now `.pi-roam/issues/` for cards.
- ADR log kept as it was (`workbench.adr`, its views, pane, mirror and agent tools).
- Plugin panes follow the [Pi Roam plugin design guide](https://rcarmo.github.io/pi-roam-plugins/design/):
  board settings use `RowList`, `CheckRow`, `PickRow` and `ValueRow`; searches use `SearchField`
  (not focused on open, with a clear control); two-choice views use `SegmentedControl`; icon actions
  use `IconButton` with a translated name; async buttons use Elanor `pending`; pane capture loading pairs
  `WorkingMark` with its label; removing a column or a line comment asks first; read-only ADR prose, card
  descriptions, review summaries, thread entries, line comments and captured pane screens are `data-selectable`, with
  controls kept outside the selection. ADR and session lists are named with `TitleRow`. Escape in the ADR pane returns
  to the decision that was open. Loading (`Skeleton`), empty (`EmptyState`), failed (`ErrorLine`) and refused
  (`NotAvailable`) reads stay distinct.
- The changes viewer bundle is no longer committed. `viewer/dist/` is gitignored; `pnpm run viewer` writes it, and
  the server builds it on the first Changes view when it is missing or the viewer's sources or libraries changed.
- **Calmer UI pass** (`web/board.module.css`, `web/rex/dispatch.module.css`, `web/changes/changes.module.css`,
  `adr.module.css`), following Linear's visual refresh notes (*don't compete for attention you haven't earned*,
  *structure should be felt, not seen*): board columns recede (grey 14px label, count in quiet type) so card titles lead
  at 14px/500; cards become canvas sheets with a hairline edge and a hover wash instead of grey tiles, and each card's
  **Start**, **more** menu and **Queue all** appear on hover or keyboard focus (always on touch); Working's dot uses the
  semantic warning hue (no brand logo colour); **Start work**'s Orchestrator pill, composer, undo toast, card callouts
  and settings rows use semantic tokens (border-edge, backdrop, shadow-popup, focus-ring) and `transition-feedback`
  instead of hard-coded pixels/colours; card-panel prose headings sit one step above body text instead of the 32px
  document scale; board settings gets hairline section separators; the Rex tab pads its dispatch box; the card panel is
  full-width at narrow widths (`max-inline-size: none`). One card-mark pill (`web/card/mark.tsx`) draws the board,
  card panel, To do, overview and changes marks, with a quiet outline clock on **Review**; agent cards carry a quiet
  `SmartToyIcon` where a person's name would sit; the Rex tab's footer puts the template summary beside the **Dispatch**
  button on one line, and with no templates its **Add a template** button opens the dispatch settings in a sheet above
  the card (saving closes it back onto the ready picker).

### Fixed

- A `rex events` stream that exits on its own now wakes the listener after 2 seconds, so the next stretch reconciles,
  reads snapshots and starts a fresh stream instead of leaving updates and stall checks stopped until the watch list
  changes.
- Blocks that vanished while the server or the stream was down are closed on the next stretch: each session is
  reconciled with `rex block ls`, and `program_status` distinguishes `ok`, `not_found` and other failures. A block
  missing from the list or answering `not found` folds as `the pane closed` (keeping `done`/`error` when it already
  reached one) and leaves the watch; an unreadable block list or status decides nothing, so a temporarily unavailable
  Rex closes no cards.
- Phase write-backs only apply to the dispatch with the same `blockId` (checked again in the watch's drop, so a stale
  stretch cannot remove a re-dispatched card's watch row), and abort cleanly if the server shuts down while reading
  pane details.
- Engine & board optimizations: pending comment attachments are now included in initial dispatch prompts; `#react()`
  groups cards in O(n) instead of O(n²); completed repository landing chains and removed card change-count keys are
  pruned from in-memory maps; the background loop skips empty run-polling root transactions; `BoardScreen` stabilizes
  card callbacks so `memo(Tile)` avoids re-rendering untouched cards; `Todo` and `Inbox` use `useNow()` for live
  relative timestamps.
