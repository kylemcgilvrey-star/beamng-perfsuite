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

-- One of many: the current one with a button on each side.
local function cycle(id, label, options, current)
  local at = 1
  for i, o in ipairs(options) do if o[1] == current then at = i end end
  local picked
  im.Text(label)
  if im.Button('<##' .. id .. 'p') then picked = options[(at - 2) % #options + 1][1] end
  im.SameLine()
  if im.Button('>##' .. id .. 'n') then picked = options[at % #options + 1][1] end
  im.SameLine()
  im.Text(C().esc(options[at] and options[at][2] or '-'))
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
    local split, good = extensions.pfs_split.report()
    if split then
      text(split, good and GOOD or good == false and WARN or MUTED)
      if im.Button('Copy split screen report##split') then
        say(pcall(im.SetClipboardText, extensions.pfs_split.details()) and 'Copied. Paste it where you want to send it.' or 'Couldn\'t copy it.')
      end
      if c.hdrOn() and not good and im.Button('Turn off HDR##hdr') then c.setGame('GraphicHDREnabled', false) end
    elseif s.fg.state == 'working' then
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

-- The settings below live in the add-ons: see remote.lua. { key, label, 'check' | min, max, step, format, hint }
local function remote(which, list)
  local r = extensions.pfs_remote
  for _, o in ipairs(list) do
    local key, v = o[1], r.get(which, o[1])
    if v == nil then  -- an older add-on without this setting
    elseif o[3] == 'check' then
      local on = check(which .. key, o[2], v == true or v == 1, o[4])
      if on ~= nil then r.set(which, key, type(v) == 'number' and (on and 1 or 0) or on) end
    elseif type(o[3]) == 'table' then
      local p = choice(which .. key, o[3], v, o[2])
      if p ~= nil then r.set(which, key, p) end
    else
      local n = slider(which .. key, o[2], tonumber(v), o[3], o[4], o[6] or '%.0f', o[7])
      if n then r.set(which, key, math.max(o[3], math.min(o[4], step(n, o[5])))) end
    end
  end
end

local MODELS = { { 0, 'Automatic', 'What suits your card: DLSS 4.5 on RTX 40 and 50, DLSS 4 on RTX 20 and 30' }, { 1, 'DLSS 4.5', 'M, and L for Ultra Performance' }, { 2, 'M', 'Always model M' }, { 3, 'L', 'Always model L: the heaviest' },
  { 4, 'DLSS 4', 'The older model K: lighter still, softer in motion' } }
local MODEL_TEXT = {
  active = { GOOD, 'Working.' }, starting = { MUTED, 'DLSS is starting again with this model. The picture blinks once or twice.' },
  waiting = { MUTED, 'Starts with the next DLSS picture.' }, restart = { WARN, 'DLSS didn\'t take this model yet. Restart the game.' },
}
local function modelState()
  local st, d = extensions.pfs_remote.modelState(), S().rt and S().rt.dlss or {}
  if st == 'old' then text('The nvngx_dlss.dll in use is ' .. tostring(d.version) .. '. DLSS 4.5 needs 310.5 or newer: update the DLSS 5 mod.', BAD)
  elseif MODEL_TEXT[st] then text(MODEL_TEXT[st][2] .. (st == 'active' and d.version and d.version ~= '' and ' nvngx_dlss.dll ' .. d.version or ''), MODEL_TEXT[st][1]) end
end

local function dlssMode()
  local c, r = C(), extensions.pfs_remote
  heading('DLSS 5 or DLSS 4.5')
  local p = choice('dlssmode', { { '5', 'DLSS 5 (visuals)', 'Neural rendering changes light and materials. Costs the most' },
    { '4.5', 'DLSS 4.5 (performance)', 'Upscaling only, with NVIDIA\'s newest upscaler model. DLSS 5 is off' } }, r.dlssMode())
  if p == '5' and not c.hasZip() then say('DLSS 5 needs Zip\'s DLSS 5 mod. Use "Add DLSS 5" in the installer.')
  elseif p then r.setDlssMode(p) end
end

local function upscalerModel()
  local c, r = C(), extensions.pfs_remote
  if r.get('rt', 'dlssModel') == nil then muted('The DLSS 4.5 model needs BeamRT 0.2.0 or newer, and it isn\'t running. DLSS uses its own choice.') return end
  local m = choice('dlssmodel', MODELS, c.get('dlss', 'model'), 'DLSS 4.5 model')
  if m then c.set('dlss', 'model', m); r.keepModel() end
  if r.olderCard() then muted('The DLSS 4.5 models cost much more on RTX 20 and 30 cards. Automatic uses DLSS 4 there.') end
  modelState()
end

local function tabDlss()
  local c = C()
  dlssMode()
  heading('Upscaling')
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
    local n = extensions.pfs_split.views
    local up = extensions.pfs_split.upscaled
    if n > 0 and up then
      text(up == n and string.format('Split screen: each of %d players is upscaled.', n) or string.format('Split screen: %d of %d players are upscaled.', up, n), up == n and GOOD or WARN)
    end
    local s = slider('dlsssharp', 'Sharpness', tonumber(c.game('GraphicUpscalingSharpness')) or 0, 0, 1, '%.2f')
    if s then c.setGame('GraphicUpscalingSharpness', step(s, 0.05)) end
    if extensions.pfs_remote.dlssMode() == '4.5' then upscalerModel() end
  end

  if not c.hasZip() then
    muted('DLSS 5 and frame generation come from Zip\'s DLSS 5 mod, which isn\'t installed. Use "Add DLSS 5" in the installer.')
    return
  end
  if extensions.pfs_remote.dlssMode() == '5' then
    heading('DLSS 5')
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

-- ---------------------------------------------------------------- BeamRT

local FULL, HALF, QUARTER, EIGHTH = { 1, 'Full' }, { 2, 'Half' }, { 4, 'Quarter' }, { 8, 'Eighth' }
local RT = {
  reflections = {
    { 'reflections', 'Ray traced reflections', 'check', 'Keep the game\'s own SSR off: this replaces it' },
    { 'reflectionScale', 'Resolution', { FULL, HALF, QUARTER } },
    { 'reflectionRange', 'Range', 20, 1000, 10, '%.0f m' }, { 'reflectionStrength', 'Strength', 0, 2, 0.05, '%.2f' },
    { 'maxRoughness', 'Roughest surface that reflects', 0.1, 1, 0.05, '%.2f' },
    { 'bothLobes', 'Trace clear coat and base paint separately', 'check', 'Cleaner paint, more rays' },
    { 'paintRoughness', 'Paint roughness', 0.02, 0.5, 0.01, '%.2f' }, { 'worldRoughness', 'World roughness', 0.1, 1, 0.05, '%.2f' },
    { 'wetness', 'Wet ground', 0, 1, 0.05, '%.2f' },
  },
  gi = {
    { 'gi', 'Ray traced global illumination', 'check', 'Includes ambient occlusion: keep the game\'s AO off or low' },
    { 'giScale', 'Resolution', { FULL, HALF, QUARTER, EIGHTH } },
    { 'giRays', 'Rays per pixel in the open', 1, 8, 1 }, { 'giDarkRays', 'Rays in dark and closed places', 1, 16, 1, '%.0f', 'Under cars, in shade, indoors and at night. Raise it if those places are grainy' },
    { 'giBounces', 'Bounces', 1, 4, 1, '%.0f', 'The last one uses the light of earlier frames, so 2 costs no more than 1' }, { 'giRange', 'Range', 10, 500, 10, '%.0f m' }, { 'secondBounceRange', 'Range after the first bounce', 5, 500, 5, '%.0f m' },
    { 'giStrength', 'Strength', 0, 2, 0.05, '%.2f' },
  },
  shadows = {
    { 'sunShadows', 'Ray traced sun shadows', 'check' }, { 'sunShadowRange', 'Sun range, the game\'s shadows beyond', 10, 400, 5, '%.0f m' },
    { 'sunShadowReach', 'Length of traced sun shadows', 0.2, 20, 0.1, '%.1f m', 'Longer shadows are the game\'s own. Raising this can bring back dark patches in shadows' },
    { 'sunAngle', 'Sun size', 0, 2, 0.01, '%.2f degrees', 'Larger makes softer edges. The real sun is 0.53' },
    { 'localShadows', 'Shadows from lamps', 'check' }, { 'shadowScope', 'Where', { { 0, 'Sun only' }, { 1, 'Your car' }, { 2, 'Everywhere' } } },
  },
}
local RT_ADVANCED = {
  { 'rayReconstruction', 'DLSS Ray Reconstruction (the denoiser)', 'check' },
  { 'showNoisy', 'Without it, show the undenoised light', 'check', 'Off shows the game\'s own picture instead' },
  { 'meshStep', 'Screen mesh, pixels between points', 2, 8, 1, '%.0f', 'Lower follows shapes more closely and costs more' },
  { 'cacheRange', 'Remembered surroundings', 50, 1000, 10, '%.0f m' }, { 'cacheRefresh', 'Frames between their updates', 1, 8, 1 },
  { 'rayBudgetMs', 'Time limit for the rays', 0, 30, 0.5, '%.1f ms', 'Over it, dark places get fewer rays, then GI goes to half resolution. It comes back by itself. 0 is no limit' },
  { 'vramBudgetMB', 'Video memory budget', 4096, 16384, 256, '%.0f MB', 'Over it for 3 seconds, GI goes down one step. At 10240, cards with more than 12 GB may use 85% of theirs' },
}
local VIEWS = { 'Off', 'Diffuse albedo', 'Specular albedo', 'Normals', 'Roughness', 'Motion vectors', 'Linear depth', 'Noisy GI', 'Noisy reflections', 'Denoised light',
  'Shadows', 'Reflection distance', 'Which car', 'Noisy light, all', 'Light taken out', 'Normal buffer candidate' }
local RT_KEYS = { { 0x2D, 'Insert' }, { 0x24, 'Home' }, { 0x23, 'End' }, { 0x2E, 'Delete' }, { 0x21, 'Page Up' }, { 0x22, 'Page Down' } }
local SAFE_KEYS = {}
for i = 1, 12 do SAFE_KEYS[i] = { 0x6F + i, 'F' .. i } end
local CHANNELS = { { 0, 'None' }, { 1, 'Red' }, { 2, 'Green' }, { 3, 'Blue' }, { 4, 'Alpha' } }

local function withCurrent(options, v, name)
  local t = {}
  for _, o in ipairs(options) do t[#t + 1] = o; if o[1] == v then v = nil end end
  if v ~= nil then t[#t + 1] = { v, name } end
  return t
end

local rtPage = 'main'
local function rtAdvanced(s, r)
  remote('rt', RT_ADVANCED)
  heading('Keys')
  local v = tonumber(r.get('rt', 'overlayKey'))
  local k = cycle('rtkey', 'BeamRT\'s own window', withCurrent(RT_KEYS, v, 'Key ' .. tostring(v)), v)
  if k then r.set('rt', 'overlayKey', k) end
  v = tonumber(r.get('rt', 'safeKey'))
  k = cycle('rtsafekey', 'Safe mode', withCurrent(SAFE_KEYS, v, 'Key ' .. tostring(v)), v)
  if k then r.set('rt', 'safeKey', k) end
  remote('rt', { { 'safeShift', 'Safe mode needs Shift as well', 'check' } })
  heading('Checking')
  local views = {}
  for i, n in ipairs(VIEWS) do views[i] = { i - 1, n } end
  k = cycle('rtview', 'Debug view', views, tonumber(r.get('rt', 'debugView')))
  if k then r.set('rt', 'debugView', k) end
  heading('The game\'s buffers')
  muted('BeamNG doesn\'t say which buffer is which. Leave these on Estimated unless you know.')
  remote('rt', { { 'autoNormals', 'Find normals automatically', 'check' } })
  local targets = { { '', 'Estimated' } }
  for _, t in ipairs(s.targets or {}) do targets[#targets + 1] = { t, t } end
  for _, o in ipairs({ { 'albedo', 'Albedo' }, { 'material', 'Roughness, metallic' } }) do
    v = r.get('rt', o[1])
    k = cycle('rt' .. o[1], o[2], withCurrent(targets, v, v), v)
    if k then r.set('rt', o[1], k) end
  end
  remote('rt', { { 'roughnessChannel', 'Roughness channel', CHANNELS }, { 'metalChannel', 'Metallic channel', CHANNELS } })
end

local function tabRt()
  local s, r = S().rt, extensions.pfs_remote
  heading('Ray tracing')
  if not s then text('BeamRT isn\'t running. Run the suite\'s setup again to add it.', WARN) return end
  if not r.ready('rt') then text('This BeamRT (' .. tostring(s.version) .. ') can\'t be set from here. Run the suite\'s setup again to update it.', WARN) return end
  text(tostring(s.state) .. (s.error and s.error ~= '' and '. ' .. s.error or ''), s.drawing and GOOD or WARN)
  muted(string.format('Rays %.1f ms   Ray Reconstruction %.1f ms   %.0f fps rendered   %.1f of %.1f GB', tonumber(s.rtMs) or 0, tonumber(s.rrMs) or 0, tonumber(s.fps) or 0,
    (tonumber(s.vramUsed) or 0) / 1024, (tonumber(s.vramBudget) or 0) / 1024))
  if (tonumber(s.giStep) or 0) > 0 then text('GI is reduced: video memory is over the budget.', WARN) end
  if (tonumber(s.speedStep) or 0) > 0 then text('GI is reduced to keep the rays within their time limit. It\'s under Advanced.', WARN) end
  local p = choice('rtpage', { { 'main', 'Main' }, { 'reflections', 'Reflections' }, { 'gi', 'GI' }, { 'shadows', 'Shadows' }, { 'more', 'Advanced' } }, rtPage)
  if p then rtPage = p end
  if rtPage == 'more' then rtAdvanced(s, r) return end
  if rtPage ~= 'main' then
    if rtPage == 'shadows' and not s.sunKnown then muted('Sun shadows start once the sun\'s direction is confirmed. Drive a few seconds in sunlight.') end
    remote('rt', RT[rtPage])
    return
  end
  remote('rt', { { 'enabled', 'Ray tracing', 'check' }, { 'safe', 'Safe mode', 'check', 'Everything of BeamRT off at once, without changing your settings' } })
  local presets = {}
  for _, n in ipairs(s.presets or {}) do presets[#presets + 1] = { n, n } end
  if #presets > 0 then
    p = choice('rtpreset', presets, r.get('rt', 'preset') or r.get('rt', 'name'), 'Preset')
    if p then r.set('rt', 'preset', p) end
    muted('A preset replaces the settings on the other pages.')
  end
end

-- ---------------------------------------------------------------- Reflex and Frame Warp

local WARP_ADVANCED = {
  { 'Camera', { { 'FollowGameCamera', 'Follow the game\'s camera between frames', 'check' }, { 'MaxAngle', 'Largest correction', 1, 45, 1, '%.0f degrees' },
    { 'UseGameDepth', 'Use the game\'s depth', 'check', 'Off warps as if everything were far away' }, { 'AutoFov', 'Field of view from the game', 'check' },
    { 'Fov', 'Field of view when it isn\'t known', 30, 150, 1, '%.0f degrees' }, { 'FovHorizontal', 'That field of view is horizontal', 'check' } } },
  { 'Mouse', { { 'SensitivityAuto', 'Measure the mouse from the game\'s camera', 'check' }, { 'SensitivityYaw', 'Degrees per count, sideways', 0.001, 0.2, 0.0005, '%.4f' },
    { 'SensitivityPitch', 'Degrees per count, up and down', 0.001, 0.2, 0.0005, '%.4f' }, { 'InvertY', 'Up and down are swapped', 'check' },
    { 'UseReflexMarkers', 'Use Reflex markers for the mouse position', 'check' }, { 'PresentsAgo', 'Otherwise: input was read this many frames ago', 0, 4, 1 } } },
  { 'HUD', { { 'HudEnable', 'Keep the HUD in place', 'check' }, { 'HudStreamline', 'Take the picture without HUD from NVIDIA\'s frame generation', 'check' },
    { 'HudPatterns', 'Copy the picture before the HUD is drawn', 'check' }, { 'HudThreshold', 'Colour difference that counts as HUD', 0.005, 0.2, 0.005, '%.3f' },
    { 'HudDilate', 'Border around the HUD', 0, 4, 1, '%.0f pixels' }, { 'HudMaxCoverage', 'Largest share of the screen', 0.05, 1, 0.05, '%.2f' } } },
  { 'How frames are shown', { { 'PresentMode', 'Presentation', { { 0, 'In the game\'s frames' }, { 1, 'On its own' } } }, { 'PresentFpsCap', 'Rate on its own (0 = your monitor)', 0, 500, 5 },
    { 'PresentQueuedFrames', 'Frames queued ahead', 1, 3, 1 }, { 'OutOfBandQueue', 'Tell the driver it runs outside the game\'s frames', 'check' },
    { 'PresentLowLatencyQueue', 'NVIDIA\'s low-latency queue', 'check' } } },
  { 'Pauses and checking', { { 'SkipWhenCursorVisible', 'Pause while a mouse cursor shows', 'check' }, { 'SkipWhenNoDlss', 'Pause in frames without DLSS', 'check' },
    { 'DebugView', 'Show', { { 0, 'Nothing' }, { 1, 'HUD' }, { 2, 'Unwarped parts' } } } } },
}
local warpMore = false
local function warpAdvanced()
  im.Spacing()
  if im.Button((warpMore and 'Hide advanced settings' or 'Show advanced settings') .. '##fwmore') then warpMore = not warpMore end
  if not warpMore then return end
  if not extensions.pfs_remote.ready('warp') then muted('This Frame Warp add-on is older than the menu. Run the suite\'s installer again.') return end
  for _, group in ipairs(WARP_ADVANCED) do
    heading(group[1])
    remote('warp', group[2])
  end
  muted('What the camera turns around, and whether it follows movement, is set for each BeamNG camera by itself.')
end

local function tabWarp()
  local c, s = C(), S()
  if s.multiplayer then text('This BeamMP server doesn\'t hand out the suite\'s mod, so Reflex and Frame Warp from the suite are off.', WARN) end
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
  warpAdvanced()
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

local function tabSound()
  local c = C()
  heading('Engine sound')
  local sounds = extensions.pfs_sound.installed()
  if not sounds then text('There is no engine sound yet. Close the game, open BeamNG Mods Hub and make one under Sounds.', WARN) return end
  local on = check('sndon', 'Sounds from the hub', c.get('sound', 'enabled'), 'Off gives every car its own sound back')
  if on ~= nil then c.set('sound', 'enabled', on) end
  local model, every = extensions.pfs_sound.model(), c.get('sound', 'every')
  if model and not every then
    local this = check('sndthis', 'Use it in this car', extensions.pfs_sound.has(model), 'For every car of this model: ' .. model)
    if this ~= nil then extensions.pfs_sound.give(model, this) end
  end
  local names = {}
  for i, s in ipairs(sounds) do names[i] = { i, tostring(s.name) } end
  local p = cycle('sndpick', 'Engine', names, sounds[c.get('sound', 'pick')] and c.get('sound', 'pick') or 1)
  if p then c.set('sound', 'pick', p) end
  local match = check('sndmatch', 'Engines from the hub play their own', c.get('sound', 'match'), 'A car with one of the hub\'s engines plays that engine\'s sound. Off treats it like any other car')
  if match ~= nil then c.set('sound', 'match', match) end
  local v = slider('sndvol', 'Engine volume', c.get('sound', 'volume') * 100, 0, 100, '%.0f%%')
  if v then c.set('sound', 'volume', step(v, 5) / 100) end
  heading('Pops and bangs')
  v = slider('sndpops', 'How many', c.get('sound', 'pops') * 100, 0, 100, '%.0f%%', 'Off the pedal, on upshifts and at the limiter. 0 is none')
  if v then c.set('sound', 'pops', step(v, 5) / 100) end
  v = slider('sndbangs', 'How loud', c.get('sound', 'bangs') * 100, 0, 200, '%.0f%%')
  if v then c.set('sound', 'bangs', step(v, 5) / 100) end
  heading('Cars')
  every = check('sndevery', 'In every petrol car', every, 'Off leaves every car its own sound, except those you switch on')
  if every ~= nil then c.set('sound', 'every', every) end
  local d = check('snddiesel', 'Diesels too', c.get('sound', 'diesel'))
  if d ~= nil then c.set('sound', 'diesel', d) end
  muted('Other cars, except those with an engine from the hub, electric cars and traffic keep their own sound.')
end

local FUEL = { injection = 'petrol injection', carburettor = 'carburettor', diesel = 'diesel' }
local function stoodFor(hours)
  if hours < 1 / 30 then return 'It has just run' end
  if hours < 1.5 then return string.format('It ran %.0f minutes ago', hours * 60) end
  if hours < 48 then return string.format('It has stood for %.0f hours', hours) end
  return string.format('It has stood for %.0f days', hours / 24)
end

local function tabCold()
  local c, cold = C(), extensions.pfs_cold
  heading('Engine start')
  local on = check('coldon', 'Realistic engine starts', c.get('cold', 'enabled'), 'Off gives cars the game\'s own starter back')
  if on ~= nil then c.set('cold', 'enabled', on) end
  if not c.get('cold', 'enabled') then return end
  local i = cold.info
  if i then
    text(string.format('%.1f L, %d cylinders%s, %s', i.litres, i.cylinders, i.inline and ' in line' or '', FUEL[i.kind] or i.kind), GOOD)
    muted(string.format('Engine %.0f C, oil %.0f C, outside %.0f C, battery %.0f%%', i.block, i.oil, i.outside, i.charge * 100))
    if i.running then muted('It is running.')
    else muted(string.format('%s. The next start takes about %.1f seconds at %.0f rpm.', stoodFor(i.rest), i.need, i.rpm)) end
    if type(i.recorded) == 'string' and i.recorded ~= '' then muted('Starter recorded from: ' .. i.recorded:gsub('%%', '')) end
  else muted('Sit in a car with a combustion engine to see how it would start.') end

  heading('Let it stand')
  local h = choice('coldstand', { { 0.33, '20 min', 'Hot carburettors don\'t like this' }, { 2, '2 hours' }, { 10, 'Overnight' }, { 168, 'A week' }, { 720, 'A month' } }, nil)
  if h then cold.stand(h) say('Engine off, and it has stood for that long.') end
  local now = cold.outside()
  if now and not C().session() then
    local t = slider('coldair', 'Outside temperature now', ptrs.pendingAir or now, -40, 45, '%.0f C', 'Moves the whole day of this map. Let it stand afterwards: a warm engine takes its time to cool down')
    if t then ptrs.pendingAir = t end
    if ptrs.pendingAir and not im.IsMouseDown(0) then
      if not cold.setOutside(math.floor(ptrs.pendingAir + 0.5)) then say('This map has no temperatures to change.') end
      ptrs.pendingAir = nil
    end
    if im.Button('The map\'s own temperature##coldairoff') then cold.setOutside(nil) end
  end

  heading('How it behaves')
  local n = slider('coldhard', 'How much cold and standing count', c.get('cold', 'hard') * 100, 0, 200, '%.0f%%', '100 is like real engines. 0 starts every engine as if it were warm')
  if n then c.set('cold', 'hard', step(n, 5) / 100) end
  n = slider('coldvol', 'Starter volume', c.get('cold', 'volume') * 100, 0, 200, '%.0f%%')
  if n then c.set('cold', 'volume', step(n, 5) / 100) end
  local b = check('coldoff', 'Cars arrive with the engine off', c.get('cold', 'off'), 'In free roam only. Hold the ignition key, or press the pedal with the arcade gearbox')
  if b ~= nil then c.set('cold', 'off', b) end
  b = check('coldkeep', 'Remember how warm a car was left', c.get('cold', 'keep'), 'After a reset and the next time you play')
  if b ~= nil then c.set('cold', 'keep', b) end
  b = check('coldbat', 'The battery gets weaker', c.get('cold', 'battery'), 'From cranking and standing. It never gets too weak to start the engine')
  if b ~= nil then c.set('cold', 'battery', b) end
  if cold.recorded() then
    b = check('coldrec', 'Recorded starters', c.get('cold', 'sound'), 'Off plays the game\'s own')
    if b ~= nil then c.set('cold', 'sound', b) end
  end
  muted('The key has to be held until it runs. A diesel likes to wait for its glow plugs. Pumping the pedal floods a carburettor: hold it down to clear it.')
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
  muted(string.format('BeamRT %s   BeamNG %s   DLSS 5 mod %s', s.rt and tostring(s.rt.version) or '-', tostring(beamng_versionb or '?'), s.zip and tostring(s.zip.version or 'running') or '-'))
  local u = s.update
  if u and u.state == 'ready' then text('Version ' .. tostring(u.version) .. ' is ready. It installs when you close the game.', GOOD)
  elseif u and u.state == 'manual' then text('Version ' .. tostring(u.version) .. ' is out. Open the suite\'s setup to install it: Windows asks for permission there.', WARN)
  elseif u and u.state == 'failed' then text('The update to ' .. tostring(u.version) .. ' didn\'t work: ' .. tostring(u.text), WARN) end
  local up = check('mupd', 'Automatic updates', c.get('menu', 'updates'), 'Asks GitHub for a newer version when the game starts, and installs it after you close the game. Nothing about you or your PC is sent')
  if up ~= nil then c.set('menu', 'updates', up) end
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

-- ---------------------------------------------------------------- force feedback

local wheelPage = 'main'
-- The game's own settings of the wheel. { key, label, 'check' or a list of choices | min, max, step, format, shown times, hint }
local WHEEL = {
  main = {
    { 'isForceEnabled', 'Force feedback', 'check' },
    { 'ffb.forceCoef', 'Strength', 0, 500, 5, '%.0f', 1, 'The most important one. Turn it up until fast corners feel heavy, and down again when the wheel is at its limit too often' },
    { 'ffb.smoothing', 'Smoothing', 0, 500, 5, '%.0f', 1, 'Lower is sharper and quicker, higher is calmer and later. Too high can make the wheel swing' },
    { 'ffb.softlockForce', 'Steering lock strength', 0, 1, 0.01, '%.0f%%', 100, 'How hard the wheel pushes back where the car\'s steering ends. Needs the rotation on the Steering page' },
    { 'ffb.gforceCoef', 'Side acceleration', 0, 0.2, 0.01, '%.0f%%', 100, 'Adds the pull of a corner to the wheel. Not something a real wheel does' },
    { 'ffb.lowspeedCoef', 'Weaker while parked', 'check', 'Keeps the wheel from shaking while the car stands. Off suits rock crawling' },
  },
  steering = {
    { 'angle', 'Rotation of the wheel', 0, 2520, 10, '%.0f degrees', 1, 'The same as in the wheel\'s own software. 0 turns 1:1 steering off' },
    { 'lockType', '1:1 steering when the car turns further or less', { { 1, 'Normal', 'Always 1:1' }, { 2, 'Faster', 'Steers faster in cars that turn further than your wheel' }, { 3, 'Off if needed', 'Not 1:1 in cars that turn further than your wheel' }, { 0, 'Off' } } },
    { 'linearity', 'Linearity', 0.1, 5, 0.1, '%.1f', 1, '1 for a steering wheel. Higher is calmer around the middle' },
    { 'deadzoneResting', 'Dead zone in the middle', 0, 1, 0.005, '%.1f%%', 100, '0 for a steering wheel' },
    { 'deadzoneEnd', 'Dead zone at the ends', 0, 1, 0.005, '%.1f%%', 100 },
    { 'isInverted', 'Steer the other way', 'check' },
  },
  more = {
    { 'isForceInverted', 'Turn the force around', 'check', 'Change this when a parked car steers itself all the way to one side' },
    { 'ffb.updateType', 'Update type', { { 0, 'Fast', 'If in doubt, this one' }, { 1, 'Full (slow)', 'For a few wheels that don\'t work with Fast. Can cost frame rate' } } },
  },
  logitech = {
    { 'useLogitechSDK', 'Use Logitech features', 'check', 'Trueforce, on wheels that have it. A G29 or G920 doesn\'t' },
    { 'logitechVibrotactileCoef', 'Trueforce sound strength', 0, 10, 0.05, '%.0f%%', 100 }, { 'logitechVibrotactileFreqMax', 'Trueforce highest sound', 20, 150, 1, '%.0f Hz', 1 },
  },
}
local RATES = { { 0, 'Automatic' } }
for _, r in ipairs({ 30, 50, 60, 75, 100, 150, 200, 250, 333, 400, 500, 600, 750, 1000, 1250, 1500, 2000 }) do RATES[#RATES + 1] = { r, r .. ' Hz' } end
local function wheelOwn(list)
  local w = extensions.pfs_wheel
  for _, o in ipairs(list) do
    local key, v = o[1], w.get(o[1])
    if o[3] == 'check' then
      if type(v) == 'boolean' then
        local on = check('whl' .. key, o[2], v, o[4])
        if on ~= nil then w.set(key, on) end
      end
    elseif type(o[3]) == 'table' then
      local p = choice('whl' .. key, o[3], v, o[2])
      if p ~= nil then w.set(key, p) end
    elseif type(v) == 'number' then
      -- A value beyond the slider stays what it is until it is moved.
      local n = slider('whl' .. key, o[2], v * o[7], o[3] * o[7], math.max(o[4], v) * o[7], o[6], o[8])
      if n then w.set(key, step(n / o[7], o[5])) end
    end
  end
end

-- The suite's own. { key, label, min, max, step, format, shown times, hint }
local FEEL = {
  { 'tyres', 'Force from the tyres', 0, 3, 0.05, '%.0f%%', 100, 'What the tyres and suspension do to the wheel, next to everything else' },
  { 'light', 'Lighter when the front slides', 0, 1, 0.05, '%.0f%%', 100, 'Tells you with your hands that the front tyres let go' },
  { 'compress', 'Round off peaks from', 0.3, 1, 0.05, '%.0f%%', 100, 'Of the limit. Lower keeps detail in hard corners and softens hits. The game uses 90%' },
  { 'limit', 'Largest force', 0.1, 1, 0.05, '%.0f%%', 100, 'The wheel never pulls harder than this, also in a crash' },
  { 'fullSpeed', 'Full strength from', 1, 60, 1, '%.0f km/h', 1, 'Below it the force fades to that of a parked car. The game uses 5' },
}
local EFFECTS = {
  { 'road', 'Bumps and kerbs', 0, 1, 0.05, '%.0f%%', 100 }, { 'slide', 'Sliding front tyres', 0, 1, 0.05, '%.0f%%', 100 },
  { 'abs', 'ABS', 0, 1, 0.05, '%.0f%%', 100 }, { 'engine', 'Engine', 0, 1, 0.05, '%.0f%%', 100, 'Strongest at idle' },
}
local function wheelFine(list)
  local c = C()
  for _, o in ipairs(list) do
    local v = slider('whl' .. o[1], o[2], c.get('wheel', o[1]) * o[7], o[3] * o[7], o[4] * o[7], o[6], o[8])
    if v then c.set('wheel', o[1], step(v / o[7], o[5])) end
  end
end

local function wheelNow()
  local w = extensions.pfs_wheel
  if not w.info then muted('Get in a car to feel changes while you make them.') return end
  if w.info.failed then text('The fine tuning stopped in this car and the game\'s own force feedback is back. Reload the car with Ctrl+R to try again.', BAD) return end
  if not w.info.on then text('This car gets no force feedback right now. Is the wheel on, and is force feedback ticked below?', WARN) return end
  local n = #w.graph
  if n > 1 then
    local buf = im.ArrayFloat(n)
    for i = 1, n do buf[i - 1] = w.graph[i] end
    im.PlotLines1('##whlgraph', buf, n, 0, nil, -1, 1, im.ImVec2(width(), 60 * C().get('menu', 'scale')))
  end
  local clip = w.clipping()
  text(string.format('Force on the wheel: %.0f%% of what it can do. At its limit %.0f%% of the time.', math.abs(w.info.force) * 100, clip * 100), clip > 0.1 and WARN or MUTED)
  if clip > 0.1 then text('It can\'t show more detail there. Turn Strength down, or raise it only in the wheel\'s own software.', WARN) end
end

local function tabWheel()
  local c, w = C(), extensions.pfs_wheel
  heading('Force feedback')
  local name = w.name()
  if not name then
    text('No steering wheel found. Switch it on, and give it the steering in Options > Controls. Gamepads aren\'t set up here.', WARN)
    return
  end
  muted(name)
  wheelNow()
  if w.lost then text('The game didn\'t keep the last change. Make it in Options > Controls instead.', WARN) end
  local p = choice('whlpage', { { 'main', 'Main' }, { 'feel', 'Feel' }, { 'effects', 'Vibrations' }, { 'steering', 'Steering' }, { 'more', 'More' } }, wheelPage)
  if p then wheelPage = p end
  if WHEEL[wheelPage] then
    wheelOwn(WHEEL[wheelPage])
    if wheelPage == 'main' then
      local least = w.least()
      if least then
        local v = slider('whlleast', 'Smallest force', least * 100, 0, math.max(30, least * 100), '%.1f%%', 'Brings out weak forces that get lost inside the wheel. Raise it until the wheel starts to rattle in the middle, then go back a little')
        if v then w.setLeast(step(v, 0.5) / 100) end
      else muted('A response curve measured for this wheel is in use.') end
    elseif wheelPage == 'more' then
      local v = tonumber(w.get('ffb.frequency')) or 0
      local r = cycle('whlrate', 'Update rate limit', withCurrent(RATES, v, v .. ' Hz'), v)
      if r then w.set('ffb.frequency', r) end
      muted('Automatic is right for most wheels. The game never goes above what it measured as safe.')
      if w.logitech() then wheelOwn({ WHEEL.logitech[1] }) if w.get('useLogitechSDK') == true then wheelOwn({ WHEEL.logitech[2], WHEEL.logitech[3] }) end end
    end
    if w.unsaved() then text('You feel this now. It\'s saved as soon as the car stands still.', GOOD) end
    muted('These are the game\'s own settings for this wheel, the same as in Options > Controls. They count for every car. After some changes the force fades out and comes back within a few seconds.')
    if w.canUndo() and im.Button('Back to how the wheel was before##whlundo') then say(w.undo() and 'The wheel is set as it was before you first changed it here.' or 'There is nothing to put back.') end
    return
  end
  local on = check('whlon', 'Fine tuning', c.get('wheel', 'enabled'), 'Off leaves the wheel to the game\'s own settings, to compare')
  if on ~= nil then c.set('wheel', 'enabled', on) end
  if not c.get('wheel', 'enabled') then return end
  if wheelPage == 'feel' then
    wheelFine(FEEL)
    local own = check('whlpark', 'Set the strength while parked', c.get('wheel', 'parkingOwn'), 'Off leaves it to the game')
    if own ~= nil then c.set('wheel', 'parkingOwn', own) end
    if c.get('wheel', 'parkingOwn') then wheelFine({ { 'parking', 'Strength while parked', 0, 1.5, 0.05, '%.0f%%', 100, 'Next to the strength at speed. High values can make the wheel shake' } }) end
    local model = extensions.pfs_sound.model()
    if model then
      heading('This car')
      local v = slider('whlcar', 'Force from the tyres in this car: ' .. model:gsub('%%', ''), w.trim(model) * 100, 20, 300, '%.0f%%', 'For cars that are much heavier or lighter to steer than the others')
      if v then w.setTrim(model, step(v, 5) / 100) end
    end
  else
    wheelFine(EFFECTS)
    muted('Small forces the game doesn\'t give a wheel by itself. All are off at 0%.')
  end
  im.Spacing()
  if im.Button('Fine tuning back to standard##whlreset') then w.reset(); say('The fine tuning is back to the game\'s own feel.') end
end

-- ---------------------------------------------------------------- tires

local tirePage, tireAxle, tireSaved = 'ready', 'front', 1
-- { key, label, step, format, shown times, hint }
local TIRE = {
  rubber = {
    { 'hardness', 'Hardness', 1, '%.0f Shore A', 1, 'Softer grips better and bends more, but wears faster and overheats sooner. A pencil eraser is about 40, a road tire 65, a shopping cart wheel 85' },
    { 'grip', 'Grip', 0.01, '%.0f%%', 100, 'On top of what the rubber gives. 100% is realistic' },
    { 'condition', 'Age', 0.01, '%.0f%% of its grip left', 100, 'Rubber hardens and loses grip over the years, also without driving' },
    { 'load', 'Loses grip under weight', 0.05, '%.0f%%', 100, 'Every tire grips less for each kilo the more it carries. Higher makes weight transfer in corners matter more' },
    { 'give', 'How gently it lets go', 0.05, '%.0f%%', 100, 'Higher keeps more grip while it slides, lower breaks away suddenly' },
  },
  side = {
    { 'side', 'Thickness', 0.5, '%.1f mm', 1, 'The most effective one: twice as thick is almost three times as stiff. Thick also means heavy' },
    { 'sideHardness', 'Hardness of its rubber', 1, '%.0f Shore A', 1, 'Lower is a softer sidewall: more comfort and traction, slower to react to the steering' },
    { 'plies', 'Layers of cord', 1, '%.0f', 1, 'More is stiffer and harder to damage. Cars have 1 or 2, trucks and off-road tires 3 and more' },
  },
  tread = {
    { 'depth', 'Tread depth', 0.5, '%.1f mm', 1, 'Deep tread moves water, snow and mud away, but squirms. Worn tread grips a little better on a dry road and much worse on a wet one' },
    { 'void', 'Grooves', 0.01, '%.0f%% of the surface', 100, 'More clears water and mud, less puts more rubber on the road' },
    { 'sipes', 'Fine cuts', 0.05, '%.0f%%', 100, 'Thin slits in the blocks. They help on snow, ice and wet roads and make the blocks softer' },
    { 'belt', 'Stiffness of the belt', 0.05, '%.0f%%', 100, 'The steel or cord under the tread. Stiffer steers more precisely' },
  },
  air = { { 'psi', 'Pressure when cold', 0.5, '%.1f psi', 1, 'Carries most of the car. Lower gives a longer contact patch and more drag, higher reacts faster. With heat on it rises while you drive' } },
}
local function tireSliders(model, spec, list)
  for _, o in ipairs(list) do
    local r = extensions.pfs_tiremodel.RANGE[o[1]]
    -- A truck's pressure is beyond what suits a car, so the slider ends near what this tire has.
    local most = o[1] == 'psi' and math.min(r[2], math.max(60, spec.stock * 1.6)) or r[2]
    local v = slider('tir' .. o[1], o[2], spec[o[1]] * o[5], r[1] * o[5], math.max(most, spec[o[1]]) * o[5], o[4], o[6])
    if v then
      v = math.max(r[1], math.min(r[2], step(v / o[5], o[3])))
      if math.abs(v - spec[o[1]]) > 1e-6 then extensions.pfs_tires.change(model, tireAxle, o[1], v) end
    end
  end
end
local function tireSize(model, key, label, spec, now)
  local r = extensions.pfs_tiremodel.RANGE[key]
  local v = slider('tir' .. key, label, spec[key] * 100, r[1] * 100, r[2] * 100, string.format('%%.0f%%%% (%.0f mm)', now))
  if v then
    v = step(v / 100, 0.01)
    if math.abs(v - spec[key]) > 1e-6 then extensions.pfs_tires.change(model, tireAxle, key, v) end
  end
end

local function differs(x)
  local p = math.floor((x - 1) * 100 + 0.5)
  return p == 0 and 'same' or string.format('%+d%%', p)
end
local function tireResult(r)
  local s = r.show
  heading('Next to the car\'s own tire (estimated)')
  text(string.format('Grip   dry %s   wet %s   snow %s   ice %s', differs(s.dry), differs(s.wet), differs(s.snow), differs(s.ice)))
  text(string.format('Stiffness   up and down %s   sideways %s', differs(s.ride), differs(s.corner)))
  text(string.format('Wear %s   rolling drag %s   weight %+.1f kg', differs(s.wear), differs(s.roll), s.weight))
  muted(string.format('Best at %.0f C. Starts to float on standing water at about %.0f km/h.', s.opt, s.hydro))
  if r.held then text('This is as stiff as the game can simulate for a tire of this weight, so part of the change is left out.', WARN) end
end

local function tireNow(active)
  local c, t = C(), extensions.pfs_tires
  heading('On the car now')
  local info = t.info
  if not active then muted('Heat and wear start once this car has its own tires, with the tick at the top.')
  elseif not info or type(info.wheels) ~= 'table' then muted('Waiting for the car.')
  elseif info.failed then text('The tires stopped in this car and went back to plain ones. Reload the car with Ctrl+R to try again.', BAD)
  else
    local names = {}
    for name in pairs(info.wheels) do names[#names + 1] = name end
    table.sort(names)
    for _, name in ipairs(names) do
      local w = info.wheels[name]
      if not w.whole then text(name .. '   flat or broken', BAD)
      else
        text(string.format('%s   %.0f C outside, %.0f C inside   %.1f psi   %.1f mm   grip %.0f%%', name, w.skin, w.core, w.psi, w.depth, w.warmth * 100),
          w.left < 0.05 and BAD or (w.warmth < 0.9 or w.left < 0.25) and WARN or GOOD)
        if w.hydro > 0.1 then text(name .. ' is floating on water', WARN) end
      end
    end
    muted('Grip here is what the temperature leaves of it.')
    if im.Button('Fit fresh ones##tirfresh') then t.fresh() say('New tread, and as cold as the air.') end
  end
  heading('While driving')
  local b = check('tirheat', 'Heat', c.get('tires', 'heat'), 'Grip and pressure follow the temperature of the tire')
  if b ~= nil then c.set('tires', 'heat', b) end
  if c.get('tires', 'heat') then
    b = check('tirwarm', 'Start warm', c.get('tires', 'warm'), 'As if they came out of tire warmers. Counts from the next reset')
    if b ~= nil then c.set('tires', 'warm', b) end
  end
  b = check('tirwater', 'Float on wet roads', c.get('tires', 'water'), 'Aquaplaning at speed, by pressure, width and tread')
  if b ~= nil then c.set('tires', 'water', b) end
  local v = slider('tirwear', 'Wear', c.get('tires', 'wear'), 0, 50, '%.0f times as fast', '1 is real: a set lasts for hours. 0 is none')
  if v then c.set('tires', 'wear', step(v, 1)) end
  muted('These count for every car that has its own tires here.')
end

local function tireReady(model, d, r)
  local t, list = extensions.pfs_tires, extensions.pfs_tiremodel.PRESETS
  for i = 1, #list, 3 do
    local row = {}
    for j = i, math.min(i + 2, #list) do row[#row + 1] = { j, list[j][1], list[j][4] } end
    local p = choice('tirset' .. i, row, nil)
    if p then t.put(model, tireAxle, p, d) say(list[p][1] .. ' picked. Every part of it can be changed on the other pages.') end
  end
  heading('Your own')
  local saved = t.saved()
  if im.Button('Save this tire##tirkeep') then
    local tm = extensions.pfs_tiremodel
    local name = string.format('%d. %s, %s, %.0f Shore', #saved + 1, tm.compound[r.spec.compound][2], tm.pattern[r.spec.pattern][2], r.spec.hardness)
    if t.keep(model, tireAxle, name) then tireSaved = #saved say('Saved as ' .. name) else say('There is no room for more. Delete one first.') end
  end
  if #saved == 0 then return end
  local names = {}
  for i, s in ipairs(saved) do names[i] = { i, s.name } end
  tireSaved = math.max(1, math.min(tireSaved, #saved))
  local p = cycle('tirsaved', 'Saved, for any car', names, tireSaved)
  if p then tireSaved = p end
  if im.Button('Use it##tiruse') then t.put(model, tireAxle, saved[tireSaved].own, d) end
  im.SameLine()
  if im.Button('Delete it##tirdrop') then t.drop(tireSaved) end
end

local function tireMaterial(model, id, key, label, list, spec)
  local names = {}
  for i, o in ipairs(list) do names[i] = { o[1], o[2] } end
  local p = cycle(id, label, names, spec[key])
  if p then extensions.pfs_tires.change(model, tireAxle, key, p) end
  local at = p or spec[key]
  for _, o in ipairs(list) do if o[1] == at then muted(o.tip) end end
end

local function tabTires()
  local c, t, tm = C(), extensions.pfs_tires, extensions.pfs_tiremodel
  heading('Tires')
  local all = check('tirall', 'Tire editor', c.get('tires', 'enabled'), 'Off gives every car its own tires back when it is next loaded')
  if all ~= nil then c.set('tires', 'enabled', all) end
  if not c.get('tires', 'enabled') then return end
  if not t.allowed() then text('Off on multiplayer servers, so everyone drives with the same tires.', WARN) return end
  local model, d = t.car()
  if not model then muted('Get in a car to change its tires.') return end
  if not d then
    text('This car was loaded before the editor, or it has no tires with air in them. Loading it again shows which.', WARN)
    if im.Button('Load the car again##tirload') then t.fit() end
    return
  end
  local active = t.active(model)
  local on = check('tiron', 'Own tires on: ' .. model:gsub('%%', ''), active, 'For every car of this model. Off gives it back the tires it came with, and keeps what you made')
  if on ~= nil then t.setOn(model, on) active = on end
  local link = check('tirlink', 'Same front and rear', t.linked(model))
  if link ~= nil then t.setLinked(model, link, tireAxle) end
  if not t.linked(model) then
    local a = choice('tiraxle', { { 'front', 'Front' }, { 'rear', 'Rear' } }, tireAxle)
    if a then tireAxle = a end
  end
  local r, stock = t.look(d, model, tireAxle)
  if not r then tireAxle = tireAxle == 'front' and 'rear' or 'front' r, stock = t.look(d, model, tireAxle) end
  if not r then muted('No tires to change.') return end
  if t.waiting() then
    text('Part of this comes when the tires are fitted. The car is put back together where it stands, and damage is repaired.', WARN)
    if im.Button('Fit the tires##tirfit') then say(t.fit() and 'Fitted.' or 'The game couldn\'t load the car again.') end
  end
  local p = choice('tirpage', { { 'ready', 'Ready-made' }, { 'rubber', 'Rubber' }, { 'side', 'Sidewall' }, { 'tread', 'Tread' }, { 'air', 'Air, size' }, { 'now', 'Now' } }, tirePage)
  if p then tirePage = p end
  if tirePage == 'now' then tireNow(active) return end
  local spec = setmetatable({ stock = stock.pressurePSI }, { __index = r.spec })
  if tirePage == 'ready' then tireReady(model, d, r)
  elseif tirePage == 'rubber' then
    tireMaterial(model, 'tircomp', 'compound', 'Rubber', tm.COMPOUNDS, spec)
    tireSliders(model, spec, TIRE.rubber)
  elseif tirePage == 'side' then
    tireSliders(model, spec, TIRE.side)
    local b = choice('tirbuild', { { 'radial', 'Radial', 'Nearly every tire today' }, { 'bias', 'Bias-ply', 'Crossed layers: soft sideways, lets go early and gently' } }, spec.build, 'Construction')
    if b then t.change(model, tireAxle, 'build', b) end
  elseif tirePage == 'tread' then
    tireMaterial(model, 'tirpat', 'pattern', 'Pattern', tm.PATTERNS, spec)
    tireSliders(model, spec, TIRE.tread)
    muted('The pattern changes how the tire behaves, not how it looks.')
  else
    tireSliders(model, spec, TIRE.air)
    tireSize(model, 'width', 'Width', spec, stock.tireWidth * spec.width * 1000)
    tireSize(model, 'radius', 'Diameter', spec, stock.radius * spec.radius * 2000)
  end
  tireResult(r)
  if t.tuned(model) then
    im.Spacing()
    if im.Button('Back to the car\'s own tires##tirback') then t.back(model) say('This model has its own tires again.') end
  end
  muted('The numbers the car came with are the game\'s. What it is made of is worked out from them, so the starting values are a good guess.')
end

local TABS = { { 'dlss', 'DLSS', nil, tabDlss }, { 'rt', 'Ray tracing', nil, tabRt }, { 'warp', 'Frame Warp', nil, tabWarp }, { 'lod', 'LOD', nil, tabLod },
  { 'overlay', 'Stats', nil, tabOverlay }, { 'sound', 'Sound', nil, tabSound }, { 'cold', 'Engine start', nil, tabCold }, { 'wheel', 'Wheel', nil, tabWheel }, { 'tires', 'Tires', nil, tabTires }, { 'help', 'Help', nil, tabHelp } }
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
      local p, q = choice('tabs', { TABS[1], TABS[2], TABS[3], TABS[4] }, tab), choice('tabs2', { TABS[5], TABS[6], TABS[7], TABS[8], TABS[9], TABS[10] }, tab)
      p = p or q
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
