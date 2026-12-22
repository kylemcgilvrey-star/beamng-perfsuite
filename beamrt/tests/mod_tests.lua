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
local function car(id, x, y) return { id = id, x = x, y = y, getActive = function() return true end, getID = function() return id end, getDirectionVector = function() return v3(0, 0.98, 0.1) end, getDirectionVectorUp = function() return v3(0, -0.1, 0.98) end,
  getInitialWidth = function() return 2 end, getInitialLength = function() return 4.6 end, getInitialHeight = function() return 1.5 end, queueLuaCommand = function(_, s) asked[#asked + 1] = { id, s } end } end
cars[1] = car(11, 50, 0) cars[2] = car(12, 1, 8) cars[3] = car(13, 5000, 0)
be = { getPlayerVehicleID = function() return 11 end, getObjectCount = function() return #cars end, getObject = function(_, i) return cars[i + 1] end,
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
local day = sent[#sent]
local head = { day:match('^BRT1 (%d+) 1 2 3 1 0 0 0 0 1 0 1 0 1%.1%d* ([%d%.]+) (%d+) ([%d%.]+) ([%d%.]+) 1 (%d+) (%d+) ') }
check(head[2] == '0.15' and head[3] == '4000', 'clip planes come from the level')
check(math.abs((tonumber(head[4]) or 0) - math.pi / 2) < 1e-3 and math.abs((tonumber(head[5]) or 0) - math.pi / 6) < 1e-3, 'the sun, in radians')
check(head[6] == '0' and head[7] == '2', 'no flags, two cars in range')
check(day:find(' 2 11 ', 1, true) ~= nil, "the player's car comes first although another is nearer")
check(day:match(' 1 5 5 4 0 0 %-1 %-1 12 20 10 5 0$') ~= nil, 'one lit map lamp: not the dark one, not the far one: ' .. day:sub(-60))

check(#asked > 0 and loadstring(asked[1][2]) ~= nil, 'cars are asked for their lamps with valid Lua')
do
  local got
  electrics, objectId, obj = { values = { lowbeam = 1, highbeam = 0, brakelights = 1 } }, 11, { queueGameEngineLua = function(_, s) got = s end }
  loadstring(asked[1][2])()
  loadstring(got)()
  electrics, objectId, obj = nil, nil, nil
end
run(0.05)
local night = sent[#sent]
local n = 0
for _ in night:gmatch(' 0%.82 80 ') do n = n + 1 end
check(n == 2, 'two headlights')
check(select(2, night:gsub(' 0 15 8 0%.3 0%.1 2', '')) == 2, 'two brake lights')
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
MPCoreNetwork = nil

local many = {}
for i = 1, 12 do many[i] = car(100 + i, i * 3, 5) end
cars = many
files['/settings/beamrt/status.json'] = { tick = 4, port = 4001 }
run(0.3)
for i = 1, 12 do m.electrics(100 + i, 1, 1, 1) end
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
