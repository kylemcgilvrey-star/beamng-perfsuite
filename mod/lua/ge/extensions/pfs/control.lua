-- BeamNG Performance Suite: lets beamctl (tools/beamctl.ps1) drive the game for testing. A fixed list of commands, no way
-- to run other code, never on a multiplayer server. Requests come through a file in the user's settings folder, never the network.
local M = {}
local function C() return extensions.pfs_core end
local function S() return extensions.pfs_status end

local REQUEST, RESULT = '/settings/perfsuite/control_request.json', '/settings/perfsuite/control_result.json'
local MAX_AGE = 20   -- seconds: an older request is left over from another session

local last, readIn, waiting, quiet = nil, 0, nil, 99
local driving = nil
M.commands = {}
local cmd = M.commands

local function player() return assert(be:getPlayerVehicle(0), 'there is no car: load a map first') end
local function need(v, name) return assert(v, 'this version of BeamNG has no ' .. name) end
local function number(v, name, lo, hi)
  local n = assert(tonumber(v), name .. ' has to be a number')
  assert(n == n and n >= lo and n <= hi, string.format('%s has to be between %g and %g', name, lo, hi))
  return n
end
-- Names go into paths and into the game's functions.
local function name(v, what) return assert(type(v) == 'string' and v:match('^[%w_%-%. ]+$') and not v:find('..', 1, true) and v, 'not a valid ' .. what) end
local function round(v) return math.floor(v * 100 + 0.5) / 100 end
local function xyz(p) return { round(p.x), round(p.y), round(p.z) } end

local function mapName() local f = getMissionFilename and getMissionFilename() or '' return f:match('levels/([^/]+)/') end

function cmd.status()
  local t = { version = C().VERSION, game = tostring(rawget(_G, 'beamng_versionb') or ''), map = mapName(), multiplayer = S().session,
    dlss = extensions.pfs_remote.dlssMode(), rayTracing = S().rt, suite = S().suite, frameWarp = S().warp and S().warp.state, errors = extensions.pfs_main.errors }
  local v = be:getPlayerVehicle(0)
  if v then
    t.car = { model = v:getJBeamFilename(), position = xyz(v:getPosition()), direction = xyz(v:getDirectionVector()), kmh = round(v:getVelocity():length() * 3.6) }
  end
  if core_camera then t.camera = { position = xyz(core_camera.getPosition()), direction = xyz(core_camera.getForward()), mode = core_camera.getActiveCamName and core_camera.getActiveCamName(0) } end
  for _, n in ipairs(scenetree.findClassObjects('ScatterSky') or {}) do
    local o = scenetree.findObject(n)
    t.sunElevation = o and tonumber(o:getField('elevation', 0))
  end
  return t
end

