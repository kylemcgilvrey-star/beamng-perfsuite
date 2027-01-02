-- BeamRT: once per rendered frame, sends the camera, sun, cars and lamps to the add-on on this PC (localhost UDP).
-- The format is in src/core/scene_packet.hpp. It reads the game and changes nothing, no settings either.
local M = {}
local STATUS, REQUEST = '/settings/beamrt/status.json', '/settings/beamrt/request.json'
local VEHICLES, LIGHTS, WHEELS = 8, 16, 32

local udp, port, frame = nil, nil, 0
local stamp, age, readIn, skyIn, lampIn, adviceIn = nil, 99, 0, 0, 0, 1
local failures = {}
local sun, clip, mapLamps, lamps, sizes, wheels, note = nil, { near = 0.1, far = 0 }, {}, {}, {}, {}, nil
M.sent, M.errors = 0, {}
M.idle = false   -- ray tracing is switched off: nobody reads the packets, so none are made

-- One part that fails is logged once and left out; the rest goes on.
local function try(name, f, ...)
  if (failures[name] or 0) >= 5 then return nil end
  local ok, a, b, c = pcall(f, ...)
  if ok then return a, b, c end
  failures[name] = (failures[name] or 0) + 1
  if failures[name] == 1 then log('W', 'BeamRT', name .. ': ' .. tostring(a)) end
  M.errors[name] = tostring(a)
end

local function finite(...)
  for i = 1, select('#', ...) do
    local v = select(i, ...)
    if type(v) ~= 'number' or v ~= v or v > 1e9 or v < -1e9 then return false end
  end
  return true
end
local function num(obj, field) return tonumber(obj:getField(field, 0)) end
local function game(key) local ok, v = pcall(settings.getValue, key) if ok then return v end end

local function connect(p)
  if udp then pcall(function() udp:close() end) end
  udp, port = nil, p
  try('socket', function()
    local s = assert(require('socket').udp())
    s:settimeout(0)
    assert(s:setpeername('127.0.0.1', p))
    udp = s
  end)
end

-- On a BeamMP server that doesn't hand out this mod: BeamMP switches it off there, and what is loaded already has to stop too.
-- rawget, because indexing `extensions` would load an extension.
local function handedOut()
  local ok, v = pcall(function() return rawget(_G, 'MPModManager').isModAllowed('multiplayerbeamrt') end)
  return ok and v == true
end
function M.multiplayer()
  local mp = rawget(_G, 'MPCoreNetwork')
  if not mp then return false end
  for _, f in ipairs({ 'isMPSession', 'isGoingMPSession' }) do
    if type(mp[f]) == 'function' then
      local ok, v = pcall(mp[f])
      if ok and v then return not handedOut() end
    end
  end
  return false
end

-- Split screen draws one view per player from cameras this packet doesn't have: rays for the wrong camera would be worse than none.
function M.split()
  local s = rawget(_G, 'render_splitScreen')
  local ok, v = pcall(function()
    if not s.isEnabled() then return false end
    if s.getViews then return #s.getViews() > 0 end
    return not (s.isSharedView and s.isSharedView())   -- one picture for all players has one camera
  end)
  if ok and v then return true end
  local suite = rawget(_G, 'pfs_split')   -- it also finds the views of other versions of the game
  return type(suite) == 'table' and suite.resting == true
end

-- Two still seconds while frame generation, HDR or the upscaler is switched: the picture chain is rebuilt then.
local CHAIN = { 'BeamNGNativeFG', 'BeamNGNativeFGMode', 'GraphicHDREnabled', 'GraphicAntialiasType', 'GraphicUpscalingQuality' }
local chain, chained, holdUntil = {}, false, 0
function M.hold()
  local changed = false
  for i = 1, #CHAIN do
    local v = game(CHAIN[i])
    if v ~= chain[i] then chain[i], changed = v, true end
  end
  if changed and chained then holdUntil = os.clock() + 2 end
  chained = true
  return os.clock() < holdUntil
end

-- ---------------------------------------------------------------- sun and clip planes

