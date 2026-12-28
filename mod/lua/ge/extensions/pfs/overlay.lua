-- BeamNG Performance Suite: the stats overlay.
local M = {}
local im = ui_imgui
local function C() return extensions.pfs_core end
local function S() return extensions.pfs_status end

local SIZE = 120
local times, at, count = {}, 0, 0
local buf
M.fps, M.ms, M.low = 0, 0, 0
local refreshIn = 0

function M.push(dt)
  if not dt or dt <= 0 then return end
  at = at % SIZE + 1
  times[at] = dt * 1000
  count = math.min(count + 1, SIZE)
  refreshIn = refreshIn - dt
  if refreshIn > 0 then return end
  refreshIn = 0.25
  local sorted, sum = {}, 0
  for i = 1, count do sorted[i] = times[i]; sum = sum + times[i] end
  table.sort(sorted)
  M.ms = sum / count
  M.fps = 1000 / M.ms
  M.low = 1000 / sorted[math.max(1, math.ceil(count * 0.99))]
end
function M.onExtensionLoaded() C().onChange('overlay', function(section) if section == 'overlay' then M.again() end end) end

-- Frames reaching the screen, generated ones included.
function M.shownFps()
  local s = S()
  if s.fg.state == 'working' and extensions.pfs_split.views == 0 and s.zip and tonumber(s.zip.outputFps) then return tonumber(s.zip.outputFps) end
  return s.suite and tonumber(s.suite.presentedFps) or nil
end

-- Label and value of every line; the Stats tab shows the same numbers.
function M.lines()
  local s, cfg, out = S(), C().get('overlay'), {}
  local function add(key, label, value) if cfg[key] then out[#out + 1] = { label, value } end end
  local none = 'no reading'
  add('rendered', 'Rendered', string.format('%.0f fps', M.fps))
  local shown = M.shownFps()
  local mult = s.fg.state == 'working' and s.fg.multiplier and string.format('  (%.0fx)', s.fg.multiplier) or ''
  add('shown', 'Shown', shown and string.format('%.0f fps%s', shown, mult) or none)
  add('frametime', 'Frame time', string.format('%.1f ms', M.ms))
  local raw, lead, after = s.latency()
  add('latency', 'PC latency', raw and (lead > 0.5 and string.format('%.0f ms  (%.0f before warp)', after, raw) or string.format('%.0f ms', raw)) or none)
  local g = s.suite and tonumber(s.suite.gpuUsage)
  add('gpu', 'GPU', g and g >= 0 and string.format('%.0f%%', g) or none)
  local used, total = s.suite and tonumber(s.suite.vramUsedMB), s.suite and tonumber(s.suite.vramTotalMB)
  add('vram', 'VRAM', used and total and total > 0 and string.format('%.1f / %.1f GB', used / 1024, total / 1024) or none)
  local cpu = C().var('$fps::cpuTime')
  add('cpu', 'CPU frame', cpu and string.format('%.1f ms', cpu) or none)
  return out
end

function M.graph(w, h)
  if count < 2 then return end
  buf = buf or im.ArrayFloat(SIZE)
  local top = 20
  for i = 0, SIZE - 1 do
    local v = times[(at + i) % SIZE + 1] or 0
    buf[i] = v
    if v > top then top = v end
  end
  im.PlotLines1('##pfsGraph', buf, SIZE, 0, nil, 0, top * 1.1, im.ImVec2(w, h))
end

local flags
local kept, linesIn = {}, 0
function M.again() linesIn = 0 end
function M.render()
  local cfg = C().get('overlay')
  if not cfg.enabled then return end
  -- The numbers change four times a second at most, so the lines are only put together then.
  linesIn = linesIn - 1
  if linesIn <= 0 or kept.cfg ~= cfg then kept.list, kept.cfg, linesIn = M.lines(), cfg, math.max(1, math.min(math.floor(M.fps / 4), 60)) end
  local list = kept.list
  local io = im.GetIO()
  local w, lineH = 268, im.GetTextLineHeightWithSpacing()
  local h = 20 + #list * lineH + (cfg.graph and 42 or 0)
  local pad = 16
  local x = cfg.corner:find('left') and pad or io.DisplaySize.x - w - pad
  local y = cfg.corner:find('top') and pad + 34 or io.DisplaySize.y - h - pad - 60
  im.SetNextWindowPos(im.ImVec2(x, y))
  im.SetNextWindowSize(im.ImVec2(w, h))
  if not flags then
    flags = 0
    for _, n in ipairs({ 'NoTitleBar', 'NoResize', 'NoMove', 'NoInputs', 'NoSavedSettings', 'NoScrollbar', 'NoDocking', 'NoFocusOnAppearing', 'NoNav' }) do
      flags = flags + (tonumber(im['WindowFlags_' .. n]) or 0)
    end
  end
  im.PushStyleColor2(im.Col_WindowBg, im.ImVec4(0.055, 0.063, 0.078, 0.72))
  im.PushStyleColor2(im.Col_FrameBg, im.ImVec4(1, 1, 1, 0.04))
  im.PushStyleColor2(im.Col_PlotLines, im.ImVec4(0.463, 0.725, 0, 1))
  im.PushStyleVar1(im.StyleVar_WindowRounding, 8)
  if im.Begin('##pfsOverlay', nil, flags) then
    for _, l in ipairs(list) do
      im.TextColored(im.ImVec4(0.59, 0.61, 0.66, 1), l[1])
      im.SameLine(96)
      im.Text(C().esc(l[2]))
    end
    if cfg.graph then pcall(M.graph, w - 18, 34) end
  end
  im.End()
  im.PopStyleVar(1)
  im.PopStyleColor(3)
end

return M
