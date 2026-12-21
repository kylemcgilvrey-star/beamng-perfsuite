-- BeamNG Performance Suite: the F3 menu. Everything applies as you change it.
local M = {}
local im = ui_imgui
local function C() return extensions.pfs_core end
local function S() return extensions.pfs_status end

local open, pos = false, nil
local note, noteFor = nil, 0
local ptrs = {}

function M.isOpen() return open end
function M.toggle() open = not open end
function M.setOpen(v) open = v == true end

-- ---------------------------------------------------------------- look (same colours as the installer)

local ACCENT = { 0.463, 0.725, 0 }
local function rgba(r, g, b, a) return im.ImVec4(r, g, b, a or 1) end
local GOOD, WARN, BAD, MUTED = { 0.55, 0.82, 0.08 }, { 0.95, 0.71, 0 }, { 0.95, 0.33, 0.33 }, { 0.59, 0.61, 0.66 }

local COLORS = {
  { 'WindowBg', 0.055, 0.063, 0.078 }, { 'PopupBg', 0.09, 0.10, 0.125 }, { 'Border', 0.157, 0.173, 0.208 },
  { 'Text', 0.918, 0.925, 0.941 }, { 'FrameBg', 0.125, 0.14, 0.175 }, { 'FrameBgHovered', 0.16, 0.18, 0.22 }, { 'FrameBgActive', 0.19, 0.21, 0.26 },
  { 'SliderGrab', 0.463, 0.725, 0 }, { 'SliderGrabActive', 0.55, 0.816, 0.08 }, { 'CheckMark', 0.55, 0.816, 0.08 },
  { 'Button', 0.125, 0.14, 0.175 }, { 'ButtonHovered', 0.18, 0.20, 0.25 }, { 'ButtonActive', 0.33, 0.52, 0 },
  { 'Separator', 0.157, 0.173, 0.208 }, { 'ScrollbarBg', 0, 0, 0, 0 }, { 'PlotLines', 0.463, 0.725, 0 },
}

local function pushTheme(scale)
  for _, c in ipairs(COLORS) do im.PushStyleColor2(im['Col_' .. c[1]], rgba(c[2], c[3], c[4], c[1] == 'WindowBg' and C().get('menu', 'opacity') or c[5])) end
  im.PushStyleVar1(im.StyleVar_WindowRounding, 10 * scale)
  im.PushStyleVar1(im.StyleVar_FrameRounding, 6 * scale)
  im.PushStyleVar1(im.StyleVar_GrabRounding, 6 * scale)
  im.PushStyleVar2(im.StyleVar_WindowPadding, im.ImVec2(18 * scale, 14 * scale))
  im.PushStyleVar2(im.StyleVar_FramePadding, im.ImVec2(9 * scale, 5 * scale))
  im.PushStyleVar2(im.StyleVar_ItemSpacing, im.ImVec2(8 * scale, 7 * scale))
