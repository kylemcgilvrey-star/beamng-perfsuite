-- BeamNG Performance Suite: upscaling and frame generation in the game's split screen.
-- The game draws one offscreen view per player there and leaves the main view out. It copies the upscaler to those views only
-- when it builds them, so a later change never reached them: that is kept in step here, on any renderer. Frame generation needs
-- each view's place and camera: they go to the add-on (native/framewarp/src/split.cpp) once per frame.
local M = {}
local function C() return extensions.pfs_core end

M.views = 0        -- views on screen now, 0 without split screen
M.upscaled = 0     -- of them with an upscaler on, nil when the game doesn't say
M.error, M.fixed = nil, 0
local MAX = 8
local udp, port, frame, tellOff, checkIn, nearClip, clipIn, fails = nil, nil, 0, 0, 0, 0.1, 0, 0

-- rawget: indexing `extensions` or a missing global could load or report something.
local function game() return rawget(_G, 'render_splitScreen') end

-- Two or more players on this PC. nil when the game doesn't say.
local function several()
  local ok, on = pcall(function() return settings.getValue('multiseat') end)
  if ok and type(on) == 'boolean' then return on end
end
-- Without the functions this was written for, another version of the game: its views by their names, looked for once a second.
local named = {}
local function readable(s) return s and type(s.getViews) == 'function' and type(s.isEnabled) == 'function' end
local function search()
  named = {}
  if readable(game()) or not several() or not RenderViewManagerInstance then return end
  for i = 0, MAX - 1 do
    local ok, rv = pcall(function() return RenderViewManagerInstance:getView('splitscreen' .. i) end)
    if not ok or not rv then break end
    named[#named + 1] = { name = 'splitscreen' .. i, rv = rv, player = i }
  end
end

-- A view's place in the window: from the game's script, else from the view itself.
local function place(v)
  if v.markerRect then return v.markerRect end
  local ok, r = pcall(function() local c = v.rv.compositeRect return { c.point.x, c.point.y, c.extent.x, c.extent.y } end)
  return ok and tonumber(r[1]) and tonumber(r[2]) and tonumber(r[3]) and tonumber(r[4]) and r or { 0, 0, 0, 0 }
end

-- Several players, each with a view of their own, as far as the game says. More than the views found: something is different.
function M.expected()
  local s = game()
  if s and type(s.isSharedView) == 'function' then
    local ok, shared = pcall(s.isSharedView)
    if ok and shared then return false end
  end
  if s and type(s.isEnabled) == 'function' then
    local ok, on = pcall(s.isEnabled)
    if ok then return on == true and not (s.getSoloView and s.getSoloView()) end
  end
  return s ~= nil and several() == true
end

function M.list()
  local s = game()
  if not readable(s) then return named end
  local ok, views = pcall(function() return s.isEnabled() and s.getViews() or {} end)
  return ok and type(views) == 'table' and views or {}
end
function M.active() return #M.list() > 0 end

-- ---------------------------------------------------------------- what can't work here

-- Ray tracing and Frame Warp follow one camera, so they are off while every player has a view of their own. No setting is
-- touched for that: they come back by themselves, also when the game is closed in the middle of it.
M.resting = false
local backIn = 0
local function split()
  if M.active() then return true end
  local s = game()   -- this version of the game hides its views, but says that they are there
  return s ~= nil and type(s.isEnabled) == 'function' and M.expected()
end
local function names()
  local s, out = extensions.pfs_status, {}
  if s.multiplayer then return out end
  if s.rt and extensions.pfs_remote.get('rt', 'enabled') ~= false then out[#out + 1] = 'ray tracing' end
  if s.warp and C().get('warp', 'enabled') then out[#out + 1] = 'Frame Warp' end
  return out
end
local function tell(text) guihooks.trigger('toastrMsg', { type = 'info', title = 'Performance Suite', msg = text }) end
local function rest(dt)
  local now = split()
  if now then backIn = 1 else backIn = backIn - dt end   -- the views are gone for a moment when their layout changes
  now = now or (M.resting and backIn > 0)
  if now == M.resting then return end
  M.resting = now
  extensions.pfs_status.requestWrite()
  local list = names()
  if #list == 0 then return end
  local text = table.concat(list, ' and ')
  if now then tell(string.format('Split screen: %s %s off meanwhile. Upscaling and frame generation go on.', text, #list > 1 and 'are' or 'is'))
  else tell(string.format('%s %s on again.', text:sub(1, 1):upper() .. text:sub(2), #list > 1 and 'are' or 'is')) end
end

-- ---------------------------------------------------------------- upscaling

local FIELDS = { 'upscaleMode', 'upscaleRenderScale', 'upscaleSharpness' }
local function same(a, b) return a == b or (type(a) == 'userdata' and tostring(a) == tostring(b)) end
function M.follow()
  local views = M.list()
  M.views, M.upscaled = #views, 0
  if #views == 0 or not RenderViewManagerInstance then return end
  local main = RenderViewManagerInstance:getView('main')
  if not main then return end
  for _, v in ipairs(views) do
    for _, k in ipairs(FIELDS) do
      local want = main[k]
      if want ~= nil and not same(v.rv[k], want) then
        v.rv[k] = want
        M.fixed = M.fixed + 1
        if M.fixed <= 30 then C().log('I', string.format('Split screen: %s of %s is now %s', k, tostring(v.name), tostring(want))) end
      end
    end
    local mode = v.rv.upscaleMode
    if mode == nil then M.upscaled = nil break end
    local text = tostring(mode):lower()
    if text ~= '0' and text ~= '' and text ~= 'none' and text ~= 'off' then M.upscaled = M.upscaled + 1 end
  end
end

-- ---------------------------------------------------------------- cameras

local function turn(q, x, y, z, s)   -- s: 1 or -1 for the opposite turn; libraries disagree about the direction
  local ax, ay, az, w = q[1] * s, q[2] * s, q[3] * s, q[4]
  local tx, ty, tz = 2 * (ay * z - az * y), 2 * (az * x - ax * z), 2 * (ax * y - ay * x)
  return { x + w * tx + ay * tz - az * ty, y + w * ty + az * tx - ax * tz, z + w * tz + ax * ty - ay * tx }
end
local function dot(a, b) return a[1] * b[1] + a[2] * b[2] + a[3] * b[3] end
local function unit(a) local l = math.sqrt(dot(a, a)) return l > 1e-6 and { a[1] / l, a[2] / l, a[3] / l } or nil end
local function cross(a, b) return { a[2] * b[3] - a[3] * b[2], a[3] * b[1] - a[1] * b[3], a[1] * b[2] - a[2] * b[1] } end

-- Right, up and forward of a camera from its forward vector and its rotation; without a rotation that agrees, the horizon is level.
function M.axes(f, q)
  f = unit(f)
  if not f then return nil end
  local up
  if q and q[4] then
    for s = 1, -1, -2 do
      local g = turn(q, 0, 1, 0, s)
      if dot(g, f) > 0.999 then up = turn(q, 0, 0, 1, s) break end
    end
  end
  up = up or (math.abs(f[3]) > 0.999 and { 0, 1, 0 } or { 0, 0, 1 })
  local r = unit(cross(f, up))
  if not r then return nil end
  return r, cross(r, f), f
end

function M.camera(ctx)
  local cam = core_camera
  local x, y, z = cam.getPositionXYZ(ctx)
  local fx, fy, fz = cam.getForwardXYZ(ctx)
  local q = cam.getQuatXYZW and { cam.getQuatXYZW(ctx) } or nil
  local fov = cam.getFovRad(ctx)
  if not (x and y and z and fx and fy and fz and fov) then return nil end
  local r, u, f = M.axes({ fx, fy, fz }, q)
  if not r then return nil end
  return { x, y, z }, r, u, f, fov
end

local function window()
  local canvas = scenetree.findObject('Canvas')
  if canvas and canvas.getWindowClientSizeXY then
    local w, h = canvas:getWindowClientSizeXY()
    if w and h and w >= 2 and h >= 2 then return w, h end
  end
  local vm = GFXDevice.getVideoMode()
  return vm.width, vm.height
end

-- Generated pictures between two real ones.
function M.pictures()
  local fg = tonumber(C().zip('fg')) or 0
  return fg >= 2 and math.min(math.floor(fg) - 1, 5) or 0
end

function M.packet(n, views, w, h, pictures, hold)
  local t = { string.format('PFV1 %d 1 %d %d %d %d %.6g', n, pictures, hold and 1 or 0, w, h, nearClip), tostring(math.min(#views, MAX)) }
  local s = game()
  local solo = s and s.getSoloView and s.getSoloView() or nil
  for i = 1, math.min(#views, MAX) do
    local v = views[i]
    local r = place(v)
    if solo then r = v.player == solo.player and { 0, 0, w, h } or { 0, 0, 0, 0 } end   -- one player in the whole window, the others hidden
    local p, right, up, f, fov = M.camera(v.name)
    if not p then return nil end
    t[#t + 1] = string.format('%d %d %d %d %.9g %.9g %.9g %.7g %.7g %.7g %.7g %.7g %.7g %.7g %.7g %.7g %.6g', r[1], r[2], r[3], r[4], p[1], p[2], p[3],
      right[1], right[2], right[3], up[1], up[2], up[3], f[1], f[2], f[3], fov)
  end
  return table.concat(t, ' ')
end

local function readClip()
  for _, name in ipairs(scenetree.findClassObjects('LevelInfo') or {}) do
    local o = scenetree.findObject(name)
    local n = o and tonumber(o:getField('nearClip', 0))
    if n and n > 0.001 and n < 5 then nearClip = n end
  end
end

local function send()
  local st = extensions.pfs_status
  local p = st.warp and tonumber(st.warp.port)
  if not p or p <= 0 or st.multiplayer or not core_camera then return end
  local views = M.list()
  if #views == 0 and tellOff <= 0 then return end
  if p ~= port or not udp then
    if udp then pcall(function() udp:close() end) end
    udp, port = nil, p
    local s = assert(require('socket').udp())
    s:settimeout(0)
    assert(s:setpeername('127.0.0.1', p))
    udp = s
  end
  frame = frame + 1
  if #views == 0 then   -- said a few times, a packet can get lost
    tellOff = tellOff - 1
    fails = 0
    udp:send(string.format('PFV1 %d 0 0 0 1 1 0.1 0', frame))
    return
  end
  tellOff = 5
  local w, h = window()
  -- With more players than the add-on takes, frame generation stays off; upscaling doesn't depend on it.
  local text = M.packet(frame, views, w, h, #views <= MAX and M.pictures() or 0, extensions.pfs_camera.hold())
  if text then udp:send(text) end
end

function M.onPreRender()
  if fails >= 20 then return end
  local ok, err = pcall(send)
  if ok then return end
  fails = fails + 1
  M.error = tostring(err)
  if fails == 1 then C().log('E', 'Split screen: ' .. M.error) end
end

-- What happened is written down too, so it can be read after the game: the hub shows it and copies it.
local REPORT = '/settings/perfsuite/split_report.json'
local since, written, writes = 0, nil, 0
local function keep(dt)
  if (M.views == 0 and not M.expected()) or M.pictures() == 0 or extensions.pfs_status.multiplayer then since = 0 return end
  since = since + dt
  if since < 20 then return end
  local text, good = M.report()
  if text == written or writes >= 10 then return end
  written, writes = text, writes + 1
  C().writeJson(REPORT, { works = good == true, summary = text, text = M.details(), at = os.time() })
  C().log('I', 'Split screen report: ' .. M.details())
end

local searchIn = 0
function M.tick(dt)
  searchIn = searchIn - dt
  if searchIn <= 0 then searchIn = 1; search() end
  rest(dt)
  keep(dt)
  checkIn, clipIn = checkIn - dt, clipIn - dt
  if checkIn <= 0 then checkIn = 0.25; M.follow() end
  if M.views > 0 and clipIn <= 0 then clipIn = 5; readClip() end
end
function M.onSettingsChanged() checkIn = 0 end
function M.onSplitScreenLayoutChanged() checkIn = 0 end

-- For the menu: what frame generation does in split screen. { text, good } or nil without split screen.
function M.report()
  if M.views == 0 then
    if not M.expected() then return nil end
    return 'Split screen: this version of the game hides its views from the suite. Copy the report and send it.', false
  end
  local s = extensions.pfs_status
  if M.pictures() == 0 then return 'Split screen: frame generation is off.', nil end
  if M.views > MAX then return 'Split screen: frame generation takes up to ' .. MAX .. ' players.', false end
  if not s.warp then return 'Split screen: frame generation needs the Frame Warp add-on, and it isn\'t running. It needs Direct3D 12.', false end
  if M.error then return 'Split screen: the game\'s views can\'t be read. Copy the report and send it.', false end
  local sp = s.warp.split
  if type(sp) ~= 'table' then return 'Split screen: frame generation needs a newer Frame Warp add-on. Run the installer again.', false end
  if sp.running then return string.format('Split screen: %dx for each of %d players.', (tonumber(sp.pictures) or 0) + 1, M.views), true end
  return 'Split screen: ' .. tostring(sp.state ~= '' and sp.state or 'starting') .. '.', false
end

-- Everything needed to find out why it doesn't run, as text for the clipboard.
function M.details()
  local c, s = C(), extensions.pfs_status
  local sp = s.warp and s.warp.split or {}
  local g = game()
  local out = { string.format('Suite %s, BeamNG %s, Frame Warp %s, renderer %s', tostring(c.VERSION), tostring(beamng_versionb or beamng_version), tostring(s.warp and s.warp.version), tostring(s.suite and s.suite.api)),
    string.format('Views %d, upscaled %s, frame generation %s, upscaler %s, HDR %s', M.views, tostring(M.upscaled), tostring(c.zip('fg')), tostring(c.game('GraphicAntialiasType')), tostring(c.hdrOn())),
    'Menu: ' .. tostring(M.report()), 'State: ' .. tostring(sp.state), 'Facts: ' .. tostring(sp.facts), 'Script error: ' .. tostring(M.error) }
  local shared
  pcall(function() shared = g.isSharedView and g.isSharedView() end)
  out[#out + 1] = string.format('Game: script %s, shared view %s', tostring(g ~= nil), tostring(shared))
  local names = {}
  for k in pairs(type(g) == 'table' and g or {}) do names[#names + 1] = tostring(k) end
  table.sort(names)
  out[#out + 1] = 'Game functions: ' .. table.concat(names, ' ')
  for i, v in ipairs(M.list()) do local r = place(v) out[#out + 1] = string.format('View %d: %s at %s %s %s %s, upscaler %s, scale %s', i, tostring(v.name), r[1], r[2], r[3], r[4], tostring(v.rv.upscaleMode), tostring(v.rv.upscaleRenderScale)) end
  if s.zip then for _, k in ipairs({ 'version', 'generated', 'presents', 'outputFps' }) do out[#out + 1] = 'Mod ' .. k .. ': ' .. tostring(s.zip[k]) end end
  return table.concat(out, '\n')
end

return M