local function readSky()
  sun = nil
  for _, name in ipairs(scenetree.findClassObjects('ScatterSky') or {}) do
    local o = scenetree.findObject(name)
    local a, e = o and num(o, 'azimuth'), o and num(o, 'elevation')
    if finite(a, e) then sun = { math.rad(a), math.rad(e) } return end
  end
end
local function readClip()
  for _, name in ipairs(scenetree.findClassObjects('LevelInfo') or {}) do
    local o = scenetree.findObject(name)
    local n, f = o and num(o, 'nearClip'), o and num(o, 'visibleDistance')
    if finite(n) and n > 0.001 and n < 5 then clip.near = n end
    if finite(f) and f > 10 then clip.far = f end
  end
end

-- ---------------------------------------------------------------- lamps

-- A city has thousands of lamps. Looking at all of them at once took long enough to be felt, so it is a few per frame: the names of
-- one kind, then of the other, then the lamps themselves.
local search
local function searchLamps()
  if not search then search = { found = {}, names = {}, at = 1, class = 0 } end
  local s = search
  if s.at > #s.names then
    s.class = s.class + 1
    local class = s.class == 1 and 'PointLight' or s.class == 2 and 'SpotLight' or nil
    if not class or #s.found >= 2000 then mapLamps, search = s.found, nil return true end
    s.names, s.at, s.spot = scenetree.findClassObjects(class) or {}, 1, s.class == 2
    return false
  end
  for _ = 1, 40 do
    local name = s.names[s.at]
    if not name or #s.found >= 2000 then s.at = #s.names + 1 break end
    s.at = s.at + 1
    local o = scenetree.findObject(name)
    local p = o and o:getPosition()
    if p and finite(p.x, p.y, p.z) then s.found[#s.found + 1] = { name = name, x = p.x, y = p.y, z = p.z, spot = s.spot } end
  end
  return false
end

local function nearestMapLamps(pos, room)
  local near, out = {}, {}
  for _, l in ipairs(mapLamps) do
    local d = (l.x - pos.x) ^ 2 + (l.y - pos.y) ^ 2 + (l.z - pos.z) ^ 2
    if d < 150 * 150 then near[#near + 1] = { d, l } end
  end
  table.sort(near, function(a, b) return a[1] < b[1] end)
  for i = 1, #near do
    if #out >= room then break end
    local l = near[i][2]
    local o = scenetree.findObject(l.name)   -- by its name: one that was deleted since must not be touched
    local on = o and tostring(o:getField('isEnabled', 0)) or '0'
    if on ~= '0' and on ~= 'false' then
      local r, g, b = tostring(o:getField('color', 0)):match('([%d%.eE%-]+)%s+([%d%.eE%-]+)%s+([%d%.eE%-]+)')
      local bright = num(o, 'brightness') or 1
      local range = num(o, l.spot and 'range' or 'radius') or 10
      local dx, dy, dz, cone = 0, 0, -1, -1
      if l.spot then
        local dir = o.getDirectionVector and o:getDirectionVector()
        if dir and finite(dir.x, dir.y, dir.z) then dx, dy, dz = dir.x, dir.y, dir.z end
        cone = math.cos(math.rad((num(o, 'outerAngle') or 45) / 2))
      end
      r, g, b = tonumber(r) or 1, tonumber(g) or 1, tonumber(b) or 1
      if finite(range, bright) and range > 0 and bright > 0 then out[#out + 1] = { l.x, l.y, l.z, dx, dy, dz, cone, range, r * bright * 10, g * bright * 10, b * bright * 10, 0 } end
    end
  end
  return out
end

-- What a nearby car is asked for its lamps and wheels; it answers through electrics() below. The car gets the script once and is only called after that.
local AGAIN = 'if beamrtTell then beamrtTell(%s) end'
local ASK = [[local tyres = {}
function beamrtTell(all)
local v = electrics and electrics.values or {}
obj:queueGameEngineLua(string.format('if beamrt_main then beamrt_main.electrics(%d,%g,%g,%g) end', objectId, tonumber(v.lowbeam) or 0, tonumber(v.highbeam) or 0, tonumber(v.brakelights or v.brake) or 0))
if not all then return end
pcall(function()
  local f, u = obj:getDirectionVector(), obj:getDirectionVectorUp()
  local r = { x = f.y * u.z - f.z * u.y, y = f.z * u.x - f.x * u.z, z = f.x * u.y - f.y * u.x }
  local function own(p) return p.x * r.x + p.y * r.y + p.z * r.z, p.x * f.x + p.y * f.y + p.z * f.z, p.x * u.x + p.y * u.y + p.z * u.z end
  local t = {}
  for _, w in pairs(wheels.wheels) do
    if w.node1 and w.node2 and w.radius and not w.isBroken then
      local ax, ay, az = own(obj:getNodePosition(w.node1))
      local bx, by, bz = own(obj:getNodePosition(w.node2))
      local x, y, z, dx, dy, dz, width = (ax + bx) / 2, (ay + by) / 2, (az + bz) / 2, bx - ax, by - ay, bz - az, tonumber(w.tireWidth) or 0
      -- Offset wheels don't sit in the middle of their axle: the tyre's own nodes say where it is. It stays there, so once is enough.
      local l, lo, hi = math.sqrt(dx * dx + dy * dy + dz * dz), 1e9, -1e9
      if tyres[w] then lo, hi = tyres[w][1], tyres[w][2] else for _, n in pairs(type(w.treadNodes) == 'table' and w.treadNodes or type(w.nodes) == 'table' and w.nodes or {}) do
        n = type(n) == 'table' and n.cid or n
        if type(n) == 'number' and l > 0.01 then
          local nx, ny, nz = own(obj:getNodePosition(n))
          local along = ((nx - x) * dx + (ny - y) * dy + (nz - z) * dz) / l
          lo, hi = math.min(lo, along), math.max(hi, along)
        end
      end tyres[w] = { lo, hi } end
      if hi - lo > 0.05 and hi - lo < 1.5 and math.abs(hi + lo) < 2 then
        local m = (hi + lo) / 2 / l
        x, y, z, width = x + dx * m, y + dy * m, z + dz * m, math.max(width, hi - lo)
      end
      t[#t + 1] = string.format('{%g,%g,%g,%g,%g,%g,%g,%g}', x, y, z, dx, dy, dz, w.radius, width)
    end
  end
  obj:queueGameEngineLua(string.format('if beamrt_main then beamrt_main.wheels(%d,{%s}) end', objectId, table.concat(t, ',')))
end)
end
beamrtTell(true)]]
local asked, turn = {}, 0
local function ask(cars)
  -- One car per call, the player's (the first) every third time: its wheels steer in view.
  turn = turn + 1
  local c = cars[turn % 3 == 0 and 1 or (turn - math.floor(turn / 3)) % math.max(#cars, 1) + 1]
  local veh = c and be:getObjectByID(c.id)   -- the list is from the last frame, and the car may be gone by now
  if not veh then return end
  local now, e = os.clock(), lamps[c.id]
  if not asked[c.id] or (now - asked[c.id] > 3 and (not e or now - e.at > 3)) then asked[c.id] = now veh:queueLuaCommand(ASK)   -- new, or its Lua started over
  else veh:queueLuaCommand(string.format(AGAIN, 'true')) end
end
function M.electrics(id, low, high, brake) lamps[id] = { low = low, high = high, brake = brake, at = os.clock() } end
-- Wheels, in the car's axes from its reference node: the add-on treats rubber as rubber, not as shiny paint.
function M.wheels(id, list)
  local out = {}
  for _, w in ipairs(list) do
    local l = finite(unpack(w)) and math.sqrt(w[4] ^ 2 + w[5] ^ 2 + w[6] ^ 2) or 0
    if l > 0.01 and w[7] > 0.05 and w[7] < 3 then
      local width = w[8] > 0.05 and w[8] < 1.5 and w[8] or math.max(l, 0.24)
      out[#out + 1] = { w[1], w[2], w[3], w[4] / l, w[5] / l, w[6] / l, w[7], width / 2 + 0.03 }
    end
  end
  wheels[id] = { list = out, at = os.clock() }
end

-- ---------------------------------------------------------------- cars

local function half(veh, id)
  if sizes[id] then return sizes[id] end
  local w, l, h = veh:getInitialWidth(), veh:getInitialLength(), veh:getInitialHeight()
  if finite(w, l, h) and w > 0.1 and l > 0.1 and h > 0.1 then sizes[id] = { w / 2, l / 2, h / 2 } return sizes[id] end
end

function M.cars(pos)
  local all = {}
  local own = be:getPlayerVehicleID(0)
  for i = 0, be:getObjectCount() - 1 do
    local v = be:getObject(i)
    if v and v:getActive() then
      local id = v:getID()
      local x, y, z = be:getObjectOOBBCenterXYZ(id)
      local near = finite(x, y, z) and (id == own or (x - pos.x) ^ 2 + (y - pos.y) ^ 2 + (z - pos.z) ^ 2 < 200 * 200)   -- before the calls that make new objects
      local f, u, s
      if near then f, u, s = v:getDirectionVector(), v:getDirectionVectorUp(), half(v, id) end
      if s and f and u and finite(x, y, z, f.x, f.y, f.z, u.x, u.y, u.z) then
        local d = id == own and -1 or (x - pos.x) ^ 2 + (y - pos.y) ^ 2 + (z - pos.z) ^ 2
        local fl = math.sqrt(f.x * f.x + f.y * f.y + f.z * f.z)
        -- right = forward x up, made exactly unit length: the add-on refuses axes that aren't
        local rx, ry, rz = f.y * u.z - f.z * u.y, f.z * u.x - f.x * u.z, f.x * u.y - f.y * u.x
        local rl = math.sqrt(rx * rx + ry * ry + rz * rz)
        if d < 200 * 200 and fl > 0.5 and rl > 0.1 then
          all[#all + 1] = { d = d, id = id, veh = v, c = { x, y, z }, r = { rx / rl, ry / rl, rz / rl }, f = { f.x / fl, f.y / fl, f.z / fl }, s = s }
        end
      end
    end
  end
  table.sort(all, function(a, b) return a.d < b.d end)
  for i = #all, VEHICLES + 1, -1 do all[i] = nil end
  return all
end

local function carLamps(cars)
  local out = {}
  local function add(c, side, along, up, sign, cone, range, r, g, b, kind)
    if #out >= LIGHTS then return end
    local u = { c.r[2] * c.f[3] - c.r[3] * c.f[2], c.r[3] * c.f[1] - c.r[1] * c.f[3], c.r[1] * c.f[2] - c.r[2] * c.f[1] }
    local l = {}
    for k = 1, 3 do l[k] = c.c[k] + c.r[k] * side * c.s[1] + c.f[k] * along * (c.s[2] + 0.05) + u[k] * up * c.s[3] end
    for k = 1, 3 do l[3 + k] = c.f[k] * sign end
    l[7], l[8], l[9], l[10], l[11], l[12] = cone, range, r, g, b, kind
    out[#out + 1] = l
  end
  for _, c in ipairs(cars) do
    local e = lamps[c.id]
    if e and os.clock() - e.at < 1.8 then
      local head = e.high > 0.1 and 120 or e.low > 0.1 and 60 or 0
      for side = -0.75, 0.75, 1.5 do
        if head > 0 then add(c, side, 1, -0.15, 1, 0.82, e.high > 0.1 and 150 or 80, head, head * 0.93, head * 0.8, 1) end
        if e.brake > 0.1 then add(c, side, -1, 0.05, -1, 0, 15, 8, 0.3, 0.1, 2) end
      end
    end
  end
  return out
end

-- ---------------------------------------------------------------- the packet

local function carWheels(cars, room)
  local t = {}
  for i, c in ipairs(cars) do
    local w = wheels[c.id]
    local p = w and os.clock() - w.at < 1.8 and c.veh:getPosition()
    if p then
      local u = { c.r[2] * c.f[3] - c.r[3] * c.f[2], c.r[3] * c.f[1] - c.r[1] * c.f[3], c.r[1] * c.f[2] - c.r[2] * c.f[1] }
      local x, y, z = p.x - c.c[1], p.y - c.c[2], p.z - c.c[3]
      local ox, oy, oz = x * c.r[1] + y * c.r[2] + z * c.r[3], x * c.f[1] + y * c.f[2] + z * c.f[3], x * u[1] + y * u[2] + z * u[3]
      for _, k in ipairs(w.list) do
        local s = string.format('%d %.4g %.4g %.4g %.5g %.5g %.5g %.4g %.4g', i - 1, k[1] + ox, k[2] + oy, k[3] + oz, k[4], k[5], k[6], k[7], k[8])
        room = room - #s - 1
        if #t >= WHEELS or room < 0 then return t end
        t[#t + 1] = s
      end
    end
  end
  return t
end

function M.packet(n, pos, r, u, f, fov, flags, cars, lights)
  local t = { string.format('BRT1 %d %.9g %.9g %.9g %.9g %.9g %.9g %.9g %.9g %.9g %.9g %.9g %.9g %.9g %.6g %.6g %.6g %.6g %d %d', n, pos.x, pos.y, pos.z, r.x, r.y, r.z, u.x, u.y, u.z, f.x, f.y, f.z, fov,
    clip.near, clip.far, sun and sun[1] or 0, sun and sun[2] or 0, sun and 1 or 0, flags), tostring(#cars) }
  for _, c in ipairs(cars) do
    t[#t + 1] = string.format('%d %.7g %.7g %.7g %.7g %.7g %.7g %.7g %.7g %.7g %.4g %.4g %.4g', c.id, c.c[1], c.c[2], c.c[3], c.r[1], c.r[2], c.r[3], c.f[1], c.f[2], c.f[3], c.s[1], c.s[2], c.s[3])
  end
  t[#t + 1] = tostring(#lights)
  for _, l in ipairs(lights) do t[#t + 1] = string.format('%.6g %.6g %.6g %.4g %.4g %.4g %.4g %.4g %.4g %.4g %.4g %d', unpack(l)) end
  local s = table.concat(t, ' ')
  local w = try('wheels', carWheels, cars, 3950 - #s) or {}   -- the add-on reads at most 4095 bytes
  return s .. ' ' .. #w .. (#w > 0 and ' ' .. table.concat(w, ' ') or '')
end

-- Whether the camera is in a tunnel: something of the map in every direction upwards. The sun's rays stop there, because the add-on only knows
-- the parts of a roof it has seen, and drew shadows and bright spots through the gaps. One ray a frame; no answer counts as open sky.
local ROOF, UP = 60, { { 0, 0, 1 } }
for i = 0, 7 do local a = i * math.pi / 4 UP[#UP + 1] = { math.cos(a) * 0.82, math.sin(a) * 0.82, 0.57 } end
local roof, roofAt, under = {}, 0, false
function M.underRoof(pos)
  roofAt = roofAt % #UP + 1
  local d = UP[roofAt]
  local far = castRayStatic and vec3 and castRayStatic(vec3(pos.x, pos.y, pos.z), vec3(d[1], d[2], d[3]), ROOF)
  roof[roofAt] = type(far) == 'number' and far > 0 and far < ROOF - 0.5
  local n = 0
  for i = 1, #UP do if roof[i] then n = n + 1 end end
  if n == #UP then under = true elseif n < #UP - 2 then under = false end
  return under
end

local static, around = {}, {}
local askIn, clipIn, nearIn, lampsAgain = 0, 0, 0, 20
function M.onPreRender()
  if M.idle or not udp or age > 3 or not core_camera then return end
  local pos, r, u, f = core_camera.getPosition(), core_camera.getRight(), core_camera.getUp(), core_camera.getForward()
  if not (pos and r and u and f) then return end
  frame = frame + 1
  local cars = try('cars', M.cars, pos) or {}
  around = cars
  local lights = try('car lamps', carLamps, cars) or {}
  for i = 1, math.min(#static, LIGHTS - #lights) do lights[#lights + 1] = static[i] end
  local flags = (M.hold() and 1 or 0) + (core_camera.isCameraInside and try('inside', core_camera.isCameraInside, 0, pos) == 1 and 2 or 0) + (M.multiplayer() and 4 or 0) + (M.split() and 8 or 0) + (try('roof', M.underRoof, pos) and 16 or 0)
  if udp:send(M.packet(frame, pos, r, u, f, core_camera.getFovRad(), flags, cars, lights)) then M.sent = M.sent + 1 end
end

-- ---------------------------------------------------------------- what the user should know, for the overlay

function M.advice()
  local t = {}
  local mods = core_modmanager and core_modmanager.getMods and core_modmanager.getMods() or {}
  for name, m in pairs(mods) do
    local title = tostring(name) .. ' ' .. tostring(type(m) == 'table' and m.modData and m.modData.title or '')
    if title:lower():find('nova') and (type(m) ~= 'table' or m.active ~= false) then
      t[#t + 1] = 'Project NOVA Overhaul is on (' .. tostring(name) .. '). Turn off its screen-space GI and reflections: BeamRT replaces them, and both together count the same light twice.'
      break
    end
  end
  -- The settings' names aren't documented, so they are looked for and reported, never changed.
  local on = {}
  for k, v in pairs(jsonReadFile('/settings/settings.json') or {}) do
    local l = tostring(k):lower()
    if (l:find('ssr') or l:find('screenspacereflection')) and (v == true or (type(v) == 'number' and v > 0) or (type(v) == 'string' and v ~= '' and not v:lower():find('off') and v ~= '0')) then on[#on + 1] = tostring(k) .. ' = ' .. tostring(v) end
  end
  table.sort(on)
  if #on > 0 then t[#t + 1] = "The game's own screen-space reflections look switched on (" .. table.concat(on, ', ') .. '). Set SSR to Off in Options, Graphics.' end
  return table.concat(t, '\n')
end

-- Never two of these in one frame: each is short, together they were a hitch four times a second.
function M.onUpdate(_, _, dtRaw)
  local dt = dtRaw or 0.016
  age, readIn, skyIn, lampIn, adviceIn, askIn = age + dt, readIn - dt, skyIn - dt, lampIn - dt, adviceIn - dt, askIn - dt
  if readIn <= 0 then
    readIn = 0.5
    local s = jsonReadFile(STATUS)
    if type(s) == 'table' and s.tick ~= stamp then
      if stamp ~= nil then age = 0 end   -- the first one may be left over from the last session
      stamp = s.tick
      M.idle = s.wants == false
      if tonumber(s.port) and s.port > 0 and s.port ~= port then connect(s.port) end
    end
    return
  end
  if adviceIn <= 0 then
    adviceIn = 1e9   -- only after a start, a new map, or a change of the settings or mods
    local n = try('advice', M.advice) or ''
    if n ~= note then note = n; try('request', jsonWriteFile, REQUEST, { note = n }, true) end
    return
  end
  if M.idle or age >= 3 or not core_camera then return end
  if askIn <= 0 then askIn = math.max(0.07, 0.25 / math.max(#around, 1)) try('electrics', ask, around) return end
  if skyIn <= 0 then
    skyIn = 0.5
    try('sky', readSky)
    if clipIn <= 0 then clipIn = 10 try('clip planes', readClip) end
    clipIn = clipIn - 1
    return
  end
  if lampIn <= 0 and try('map lamps', searchLamps) ~= false then lampIn, lampsAgain = lampsAgain, 600 return end   -- once more for what a scenario adds, then hardly ever
  nearIn = nearIn - dt
  if nearIn <= 0 and #mapLamps > 0 then
    nearIn = 0.25
    local pos = core_camera.getPosition()
    if pos then static = try('near lamps', nearestMapLamps, pos, 8) or {} end
  end
end

local function again(id) sizes[id], asked[id] = nil, nil end
M.onVehicleSpawned, M.onVehicleResetted = again, function(id) asked[id] = nil end
function M.onVehicleDestroyed(id) again(id) lamps[id], wheels[id] = nil, nil end
function M.onSettingsChanged() adviceIn = math.min(adviceIn, 2) end
M.onModActivated, M.onModDeactivated = M.onSettingsChanged, M.onSettingsChanged
function M.onClientStartMission() roof, under = {}, false adviceIn, lampIn, lampsAgain, clipIn, search, mapLamps, static = 2, 0, 20, 0, nil, {}, {}; clip = { near = 0.1, far = 0 } end
function M.onClientEndMission() search, mapLamps, static, around, asked = nil, {}, {}, {}, {} end
function M.onExtensionLoaded() log('I', 'BeamRT', 'Loaded') end

return M
