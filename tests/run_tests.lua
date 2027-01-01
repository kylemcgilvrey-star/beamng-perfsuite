-- Tests for the game mod, in plain LuaJIT with stand-ins for the BeamNG API. Usage: luajit tests/run_tests.lua mod
local MOD = arg[1] or 'mod'
package.path = (arg[0]:match('^(.*)[/\\]') or '.') .. '/?.lua;' .. package.path
local json = require('json')
local failed, passed = 0, 0
local function check(ok, what) if ok then passed = passed + 1 else failed = failed + 1; print('FAIL: ' .. what) end end
local function near(a, b) return type(a) == 'number' and math.abs(a - b) < 1e-3 end

-- ---------------------------------------------------------------- the game
local errors, files, vars, game, clicks, slides, checks_, sent, messages = {}, {}, {}, {}, {}, {}, {}, {}, {}
function log(l, _, m) if l == 'E' then errors[#errors + 1] = m end end
beamng_versionb = '0.41'
local function copy(t) if type(t) ~= 'table' then return t end local r = {} for k, v in pairs(t) do r[k] = copy(v) end return r end
FS = { fileExists = function(_, p) return files[p] ~= nil end, directoryExists = function() return true end }
function jsonReadFile(p) return copy(files[p]) end
function jsonWriteFile(p, t) files[p] = json.decode(json.encode(t)) end
jsonEncode = json.encode
local toasts = {}
guihooks = { trigger = function(n, t) if n == 'toastrMsg' then toasts[#toasts + 1] = t.msg end end, message = function(m) messages[#messages + 1] = m end }
VariableRegistry = { get = function(n) return vars[n] and tostring(vars[n]) end, set = function(n, v) vars[n] = tonumber(v) end }
settings = { getValue = function(k) return game[k] end, setState = function(t) for k, v in pairs(t) do game[k] = v end end }
local objects = {
  grass1 = { class = 'GroundCover', radius = 200, dissolveRadius = 100 }, grass2 = { class = 'GroundCover', radius = 50 },
  theLevelInfo = { class = 'LevelInfo', visibleDistance = 4000 },
}
for _, o in pairs(objects) do
  o.getField = function(s, f) return s[f] and tostring(s[f]) or '' end
  o.setField = function(s, f, _, v) s[f] = tonumber(v) end
  o.postApply = function() end
end
scenetree = {
  findClassObjects = function(c) local r = {} for n, o in pairs(objects) do if o.class == c then r[#r + 1] = n end end return r end,
  findObject = function(n) return objects[n] end,
}
local function v3(x, y, z) return { x = x, y = y, z = z } end
core_camera = { getPosition = function() return v3(1, 2, 3) end, getRight = function() return v3(1, 0, 0) end, getUp = function() return v3(0, 0, 1) end,
  getForward = function() return v3(0, 1, 0) end, getFovRad = function() return 1.1344 end }
package.loaded.socket = { udp = function() return { settimeout = function() end, close = function() end,
  setpeername = function(_, h, p) sent.host, sent.port = h, p return 1 end, send = function(_, s) sent[#sent + 1] = s return #s end } end }

-- ImGui: counts pushes and pops, and can press a button, move a slider or tick a box by its label.
local bal = { color = 0, var = 0, width = 0, window = 0 }
local seenText = {}
local im = setmetatable({
  ImVec2 = function(x, y) return { x = x, y = y } end, ImVec4 = function(x, y, z, w) return { x = x, y = y, z = z, w = w } end,
  FloatPtr = function(v) return { [0] = v } end, BoolPtr = function(v) return { [0] = v } end, ArrayFloat = function() return {} end,
  GetIO = function() return { DisplaySize = { x = 2560, y = 1440 }, KeyShift = im_shift } end, GetContentRegionAvail = function() return { x = 500, y = 500 } end,
  GetWindowWidth = function() return 560 end, GetTextLineHeightWithSpacing = function() return 18 end, Key_F3 = 1,
  IsKeyPressed = function() return im_f3 == true end, IsMouseDown = function() return im_mouse == true end, IsItemHovered = function() return true end,
  Begin = function() bal.window = bal.window + 1 return true end, End = function() bal.window = bal.window - 1 end,
  PushStyleColor2 = function(i) assert(i, 'colour') bal.color = bal.color + 1 end, PopStyleColor = function(n) bal.color = bal.color - n end,
  PushStyleVar1 = function() bal.var = bal.var + 1 end, PushStyleVar2 = function() bal.var = bal.var + 1 end, PopStyleVar = function(n) bal.var = bal.var - n end,
  PushItemWidth = function() bal.width = bal.width + 1 end, PopItemWidth = function() bal.width = bal.width - 1 end,
  Button = function(l) l = l:match('^(.-)##') or l local c = clicks[l] clicks[l] = nil return c == true end,
  Checkbox = function(l, p) l = l:match('^(.-)##') if checks_[l] ~= nil then p[0] = checks_[l] checks_[l] = nil return true end return false end,
  SliderFloat = function(l, p) l = l:match('##(.*)$') if slides[l] then p[0] = slides[l] slides[l] = nil return true end return false end,
  TextWrapped = function(s) assert(not s:find('%%[^%%]') or s:find('%%%%'), 'unescaped % in ' .. s) seenText[#seenText + 1] = s end,
  SetClipboardText = function(s) im_clip = s end,
}, { __index = function(_, k)
  if k:find('^Col_') or k:find('^StyleVar_') or k:find('^WindowFlags_') or k:find('^Cond_') then return 1 end
  return function() end
end })
ui_imgui = im

extensions = {}
local ORDER = { 'core', 'status', 'remote', 'lod', 'camera', 'split', 'overlay', 'wheel', 'tiremodel', 'tires', 'diagnostics', 'speed', 'menu', 'control', 'main' }
local function boot()
  for _, n in ipairs(ORDER) do
    local e = assert(loadfile(MOD .. '/lua/ge/extensions/pfs/' .. n .. '.lua'))()
    extensions['pfs_' .. n] = e
    _G['pfs_' .. n] = e
    if e.onExtensionLoaded then e.onExtensionLoaded() end
  end
end
local function run(seconds) for _ = 1, seconds * 20 do pfs_main.onUpdate(0.05, 0.05, 0.05) end end
local function said(p) for _, s in ipairs(seenText) do if s:find(p, 1, true) then return true end end return false end
local function draw() seenText = {} pfs_main.onUpdate(0.05, 0.05, 0.05) end

vars['$pref::TS::detailAdjust'], vars['$fps::cpuTime'] = 4, 9
game = { GraphicAntialiasType = 'dlss', GraphicUpscalingQuality = 1, GraphicUpscalingSharpness = 0.5, GraphicHDREnabled = false, BeamNGNativeFG = 0,
  BeamNGNativeNR = true, BeamNGNativeNRStrength = 1, BeamNGNativeNRStyle = 0, BeamNGNativeNRScale = 0.75, BeamNGNativeFGMode = 0 }
beamngNativeController = {}
files['/settings/perfsuite/suite.json'] = { warp = { reduction = 7, enabled = false, edgeBlur = 'x' }, menu = { tab = 'nonsense' }, junk = 1 }
boot()

-- settings
check(pfs_core.get('warp', 'reduction') == 1, 'numbers are clamped')
check(pfs_core.get('warp', 'enabled') == false, 'a saved false stays false')
check(pfs_core.get('warp', 'edgeBlur') == 1.5, 'a wrong type falls back')
check(pfs_core.get('menu', 'tab') == 'dlss', 'an unknown choice falls back')
pfs_core.set('warp', 'reduction', 0.5) pfs_core.set('warp', 'enabled', true) run(1)
check(files['/settings/perfsuite/suite.json'].warp.reduction == 0.5, 'settings are saved')
check(files['/settings/perfsuite/framewarp_request.json'].enabled == true, 'Frame Warp gets its settings')
check(files['/settings/perfsuite/framewarp_request.json'].mouseTurns == false, 'the mouse follows the game camera by default')
check(files['/settings/perfsuite/suite_request.json'].reflex == 'off', 'Reflex is off by itself without Frame Warp')

-- status: files left over from an earlier session don't count
files['/settings/perfsuite/suite_status.json'] = { tick = 5, version = '1', api = 'd3d12', gpu = { name = 'RTX 5070', driver = '621.47', series = 50 }, pcLatencyMs = 27, gpuUsage = 98,
  vramUsedMB = 6144, vramTotalMB = 12288, presentedFps = 200, reflexOwner = 'streamline' }
files['/settings/perfsuite/framewarp_status.json'] = { tick = 5, version = '1', port = 5555, warping = true, leadMs = 9, latewarp = true, state = 'warping 100%' }
run(1)
check(pfs_status.suite == nil and pfs_status.warp == nil, 'an old status file is ignored')
local function tick(n) for _ = 1, n or 1 do for _, f in ipairs({ 'suite', 'framewarp' }) do local t = files['/settings/perfsuite/' .. f .. '_status.json'] t.tick = t.tick + 1 end run(0.55) end end
tick(2)
check(pfs_status.suite and pfs_status.warp, 'a changing status file is live')
local raw, lead, after = pfs_status.latency()
check(raw == 27 and lead == 9 and after == 18, 'latency with Frame Warp')
files['/settings/perfsuite/framewarp_status.json'].warping = false tick(1)
raw, lead, after = pfs_status.latency()
check(lead == 0 and after == 27, 'no gain while it is not warping')
files['/settings/perfsuite/framewarp_status.json'].warping = true tick(1)

-- camera
pfs_camera.onPreRender()
check(sent.host == '127.0.0.1' and sent.port == 5555 and #sent == 1, 'the camera goes to the port Frame Warp opened')
check(sent[1] == 'PFS1 1 1 2 3 1 0 0 0 0 1 0 1 0 1.13440001 0.1 0 0 0' or sent[1]:find('^PFS1 1 1 2 3 1 0 0 0 0 1 0 1 0 1%.1344'), 'camera packet: ' .. tostring(sent[1]))
do
  local oldCommands, oldPlayer, oldBe, inside = commands, getPlayerVehicle, be, 0
  local here, ahead = { x = 0, y = 0, z = 0 }, { x = 0, y = 1, z = 0 }
  local free, centre = true, { 0, 6.5, 0 }
  commands = { isFreeCamera = function() return free end }
  getPlayerVehicle = function() return { getID = function() return 7 end } end
  be = { getObjectOOBBCenterXYZ = function(_, id) assert(id == 7) return centre[1], centre[2], centre[3] end }
  core_camera.isCameraInside = function() return inside end
  local function is(k, p, what) local a, b = pfs_camera.kind(here, ahead) check(a == k and near(b, p), 'camera kind: ' .. what .. ' ' .. a .. ' ' .. b) end
  check(pfs_camera.packet(1, here, here, here, ahead, 1, 0.1, 2, 6.5, true):find(' 2 6%.5 1$') ~= nil, 'the pause reaches Frame Warp')
  is(0, 0, 'free')
  free = false is(2, 6.5, 'outside, turning around the car')
  inside = 1 is(1, 0, 'driver')
  inside = 0 centre = { 0, 0.4, 0 } is(1, 0, 'on the bonnet')
  centre = { 0, -5, 0 } is(1, 0, 'looking away from the car')
  centre = {} is(1, 0, 'no position')
  check(pfs_camera.hold() == false, 'no pause without a switch')
  local fg = game.BeamNGNativeFG
  game.BeamNGNativeFG = fg == 3 and 4 or 3 check(pfs_camera.hold() == true, 'Frame Warp pauses while frame gen is switched')
  game.BeamNGNativeFG = fg pfs_camera.hold()
  commands, getPlayerVehicle, be, core_camera.isCameraInside = oldCommands, oldPlayer, oldBe, nil
end

-- frame generation
local zip = { presents = 0, generated = 0, fgGateBits = 0, focused = true, outputFps = 234 }
files['/settings/beamngNative/status.json'] = zip
local function frames(real, made) for _ = 1, 12 do zip.presents = zip.presents + real zip.generated = zip.generated + made tick(1) end end
game.BeamNGNativeFG = 6 frames(20, 100)
check(pfs_status.fg.state == 'working' and near(pfs_status.fg.multiplier, 6), 'frame gen working at 6x')
check(pfs_overlay.shownFps() == 234, 'shown fps counts generated frames')
frames(20, 0) check(pfs_status.fg.state == 'failing', 'no frames and no known reason: ' .. pfs_status.fg.state)
game.GraphicHDREnabled = true frames(20, 0) check(pfs_status.fg.state == 'hdr', 'HDR is named as the reason')
pfs_main.toggleMenu('test') draw()
check(pfs_menu.isOpen() and said('HDR is on'), 'the menu explains it')
clicks['Turn off HDR'] = true draw() check(game.GraphicHDREnabled == false, 'one click turns HDR off')
zip.fgQueueFault, game.GraphicDisplayModes = true, 'Borderless' frames(20, 0)
check(pfs_status.fg.state == 'stuck', 'a stuck queue is named')
clicks['Start it again'] = true draw() check(game.GraphicDisplayModes == 'Window', 'the button leaves the display mode')
tick(4) check(game.GraphicDisplayModes == 'Borderless', 'and comes back to it')
zip.fgQueueFault = false
zip.fgGateBits = 4 frames(20, 0) check(pfs_status.fg.state == 'background', 'game not in front')
zip.fgGateBits = 0 game.GraphicAntialiasType = 'fxaa' frames(20, 0) check(pfs_status.fg.state == 'nodlss', 'DLSS not picked')
game.GraphicAntialiasType = 'dlss'

-- DLSS tab
clicks['4x'] = true draw() check(game.BeamNGNativeFG == 4, '4x')
clicks['Natural'] = true draw() check(game.BeamNGNativeNRStyle == 1, 'style')
slides.nrs = 0.42 draw() check(near(game.BeamNGNativeNRStrength, 0.4), 'intensity in steps')
clicks['DLSS 4.5 (performance)'] = true draw() check(game.BeamNGNativeNR == false, 'DLSS 4.5 turns DLSS 5 off')
clicks['Quality'] = true draw() check(near(game.GraphicUpscalingQuality, 0.667), 'DLSS quality')
im_mouse = true slides.dlssres = 71 draw() check(near(game.GraphicUpscalingQuality, 0.667), 'resolution waits while dragging')
im_mouse = false draw() check(near(game.GraphicUpscalingQuality, 0.71), 'and applies when let go')

-- BeamRT and Frame Warp's advanced settings: a stand-in for the add-ons answers like the real ones
local RTS, RTR = '/settings/beamrt/status.json', '/settings/beamrt/menu_request.json'
local answer, applied = true, 0
local function addons(n)
  for _ = 1, n or 1 do
    local s, r = files[RTS], files[RTR]
    s.tick = s.tick + 1
    if answer and r and r.seq ~= s.menuSeq then
      applied, s.menuSeq = applied + 1, r.seq
      for k, v in pairs(r.set) do if k == 'preset' then s.settings.name = v elseif s.options[k] ~= nil then s.options[k] = v else s.settings[k] = v end end
    end
    local w, q = files['/settings/perfsuite/framewarp_status.json'], files['/settings/perfsuite/framewarp_request.json']
    if w.advanced and q.advancedSeq ~= '' and q.advancedSeq ~= w.advancedSeq then
      w.advancedSeq = q.advancedSeq
      for k, v in pairs(q.advanced) do w.advanced[k] = v end
    end
    tick(1)
  end
end
pfs_core.set('menu', 'tab', 'rt') draw() check(said('BeamRT isn\'t running'), 'a missing BeamRT is named')
files[RTS] = { tick = 1, version = '0.1.1' } addons(3) draw() check(said('setup again to update it'), 'an older BeamRT is named')
pfs_core.set('menu', 'tab', 'dlss') draw() check(said('0.2.0 or newer'), 'also where the DLSS model is picked')
files[RTS] = { tick = 1, version = '0.2.0', drawing = true, state = 'Ray tracing', error = '', menuSeq = '', presets = { 'Cinematic', 'Quality' }, targets = { 'R8#0' },
  settings = { name = 'Quality', enabled = true, gi = true, giRays = 1, giDarkRays = 4, giScale = 1, giBounces = 2, giStrength = 1, reflections = true, reflectionScale = 1, wetness = 0, meshStep = 3, sunShadows = true, shadowScope = 2 },
  options = { safe = false, debugView = 0, overlayKey = 45, safeKey = 117, safeShift = true, dlssModel = 1, autoNormals = true, albedo = '', material = '', roughnessChannel = 0, metalChannel = 0 },
  dlss = { asked = 1, version = '310.9.1.0', old = false, running = true } }
pfs_core.set('menu', 'tab', 'rt') addons(3)
local rt = files[RTS]
clicks.GI = true draw() slides.rtgiDarkRays = 8.4 draw() slides.rtgiStrength = 1.52 draw()
check(pfs_remote.get('rt', 'giDarkRays') == 8 and rt.settings.giDarkRays == 4, 'the menu shows a change before the add-on answers')
addons(2) check(rt.settings.giDarkRays == 8 and near(rt.settings.giStrength, 1.5), 'two quick changes both arrive')
clicks.Half = true draw() addons(2) check(rt.settings.giScale == 2, 'a choice arrives')
answer = false checks_['Ray traced global illumination'] = false draw() run(0.3) check(files[RTR].set.gi == false, 'sent')
local first = files[RTR].seq addons(8) check(files[RTR].seq ~= first and files[RTR].set.gi == false, 'sent again without an answer')
answer = true addons(2) check(rt.settings.gi == false and next(files[RTR].set) and pfs_remote.get('rt', 'gi') == false, 'and answered')
local n0 = applied addons(12) check(applied == n0, 'nothing is sent without a change')
clicks.Main = true draw() clicks.Cinematic = true draw() addons(2) check(rt.settings.name == 'Cinematic', 'a preset arrives')
clicks.Advanced = true draw() clicks['>'] = true draw() addons(2) check(rt.options.overlayKey == 0x24, 'a key arrives')
for _, page in ipairs({ 'Reflections', 'Shadows', 'Advanced', 'Main' }) do clicks[page] = true draw() draw() end
-- the DLSS model
pfs_core.set('menu', 'tab', 'dlss') game.GraphicUpscalingQuality = 0.667 draw()
check(said('Working. nvngx_dlss.dll 310.9.1.0'), 'the running model is shown')
local seen = {}
local function until_(s) for _ = 1, s do addons(1) seen[game.GraphicUpscalingQuality] = true if game.GraphicUpscalingQuality ~= 0.667 then rt.dlss.asked = rt.options.dlssModel end end end
clicks['DLSS 4'] = true draw() until_(20)
check(rt.options.dlssModel == 4 and rt.dlss.asked == 4 and seen[0.657] and game.GraphicUpscalingQuality == 0.667, 'DLSS is started again and the resolution comes back')
draw() check(said('Working.'), 'and works')
seen = {} clicks['DLSS 5 (visuals)'] = true draw() until_(4)
check(game.BeamNGNativeNR == true and rt.options.dlssModel == 4, 'DLSS 5 runs without the DLSS 4.5 model')
draw() check(not said('Working.'), 'and shows only its own settings')
pfs_core.set('dlss', 'model', 1) addons(3) check(rt.options.dlssModel == 4, 'a 4.5 model never joins DLSS 5')
clicks['DLSS 4.5 (performance)'] = true draw() until_(20)
check(game.BeamNGNativeNR == false and rt.options.dlssModel == 1 and rt.dlss.asked == 1 and game.GraphicUpscalingQuality == 0.667, 'back to DLSS 4.5')
game.BeamNGNativeNR = true addons(3) check(rt.options.dlssModel == 4, 'DLSS 5 switched on in its own mod: the 4.5 model goes')
game.BeamNGNativeNR = false until_(20) check(rt.options.dlssModel == 1, 'and comes back')
seen = {} pfs_core.set('dlss', 'model', 3) for _ = 1, 60 do addons(1) if game.GraphicUpscalingQuality ~= 0.667 then seen.n = (seen.n or 0) + 1 end end
draw() check(pfs_remote.modelState() == 'restart' and said('Restart the game') and seen.n <= 8 and game.GraphicUpscalingQuality == 0.667, 'it gives up after two tries: ' .. tostring(seen.n))
rt.dlss.old = true addons(1) draw() check(said('310.5 or newer'), 'a too old DLSS file is named')
rt.dlss.old = false pfs_core.set('dlss', 'model', 4) addons(2)
-- Frame Warp
pfs_core.set('menu', 'tab', 'warp') draw() clicks['Show advanced settings'] = true draw() check(said('older than the menu'), 'an older Frame Warp is named')
files['/settings/perfsuite/framewarp_status.json'].advanced = { HudEnable = 1, MaxAngle = 20, PresentMode = 0, DebugView = 0, SensitivityYaw = 0.022 } addons(2)
checks_['Keep the HUD in place'] = false slides.warpMaxAngle = 12.2 draw() addons(3)
local w = files['/settings/perfsuite/framewarp_status.json'].advanced
check(w.HudEnable == 0 and w.MaxAngle == 12 and w.PresentMode == 0, 'advanced Frame Warp settings arrive')
check(files['/settings/perfsuite/framewarp_request.json'].advancedSeq == '' and next(files['/settings/perfsuite/framewarp_request.json'].advanced) == nil, 'and nothing is left to apply at the next start')

-- the model that suits the card
pfs_core.set('dlss', 'model', 0)
local gpu = pfs_status.suite.gpu
local keepSeries = gpu.series
gpu.series = 20 check(pfs_remote.model45() == 4, 'DLSS 4 on RTX 20') gpu.series = 30 check(pfs_remote.model45() == 4, 'and on RTX 30')
gpu.series = 40 check(pfs_remote.model45() == 1, 'DLSS 4.5 on RTX 40') gpu.series = 50 check(pfs_remote.model45() == 1, 'and on RTX 50')
gpu.series = 20 pfs_core.set('dlss', 'model', 2) check(pfs_remote.model45() == 2, 'the user\'s own choice counts')
gpu.series = keepSeries pfs_core.set('dlss', 'model', 4)
-- Reflex and the live numbers only while something uses them
do
  local req = '/settings/perfsuite/suite_request.json'
  local open = pfs_menu.isOpen() if open then pfs_menu.toggle() end
  local warp, ov = pfs_core.get('warp', 'enabled'), pfs_core.get('overlay', 'enabled')
  local function beat(wants) for _ = 1, 3 do local f = files['/settings/perfsuite/framewarp_status.json'] f.tick, f.wants = f.tick + 1, wants run(1) end end
  pfs_core.set('warp', 'enabled', true) pfs_core.set('overlay', 'enabled', true) beat(true)
  check(files[req].reflex == 'on' and files[req].stats == true, 'Reflex goes with Frame Warp, the numbers with the overlay')
  beat(false) check(files[req].reflex == 'off', 'a resting Frame Warp needs no Reflex')
  pfs_core.set('warp', 'enabled', false) pfs_core.set('overlay', 'enabled', false) beat(false)
  check(files[req].reflex == 'off' and files[req].stats == false, 'nothing switched on asks for nothing')
  pfs_core.set('reflex', 'mode', 'on') run(1) check(files[req].reflex == 'on', 'switched on by hand it stays on')
  pfs_core.load() check(pfs_core.get('reflex', 'mode') == 'on', 'also after a restart')
  pfs_core.set('reflex', 'mode', 'auto') pfs_core.set('warp', 'enabled', warp) pfs_core.set('overlay', 'enabled', ov) if open then pfs_menu.toggle() end beat(nil)
end

-- updates
pfs_core.set('menu', 'tab', 'help')
files['/settings/perfsuite/update.json'] = { state = 'ready', version = '9.9.9', text = '' } run(11) draw()
check(said('9.9.9 is ready'), 'an update that waits is shown')
files['/settings/perfsuite/update.json'] = { state = 'installed', version = '9.9.9', text = '' } run(11)
check(files['/settings/perfsuite/update.json'].state == 'seen', 'and named once after it')
checks_['Automatic updates'] = false draw() run(1)
check(files['/settings/perfsuite/suite_request.json'].updates == false, 'updates can be switched off')
checks_['Automatic updates'] = nil pfs_core.set('menu', 'updates', true) run(1)

-- LOD
pfs_core.applyLodPreset('Ultra')
check(near(vars['$pref::TS::detailAdjust'], 10), 'Ultra changes the variables')
check(near(objects.grass1.radius, 350) and near(objects.grass1.dissolveRadius, 175) and near(objects.theLevelInfo.visibleDistance, 5000), 'and the map')
pfs_core.applyLodPreset('Ultra') check(near(vars['$pref::TS::detailAdjust'], 10) and near(objects.grass1.radius, 350), 'applying twice changes nothing')
vars['$pref::TS::detailAdjust'] = 2 run(3) check(near(vars['$pref::TS::detailAdjust'], 5), 'follows a change of the game\'s own setting')
pfs_core.set('lod', 'enabled', false)
check(near(vars['$pref::TS::detailAdjust'], 2) and near(objects.grass1.radius, 200), 'off puts everything back')
pfs_core.set('lod', 'enabled', true)

-- split screen
do
  local FWS = '/settings/perfsuite/framewarp_status.json'
  local on, solo, live = false, nil, true
  local main = { upscaleMode = 2, upscaleRenderScale = 0.5, upscaleSharpness = 0.25 }
  local function view(i) return { name = 'splitscreen' .. i, player = i, markerRect = { i * 1280, 0, 1280, 1440 }, rv = { upscaleMode = 0, upscaleRenderScale = 1, upscaleSharpness = 0 } } end
  local views = { view(0), view(1) }
  render_splitScreen = { isEnabled = function() return on end, getViews = function() return views end, getSoloView = function() return solo end }
  RenderViewManagerInstance = { getView = function(_, n) assert(n == 'main') return main end }
  local half = math.sqrt(0.5)
  core_camera.getPositionXYZ = function(ctx) if ctx == 'splitscreen0' then return 10, 20, 3 end return -5, 0, 1 end
  core_camera.getForwardXYZ = function(ctx) if ctx == 'splitscreen0' then return 0, 1, 0 end return -1, 0, 0 end
  core_camera.getQuatXYZW = function(ctx) if ctx == 'splitscreen0' then return 0, 0, 0, 1 end return 0, 0, half, half end
  local oldFov = core_camera.getFovRad
  core_camera.getFovRad = function(ctx) return ctx == 'splitscreen1' and 0.9 or 1.1 end
  local oldFind = scenetree.findObject
  scenetree.findObject = function(n) if n == 'Canvas' then return { getWindowClientSizeXY = function() return 2560, 1440 end } end return oldFind(n) end
  local fg, aa, hdr = game.BeamNGNativeFG, game.GraphicAntialiasType, game.GraphicHDREnabled
  game.BeamNGNativeFG, game.GraphicAntialiasType, game.GraphicHDREnabled = 4, 'dlss', false
  tick(6)
  local n = #sent pfs_split.onPreRender() check(#sent == n and pfs_split.views == 0 and pfs_split.report() == nil, 'nothing without split screen')
  n = #sent pfs_camera.onPreRender() check(#sent == n + 1, 'then the main camera is sent')
  pfs_status.warp.wants = false n = #sent pfs_camera.onPreRender() check(#sent == n, 'no camera is sent with Frame Warp off') pfs_status.warp.wants = nil
  local REQ, RTS = '/settings/perfsuite/framewarp_request.json', '/settings/beamrt/status.json'
  local rtWas, warpWas = files[RTS], pfs_core.get('warp', 'enabled')
  files[RTS] = { tick = 1, version = '0.7.0', state = 'Drawing', settings = { enabled = true }, options = {}, menuSeq = '' }
  local function live2(s) for _ = 1, s * 2 do if files[RTS] then files[RTS].tick = files[RTS].tick + 1 end tick(1) end end
  pfs_core.set('warp', 'enabled', true) live2(3)
  check(files[REQ].enabled == true and not pfs_split.resting, 'Frame Warp is on before the split screen')
  local said0 = #toasts
  on = true live2(1)
  check(pfs_split.resting and files[REQ].enabled == false and pfs_core.get('warp', 'enabled') == true, 'Frame Warp goes off in split screen, its setting stays')
  check(#toasts == said0 + 1 and toasts[#toasts]:find('ray tracing and Frame Warp are off') ~= nil, 'that is said once: ' .. tostring(toasts[#toasts]))
  pfs_menu.setOpen(true)
  for tab, line in pairs({ dlss = 'Ray tracing and Frame Warp are off until', rt = 'Split screen: ray tracing is off', warp = 'Split screen: Frame Warp is off' }) do
    pfs_core.set('menu', 'tab', tab) draw() check(said(line), 'the ' .. tab .. ' page says so')
  end
  pfs_menu.setOpen(false)
  views, live = {}, views run(0.5) check(pfs_split.resting, 'a new layout doesn\'t switch anything back for a moment')
  views = live live2(1)
  on = false live2(3)
  check(not pfs_split.resting and files[REQ].enabled == true and #toasts == said0 + 2 and toasts[#toasts] == 'Ray tracing and Frame Warp are on again.', 'everything comes back: ' .. tostring(toasts[#toasts]))
  pfs_core.set('warp', 'enabled', false) files[RTS].settings.enabled = false live2(3)
  on = true live2(1) on = false live2(3)
  check(#toasts == said0 + 2 and files[REQ].enabled == false, 'what was off stays off, without a word')
  local getViews = render_splitScreen.getViews
  render_splitScreen.getViews, on = nil, true live2(1) check(pfs_split.resting, 'also when the game hides its views')
  render_splitScreen.getViews, on = getViews, false
  files[RTS] = rtWas pfs_core.set('warp', 'enabled', warpWas) tick(8)
  on = true run(0.3)
  check(pfs_split.views == 2 and pfs_split.upscaled == 2 and views[1].rv.upscaleMode == 2 and views[2].rv.upscaleRenderScale == 0.5 and views[2].rv.upscaleSharpness == 0.25, 'every view gets the main view\'s upscaler')
  main.upscaleRenderScale = 0.667 pfs_split.onSettingsChanged() run(0.05)
  check(views[1].rv.upscaleRenderScale == 0.667 and views[2].rv.upscaleRenderScale == 0.667, 'and follows a change at once')
  local fixed = pfs_split.fixed tick(2) check(pfs_split.fixed == fixed, 'and leaves them alone afterwards')
  n = #sent pfs_camera.onPreRender() check(#sent == n, 'the single camera rests')
  pfs_split.onPreRender()
  local p = sent[#sent]
  check(p:find('^PFV1 %d+ 1 3 %d 2560 1440 0%.1 2 0 0 1280 1440 10 20 3 1 0 0 ') ~= nil, 'the views go to the add-on: ' .. p)
  local v = {} for x in p:match('1280 0 1280 1440 (.*)$'):gmatch('%S+') do v[#v + 1] = tonumber(x) end
  check(#v == 13 and v[1] == -5 and near(v[4], 0) and near(v[5], 1) and near(v[9], 1) and near(v[10], -1) and near(v[13], 0.9), 'with each camera\'s own axes')
  local _, u = pfs_split.axes({ 0, 1, 0 }, { 0, half, 0, half }) check(near(math.abs(u[1]), 1), 'a rolled camera stays rolled')
  _, u = pfs_split.axes({ 0, 1, 0 }, { 0, 0, half, half }) check(near(u[3], 1), 'a rotation that disagrees is ignored')
  check(pfs_split.axes({ 0, 0, -1 }, nil) ~= nil, 'looking straight down works')
  solo = { player = 1 } pfs_split.onPreRender()
  check(sent[#sent]:find(' 2 0 0 0 0 10 ') and sent[#sent]:find(' 0 0 2560 1440 %-5 '), 'one player in the whole window') solo = nil
  game.BeamNGNativeFG = 0 pfs_split.onPreRender() check(sent[#sent]:find('^PFV1 %d+ 1 0 1 ') ~= nil, 'frame generation off, with a pause while it changes')
  game.BeamNGNativeFG = 4
  files[FWS].split = { on = true, running = true, views = 2, pictures = 3, state = 'frame generation runs in every view' } tick(2)
  check(pfs_status.fg.state == 'working' and pfs_status.fg.multiplier == 4, 'frame generation counts as working')
  pfs_core.set('menu', 'tab', 'dlss') pfs_menu.setOpen(true) draw()
  check(said('4x for each of 2 players') and said('each of 2 players is upscaled'), 'the menu says so')
  files[FWS].split = { on = true, running = false, state = 'no view runs DLSS; pick DLSS or DLAA as the upscaler' } tick(2) draw()
  check(pfs_status.fg.state == 'split' and said('no view runs DLSS'), 'and why not, when it doesn\'t')
  files[FWS].split.facts = 'markers 0.0' tick(2) local d = pfs_split.details() check(d:find('no view runs DLSS') and d:find('markers 0.0') and said('Copy split screen report') ~= nil, 'a report to copy: ' .. d)
  local get = core_camera.getForwardXYZ core_camera.getForwardXYZ = nil pfs_split.onPreRender() check(pfs_split.report():find('can\'t be read') and pfs_split.details():find('Script error: [^n]'), 'trouble in the game\'s script is named') core_camera.getForwardXYZ = get pfs_split.error = nil errors[#errors] = nil
  files[FWS].split = nil tick(2) check(pfs_split.report():find('newer Frame Warp') ~= nil, 'an older add-on is named')
  views[1].rv.upscaleMode, views[2].rv.upscaleMode, main.upscaleMode = nil, nil, nil tick(1) draw() check(pfs_split.upscaled == nil and not said('is upscaled'), 'nothing is claimed when the game doesn\'t say')
  for i = 3, 9 do views[i] = view(i - 1) end tick(1) pfs_split.onPreRender()
  check(sent[#sent]:find('^PFV1 %d+ 1 0 %d 2560 1440 0%.1 8 ') ~= nil and #sent[#sent] < 4000, 'nine players: no frame generation, a packet that fits')
  on = false pfs_split.onPreRender() check(sent[#sent]:find('^PFV1 %d+ 0 0 0 1 1 0%.1 0$') ~= nil, 'the end is told')
  for _ = 1, 9 do pfs_split.onPreRender() end n = #sent pfs_split.onPreRender() check(#sent == n and pfs_split.error == nil, 'a few times only')
  views = { view(0), view(1) }
  files[FWS].split = { on = true, running = false, state = 'no view runs DLSS' }
  on = true files['/settings/perfsuite/split_report.json'] = nil tick(25)
  local r = files['/settings/perfsuite/split_report.json']
  check(r and r.works == false and r.text:find('no view runs DLSS') and r.text:find('View 2: splitscreen1 at 1280 0 1280 1440'), 'the report is kept in a file')
  files[FWS].split = { on = true, running = true, views = 2, pictures = 3, state = 'x' } tick(3)
  check(files['/settings/perfsuite/split_report.json'].works == true, 'and brought up to date')
  -- another version of the game: other functions, the same names of the views
  local rvs = { view(0).rv, view(1).rv }
  for i, rv in ipairs(rvs) do rv.compositeRect = { point = { x = (i - 1) * 1280, y = 0 }, extent = { x = 1280, y = 1440 } } end
  render_splitScreen = {} RenderViewManagerInstance = { getView = function(_, n) if n == 'main' then return main end return rvs[(tonumber(n:match('%d+$')) or 9) + 1] end }
  tick(2) check(#pfs_split.list() == 0 and pfs_split.report() == nil, 'one player: no views are looked for')
  game.multiseat = true tick(2) pfs_split.onPreRender()
  check(pfs_split.views == 2 and sent[#sent]:find(' 2 0 0 1280 1440 10 20 3 ') and sent[#sent]:find(' 1280 0 1280 1440 %-5 '), 'the views are found by name when the script is another one')
  rvs = {} tick(2) draw()
  check(pfs_split.views == 0 and pfs_split.report():find('hides its views') and said('hides its views'), 'and when they aren\'t, there is still a report')
  game.multiseat = nil tick(2) check(pfs_split.report() == nil, 'and nothing after the split screen') pfs_split.onPreRender()
  render_splitScreen, RenderViewManagerInstance, core_camera.getFovRad, scenetree.findObject = nil, nil, oldFov, oldFind
  game.BeamNGNativeFG, game.GraphicAntialiasType, game.GraphicHDREnabled = fg, aa, hdr
  pfs_menu.setOpen(false) tick(6)
end

-- multiplayer
MPCoreNetwork = { isMPSession = function() return true end } tick(3)
check(files['/settings/perfsuite/framewarp_request.json'].enabled == false and files['/settings/perfsuite/suite_request.json'].reflex == 'off', 'off on a BeamMP server')
check(near(vars['$pref::TS::detailAdjust'], 2), 'LOD back to the game\'s on a server')
local n = #sent pfs_camera.onPreRender() check(#sent == n, 'no camera on a server')
MPCoreNetwork = { isMPSession = function() return false end } tick(3)
check(files['/settings/perfsuite/framewarp_request.json'].enabled == true and near(vars['$pref::TS::detailAdjust'], 5), 'back on in single-player')
-- a server that hands out the mod
local handed, asked, activated = 'multiplayerbeamng_perfsuite', nil, {}
MPModManager = { isModAllowed = function(n) asked = n return n == handed end }
files['/mods/db.json'] = { mods = { beamng_perfsuite = { active = true }, beamrt = { active = true }, other = { active = true } } }
local oldManager = core_modmanager
core_modmanager = { activateMod = function(n) activated[#activated + 1] = n files['/mods/db.json'].mods[n].active = true end }
MPCoreNetwork = { isMPSession = function() return true end } tick(3)
check(asked == handed and files['/settings/perfsuite/framewarp_request.json'].enabled == true and near(vars['$pref::TS::detailAdjust'], 5), 'on where the server hands out the mod')
n = #sent pfs_camera.onPreRender() check(#sent == n + 1, 'with the camera')
check(#files['/settings/perfsuite/beammp.json'].off == 2, 'what BeamMP will switch off is written down')
for _, m in pairs(files['/mods/db.json'].mods) do m.active = false end
MPCoreNetwork = { isMPSession = function() return false end } run(0.05)
check(table.concat(activated, ' ') == 'beamng_perfsuite beamrt' and #files['/settings/perfsuite/beammp.json'].off == 0, 'and on again after the session, the suite\'s two only')
files['/mods/db.json'].mods.beamrt.active = false activated = {}
MPCoreNetwork = { isMPSession = function() return true end } run(0.05) MPCoreNetwork = { isMPSession = function() return false end } run(0.05)
check(#activated == 0, 'a mod the user had switched off stays off')
core_modmanager = oldManager tick(3)

-- force feedback
do
  local REQ, told, steer = 0, {}, nil
  local function wheel() return { devname = 'wheel0', contents = { name = 'Test wheel', vidpid = 'abc', devicetype = 'wheel', bindings = { { action = 'accelerate', control = 'yaxis' },
    { action = 'steering', control = 'xaxis', angle = 900, linearity = 1, isForceEnabled = true, isInverted = false, ffb = { forceCoef = 200, smoothing = 150, lowspeedCoef = false } } } } } end
  local keeps, last = true, nil
  core_input_bindings = { assignedPlayers = { wheel0 = 0, xinput0 = 0 }, bindings = { { devname = 'xinput0', contents = { bindings = { { action = 'steering', control = 'thumblx', isForceEnabled = true, ffb = {} } } } } },
    saveBindingsToDisk = function(d) REQ = REQ + 1 last = d if keeps then core_input_bindings.bindings[2].contents = json.decode(json.encode(d)) end end }
  local car = { getJBeamFilename = function() return 'etk800' end, queueLuaCommand = function(_, s) assert(loadstring(s), s) told[#told + 1] = s end }
  local oldBe = be
  be = { getPlayerVehicle = function() return car end, queueAllObjectLua = function(_, s) assert(loadstring(s), s) told[#told + 1] = s end }
  local function sent_(p) for _, s in ipairs(told) do if s:find(p, 1, true) then return true end end return false end
  pfs_menu.setOpen(true) pfs_core.set('menu', 'tab', 'wheel') draw()
  check(said('No steering wheel found'), 'a gamepad is no wheel')
  core_input_bindings.bindings[2] = wheel()
  draw() check(said('Test wheel') and pfs_wheel.get('ffb.forceCoef') == 200 and pfs_wheel.get('ffb.softlockForce') == 0.5 and pfs_wheel.get('ffb.smoothing2') == nil and pfs_wheel.get('isForceInverted') == false, 'the wheel and its settings are found')
  im_mouse = true slides['whlffb.forceCoef'] = 312 draw()
  run(1) check(REQ == 0 and sent_('w.try({ forceCoef = 310.0000, lowspeedCoef = false })'), 'the car feels a slider while it moves')
  im_mouse = false run(1)
  steer = core_input_bindings.bindings[2].contents.bindings[2]
  check(REQ == 1 and steer.ffb.forceCoef == 310 and steer.ffb.smoothing == 150 and steer.angle == 900 and #last.bindings == 2, 'the game saves it once it is let go, with everything else as it was')
  check(files[pfs_wheel.FILE].abc.ffb.forceCoef == 200, 'what it was before is kept')
  checks_['Weaker while parked'] = true draw() run(1) check(core_input_bindings.bindings[2].contents.bindings[2].ffb.lowspeedCoef == true, 'a tick box')
  clicks['Back to how the wheel was before'] = true draw() run(1)
  steer = core_input_bindings.bindings[2].contents.bindings[2] check(steer.ffb.forceCoef == 200 and steer.ffb.lowspeedCoef == false and steer.control == 'xaxis', 'and comes back')
  -- While driving the car already has it, and saving waits
  local function drive(speed) pfs_wheel.told(7, { on = true, failed = false, force = 0.1, full = 0, speed = speed }) end
  drive(20) REQ = 0 slides['whlffb.forceCoef'] = 400 draw() run(3) draw() check(REQ == 0 and said('as soon as the car stands') and pfs_wheel.get('ffb.forceCoef') == 400, 'no pause in the force while driving')
  pfs_menu.setOpen(false) run(2) check(REQ == 0, 'also with the menu closed') drive(0.2) run(1) check(REQ == 1 and core_input_bindings.bindings[2].contents.bindings[2].ffb.forceCoef == 400, 'saved when the car stands') pfs_menu.setOpen(true)
  drive(20) slides['whlffb.forceCoef'] = 300 draw() run(1) pfs_wheel.told(8, { on = true, force = 0, speed = 20 }) run(0.2) check(REQ == 2, 'and when the car is another one')
  pfs_wheel.told(7, { on = true, force = 0, speed = 20 }) slides['whlffb.forceCoef'] = 200 draw() pfs_main.onExit() check(REQ == 3, 'or the game ends') run(0.2)
  slides.whlleast = 6 draw() run(1) steer = core_input_bindings.bindings[2].contents.bindings[2]
  check(steer.ffb.responseCorrected == true and near(steer.ffb.responseCurve[2][1], 0.06) and near(pfs_wheel.least(), 0.06) and not pfs_wheel.lost, 'the smallest force is a response curve')
  slides.whlleast = 0 draw() run(1) steer = core_input_bindings.bindings[2].contents.bindings[2] check(steer.ffb.responseCorrected == false and #steer.ffb.responseCurve == 2 and pfs_wheel.least() == 0, 'and goes')
  steer.ffb.responseCorrected, steer.ffb.responseCurve = true, { { 0, 0 }, { 0.2, 0.1 }, { 0.6, 0.5 }, { 1, 1 } } draw() check(pfs_wheel.least() == nil and said('measured for this wheel'), 'a measured curve is left alone') steer.ffb.responseCorrected = false
  clicks.More = true draw() clicks['Full (slow)'] = true draw() run(1) clicks['>'] = true draw() run(1) steer = core_input_bindings.bindings[2].contents.bindings[2]
  check(steer.ffb.updateType == 1 and steer.ffb.frequency == 30, 'update type and rate') clicks.Main = true draw()
  pfs_wheel.info = nil keeps = false slides['whlffb.smoothing'] = 60 draw() run(5) draw() check(pfs_wheel.lost and said('didn\'t keep') and pfs_wheel.get('ffb.smoothing') == 150, 'a change the game refuses is said') keeps = true
  clicks.Steering = true draw() clicks.Faster = true draw() run(1) check(core_input_bindings.bindings[2].contents.bindings[2].lockType == 2, '1:1 steering') slides.whlangle = 540 draw() run(1) check(core_input_bindings.bindings[2].contents.bindings[2].angle == 540 and not pfs_wheel.lost, 'the rotation')
  told = {} clicks.Feel = true draw() slides.whltyres = 121 draw() check(near(pfs_core.get('wheel', 'tyres'), 1.2) and sent_('tyres = 1.2000'), 'fine tuning reaches the cars at once')
  slides.whlcar = 80 draw() check(pfs_core.get('wheel', 'cars') == '|etk800=0.80|' and pfs_wheel.trim('etk800') == 0.8 and pfs_wheel.trim('etk') == 1, 'a strength for one car')
  pfs_wheel.setTrim('my-car.2', 1.5) check(pfs_wheel.trim('my-car.2') == 1.5 and pfs_wheel.trim('etk800') == 0.8, 'and another') pfs_wheel.setTrim('my-car.2', 1)
  clicks.Vibrations = true draw() slides.whlroad = 50 draw() check(near(pfs_core.get('wheel', 'road'), 0.5), 'vibrations')
  for _ = 1, 100 do pfs_wheel.told(7, { on = true, failed = false, force = 0.9, peak = 1, full = 0.5 }) end
  clicks.Main = true draw() check(said('Turn Strength down') and #pfs_wheel.graph <= 120, 'the limit is explained')
  pfs_wheel.told(7, { on = false, force = 0 }) draw() check(said('no force feedback right now'), 'a car without it is named')
  clicks.Feel = true draw() clicks['Fine tuning back to standard'] = true draw() check(pfs_core.get('wheel', 'tyres') == 1 and pfs_core.get('wheel', 'cars') == '', 'back to standard')
  clicks.Main = true draw() told = {} pfs_menu.setOpen(false) run(1) check(#told == 0 and pfs_wheel.info == nil, 'nothing is asked while the menu is closed')
  be, core_input_bindings = oldBe, nil
end

-- keys and menu
pfs_menu.setOpen(false) run(1)
im_f3 = true pfs_main.onUpdate(0.05, 0.05, 0.05) pfs_main.toggleMenu('key') im_f3 = false
check(pfs_menu.isOpen(), 'one press seen twice opens it once')
run(1) im_shift, im_f3 = true, true draw() check(pfs_menu.isOpen(), 'Shift+F3 is left to ReShade') im_shift, im_f3 = false, false
pfs_main.toggleWarp() check(pfs_core.get('warp', 'enabled') == false and messages[#messages] == 'Frame Warp off', 'F4')
pfs_main.toggleWarp()
for _, t in ipairs(pfs_menu.TABS) do pfs_core.set('menu', 'tab', t[1]) draw() check(#seenText > 0 or t[1] == 'lod', 'tab ' .. t[1]) end
for _, st in ipairs({ 'suite', 'framewarp' }) do files['/settings/perfsuite/' .. st .. '_status.json'] = nil end
beamngNativeController = nil run(5)
for _, t in ipairs(pfs_menu.TABS) do pfs_core.set('menu', 'tab', t[1]) draw() end
check(pfs_status.suite == nil and said('add-on isn\'t running'), 'missing parts are named')
local report = pfs_diagnostics.run()
check(files['/settings/perfsuite/diagnostics.json'] and report.suite and im_clip, 'diagnostics are saved and copied')
pfs_main.onExit() check(near(vars['$pref::TS::detailAdjust'], 2), 'leaving puts LOD back')
check(bal.color == 0 and bal.var == 0 and bal.width == 0 and bal.window == 0, 'ImGui pushes and pops match')
check(#errors == 0, 'no errors logged: ' .. tostring(errors[1]))

-- The main menu unloads every extension whose name isn't on the game's "manual" list.
local loaded, manual = {}, {}
local env = setmetatable({ load = function(p) loaded[p:gsub('/', '_')] = true end, setExtensionUnloadMode = function(n, mode) manual[n] = mode end }, { __index = _G })
setfenv(assert(loadfile(MOD .. '/scripts/pfs/modScript.lua')), env)()
local count = 0
for n in pairs(loaded) do count = count + 1 check(manual[n] == 'manual' and extensions[n], n .. ' stays loaded in the main menu') end
check(count == 15, 'all fifteen parts are loaded')
-- What costs frames: one thing at a time is switched off, and everything is as before afterwards.
do
  local sp, KEEP = pfs_speed, '/settings/perfsuite/speedtest.json'
  local q, warp, multi, views = game.GraphicUpscalingQuality, pfs_core.get('warp', 'enabled'), pfs_status.multiplayer, pfs_split.views
  pfs_split.views = 0
  game.GraphicUpscalingQuality = 0.67 pfs_core.applyLodPreset('Quality') pfs_core.set('lod', 'mesh', 1.9) pfs_core.set('lod', 'preset', 'Custom')
  local nr = game.BeamNGNativeNR
  sp.start() check(sp.running(), 'speed test: runs')
  local least, lod, clock = 1, nil, 0
  while sp.running() and clock < 120 do
    local slow = game.GraphicUpscalingQuality > 0.6 and 0.02 or 0.01   -- a pretend game in which only the resolution costs anything
    sp.tick(slow) clock = clock + slow
    least = math.min(least, game.GraphicUpscalingQuality)
    if pfs_core.get('lod', 'preset') == 'Performance' then lod = true end
  end
  local r = sp.results
  check(r and near(r.fps, 50) and least == 0.5 and lod, 'speed test: measures and tries the steps')
  check(r.list[1].step[1] == 'res' and near(r.list[1].fps, 100) and near(r.list[1].gain, 10) and near(r.list[2].gain, 0), 'speed test: finds what costs the most')
  check(game.GraphicUpscalingQuality == 0.67 and pfs_core.get('lod', 'preset') == 'Custom' and near(pfs_core.get('lod', 'mesh'), 1.9) and pfs_core.get('warp', 'enabled') == warp
    and game.BeamNGNativeNR == nr and next(files[KEEP]) == nil, 'speed test: everything is put back')
  pfs_core.set('menu', 'tab', 'overlay') pfs_status.suite = pfs_status.suite or {} local card, use = pfs_status.suite.card, pfs_status.suite.gpuUsage
  pfs_status.suite.gpuUsage, pfs_status.suite.card = 99, { mhz = 900, maxMhz = 2100, temp = 88, watts = 120, limitWatts = 250, pcieGen = 3, pcieWidth = 4, heldBy = 'heat' }
  seenText = {} pfs_menu.render(0.01) check(#pfs_diagnostics.card() == 2, 'a hot card and a loose one are named')
  pfs_status.suite.card.heldBy = 'power' check(#pfs_diagnostics.card() == 2, 'and a card far below its clock')
  pfs_status.suite.gpuUsage = 30 check(#pfs_diagnostics.card() == 0, 'not while it has nothing to do')
  pfs_status.suite.card, pfs_status.suite.gpuUsage = card, use
  sp.use(r.list[1].step) check(game.GraphicUpscalingQuality == 0.5, 'speed test: a finding can be taken over')
  game.GraphicUpscalingQuality = 0.67 sp.start() for _ = 1, 2000 do sp.tick(0.01) if game.GraphicUpscalingQuality == 0.5 then break end end
  check(files[KEEP].way == 'res' and files[KEEP].value == 0.67, 'speed test: what to put back is on disk')
  local left = { way = 'res', value = 0.67 }
  sp.onExit() check(game.GraphicUpscalingQuality == 0.67 and not sp.running(), 'speed test: leaving puts it back')
  game.GraphicUpscalingQuality = 0.5 files[KEEP] = left sp.onExtensionLoaded()
  check(game.GraphicUpscalingQuality == 0.67 and next(files[KEEP]) == nil, 'speed test: so does the next start after a crash')
  game.GraphicUpscalingQuality, pfs_split.views = q, views pfs_core.applyLodPreset('Game')
end

-- The control tool.
do
  local REQ, RES = '/settings/perfsuite/control_request.json', '/settings/perfsuite/control_result.json'
  local n, queued, level, moved = 0, {}, nil, nil
  local function ask(c, args, wait, at)
    n = n + 1
    files[RES] = nil
    files[REQ] = { seq = 'q' .. n, at = at or os.time(), cmd = c, args = args or {} }
    run(wait or 0.2)
    return files[RES] or {}
  end
  local old = { be, freeroam_freeroam, core_environment, spawn, vec3, quatFromDir, getMissionFilename }
  local function V(x, y, z) return { x = x, y = y, z = z, length = function() return math.sqrt(x * x + y * y + z * z) end } end
  vec3, quatFromDir = V, function() return { x = 0, y = 0, z = 0, w = 1 } end
  local car = { getID = function() return 7 end, getJBeamFilename = function() return 'etk800' end, getPosition = function() return V(1, 2, 3) end, getDirectionVector = function() return V(0, 1, 0) end,
    getVelocity = function() return V(10, 0, 0) end, queueLuaCommand = function(_, s) queued[#queued + 1] = s end }
  be = { getPlayerVehicle = function() return car end, getObjectByID = function(_, i) return i == 7 and car or nil end, getPlayerVehicleID = function() return 7 end, getObjectOOBBCenterXYZ = function() return 1, 2, 3 end, resetVehicle = function() end }
  getMissionFilename = function() return '/levels/gridmap_v2/main.level.json' end
  freeroam_freeroam = { startFreeroam = function(p) level = p end }
  local tod = { time = 0.3, play = true }
  core_environment = { getTimeOfDay = function() return tod end, setTimeOfDay = function(t) tod = t end }
  spawn = { safeTeleport = function(_, p) moved = p end }
  local r = ask('status', nil, 0.6)   -- it looks twice a second until the tool is used
  check(r.ok and r.seq == 'q1' and r.result.map == 'gridmap_v2' and r.result.car.kmh == 36, 'control: status ' .. tostring(r.error))
  check(ask('status', {}, 0.2, os.time() - 100).seq == nil, 'control: an old request is left alone')
  files['/levels/italy/main.level.json'] = {}
  check(ask('map', { 'italy' }).ok and level == '/levels/italy/main.level.json', 'control: a map')
  level = nil
  check(ask('map', { '../x' }).ok == false and ask('map', { "a'b" }).ok == false and level == nil, 'control: no paths in names')
  check(ask('teleport', { '5', '6', '7' }).ok and moved.x == 5, 'control: teleport')
  check(ask('teleport', { '5', 'nan', '7' }).ok == false and ask('teleport', { '5' }).ok == false, 'control: bad numbers are refused')
  check(ask('time', { '0' }).ok and tod.time == 0.5 and tod.play == false, 'control: midnight')
  r = ask('drive', { '1', '0', '-0.5', '1' }, 0.5)
  check(r.seq == nil and queued[1]:find("'throttle',1,2", 1, true) and queued[1]:find("'steering',-0.5,2", 1, true) and loadstring(queued[1]), 'control: driving')
  run(1)
  check(files[RES] and files[RES].ok and queued[#queued]:find("'throttle',0,2", 1, true), 'control: lets go afterwards')
  ask('drive', { '1', '0', '0', '20' }) queued = {}
  ask('status')
  check(#queued == 1 and queued[1]:find("'throttle',0,2", 1, true), 'control: the next command stops the car first')
  r = ask('fps', { '2' }, 2.5)
  check(r.ok and near(r.result.renderedFps, 20) and near(r.result.onePercentLow, 20), 'control: fps')
  check(ask('set', { 'warp.enabled', 'off' }).result == false and pfs_core.get('warp', 'enabled') == false, 'control: a setting')
  ask('set', { 'warp.enabled', 'on' })
  check(ask('set', { 'warp.nothing', '1' }).ok == false and ask('set', { 'warp.reduction', 'x' }).ok == false, 'control: wrong settings are refused')
  check(ask('dlss', { '6' }).ok == false, 'control: only 5 or 4.5')
  r = ask('os.execute', { 'x' })
  check(r.ok == false and r.error:find('unknown command'), 'control: nothing outside the list')
  local keep = pfs_status.session
  local oldMp = pfs_core.session
  pfs_core.session = function() return true end run(1)
  check(ask('reset').ok == false, 'control: not in multiplayer')
  pfs_core.session = oldMp run(1)
  files[REQ], files[RES] = nil, nil
  be, freeroam_freeroam, core_environment, spawn, vec3, quatFromDir, getMissionFilename = unpack(old, 1, 7)
end
-- tires
do
  local TIRES, old = '/settings/perfsuite/tires.json', { be, core_vehicle_manager, package.loaded['jbeam/loader'], pfs_core.session }
  local queued, cleared, reloads, vdata, online = {}, 0, 0, nil, false
  package.loaded['jbeam/loader'] = { onFileChanged = function() cleared = cleared + 1 end }
  local car = { getID = function() return 5 end, getJBeamFilename = function() return 'etk800' end, queueLuaCommand = function(_, s) assert(loadstring(s), s) queued[#queued + 1] = s end }
  be = { getPlayerVehicle = function() return car end, queueAllObjectLua = function(_, s) assert(loadstring(s), s) queued[#queued + 1] = s end }
  local function row(name) return { name = name, hasTire = true, radius = 0.32, hubRadius = 0.21, tireWidth = 0.205, numRays = 16, nodeWeight = 0.15, pressurePSI = 30, frictionCoef = 1, slidingFrictionCoef = 1, treadCoef = 0.7, softnessCoef = 0.6,
    noLoadCoef = 1.35, fullLoadCoef = 0.5, loadSensitivitySlope = 0.00017, stribeckExponent = 1.5, stribeckVelMult = 1, wheelSideBeamSpring = 12000, wheelSideBeamDamp = 20, wheelSideBeamSpringExpansion = 261000, wheelSideBeamDampExpansion = 45,
    wheelReinfBeamSpring = 21000, wheelReinfBeamDamp = 90, wheelTreadBeamSpring = 100000, wheelTreadBeamDamp = 60, wheelPeripheryBeamSpring = 50000, wheelPeripheryBeamDamp = 40 } end
  -- What the game does with a car: the hook, the wheels, the other hook
  local function make(model)
    local d = { pressureWheels = { row('FR'), row('FL'), row('RR'), row('RL'), { name = 'X', hasTire = false } },
      flexbodies = { { mesh = 'tire_01a_16x8', ['[group]:'] = { 'tire_FR' } }, { mesh = 'steelwheel_01', ['[group]:'] = { 'wheel_FR', 'tire_FR' } }, { mesh = 'tire_01a_16x8', ['[group]:'] = 'tire_RL', scale = { x = 2, y = 1, z = 1 } } } }
    pfs_tires.onJbeamLoadingPhase1(0.1, 5, d, nil, { model = model }, {})
    check(d.pfsTires == nil, 'nothing extra while the game reads the car')
    pfs_tires.onJbeamLoadingPhase2(0.2, 5, d, nil, { model = model }, {})
    return d
  end
  core_vehicle_manager = { getVehicleData = function() return vdata and { vdata = vdata } end, reloadVehicle = function() reloads = reloads + 1 vdata = make('etk800') end }
  local function same(a, b) for k, x in pairs(a) do if x ~= b[k] then return false end end return true end
  pfs_menu.setOpen(true) pfs_core.set('menu', 'tab', 'tires') draw() check(said('loaded before the editor'), 'a car from before the editor')
  vdata = make('etk800') check(same(vdata.pressureWheels[1], row('FR')) and vdata.pfsTires.on == false and vdata.flexbodies[1].scale == nil, 'a car nobody changed stays as it is')
  for _, p in ipairs({ 'Rubber', 'Sidewall', 'Tread', 'Air, size', 'Now', 'Ready-made' }) do clicks[p] = true draw() draw() end
  check(said('dry same') and not said('Part of this comes') and files[TIRES] == nil, 'the pages open and change nothing')
  clicks.Rubber = true draw() cleared, queued = 0, {} slides.tirhardness = 50.3 draw() draw()
  check(near(pfs_tires.look(vdata.pfsTires, 'etk800', 'rear').spec.hardness, 50) and cleared > 0 and said('dry +') and said('Part of this comes'), 'hardness, for both axles')
  run(1) check(files[TIRES].models.etk800.front.hardness == 50 and #queued > 0, 'saved, and sent to the car')
  local sentTo = false for _, s in ipairs(queued) do sentTo = sentTo or s:find('w.set(true, {', 1, true) ~= nil and s:find('["RL"]', 1, true) ~= nil end check(sentTo, 'every wheel is told')
  clicks['Fit the tires'] = true draw() draw()
  check(reloads == 1 and vdata.pressureWheels[1].noLoadCoef > 1.4 and vdata.pfsTires.on and not said('Part of this comes'), 'fitted')
  check(same(make('pickup').pressureWheels[1], row('FR')), 'other cars keep theirs')
  checks_['Same front and rear'] = false draw() clicks.Rear = true draw() clicks['Air, size'] = true draw() slides.tirwidth = 110 draw() slides.tirpsi = 25.2 draw()
  local f, b = pfs_tires.look(vdata.pfsTires, 'etk800', 'front').spec, pfs_tires.look(vdata.pfsTires, 'etk800', 'rear').spec
  check(near(b.width, 1.1) and near(b.psi, 25) and f.width == 1 and f.psi == 30, 'front and rear on their own')
  pfs_tires.fit() check(near(vdata.pressureWheels[3].tireWidth, 0.2255) and vdata.pressureWheels[1].tireWidth == 0.205 and near(vdata.flexbodies[3].scale.x, 2.2) and vdata.flexbodies[1].scale == nil and vdata.flexbodies[2].scale == nil, 'a wider tire looks wider')
  clicks.Sidewall = true draw() slides.tirside = 9.6 draw() clicks['Bias-ply'] = true draw() b = pfs_tires.look(vdata.pfsTires, 'etk800', 'rear').spec check(b.side == 9.5 and b.build == 'bias', 'the sidewall')
  clicks.Tread = true draw() slides.tirdepth = 3 draw() clicks['>'] = true draw() b = pfs_tires.look(vdata.pfsTires, 'etk800', 'rear').spec check(b.pattern == 'rain' and b.depth == 8, 'another pattern comes with its own depth')
  clicks['Ready-made'] = true draw() clicks['Save this tire'] = true draw() check(#pfs_tires.saved() == 1 and said('Saved as 1. All-season, Rain'), 'a tire is saved')
  clicks['Racing slick'] = true draw() b = pfs_tires.look(vdata.pfsTires, 'etk800', 'rear').spec check(b.compound == 'slick' and near(b.psi, 25.5) and b.width == 1, 'a ready-made one')
  draw() clicks['Use it'] = true draw() check(pfs_tires.look(vdata.pfsTires, 'etk800', 'rear').spec.pattern == 'rain', 'and the saved one again')
  clicks['Delete it'] = true draw() check(#pfs_tires.saved() == 0, 'deleted')
  checks_['Same front and rear'] = true draw() check(pfs_tires.look(vdata.pfsTires, 'etk800', 'front').spec.pattern == 'rain', 'the axle on screen counts for both')
  clicks.Now = true draw() check(said('Waiting for the car'), 'live values')
  pfs_tires.told(5, { on = true, failed = false, wheels = { FL = { skin = 80, core = 60, psi = 33, left = 0.9, depth = 7, grip = 1, warmth = 0.99, hydro = 0.5, whole = true }, FR = { whole = false } } }) draw()
  check(said('FL   80 C outside, 60 C inside   33.0 psi   7.0 mm   grip 99') and said('floating') and said('FR   flat'), 'arrive')
  queued = {} checks_.Heat = false slides.tirwear = 10.2 draw() local opt = false for _, s in ipairs(queued) do opt = opt or s:find('heat = false', 1, true) ~= nil and s:find('wear = 10', 1, true) ~= nil end check(opt and pfs_core.get('tires', 'wear') == 10, 'the options reach the cars')
  checks_['Own tires on: etk800'] = false draw() check(same(make('etk800').pressureWheels[1], row('FR')) and pfs_tires.tuned('etk800'), 'off gives the car its own back and keeps the rest')
  checks_['Own tires on: etk800'] = true draw() check(not same(make('etk800').pressureWheels[1], row('FR')), 'and on again')
  pfs_core.session = function() return true end draw() check(same(make('etk800').pressureWheels[1], row('FR')) and said('Off on multiplayer servers'), 'nothing on a server') pfs_core.session = old[4]
  checks_['Tire editor'] = false draw() check(same(make('etk800').pressureWheels[1], row('FR')), 'the whole editor off') pfs_core.set('tires', 'enabled', true)
  clicks.Rubber = true draw() clicks["Back to the car's own tires"] = true draw() draw() check(not pfs_tires.tuned('etk800') and said('dry same'), 'back to the car\'s own')
  -- a broken file, and a car with odd rows
  files[TIRES] = { models = { etk800 = { on = true, front = { compound = 5, hardness = 'x', psi = 20 }, rear = 7 }, y = 3 }, saved = { 1, { name = 'a', own = { junk = 1, psi = 9 } } } }
  pfs_tires.onExtensionLoaded() check(near(make('etk800').pressureWheels[1].pressurePSI, 20) and pfs_tires.saved()[1].own.junk == nil, 'a broken file')
  local d = { pressureWheels = { 5, { name = 'FL' }, row('FL') }, flexbodies = { 3, { mesh = 1 } } } pfs_tires.onJbeamLoadingPhase1(0, 5, d, nil, { model = 'etk800' }) check(near(d.pressureWheels[3].pressurePSI, 20), 'odd rows')
  pfs_tires.onJbeamLoadingPhase1(0, 5, {}, nil, nil) pfs_tires.onJbeamLoadingPhase2(0, 5, {})
  pfs_tires.back('etk800') pfs_core.set('tires', 'heat', true) pfs_core.set('tires', 'wear', 1) pfs_menu.setOpen(false) run(1)
  check(#errors == 0, 'tires: no errors: ' .. tostring(errors[1]))
  be, core_vehicle_manager, package.loaded['jbeam/loader'] = old[1], old[2], old[3]
end
-- Every setting the add-ons take has a control in the F3 menu.
do
  local function text(p) local f = assert(io.open(p)) local s = f:read('*a') f:close() return s end
  local root = arg[0]:match('^(.*)[/\\]tests') or '.'
  local menu, n = text(MOD .. '/lua/ge/extensions/pfs/menu.lua'), 0
  local function has(key) n = n + 1 check(menu:find("'" .. key .. "'", 1, true), key .. ' is in the F3 menu') end
  for k in text(root .. '/beamrt/src/core/preset.hpp'):gmatch('f%("(%w+)", &Preset') do has(k) end
  for k in text(root .. '/beamrt/src/addon/frame.cpp'):gmatch('set%["(%w+)"%]') do has(k) end
  for k in text(root .. '/native/framewarp/src/settings.cpp'):gmatch('{"(%w+)", [%d.]+, [%d.]+}') do has(k) end
  check(n > 60, 'the lists were found: ' .. n)
end
-- the key files
local function read(p) local f = assert(io.open(MOD .. p)) local s = f:read('*a') f:close() return json.decode(s) end
local actions, map = read('/lua/ge/extensions/core/input/actions/pfs.json'), read('/settings/inputmaps/keyboard_pfs.json')
local taken = { f1 = 1, f2 = 1, f5 = 1, f6 = 1, f7 = 1, f8 = 1, f11 = 1 }
for _, b in ipairs(map.bindings) do
  check(actions[b.action] and actions[b.action].actionMap == 'Global', b.action .. ' is a Global action')
  check(not taken[b.control], b.control .. ' is free')
end
print(passed .. ' passed, ' .. failed .. ' failed')
os.exit(failed == 0 and 0 or 1)
