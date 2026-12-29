-- Pi Roam Workbench companion block for Rex Server 1.1 (Public Preview).
--
-- Gives coding agent CLIs running in Rex panes structured RPC methods back to the Pi Roam Workbench board:
--   rex block call -s <session> -b <block> progress '{"card":"...","text":"..."}'
--   rex block call -s <session> -b <block> ready    '{"card":"...","summary":"...","screenshots":["..."]}'
--   rex block call -s <session> -b <block> finish   '{"card":"...","summary":"..."}'
--   rex block call -s <session> -b <block> block    '{"card":"...","on":["..."]}'
--   rex block call -s <session> -b <block> attach   '{"card":"...","paths":["..."],"text":"..."}'
--
-- And renders a live Kanban TUI view synced from Pi Roam Workbench:
--   h/l (columns), j/k (cards), enter (jump to card's Rex pane), a (approve/land review card), mouse click & wheel.
--
-- Install in ~/.config/rex/init.lua (requires Rex Server 1.1 Public Preview):
--   if rex.plugin then
--     local dir = "/path/to/pi-roam-workbench/rex-plugin"
--     package.path = package.path .. ";" .. dir .. "/?.lua"
--     rex.plugin({ name = "workbench.bridge", module = "workbench" })
--   end

local STAGES = { "backlog", "working", "review", "done" }

local LABEL = {
  backlog = "Backlog",
  working = "Working",
  review = "Review",
  done = "Done",
}

local board = rex.block_type({
  name = "workbench.bridge",
  title = "Workbench",
  description = "Pi Roam Workbench bridge & live Kanban view (Rex 1.1 Public Preview).",
})

local function state_of(self)
  if type(self.state.cards) ~= "table" then self.state.cards = {} end
  if type(self.state.reports) ~= "table" then self.state.reports = {} end
  if type(self.state.seq) ~= "number" then self.state.seq = 0 end
  if type(self.state.selected) ~= "number" then self.state.selected = 1 end
  return self.state
end

local function enqueue(self, report)
  local st = state_of(self)
  st.seq = st.seq + 1
  report.seq = st.seq
  st.reports[#st.reports + 1] = report
  -- Keep bounded if the Pi server is temporarily offline.
  while #st.reports > 200 do
    table.remove(st.reports, 1)
  end
  return report
end

local function selected(self)
  local st = state_of(self)
  local cards = st.cards
  if #cards == 0 then return nil, 1 end
  local index = st.selected or 1
  if index < 1 then index = 1 end
  if index > #cards then index = #cards end
  st.selected = index
  return cards[index], index
end

local function list_strings(value, max_items)
  local out = {}
  if type(value) ~= "table" then return out end
  for _, item in ipairs(value) do
    if type(item) == "string" and item ~= "" then
      out[#out + 1] = item
      if #out >= (max_items or 20) then break end
    end
  end
  return out
end

-- ------------------------------------------------------------------ server sync & drain

board.methods.sync = {
  title = "Sync cards from Pi Roam Workbench",
  description = "Replaces the displayed card snapshot from the Workbench server.",
  args = {
    type = "object",
    properties = {
      board = { type = "string" },
      cards = { type = "array" },
    },
    required = { "cards" },
  },
  run = function(self, args)
    local st = state_of(self)
    if type(args.board) == "string" then st.board = args.board end
    if type(args.cards) == "table" then st.cards = args.cards end
    selected(self)
    return { ok = true, count = #st.cards }
  end,
}

board.methods.drain = {
  title = "Drain agent and human reports",
  description = "Returns reports with seq > after and drops older acknowledged ones.",
  args = {
    type = "object",
    properties = {
      after = { type = "integer" },
    },
  },
  run = function(self, args)
    local st = state_of(self)
    local after = type(args and args.after) == "number" and args.after or 0
    local kept = {}
    local out = {}
    for _, report in ipairs(st.reports) do
      if type(report.seq) == "number" and report.seq > after then
        kept[#kept + 1] = report
        out[#out + 1] = report
      end
    end
    st.reports = kept
    return { reports = out, seq = st.seq }
  end,
}

board.methods.list = {
  title = "List synced cards",
  description = "Lists the cards currently synced from Pi Roam Workbench.",
  args = {
    type = "object",
    properties = {
      stage = { type = "string", enum = STAGES },
    },
  },
  run = function(self, args)
    local st = state_of(self)
    local want = args and args.stage
    local cards = {}
    for _, card in ipairs(st.cards) do
      if want == nil or card.stage == want then cards[#cards + 1] = card end
    end
    local cur = selected(self)
    return { cards = cards, selected = cur and cur.id or nil }
  end,
}

-- ------------------------------------------------------------------ agent RPC methods

board.methods.progress = {
  title = "Report card progress",
  description = "Sets a short one-line progress note on your card.",
  args = {
    type = "object",
    properties = {
      card = { type = "string" },
      text = { type = "string" },
    },
    required = { "card", "text" },
  },
  run = function(self, args)
    if type(args.card) ~= "string" or args.card == "" then error("card is required", 0) end
    if type(args.text) ~= "string" or args.text == "" then error("text is required", 0) end
    local r = enqueue(self, { kind = "progress", card = args.card, text = args.text })
    return { ok = true, seq = r.seq }
  end,
}

board.methods.ready = {
  title = "Offer card for review",
  description = "Moves your card to Review with a summary and optional screenshot paths from its worktree.",
  args = {
    type = "object",
    properties = {
      card = { type = "string" },
      summary = { type = "string" },
      screenshots = { type = "array", items = { type = "string" } },
    },
    required = { "card", "summary" },
  },
  run = function(self, args)
    if type(args.card) ~= "string" or args.card == "" then error("card is required", 0) end
    if type(args.summary) ~= "string" then error("summary is required", 0) end
    local r = enqueue(self, {
      kind = "ready",
      card = args.card,
      summary = args.summary,
      screenshots = list_strings(args.screenshots, 20),
    })
    return { ok = true, seq = r.seq }
  end,
}

board.methods.finish = {
  title = "Finish card without code",
  description = "Marks your card Done when there are no commits to land (e.g. research or answers).",
  args = {
    type = "object",
    properties = {
      card = { type = "string" },
      summary = { type = "string" },
    },
    required = { "card", "summary" },
  },
  run = function(self, args)
    if type(args.card) ~= "string" or args.card == "" then error("card is required", 0) end
    local r = enqueue(self, {
      kind = "finish",
      card = args.card,
      summary = type(args.summary) == "string" and args.summary or "",
    })
    return { ok = true, seq = r.seq }
  end,
}

board.methods.block = {
  title = "Declare card dependency",
  description = "Marks your card as waiting on other card IDs.",
  args = {
    type = "object",
    properties = {
      card = { type = "string" },
      on = { type = "array", items = { type = "string" } },
    },
    required = { "card", "on" },
  },
  run = function(self, args)
    if type(args.card) ~= "string" or args.card == "" then error("card is required", 0) end
    local on = list_strings(args.on, 50)
    if #on == 0 then error("on must list at least one card id", 0) end
    local r = enqueue(self, { kind = "block", card = args.card, on = on })
    return { ok = true, seq = r.seq }
  end,
}

board.methods.attach = {
  title = "Attach files to card",
  description = "Uploads files from your worktree onto the card with an optional comment.",
  args = {
    type = "object",
    properties = {
      card = { type = "string" },
      paths = { type = "array", items = { type = "string" } },
      text = { type = "string" },
    },
    required = { "card", "paths" },
  },
  run = function(self, args)
    if type(args.card) ~= "string" or args.card == "" then error("card is required", 0) end
    local paths = list_strings(args.paths, 20)
    if #paths == 0 then error("paths must list at least one file", 0) end
    local r = enqueue(self, {
      kind = "attach",
      card = args.card,
      paths = paths,
      text = type(args.text) == "string" and args.text or "",
    })
    return { ok = true, seq = r.seq }
  end,
}

-- ------------------------------------------------------------------ human TUI navigation & actions

local function grouped(cards)
  local cols = {}
  for _, name in ipairs(STAGES) do cols[name] = {} end
  for index, card in ipairs(cards) do
    local name = cols[card.stage] and card.stage or "backlog"
    cols[name][#cols[name] + 1] = index
  end
  return cols
end

local function stage_index(name)
  for index, stage in ipairs(STAGES) do
    if stage == name then return index end
  end
  return 1
end

local function move_vertical(self, delta)
  local st = state_of(self)
  local cards = st.cards
  if #cards == 0 then return end
  local cols = grouped(cards)
  local index = st.selected or 1
  local card = cards[index]
  local name = card and cols[card.stage] and card.stage or "backlog"
  local bucket = cols[name]
  local pos = 1
  for i, at in ipairs(bucket) do
    if at == index then pos = i end
  end
  pos = math.min(#bucket, math.max(1, pos + delta))
  st.selected = bucket[pos]
end

local function move_horizontal(self, delta)
  local st = state_of(self)
  local cards = st.cards
  if #cards == 0 then return end
  local cols = grouped(cards)
  local index = st.selected or 1
  local card = cards[index]
  local name = card and cols[card.stage] and card.stage or "backlog"
  local from = stage_index(name)
  local pos = 1
  for i, at in ipairs(cols[name]) do
    if at == index then pos = i end
  end
  local step = delta > 0 and 1 or -1
  for _ = 1, #STAGES - 1 do
    from = from + step
    if from < 1 or from > #STAGES then return end
    local bucket = cols[STAGES[from]]
    if #bucket > 0 then
      st.selected = bucket[math.min(pos, #bucket)]
      return
    end
  end
end

board.keys.j = function(self) self.state.notice = nil; move_vertical(self, 1) end
board.keys.k = function(self) self.state.notice = nil; move_vertical(self, -1) end
board.keys.h = function(self) self.state.notice = nil; move_horizontal(self, -1) end
board.keys.l = function(self) self.state.notice = nil; move_horizontal(self, 1) end
board.repeats = { "h", "j", "k", "l" }

board.methods.approve = {
  title = "Approve & land",
  description = "Requests Workbench to land the selected review card.",
  keys = { "a" },
  run = function(self)
    local card = selected(self)
    if card == nil then
      self.state.notice = "a: no card selected"
      return { approved = false }
    end
    if card.stage ~= "review" then
      self.state.notice = "a: #" .. tostring(card.number or "?") .. " is not in review"
      return { approved = false, reason = "not in review" }
    end
    enqueue(self, { kind = "approve", card = card.id })
    self.state.notice = "Queued landing for #" .. tostring(card.number or "?")
    return { approved = true, card = card.id }
  end,
}

board.methods.focus_worker = {
  title = "Jump to worker pane",
  description = "Focuses the Rex pane bound to the selected card.",
  keys = { "enter" },
  run = function(self)
    local card = selected(self)
    if card == nil or type(card.block_id) ~= "string" or card.block_id == "" then
      self.state.notice = "enter: no Rex pane bound"
      return { focused = false, reason = "no worker bound" }
    end
    local ok, err = rex.call("session.focus_block", {
      session_id = card.session_id,
      block_id = card.block_id,
    })
    if not ok then
      self.state.notice = "enter: " .. tostring(err)
      return { focused = false, reason = tostring(err) }
    end
    local clients = (rex.call("client.list", {}) or {}).clients or {}
    for _, c in ipairs(clients) do
      if c.info and c.info.kind == "app" then
        local args = { session_id = card.session_id }
        if type(card.window_id) == "string" and card.window_id ~= "" then args.window_id = card.window_id end
        rex.call("client.perform", { client_id = c.client_id, action = "session.select", args = args })
      end
    end
    self.state.notice = nil
    return { focused = true, block_id = card.block_id }
  end,
}

-- ------------------------------------------------------------------ rendering

local TONE = {
  backlog = { light = "#57606a", dark = "#a9b3c6" },
  working = { light = "#9a6700", dark = "#ebcb8b" },
  review = { light = "#0969da", dark = "#81a1c1" },
  done = { light = "#1a7f37", dark = "#a3be8c" },
}
local MUTE = { light = "#6e7781", dark = "#8791a8" }
local RULE = { light = "#d0d7de", dark = "#4c566a" }
local WARN = { light = "#9a6700", dark = "#ebcb8b" }
local SELECT_BG = { light = "#dde7f5", dark = "#3b4252" }
local SELECT_FG = { light = "#1f2328", dark = "#eceff4" }
local SELECT_MUTE = { light = "#57606a", dark = "#a9b3c6" }

local palette

local function styles()
  if palette ~= nil then return palette end
  palette = {
    ink = rex.tui.style({ bold = true }),
    mute = rex.tui.style({ fg = MUTE }),
    rule = rex.tui.style({ fg = RULE }),
    warn = rex.tui.style({ fg = WARN, bold = true }),
    selected = rex.tui.style({ fg = SELECT_FG, bg = SELECT_BG, bold = true }),
    sel_mute = rex.tui.style({ fg = SELECT_MUTE, bg = SELECT_BG }),
    stage = {},
  }
  for name, color in pairs(TONE) do
    palette.stage[name] = rex.tui.style({ fg = color, bold = true })
  end
  return palette
end

local function text_width(text)
  text = tostring(text or "")
  local ok, w = pcall(rex.text.width, text)
  return (ok and type(w) == "number") and w or #text
end

local function clip(text, width)
  text = tostring(text or "")
  if width < 1 then return "" end
  if text_width(text) <= width then return text end
  if width == 1 then return "…" end
  local ok, out = pcall(rex.text.truncate, text, width - 1)
  if not ok or type(out) ~= "string" then out = text:sub(1, math.max(0, width - 1)) end
  return out:gsub("[%s…]+$", "") .. "…"
end

local function pad(text, width)
  local w = text_width(text)
  if w > width then return clip(text, width) end
  if w == width then return text end
  return text .. string.rep(" ", width - w)
end

local function add_zone(self, zone)
  if type(self.zones) ~= "table" then self.zones = {} end
  self.zones[#self.zones + 1] = zone
end

local function meta_line(card, width)
  local parts = { "#" .. tostring(card.number or "?") }
  if type(card.mark) == "string" and card.mark ~= "" and card.mark ~= "none" then
    parts[#parts + 1] = card.mark
  end
  if type(card.block_id) == "string" and card.block_id ~= "" then
    parts[#parts + 1] = "●"
  end
  return clip(table.concat(parts, " · "), width)
end

local function paint_columns(self, frame, cards, current, ui, left, right)
  local gap = 3
  local width = right - left + 1
  local colw = math.min(30, math.floor((width - gap * (#STAGES - 1)) / #STAGES))
  if colw < 14 then return false end
  local y0 = 3
  local first_y = y0 + 2
  local max_y = frame.height - 1
  if y0 + 1 > max_y then return true end
  local cols = grouped(cards)
  local rows = max_y - first_y + 1
  local fit = rows >= 2 and math.max(1, math.floor((rows + 1) / 3)) or 0
  for i, name in ipairs(STAGES) do
    local x = left + (i - 1) * (colw + gap)
    local label = LABEL[name]
    frame:print(x, y0, ui.stage[name](label))
    frame:print(x + text_width(label), y0, ui.mute(" " .. tostring(#cols[name])))
    frame:print(x, y0 + 1, ui.rule(string.rep("─", math.max(4, colw - 1))))
    if #cols[name] == 0 and rows >= 2 then frame:print(x, first_y, ui.mute("—")) end
  end
  if rows < 2 then return true end
  for i, name in ipairs(STAGES) do
    local bucket = cols[name]
    local total = #bucket
    if total > 0 then
      local x = left + (i - 1) * (colw + gap)
      local visible = math.min(total, fit)
      local sel_pos
      for pos, idx in ipairs(bucket) do
        if idx == current then sel_pos = pos; break end
      end
      local offset = 0
      if sel_pos and sel_pos > visible then offset = sel_pos - visible end
      for slot = 1, visible do
        local idx = bucket[offset + slot]
        local card = cards[idx]
        local y = first_y + (slot - 1) * 3
        if card and y + 1 <= max_y then
          local picked = idx == current
          local title = clip(card.title or "?", colw - 2)
          local meta = meta_line(card, colw - 2)
          if picked then
            frame:print(x, y, ui.selected(pad("▌ " .. title, colw)))
            frame:print(x, y + 1, ui.sel_mute(pad("  " .. meta, colw)))
          else
            frame:print(x, y, "  " .. title)
            frame:print(x, y + 1, ui.mute(clip("  " .. meta, colw)))
          end
          add_zone(self, { x1 = x, y1 = y, x2 = x + colw - 1, y2 = y + 1, index = idx })
        end
      end
    end
  end
  return true
end

local function paint_stack(self, frame, cards, current, ui)
  local width = frame.width
  local y = 3
  local max_y = frame.height - 1
  local cols = grouped(cards)
  for _, name in ipairs(STAGES) do
    local bucket = cols[name]
    if #bucket > 0 and y <= max_y then
      frame:print(1, y, ui.stage[name](LABEL[name]) .. ui.mute(" " .. tostring(#bucket)))
      y = y + 1
      for _, idx in ipairs(bucket) do
        if y + 1 > max_y then return end
        local card = cards[idx]
        local picked = idx == current
        local title = clip(card.title or "?", width - 2)
        local meta = meta_line(card, width - 2)
        if picked then
          frame:print(1, y, ui.selected(pad("▌ " .. title, width)))
          frame:print(1, y + 1, ui.sel_mute(pad("  " .. meta, width)))
        else
          frame:print(1, y, "  " .. title)
          frame:print(1, y + 1, ui.mute("  " .. meta))
        end
        add_zone(self, { x1 = 1, y1 = y, x2 = width, y2 = y + 1, index = idx })
        y = y + 3
      end
    end
  end
end

local function paint_detail(frame, card, x, y, width, ui)
  local bottom = frame.height - 1
  local cy = y
  local function put(text, style)
    if cy > bottom then return end
    frame:print(x, cy, style(clip(text, width)))
    cy = cy + 1
  end
  put("#" .. tostring(card.number or "?") .. " " .. tostring(card.title or ""), ui.ink)
  put(LABEL[card.stage] or tostring(card.stage or ""), ui.stage[card.stage] or ui.ink)
  cy = cy + 1
  local fields = {
    { "state", card.mark },
    { "note", card.line },
    { "branch", card.branch },
    { "pane", card.block_id },
  }
  for _, field in ipairs(fields) do
    if cy > bottom then break end
    local val = type(field[2]) == "string" and field[2] ~= "" and field[2] or "—"
    frame:print(x, cy, ui.mute(pad(field[1], 8)))
    frame:print(x + 8, cy, clip(val, math.max(1, width - 8)))
    cy = cy + 1
  end
end

board.draw = function(self, frame)
  local ui = styles()
  local st = state_of(self)
  local cards = st.cards
  local cur, current = selected(self)
  self.zones = {}
  frame:print(1, 1, ui.ink("Workbench"))
  local review, asking = 0, 0
  for _, card in ipairs(cards) do
    if card.stage == "review" then review = review + 1 end
    if card.mark == "asking" then asking = asking + 1 end
  end
  local bits = {}
  if asking > 0 then bits[#bits + 1] = tostring(asking) .. " asking" end
  if review > 0 then bits[#bits + 1] = tostring(review) .. " review" end
  bits[#bits + 1] = tostring(#cards) .. " cards"
  local summary = table.concat(bits, " · ")
  if frame.width >= text_width(summary) + 12 then
    frame:print_right(1, ui.mute(summary))
  end
  if frame.height >= 2 then frame:print(1, 2, ui.rule(string.rep("─", frame.width))) end
  if #cards == 0 then
    if frame.height >= 4 then
      frame:print(1, 3, ui.mute(clip("Waiting for sync from Pi Roam Workbench…", frame.width)))
    end
  elseif frame.height >= 5 then
    if frame.width >= 120 then
      local detailw = math.max(32, math.min(44, math.floor(frame.width * 0.28)))
      local divx = frame.width - detailw - 1
      if paint_columns(self, frame, cards, current, ui, 1, divx - 2) then
        for y = 3, frame.height - 1 do frame:print(divx, y, ui.rule("│")) end
        if cur then paint_detail(frame, cur, divx + 2, 3, detailw, ui) end
      else
        paint_stack(self, frame, cards, current, ui)
      end
    elseif frame.width >= 76 then
      if not paint_columns(self, frame, cards, current, ui, 1, frame.width) then
        paint_stack(self, frame, cards, current, ui)
      end
    else
      paint_stack(self, frame, cards, current, ui)
    end
  end
  local y = frame.height
  if type(st.notice) == "string" and st.notice ~= "" then
    frame:print(1, y, ui.warn(clip(st.notice, frame.width)))
  else
    frame:print(1, y, ui.mute(clip("h/l columns · j/k cards · enter jump · a approve", frame.width)))
  end
end

board.on = board.on or {}
board.on.mouse = function(self, event)
  if type(event) ~= "table" then return end
  if event.kind == "wheel" then
    local dy = tonumber(event.dy) or 0
    if dy ~= 0 then move_vertical(self, dy > 0 and 1 or -1) end
    return
  end
  if event.kind == "press" and event.button == "left" then
    local x, y = tonumber(event.x), tonumber(event.y)
    if x == nil or y == nil then return end
    for _, zone in ipairs(self.zones or {}) do
      if x >= zone.x1 and x <= zone.x2 and y >= zone.y1 and y <= zone.y2 then
        if zone.index ~= nil then
          if (self.state.selected or 1) == zone.index then
            board.methods.focus_worker.run(self)
          else
            self.state.notice = nil
            self.state.selected = zone.index
          end
        end
        return
      end
    end
  end
end
