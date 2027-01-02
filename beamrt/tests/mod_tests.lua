-- Tests for the game mod in plain LuaJIT with stand-ins for the BeamNG API. Usage: luajit tests/mod_tests.lua [packet file]
-- The packet file gets one line per case, for core_tests to read back.
local here = arg[0]:match('^(.*)[/\\]') or '.'
local failed, passed = 0, 0
local function check(ok, what) if ok then passed = passed + 1 else failed = failed + 1; print('FAIL: ' .. what) end end
local function v3(x, y, z) return { x = x, y = y, z = z } end

local logs, files, sent, asked, game = {}, {}, {}, {}, { BeamNGNativeFG = 0 }
function log(l, _, m) logs[#logs + 1] = l .. ' ' .. m end
function jsonReadFile(p) return files[p] end
function jsonWriteFile(p, t) files[p] = t end
settings = { getValue = function(k) return game[k] end }
local clock = 100
os.clock = function() return clock end
package.loaded.socket = { udp = function() return { settimeout = function() end, close = function() end, setpeername = function(_, h, p) sent.host, sent.port = h, p return 1 end, send = function(_, s) sent[#sent + 1] = s return #s end } end }
core_camera = { getPosition = function() return v3(1, 2, 3) end, getRight = function() return v3(1, 0, 0) end, getUp = function() return v3(0, 0, 1) end, getForward = function() return v3(0, 1, 0) end, getFovRad = function() return 1.1 end }
local objects = {
  sky = { class = 'ScatterSky', azimuth = '90', elevation = '30' }, level = { class = 'LevelInfo', nearClip = '0.15', visibleDistance = '4000' },
  lampA = { class = 'PointLight', isEnabled = '1', color = '1 0.5 0.25 1', brightness = '2', radius = '12', pos = v3(5, 5, 4) },
  lampOff = { class = 'PointLight', isEnabled = '0', color = '1 1 1 1', brightness = '2', radius = '12', pos = v3(5, 6, 4) },
  lampFar = { class = 'SpotLight', isEnabled = '1', color = '1 1 1 1', brightness = '2', range = '12', pos = v3(900, 6, 4) },
}
for _, o in pairs(objects) do o.getField = function(s, f) return s[f] or '' end o.getPosition = function(s) return s.pos end end
scenetree = { findClassObjects = function(c) local r = {} for n, o in pairs(objects) do if o.class == c then r[#r + 1] = n end end return r end, findObject = function(n) return objects[n] end }
local cars = {}
local function car(id, x, y) return { id = id, x = x, y = y, getPosition = function() return v3(x, y + 0.5, 0.4) end, getActive = function() return true end, getID = function() return id end, getDirectionVector = function() return v3(0, 0.98, 0.1) end, getDirectionVectorUp = function() return v3(0, -0.1, 0.98) end,
  getInitialWidth = function() return 2 end, getInitialLength = function() return 4.6 end, getInitialHeight = function() return 1.5 end, queueLuaCommand = function(_, s) asked[#asked + 1] = { id, s } end } end
cars[1] = car(11, 50, 0) cars[2] = car(12, 1, 8) cars[3] = car(13, 5000, 0)
be = { getPlayerVehicleID = function() return 11 end, getObjectCount = function() return #cars end, getObject = function(_, i) return cars[i + 1] end,
  getObjectByID = function(_, id) for _, c in ipairs(cars) do if c.id == id then return c end end end,
  getObjectOOBBCenterXYZ = function(_, id) for _, c in ipairs(cars) do if c.id == id then return c.x, c.y, 0.8 end end end }

local m = assert(loadfile(here .. '/../mod/lua/ge/extensions/beamrt/main.lua'))()
beamrt_main = m
m.onExtensionLoaded()
local function run(t) for _ = 1, math.ceil(t * 60) do clock = clock + 1 / 60 m.onUpdate(1 / 60, 1 / 60, 1 / 60) m.onPreRender() end end

files['/settings/beamrt/status.json'] = { tick = 1, port = 4000 }
run(1)
check(#sent == 0, 'a status file left by the last session starts nothing')
files['/settings/beamrt/status.json'] = { tick = 2, port = 4001 }
run(0.6)
check(sent.host == '127.0.0.1' and sent.port == 4001 and #sent > 5, 'packets go to the port the add-on opened, on this PC only')
-- Switched off, it makes nothing for nobody; switched on again it goes on within a second. An older add-on says nothing about it.
files['/settings/beamrt/status.json'] = { tick = 3, port = 4001, wants = false }
run(1)
do local n, a = #sent, #asked run(2) check(#sent == n and #asked == a, 'nothing is sent or asked with ray tracing off') end
files['/settings/beamrt/status.json'] = { tick = 4, port = 4001, wants = true }
do local n = #sent run(1) check(#sent > n + 20, 'and it goes on when it is switched on') end
files['/settings/beamrt/status.json'] = { tick = 5, port = 4001 }
run(1)
local day = sent[#sent]
local head = { day:match('^BRT1 (%d+) 1 2 3 1 0 0 0 0 1 0 1 0 1%.1%d* ([%d%.]+) (%d+) ([%d%.]+) ([%d%.]+) 1 (%d+) (%d+) ') }
check(head[2] == '0.15' and head[3] == '4000', 'clip planes come from the level')
check(math.abs((tonumber(head[4]) or 0) - math.pi / 2) < 1e-3 and math.abs((tonumber(head[5]) or 0) - math.pi / 6) < 1e-3, 'the sun, in radians')
check(head[6] == '0' and head[7] == '2', 'no flags, two cars in range')
check(day:find(' 2 11 ', 1, true) ~= nil, "the player's car comes first although another is nearer")
check(day:match(' 1 5 5 4 0 0 %-1 %-1 12 20 10 5 0 0$') ~= nil, 'one lit map lamp: not the dark one, not the far one: ' .. day:sub(-60))

check(#asked > 0 and loadstring(asked[1][2]) ~= nil, 'cars are asked for their lamps with valid Lua')
do
  local got = {}
  electrics, objectId, obj = { values = { lowbeam = 1, highbeam = 0, brakelights = 1 } }, 11, { queueGameEngineLua = function(_, s) got[#got + 1] = s end, getDirectionVector = function() return v3(0, 1, 0) end, getDirectionVectorUp = function() return v3(0, 0, 1) end, getNodePosition = function(_, n) return v3(n == 1 and 0.7 or 0.9, -1, 0) end }
  wheels = { wheels = { [0] = { node1 = 1, node2 = 2, radius = 0.33 }, { node1 = 1, node2 = 2 } } }
  loadstring(asked[1][2])()
  for _, s in ipairs(got) do loadstring(s)() end
  -- An offset wheel: its tyre reaches from 0.9 to 1.3 m, while the axle's middle is at 0.8.
  local where, real = nil, beamrt_main.wheels
  beamrt_main.wheels = function(_, l) where = l[1] end
  obj.getNodePosition = function(_, n) return v3(n == 1 and 0.7 or n == 2 and 0.9 or n == 3 and 1.3 or 0.9, -1, n > 2 and 0.3 or 0) end
  for _, key in ipairs({ 'treadNodes', 'nodes' }) do
    wheels = { wheels = { [0] = { node1 = 1, node2 = 2, radius = 0.33, [key] = { 3, 4 } } } }
    got = {}
    loadstring(asked[1][2])()
    for _, s in ipairs(got) do loadstring(s)() end
    check(where and math.abs(where[1] - 1.1) < 1e-4 and math.abs(where[2] + 1) < 1e-4 and math.abs(where[3]) < 1e-4 and math.abs(where[8] - 0.4) < 1e-4, 'an offset tyre is found by its ' .. key)
  end
  beamrt_main.wheels = real
  electrics, objectId, obj, wheels = nil, nil, nil, nil
end
run(0.05)
local night = sent[#sent]
local n = 0
for _ in night:gmatch(' 0%.82 80 ') do n = n + 1 end
check(n == 2, 'two headlights')
check(select(2, night:gsub(' 0 15 8 0%.3 0%.1 2', '')) == 2, 'two brake lights')
do
  local v, x, y, z, ax, ay, az, r, w = night:match(' 1 (%S+) (%S+) (%S+) (%S+) (%S+) (%S+) (%S+) (%S+) (%S+)$')
  check(v == '0' and x == '0.8' and math.abs(y + 0.55) < 0.15 and math.abs(z + 0.4) < 0.15 and ax == '1' and r == '0.33' and tonumber(w) == 0.15, 'one wheel, from the centre of its car; the one without a radius is left out: ' .. night:sub(-50))
end
run(2)
check(not sent[#sent]:find(' 0%.82 80 '), 'lamps go out when the car stops answering')

game.BeamNGNativeFG = 2
run(0.05)
check(sent[#sent]:match(' 4000 [%d%.]+ [%d%.]+ 1 1 ') ~= nil, 'a pause while frame generation is switched')
files['/settings/beamrt/status.json'] = { tick = 2.5, port = 4001 }
run(2.1)
check(sent[#sent]:match(' 4000 [%d%.]+ [%d%.]+ 1 0 ') ~= nil, 'and on again')
MPCoreNetwork = { isMPSession = function() return true end }
files['/settings/beamrt/status.json'] = { tick = 3, port = 4001 }
run(0.4)
local mp = sent[#sent]
check(mp:match(' 4000 [%d%.]+ [%d%.]+ 1 4 ') ~= nil, 'multiplayer is reported')
MPModManager = { isModAllowed = function(n) return n == 'multiplayerbeamrt' end }
files['/settings/beamrt/status.json'] = { tick = 4, port = 4001 }
run(0.4)
check(sent[#sent]:match(' 4000 [%d%.]+ [%d%.]+ 1 0 ') ~= nil, 'not on a server that hands out the mod')
MPCoreNetwork, MPModManager = nil, nil
render_splitScreen = { isEnabled = function() return true end, getViews = function() return { {}, {} } end }
files['/settings/beamrt/status.json'] = { tick = 5, port = 4001 }
run(0.4)
check(sent[#sent]:match(' 4000 [%d%.]+ [%d%.]+ 1 8 ') ~= nil, 'split screen is reported')
local function told(n) files['/settings/beamrt/status.json'] = { tick = n, port = 4001 } run(0.4) return sent[#sent]:match(' 4000 [%d%.]+ [%d%.]+ 1 (%d+) ') end
render_splitScreen = { isEnabled = function() return true end, getViews = function() return {} end }
check(told(6) == '0', 'one picture shared by all players keeps ray tracing')
render_splitScreen = { isEnabled = function() return true end }
check(told(7) == '8', 'split screen of another version of the game is reported')
render_splitScreen, pfs_split = nil, { resting = true }
check(told(8) == '8', 'and one that only the suite recognizes')
pfs_split = nil
check(told(9) == '0', 'ray tracing goes on afterwards')

local many = {}
for i = 1, 12 do many[i] = car(100 + i, i * 3, 5) end
cars = many
files['/settings/beamrt/status.json'] = { tick = 4, port = 4001 }
run(0.3)
for i = 1, 12 do m.electrics(100 + i, 1, 1, 1) local w = {} for k = 1, 6 do w[k] = { 0.8123, k * 1.2345, -0.4321, 0.2012, 0.0123, 0.0145, 0.4567, 0.2345 } end m.wheels(100 + i, w) end
run(0.02)
local full = sent[#sent]
check(#full < 4000, 'the largest packet fits the add-on: ' .. #full)

local old = be
be = { getObjectCount = function() error('changed in an update') end, getPlayerVehicleID = function() return -1 end }
local before = #sent
files['/settings/beamrt/status.json'] = { tick = 5, port = 4001 }
run(0.5)
check(#sent > before + 20 and #logs < 6, 'a game function that is gone is logged once, the camera still goes out')
be = old
local bare = sent[#sent]

core_modmanager = { getMods = function() return { project_nova_overhaul = { active = true } } end }
files['/settings/settings.json'] = { GraphicSSRQuality = 'High', GraphicOther = 1 }
check(m.advice():find('NOVA') and m.advice():find('GraphicSSRQuality = High', 1, true), 'Nova and SSR are pointed out')
files['/settings/settings.json'] = { GraphicSSRQuality = 'Off' }
core_modmanager = nil
check(m.advice() == '', 'nothing to say when both are off')
check(files['/settings/settings.json'].GraphicSSRQuality == 'Off', 'settings are never written')
do   -- a tunnel
  local function flag() local t = {} for w in sent[#sent]:gmatch('%S+') do t[#t + 1] = w end return math.floor(tonumber(t[21]) / 16) % 2 end
  files['/settings/beamrt/status.json'] = { tick = 90, port = 4001 } run(1)
  check(flag() == 0, 'no roof without the game saying so')
  local hit = 5
  vec3 = v3 castRayStatic = function(_, d, far) return type(hit) == 'function' and hit(d, far) or hit end
  files['/settings/beamrt/status.json'] = { tick = 91, port = 4001 } run(1) check(flag() == 1, 'in a tunnel the sun is off')
  hit = function(d, far) return d.z == 1 and 5 or far end run(1) check(flag() == 0, 'under a bridge it is on')
  hit = function(_, far) return far end run(1) check(flag() == 0, 'and in the open')
  castRayStatic, vec3 = nil, nil
end
local count = #sent
files['/settings/beamrt/status.json'] = nil
run(4)
local stopped = #sent
run(1)
check(stopped > count and #sent == stopped, 'without the add-on nothing is sent')

if arg[1] then
  local f = assert(io.open(arg[1], 'w'))
  for _, s in ipairs({ day, night, mp, full, bare }) do f:write(s, '\n') end
  f:close()
end
print(passed .. ' passed, ' .. failed .. ' failed')
os.exit(failed == 0 and 0 or 1)