end
local function popTheme() im.PopStyleVar(6); im.PopStyleColor(#COLORS) end

-- ---------------------------------------------------------------- widgets

local function text(t, color)
  if color then im.PushStyleColor2(im.Col_Text, rgba(color[1], color[2], color[3])) end
  im.TextWrapped(C().esc(t))
  if color then im.PopStyleColor(1) end
end
local function muted(t) text(t, MUTED) end
local function heading(t)
  im.Spacing()
  im.TextColored(rgba(ACCENT[1], ACCENT[2], ACCENT[3]), t)
  im.Separator()
end
local function tip(t) if t and im.IsItemHovered() then im.SetTooltip(C().esc(t)) end end
local function width() return im.GetContentRegionAvail().x end

local function ptr(id, make, v)
  ptrs[id] = ptrs[id] or make(v)
  ptrs[id][0] = v
  return ptrs[id]
end

local function check(id, label, v, hint)
  local p = ptr(id, im.BoolPtr, v == true)
  local changed = im.Checkbox(label .. '##' .. id, p)
  tip(hint)
  if changed then return p[0] end
end

-- Label on its own line, so long names never run into the slider.
local function slider(id, label, v, lo, hi, fmt, hint)
  im.Text(label)
  tip(hint)
  local p = ptr(id, im.FloatPtr, v or lo)
  im.PushItemWidth(width())
  local changed = im.SliderFloat('##' .. id, p, lo, hi, fmt)
  im.PopItemWidth()
  tip(hint)
  if changed then return p[0] end
end

local function choice(id, options, current, label)
  if label then im.Text(label) end
  local gap, picked = 6, nil
  local w = (width() - gap * (#options - 1)) / #options
  for i, o in ipairs(options) do
    if i > 1 then im.SameLine(0, gap) end
    local on = o[1] == current
    if on then
      im.PushStyleColor2(im.Col_Button, rgba(0.33, 0.52, 0))
      im.PushStyleColor2(im.Col_ButtonHovered, rgba(0.40, 0.62, 0))
    end
    if im.Button(o[2] .. '##' .. id .. i, im.ImVec2(w, 0)) then picked = o[1] end
    if on then im.PopStyleColor(2) end
    tip(o[3])
  end
  return picked
end

local function step(v, s) return math.floor(v / s + 0.5) * s end
local function say(t) note, noteFor = t, 6 end

-- ---------------------------------------------------------------- DLSS

local QUALITY = { { 1, 'DLAA' }, { 0.667, 'Quality' }, { 0.58, 'Balanced' }, { 0.5, 'Performance' }, { 0.333, 'Ultra perf.' } }

local FG_TEXT = {
  hdr = { WARN, 'No frames are being made because HDR is on. NVIDIA\'s frame generation can\'t use the HDR format BeamNG uses.' },
  nodlss = { WARN, 'No frames are being made: DLSS has to be picked first.' },
  stuck = { WARN, 'Stopped. Zip\'s mod does this after six BeamNG screenshots in one session. The button starts it again; the screen flickers for a moment.' },
  background = { MUTED, 'Paused while the game isn\'t in front.' },
  loading = { MUTED, 'Waiting. It starts once you\'re on a map with no game menu open.' },
  waiting = { MUTED, 'Starting...' },
  failing = { BAD, 'No frames are being made and I can\'t tell why. Run diagnostics on the Help tab.' },
}

local function frameGen()
  local c, s = C(), S()
  heading('Frame generation')
  local fg = tonumber(c.zip('fg')) or 0
  local p = choice('fg', { { 0, 'Off' }, { 2, '2x' }, { 3, '3x' }, { 4, '4x' }, { 5, '5x' }, { 6, '6x' } }, fg)
  if p then c.setZip('fg', p) end
  if fg >= 2 then
    if s.fg.state == 'working' then
      text(string.format('Working: %dx asked, %.1fx made. %.0f fps rendered, %.0f shown.', fg, s.fg.multiplier or fg,
        extensions.pfs_overlay.fps, extensions.pfs_overlay.shownFps() or 0), GOOD)
    else
      local t = FG_TEXT[s.fg.state] or FG_TEXT.waiting
      text(t[2], t[1])
      if s.fg.state == 'hdr' and im.Button('Turn off HDR##hdr') then c.setGame('GraphicHDREnabled', false) end
      if s.fg.state == 'stuck' and im.Button('Start it again##stuck') then s.unstick() end
      if s.fg.state == 'nodlss' and im.Button('Turn on DLSS##aa') then c.setGame('GraphicAntialiasType', 'dlss') end
    end
    local m = choice('fgmode', { { 0, 'Fixed', 'Always the multiplier above' }, { 1, 'Dynamic', 'Changes the multiplier to hold a target frame rate' },
      { 2, 'Auto (legacy)' } }, tonumber(c.zip('fgMode')) or 0, 'Mode')
    if m then c.setZip('fgMode', m) end
    if tonumber(c.zip('fgMode')) == 1 then
      local t = slider('fgtarget', 'Target frame rate (0 = your monitor)', tonumber(c.zip('fgTarget')) or 0, 0, 360, '%.0f')
      if t then c.setZip('fgTarget', math.floor(t + 0.5)) end
    end
    local r = choice('fgreflex', { { 1, 'On' }, { 2, 'On + Boost', 'Keeps the GPU clock up. A little less delay, more power' } }, tonumber(c.zip('fgReflex')) or 1,
      'Reflex with frame generation')
    if r then c.setZip('fgReflex', r) end
    local w = check('fgwheel', 'Steadier wheels', c.zip('fgWheel'), 'Helps generated frames show spinning wheels')
    if w ~= nil then c.setZip('fgWheel', w) end
  end
end

local function tabDlss()
  local c = C()
  heading('DLSS')
  if not c.dlssPicked() then
    text('DLSS isn\'t picked in the game.', WARN)
    if im.Button('Turn on DLSS##dlss') then c.setGame('GraphicAntialiasType', 'dlss') end
  else
    local q = tonumber(c.game('GraphicUpscalingQuality')) or 1
    local cur
    for _, o in ipairs(QUALITY) do if math.abs(o[1] - q) < 0.006 then cur = o[1] end end
    local p = choice('dlssq', QUALITY, cur)
    if p then c.setGame('GraphicUpscalingQuality', p) end
    local v = slider('dlssres', 'Render resolution', q * 100, 33, 100, '%.0f%%', 'Lower is faster and softer. The game pauses for a moment when it changes.')
    -- Every change rebuilds the renderer's buffers, so wait until the slider is let go.
    if v then ptrs.pendingRes = v end
    if ptrs.pendingRes and not im.IsMouseDown(0) then
      c.setGame('GraphicUpscalingQuality', math.floor(ptrs.pendingRes + 0.5) / 100)
      ptrs.pendingRes = nil
    end
    local s = slider('dlsssharp', 'Sharpness', tonumber(c.game('GraphicUpscalingSharpness')) or 0, 0, 1, '%.2f')
    if s then c.setGame('GraphicUpscalingSharpness', step(s, 0.05)) end
  end

  heading('DLSS 5')
  if not c.hasZip() then
    muted('DLSS 5 and frame generation come from Zip\'s DLSS 5 mod, which isn\'t installed. Use "Add DLSS 5" in the installer.')
    return
  end
  local nr = c.zip('nr') == true
  local on = check('nr', 'DLSS 5 neural rendering', nr)
  if on ~= nil then c.setZip('nr', on) end
  if nr then
    local v = slider('nrs', 'Intensity', tonumber(c.zip('strength')) or 1, 0, 1, '%.2f', 'How strongly DLSS 5 changes light and materials')
    if v then c.setZip('strength', step(v, 0.05)) end
    local st = choice('nrstyle', { { 0, 'Default', 'Closest to the game\'s own look' }, { 1, 'Natural', 'The strongest change: brighter light and shadows' },
      { 2, 'Cinematic', 'Softer, with less colour' } }, tonumber(c.zip('style')) or 0, 'Style')
    if st then c.setZip('style', st) end
    v = slider('nrscale', 'Processing resolution', tonumber(c.zip('scale')) or 0.75, 0.5, 1, '%.2f', 'Lower is faster')
    if v then c.setZip('scale', step(v, 0.05)) end
    local m = choice('nrmodel', { { 1, 'Full', 'Best picture, slowest' }, { 2, 'Light', 'Faster' } }, tonumber(c.zip('model')) or 2, 'Model')
    if m then c.setZip('model', m) end
    m = choice('nrlib', { { 0, 'New (310.9.16)' }, { 1, 'Old (310.8.0)' } }, tonumber(c.zip('library')) or 0, 'Library')
    if m then c.setZip('library', m) end
  end
  frameGen()
end

-- ---------------------------------------------------------------- Reflex and Frame Warp

local function tabWarp()
  local c, s = C(), S()
  if s.multiplayer then text('You\'re on a multiplayer server, so Reflex and Frame Warp from the suite are off.', WARN) end
  heading('Delay')
  local raw, lead, after = s.latency()
  if raw then
    text(string.format('PC latency: %.1f ms', raw))
    if lead > 0 then text(string.format('Turning the camera with Frame Warp: about %.1f ms (%.1f ms less)', after, lead), GOOD) end
    muted('From the game starting a frame to the graphics card finishing it. Frame Warp shortens it for looking around, not for steering.')
  else muted('No reading yet.') end

  heading('Reflex')
  if s.suite and s.suite.reflexOwner == 'streamline' then
    muted('Zip\'s DLSS 5 mod runs Reflex while it\'s installed, so the suite leaves it alone. It works while frame generation is on: set it under Frame generation on the DLSS tab.')
  elseif s.suite and s.suite.reflexAvailable then
    local m = choice('reflex', { { 'off', 'Off' }, { 'on', 'On' }, { 'boost', 'On + Boost' } }, c.get('reflex', 'mode'))
    if m then c.set('reflex', 'mode', m) end
  else muted(s.suite and 'Reflex needs an NVIDIA card and Direct3D 12.' or 'The suite add-on isn\'t running. See the Help tab.') end

  heading('Frame Warp')
  if not s.warp then text('The Frame Warp add-on isn\'t running. See the Help tab.', WARN) return end
  local w = c.get('warp')
  local on = check('fw', 'Frame Warp (F4)', w.enabled)
  if on ~= nil then c.set('warp', 'enabled', on) end
  if not w.enabled then return end
  text(tostring(s.warp.state or ''), s.warp.warping and GOOD or MUTED)
  local v = slider('fwr', 'Latency reduction', w.reduction * 100, 0, 100, '%.0f%%', 'Higher takes back more delay and stretches the screen edges more. 0 only smooths.')
  if v then c.set('warp', 'reduction', step(v, 5) / 100) end
  if w.reduction == 0 then text('At 0 Frame Warp only smooths. It doesn\'t lower the delay.', WARN) end
  v = slider('fwe', 'Edge blur', w.edgeBlur, 0, 2, '%.1f', 'Softens the thin strip a turn uncovers at the screen edge')
  if v then c.set('warp', 'edgeBlur', step(v, 0.1)) end
  local cl = choice('fwc', { { 0, 'Off' }, { 1, 'Auto' }, { 2, 'Small turns' } }, math.floor(w.clean + 0.5), 'Clean warp')
  if cl then c.set('warp', 'clean', cl) end
  tip('Fewer dotted edges on small turns')
  local b = check('fwfg', 'Warp generated frames too', w.withFrameGen, 'Off pauses Frame Warp while frame generation runs')
  if b ~= nil then c.set('warp', 'withFrameGen', b) end
  b = check('fwcam', 'Mouse follows the game camera', w.followCamera, 'On keeps the edges clean, because BeamNG eases the mouse in. Off uses the raw mouse and smears on fast turns.')
  if b ~= nil then c.set('warp', 'followCamera', b) end
  if not w.followCamera then
    if im.Button((s.warp.calibrating and 'Finish calibration' or 'Calibrate the mouse') .. '##cal') then s.startCalibration() end
    muted(s.warp.calibrating and 'Turn the camera exactly once around with the mouse, then press Finish.' or 'Only needed for the raw mouse.')
  end
end

-- ---------------------------------------------------------------- LOD, overlay, help

local function tabLod()
  local c, lod = C(), extensions.pfs_lod
  heading('Detail and draw distance')
  local on = check('lod', 'Change level of detail', c.get('lod', 'enabled'), 'Off puts back the values the game and the map set')
  if on ~= nil then c.set('lod', 'enabled', on) end
  local p = choice('lodp', { { 'Performance', 'Performance' }, { 'Game', 'Game' }, { 'Quality', 'Quality' }, { 'Ultra', 'Ultra' } }, c.get('lod', 'preset'))
  if p then c.applyLodPreset(p) end
  for _, k in ipairs(lod.knobs) do
    local spec, st = c.SCHEMA.lod[k.id], lod.state[k.id]
    local v = slider('lod' .. k.id, k.label .. (st and '' or '  (needs a map)'), c.get('lod', k.id), spec.min, spec.max, '%.2fx', k.hint)
    if v then c.set('lod', k.id, step(v, 0.05)); c.set('lod', 'preset', 'Custom') end
  end
  local g = tonumber(c.game('GraphicGrassDensity')) or c.var('$pref::GroundCover::densityScale')
  if g then
    local v = slider('grass', 'Grass density (the game\'s own setting)', g, 0, 1, '%.2f')
    if v then c.setGame('GraphicGrassDensity', step(v, 0.05)) end
  end
end

local ITEMS = { { 'rendered', 'Rendered FPS' }, { 'shown', 'Shown FPS' }, { 'frametime', 'Frame time' }, { 'latency', 'PC latency' },
  { 'gpu', 'GPU use' }, { 'vram', 'VRAM' }, { 'cpu', 'CPU frame time' }, { 'graph', 'Frame time graph' } }

local function tabOverlay()
  local c = C()
  heading('Stats overlay')
  local on = check('ov', 'Show the overlay', c.get('overlay', 'enabled'))
  if on ~= nil then c.set('overlay', 'enabled', on) end
  local p = choice('ovc', { { 'topleft', 'Top left' }, { 'topright', 'Top right' }, { 'bottomleft', 'Bottom left' }, { 'bottomright', 'Bottom right' } }, c.get('overlay', 'corner'))
  if p then c.set('overlay', 'corner', p) end
  for i, it in ipairs(ITEMS) do
    if i % 2 == 0 then im.SameLine(width() * 0.5) end
    local v = check('ov' .. it[1], it[2], c.get('overlay', it[1]))
    if v ~= nil then c.set('overlay', it[1], v) end
  end
  muted('Rendered counts the frames the game draws. Shown adds the generated ones.')
end

local function tabHelp()
  local c, s = C(), S()
  heading('Setup check')
  for i, x in ipairs(extensions.pfs_diagnostics.checks()) do
    text(x.text, x.ok and GOOD or (x.ok == nil and MUTED or WARN))
    if x.fix and im.Button(x.fix[1] .. '##fix' .. i) then x.fix[2]() end
  end
  heading('Versions')
  muted(string.format('Suite %s   Suite add-on %s   Frame Warp %s', c.VERSION, s.suite and s.suite.version or '-', s.warp and s.warp.version or '-'))
  muted(string.format('BeamNG %s   DLSS 5 mod %s', tostring(beamng_versionb or '?'), s.zip and tostring(s.zip.version or 'running') or '-'))
  heading('Diagnostics')
  if im.Button('Run diagnostics##diag') then
    local _, copied = extensions.pfs_diagnostics.run()
    say(copied and 'Saved to settings/perfsuite/diagnostics.json and copied.' or 'Saved to settings/perfsuite/diagnostics.json.')
  end
  for name, err in pairs(extensions.pfs_main.errors) do text(name .. ': ' .. err, BAD) end
  heading('Menu')
  local v = slider('mscale', 'Size', c.get('menu', 'scale'), 0.75, 1.75, '%.2f')
  if v then c.set('menu', 'scale', step(v, 0.05)) end
  v = slider('mop', 'Opacity', c.get('menu', 'opacity'), 0.5, 1, '%.2f')
  if v then c.set('menu', 'opacity', v) end
  local b = check('mkey', 'Also catch F3 where the game doesn\'t pass keys on', c.get('menu', 'keyFallback'), 'Turn this off if you moved the menu to another key')
  if b ~= nil then c.set('menu', 'keyFallback', b) end
end

local TABS = { { 'dlss', 'DLSS', nil, tabDlss }, { 'warp', 'Frame Warp', nil, tabWarp }, { 'lod', 'LOD', nil, tabLod },
  { 'overlay', 'Stats', nil, tabOverlay }, { 'help', 'Help', nil, tabHelp } }
M.TABS = TABS

function M.render(dt)
  if not open then return end
  noteFor = noteFor - (dt or 0)
  local scale = C().get('menu', 'scale')
  local io = im.GetIO()
  local w, h = 560 * scale, 680 * scale
  if not pos then
    pos = true
    im.SetNextWindowPos(im.ImVec2(math.max(20, io.DisplaySize.x * 0.06), math.max(20, (io.DisplaySize.y - h) / 2)), im.Cond_FirstUseEver)
  end
  im.SetNextWindowSize(im.ImVec2(w, h), im.Cond_FirstUseEver)
  pushTheme(scale)
  local shown = im.Begin('BeamNG Performance Suite##pfs', nil, im.WindowFlags_NoTitleBar + im.WindowFlags_NoCollapse + (im.WindowFlags_NoDocking or 0))
  local ok, err = true, nil
  if shown then
    ok, err = pcall(function()
      if im.SetWindowFontScale then im.SetWindowFontScale(scale) end
      im.TextColored(rgba(ACCENT[1], ACCENT[2], ACCENT[3]), 'BeamNG Performance Suite')
      im.SameLine(im.GetWindowWidth() - 78 * scale)
      if im.Button('Close##pfsclose') then open = false end
      local tab = C().get('menu', 'tab')
      local p = choice('tabs', TABS, tab)
      if p then C().set('menu', 'tab', p); tab = p end
      for _, t in ipairs(TABS) do if t[1] == tab then t[4]() end end
      if note and noteFor > 0 then im.Spacing(); text(note, GOOD) end
    end)
  end
  im.End()
  popTheme()
  if not ok then error(err, 0) end
end

return M