function cmd.maps()
  local t = {}
  for _, l in ipairs(need(core_levels and core_levels.getList, 'list of maps')()) do t[#t + 1] = l.levelName or l.title end
  return t
end
function cmd.map(a)
  local n = name(a[1], 'map name')
  assert(FS:directoryExists('/levels/' .. n), 'there is no map called ' .. n)
  local path = '/levels/' .. n .. '/main.level.json'
  if not FS:fileExists(path) then path = '/levels/' .. n .. '/' .. n .. '.mis' end
  need(freeroam_freeroam and freeroam_freeroam.startFreeroam, 'freeroam start')(path)
  return 'loading ' .. n
end

function cmd.cars()
  local t = {}
  for k in pairs(need(core_vehicles and core_vehicles.getModelList, 'list of cars')().models or {}) do t[#t + 1] = k end
  table.sort(t)
  return t
end
function cmd.car(a)
  local n = name(a[1], 'car name')
  assert(FS:directoryExists('/vehicles/' .. n), 'there is no car called ' .. n)
  need(core_vehicles and core_vehicles.replaceVehicle, 'car change')(n, a[2] and { config = name(a[2], 'configuration') } or {})
  return n
end
function cmd.reset() player(); be:resetVehicle(0) return 'reset' end
function cmd.teleport(a)
  local v = player()
  local p = vec3(number(a[1], 'x', -1e5, 1e5), number(a[2], 'y', -1e5, 1e5), number(a[3], 'z', -1e4, 1e4))
  local d = v:getDirectionVector()
  local h = a[4] and math.rad(number(a[4], 'heading', -360, 360)) or math.atan2(d.x, d.y)
  need(rawget(_G, 'spawn') and spawn.safeTeleport, 'teleport')(v, p, quatFromDir(vec3(-math.sin(h), -math.cos(h), 0), vec3(0, 0, 1)))
  return xyz(p)
end

-- Holds the pedals and the wheel for some seconds, then lets go, whatever happens in between.
local function pedals(v, t, b, s, p)
  v:queueLuaCommand(string.format("input.event('throttle',%g,2) input.event('brake',%g,2) input.event('steering',%g,2) input.event('parkingbrake',%g,2)", t, b, s, p))
end
local function release()
  local v = driving and be:getObjectByID(driving.id)
  driving = nil
  if v then pedals(v, 0, 0, 0, 0) end
end
function cmd.drive(a, done)
  local t, b, s = number(a[1], 'throttle', 0, 1), number(a[2] or 0, 'brake', 0, 1), number(a[3] or 0, 'steering', -1, 1)
  local v = player()
  driving = { id = v:getID(), left = number(a[4] or 2, 'seconds', 0.1, 30), done = done }
  pedals(v, t, b, s, 0)
end

function cmd.camera(a)
  if commands and commands.isFreeCamera and commands.isFreeCamera() then commands.setGameCamera() end
  need(core_camera and core_camera.setByName, 'camera change')(0, name(a[1], 'camera'))
  return a[1]
end
function cmd.look(a)
  local n = {}
  for i = 1, 6 do n[i] = number(a[i], 'position', -1e5, 1e5) end
  local d = vec3(n[4] - n[1], n[5] - n[2], n[6] - n[3])
  assert(d:length() > 0.01, 'camera and target are the same point')
  local q = quatFromDir(d:normalized(), vec3(0, 0, 1))
  need(commands and commands.setFreeCamera, 'free camera')()
  need(core_camera and core_camera.setPosRot, 'camera position')(0, n[1], n[2], n[3], q.x, q.y, q.z, q.w)
  return 'free camera'
end

function cmd.time(a)
  local h = number(a[1], 'hour', 0, 24)
  local e = need(core_environment and core_environment.setTimeOfDay, 'time of day')
  local t = core_environment.getTimeOfDay and core_environment.getTimeOfDay() or {}
  t.time, t.play = ((h - 12) / 24) % 1, false   -- the game counts from noon
  e(t)
  return h
end
function cmd.pause(a)
  need(rawget(_G, 'simTimeAuthority') and simTimeAuthority.pause, 'pause')(a[1] ~= 'off')
  return a[1] ~= 'off' and 'paused' or 'running'
end

-- ---------------------------------------------------------------- settings: the same ones as in the F3 menu

local function like(old, v)
  if type(old) == 'boolean' then
    assert(v == 'true' or v == 'false' or v == 'on' or v == 'off', 'this one is on or off')
    return v == 'true' or v == 'on'
  end
  if type(old) == 'number' then return assert(tonumber(v), 'this one is a number') end
  return tostring(v)
end
function cmd.settings()
  local rt = S().rt
  return { rt = rt and rt.settings, rtOptions = rt and rt.options, suite = C().data, dlss = extensions.pfs_remote.dlssMode() }
end
function cmd.set(a)
  local group, key = tostring(a[1]):match('^(%w+)%.(%w+)$')
  assert(group, 'write it as group.name, like rt.sunShadows or warp.enabled')
  if group == 'rt' then
    local r = extensions.pfs_remote
    local old = r.get('rt', key)
    assert(old ~= nil, r.ready('rt') and 'ray tracing has no setting ' .. key or 'BeamRT is not running')
    r.set('rt', key, like(old, a[2]))
    return r.get('rt', key)
  end
  assert(C().SCHEMA[group] and C().SCHEMA[group][key], 'there is no setting ' .. a[1])
  C().set(group, key, like(C().get(group, key), a[2]))
  return C().get(group, key)
end
function cmd.dlss(a)
  assert(a[1] == '5' or a[1] == '4.5', 'pick 5 or 4.5')
  assert(a[1] ~= '5' or C().hasZip(), 'the DLSS 5 mod is not running')
  extensions.pfs_remote.setDlssMode(a[1])
  return extensions.pfs_remote.dlssMode()
end

-- Average and the slowest one percent, measured from the game's own frame times.
local sampling = nil
function cmd.fps(a, done) sampling = { left = number(a[1] or 5, 'seconds', 1, 60), t = {}, done = done } end
local function sample(dt)
  local s = sampling
  if not s or dt <= 0 then return end
  s.t[#s.t + 1], s.left = dt, s.left - dt
  if s.left > 0 then return end
  sampling = nil
  local sum, slow, n = 0, 0, math.max(1, math.floor(#s.t / 100))
  for _, v in ipairs(s.t) do sum = sum + v end
  table.sort(s.t, function(x, y) return x > y end)
  for i = 1, n do slow = slow + s.t[i] end
  s.done({ renderedFps = round(#s.t / sum), onePercentLow = round(n / slow), frames = #s.t, slowestMs = round(s.t[1] * 1000), rayTracing = S().rt })
end

-- ---------------------------------------------------------------- requests

local function answer(seq, ok, value)
  waiting = nil
  local t = { seq = seq, ok = ok }
  if ok then t.result = value else t.error = tostring(value):gsub('^[^:]*%.lua:%d+: ', '') end
  C().writeJson(RESULT, t)
end

local function handle(r)
  local f = type(r.cmd) == 'string' and rawget(cmd, r.cmd)
  if S().session then return answer(r.seq, false, 'not on a multiplayer server') end
  if not f then return answer(r.seq, false, 'unknown command ' .. tostring(r.cmd)) end
  if driving then release() end
  sampling = nil
  local seq = r.seq
  waiting = seq
  local ok, v = pcall(f, type(r.args) == 'table' and r.args or {}, function(value) if waiting == seq then answer(seq, true, value) end end)
  C().log('I', 'Control tool: ' .. r.cmd)
  if not ok then answer(seq, false, v) elseif v ~= nil then answer(seq, true, v) end   -- nil: the answer comes later
end

function M.tick(dt)
  if driving then
    driving.left = driving.left - dt
    if driving.left <= 0 or S().session then
      local done = driving.done
      release()
      local v = be:getPlayerVehicle(0)
      done({ position = v and xyz(v:getPosition()), kmh = v and round(v:getVelocity():length() * 3.6) })
    end
  end
  sample(dt)
  readIn, quiet = readIn - dt, quiet + dt
  if readIn > 0 then return end
  readIn = quiet < 60 and 0.1 or 0.5   -- often only while the tool is in use
  local r = C().readJson(REQUEST)
  if not r or type(r.seq) ~= 'string' or r.seq == last then return end
  last, quiet, readIn = r.seq, 0, 0.1
  if math.abs(os.time() - (tonumber(r.at) or 0)) <= MAX_AGE then handle(r) end
end
function M.onExit() if driving then release() end end

return M
