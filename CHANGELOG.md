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
