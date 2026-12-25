-- BeamNG Performance Suite: engine starts that depend on the engine, its size, how cold it is, how long it stood and the battery.
-- The game cranks every engine at two thirds of its idle speed and fires it after half a second. Here the starter turns it at a speed
-- a real one reaches, over each compression, until there is enough fuel and heat for it to catch. The car's files aren't changed.
local M = {}

local SETTINGS, SOUNDS = '/settings/perfsuite/suite.json', '/art/sound/pfscold/starter.json'
local set = { enabled = true, hard = 1, volume = 1, battery = true, keep = true, sound = true }
local RPM = 60 / (2 * math.pi)           -- rad/s to rpm

local cars, ready, failed = {}, false, false
local age, sendIn, packs = 0, 0, nil

local function clamp(v, lo, hi) return math.max(lo, math.min(hi, v)) end
local function number(v, other) v = tonumber(v) if not v or v ~= v or v == math.huge or v == -math.huge then return other end return v end

-- Straight lines between { x, y } points.
local function line(points, x)
  if x <= points[1][1] then return points[1][2] end
  for i = 2, #points do
    local a, b = points[i - 1], points[i]
    if x <= b[1] then return a[2] + (b[2] - a[2]) * (x - a[1]) / (b[1] - a[1]) end
  end
  return points[#points][2]
end

local function take(t)
  if type(t) ~= 'table' then return end
  for k, old in pairs(set) do if type(t[k]) == type(old) and t[k] == t[k] then set[k] = t[k] end end
  set.hard, set.volume = clamp(set.hard, 0, 2), clamp(set.volume, 0, 2)
end

-- ---------------------------------------------------------------- the model. T is in degrees Celsius, rest in hours

-- Seconds of cranking until it fires on its own, at the speed the starter reaches at that temperature.
local CRANK = {
  injection = { { -40, 6 }, { -30, 4.2 }, { -20, 2.4 }, { -10, 1.6 }, { 0, 1.1 }, { 20, 0.7 }, { 60, 0.5 }, { 90, 0.45 } },
  carburettor = { { -40, 13 }, { -30, 9.5 }, { -20, 6.5 }, { -10, 4.2 }, { 0, 2.8 }, { 20, 1.5 }, { 60, 0.8 }, { 90, 0.6 } },
  diesel = { { -40, 12 }, { -30, 8.5 }, { -20, 5 }, { -10, 3 }, { 0, 1.9 }, { 20, 0.9 }, { 60, 0.6 }, { 90, 0.5 } },
}
-- What standing adds: fuel pressure that leaked away, or a float bowl that dried out.
local REST = {
  injection = { { 0.2, 0 }, { 8, 0.3 }, { 168, 0.8 }, { 720, 1.2 } },
  carburettor = { { 0.5, 0 }, { 8, 0.4 }, { 72, 1.8 }, { 168, 3.2 }, { 720, 4.5 } },
  diesel = { { 0.2, 0 }, { 8, 0.25 }, { 168, 0.9 }, { 720, 1.5 } },
}
-- Just parked hot: the heat of the block boils petrol out of the carburettor or makes vapour in the fuel lines.
local SOAK = { { 0.05, 0 }, { 0.2, 1 }, { 0.5, 1 }, { 1, 0 } }
local OIL = { { -40, 0.33 }, { -30, 0.44 }, { -20, 0.58 }, { -10, 0.69 }, { 0, 0.78 }, { 20, 0.9 }, { 40, 0.96 }, { 80, 1 } }      -- share of the cranking speed left by thick oil
local COLD_BATTERY = { { -40, 0.62 }, { -30, 0.72 }, { -20, 0.81 }, { 0, 0.93 }, { 20, 1 } }                                        -- and by a cold battery
local THICK = { { -40, 1.6 }, { -30, 1.15 }, { -20, 0.75 }, { 0, 0.32 }, { 20, 0.12 }, { 70, 0 } }                                  -- extra friction in the running engine

local function coldness(T) return clamp((60 - T) / 80, 0, 1.2) end

function M.nominal(e)   -- rpm a warm engine is cranked at
  local rpm = 285 - 30 * math.sqrt(clamp(e.litres, 0.2, 40))
  return math.max(rpm * (e.old and 0.88 or 1) * (e.kind == 'diesel' and 0.85 or 1), 110)
end

function M.speed(e, T, outside, charge)
  return M.nominal(e) * line(OIL, T) * line(COLD_BATTERY, outside) * (set.battery and 0.6 + 0.4 * math.sqrt(clamp(charge, 0, 1)) or 1)
end

function M.need(e, T, rest)
  local warm = line(CRANK[e.kind], 90)
  local more = line(CRANK[e.kind], T) - warm + line(REST[e.kind], rest)
  if T > 65 then more = more + line(SOAK, rest) * (e.kind == 'carburettor' and 1.7 or e.kind == 'injection' and 0.25 or 0) end
  return math.min(warm + more * set.hard, 18)
end

function M.preheat(T) return line({ { -20, 8 }, { 0, 5 }, { 20, 2 }, { 40, 0 } }, T) end   -- seconds the glow plugs want

-- Hours for the engine to lose two thirds of its warmth.
local function holds(e) return 0.9 * (e.litres / 3) ^ 0.4 end

-- ---------------------------------------------------------------- which engine it is

local function parts()
  local names = {}
  local function walk(node, depth)
    if type(node) ~= 'table' or depth > 30 then return end
    if type(node.chosenPartName) == 'string' and node.chosenPartName ~= '' then names[#names + 1] = { slot = tostring(node.id), name = node.chosenPartName:lower(), depth = depth } end
    for _, child in pairs(node.children or {}) do walk(child, depth + 1) end
  end
  walk(v and v.config and v.config.partsTree, 0)
  return names
end

-- 3.0, 1500 (cc) or 423 (cubic inches), as the game's parts are called
function M.litres(name)
  local l = tonumber(name:match('(%d%d?%.%d)'))
  if l and l > 0.2 and l < 40 then return l end
  local whole, part = name:match('_(%d)_(%d)$')   -- 1_6
  if whole then return tonumber(whole .. '.' .. part) end
  local cc = tonumber(name:match('_(%d%d%d%d%d?)$') or name:match('_(%d%d%d%d%d?)_'))
  if cc and cc >= 500 and cc <= 30000 then return cc / 1000 end
  local n = tonumber(name:match('_(%d%d%d)$') or name:match('_(%d%d%d)_'))
  if n and n >= 90 then return name:find('i3_') and n / 1000 or n * 0.016387 end
end

local OLD = { 'v8_19xy', 'v8p_1953', 'fh4_1929', 'box4_1960' }
-- Intakes with carburettors that don't say so in their part's name
local CARBURETTORS = { '^barstow_intake', '^bluebuck_intake', '^burnside_intake', '^moonhawk_intake', '^nine_intake', '^miramar_intake', '^midtruck_intake_petrol', '^autobello_intake', '^autobuggy_intake',
  '^lansdale_intake_[iv]%d$', '^lansdale_intake_v6_large$', '^van_intake_i6$', '^pickup_intake_i6_early' }

function M.identify(engine)
  local data = v and v.data and v.data[engine.name] or {}
  local params = engine.soundConfiguration and engine.soundConfiguration.engine and engine.soundConfiguration.engine.params or {}
  local sample = tostring(data.starterSample or ''):lower()
  local e = { hub = data.pfsSound, cylinders = math.floor(number(params.fundamentalFrequencyRPMCoef, 0) * 120 + 0.5), old = false, kind = 'injection' }
  local names, main = parts(), nil
  for _, p in ipairs(names) do
    if p.slot:find('engine$') and (not main or p.depth < main.depth) then main = p end
    if p.name:find('carb') or p.name:find('%dbbl') or p.name:find('sidedraft') then e.kind = 'carburettor' end
    for _, pattern in ipairs(CARBURETTORS) do if p.name:find(pattern) then e.kind = 'carburettor' end end
  end
  for _, s in ipairs(OLD) do if sample:find(s, 1, true) then e.kind, e.old = 'carburettor', true end end
  for _, p in ipairs(names) do if p.name:find('injection') or p.name:find('_itb') then e.kind = 'injection' end end
  local name = main and main.name or ''
  if data.pfsSound then e.kind, e.old = data.pfsSound == 'Big Block V8' and 'carburettor' or 'injection', false end   -- an engine made by the hub, in a car of any age
  if e.kind == 'carburettor' then e.old = true end
  if engine.requiredEnergyType == 'diesel' then e.kind, e.old = 'diesel', false end
  local friction = number(engine.initialFriction, number(data.friction, 16))
  e.litres = not data.pfsSound and M.litres(name) or clamp((friction - 6) / 3.2 * (e.kind == 'diesel' and 1.3 or 1), 0.4, 20)
  if e.cylinders < 1 or e.cylinders > 24 then e.cylinders = e.litres < 1 and 3 or e.litres < 2.6 and 4 or e.litres < 4 and 6 or 8 end
  e.inline = data.pfsSound == 'Tuner Straight Six' or (not data.pfsSound and (name:find('i%d') ~= nil or sample:find('>i%d') ~= nil) and not name:find('_[vf]%d'))
  return e
end

-- ---------------------------------------------------------------- heat and time

local HEAT = { 'engineBlockTemperature', 'cylinderWallTemperature', 'coolantTemperature', 'oilTemperature', 'exhaustTemperature' }
local function outside() return obj:getEnvTemperature() - 273.15 end
local function block(car) return number(car.engine.thermals and car.engine.thermals.engineBlockTemperature, outside()) end
local function oil(car) return number(car.engine.thermals and car.engine.thermals.oilTemperature, block(car)) end

local function readHeat(car)
  local r, t = {}, car.engine.thermals or {}
  for _, k in ipairs(HEAT) do r[k] = tonumber(t[k]) end
  return r
end
-- As it was, or cooled down over some hours.
local function writeHeat(car, heat, hours)
  local t, air = car.engine.thermals, outside()
  if not t or type(heat) ~= 'table' then return end
  local left = math.exp(-(hours or 0) / holds(car.e))
  for _, k in ipairs(HEAT) do
    local was = number(heat[k])
    if was and type(t[k]) == 'number' then t[k] = air + (clamp(was, -60, 900) - air) * (k == 'exhaustTemperature' and left ^ 6 or left) end
  end
end

local function stood(car, hours)
  car.rest = car.rest + hours
  car.charge = clamp(car.charge - 0.004 * hours / 24, 0.25, 1)
end

local function running(car) return car.engine.outputAV1 > car.engine.starterMaxAV * 0.8 and car.engine.ignitionCoef > 0 and car.engine.starterEngagedCoef <= 0 end

-- ---------------------------------------------------------------- the starter's sound

local function gainOf(car, which)
  local c = car.engine.soundConfiguration and car.engine.soundConfiguration[which]
  return number(c and c.params and c.params.main_gain, 0)
end

-- The recording made for this engine of the hub, or else the one of an engine with as many cylinders in the same layout that is closest in size.
function M.recording(list, e)
  if not list or e.kind == 'diesel' then return end
  local best, far
  for _, p in ipairs(list) do
    if e.hub and p.engine == e.hub then return p end
    if p.cylinders == e.cylinders and (p.inline ~= false) == e.inline then
      local d = math.abs(math.log(clamp(number(p.litres, e.litres), 0.1, 40) / e.litres))
      if not far or d < far then best, far = p, d end
    end
  end
  return best
end

local function choosePack(car)
  local misc = car.engine.engineMiscSounds
  if not misc or car.crank then return end
  local use = set.sound and M.recording(packs, car.e) or nil
  if not use then
    if car.pack then misc.starterSoundEngine, car.pack, car.take = car.was.sound, nil, nil end
    return
  end
  if not use.ids then
    use.ids = {}
    for i, f in ipairs(use.files) do use.ids[i] = obj:createSFXSource2(f.file, 'AudioDefaultLoop3D', 'pfsCold' .. i, car.engine.engineNodeID, 0) end
    if use.tail then use.tailId = obj:createSFXSource2(use.tail, 'AudioDefault3D', 'pfsColdTail', car.engine.engineNodeID, 0) end
  end
  -- The take that was made for the speed it is going to turn at. It has to be in place before the key turns: the engine itself plays it.
  local rpm, best = M.speed(car.e, oil(car), outside(), car.charge), 1
  for i, f in ipairs(use.files) do if math.abs(math.log(f.rpm / rpm)) < math.abs(math.log(use.files[best].rpm / rpm)) then best = i end end
  if car.take ~= best or car.pack ~= use then
    car.pack, car.take, misc.starterSoundEngine = use, best, use.ids[best]
  end
end

local function starterSound(car, rpm)
  local misc = car.engine.engineMiscSounds
  if not misc then return end
  local loud = set.volume * (0.85 + 0.15 * clamp(rpm / M.nominal(car.e), 0, 1))
  if car.pack then
    obj:setVolumePitchCT(misc.starterSoundEngine, loud * number(car.pack.volume, 1), clamp(rpm / car.pack.files[car.take].rpm, 0.75, 1.35), 1, 0)
    if misc.starterSoundExhaust then obj:setVolumePitchCT(misc.starterSoundExhaust, 0, 1, 0, 0) end
    return
  end
  -- The game's recordings are of warm engines. Slower, they get lower as well, but less than a tape would.
  local pitch = clamp((rpm / M.nominal(car.e)) ^ 0.7, 0.5, 1.2)
  obj:setVolumePitchCT(misc.starterSoundEngine, number(misc.starterVolume, 1) * loud, pitch, gainOf(car, 'engine'), 0)
  if misc.starterSoundExhaust then obj:setVolumePitchCT(misc.starterSoundExhaust, number(misc.starterVolumeExhaust, 1) * loud, pitch, gainOf(car, 'exhaust'), 0) end
end

-- ---------------------------------------------------------------- one start

local function begin(car)
  local e, T, engine = car.e, block(car), car.engine
  local need = M.need(e, T, car.rest)
  local c = {
    time = 0, done = 0, fires = 0, angle = math.random() * 6.28, beat = 0, kick = 0, cold = coldness(T), T = T,
    speed = M.speed(e, oil(car), outside(), 1), need = need * (0.88 + 0.24 * math.random()), pumps = 0, gas = 1,
  }
  if car.credit then c.need = math.max(c.need * (1 - car.credit), 0.35) end   -- it has fired already: warm and wet inside
  -- Cold on a choke, it often fires, runs a moment and dies.
  local chance = e.kind == 'carburettor' and (T < 8 or car.rest > 100) and 0.08 + 0.3 * c.cold or e.kind == 'injection' and T < -18 and 0.15 or 0
  c.dies = not car.credit and set.hard > 0 and math.random() < chance * math.min(set.hard, 1.5)
  car.crank, car.count = c, car.count + 1
  M.last = c
  log('I', 'pfsCold', string.format('Start %d: %d cylinders, %.1f L, %s, block %.0f C, stood %.1f h, battery %.0f%%. Expecting %.1f s at %.0f rpm', car.count, e.cylinders, e.litres, e.kind, T, car.rest,
    car.charge * 100, c.need, M.speed(e, oil(car), outside(), car.charge)))
end

local function giveBack(car)
  local engine = car.engine
  engine.starterTorque, engine.invStarterMaxAV = car.was.torque, car.was.inv
end

-- Puts an exact torque on the starter. The game multiplies it by one minus speed times inv; that product also dims the lights.
local function starter(engine, torque, dim)
  engine.invStarterMaxAV = dim / math.max(engine.outputAV1, 6)
  engine.starterTorque = torque / math.max(1 - engine.outputAV1 * engine.invStarterMaxAV, 0.1)
end

local function cranking(car, dt)
  local engine, c, e = car.engine, car.crank, car.e
  local speed = engine.outputAV1
  c.time = c.time + dt
  c.kick = c.kick * math.exp(-dt / 0.09)
  if set.battery then car.charge = clamp(car.charge - dt * 0.0035 * (1 + c.cold) * clamp(e.litres / 3, 0.6, 2.5), 0.25, 1) end

  local aim = M.speed(e, oil(car), outside(), car.charge) / RPM
  local drag, inertia = math.abs(number(engine.frictionTorque, 0)), engine.inertia
  local strongest = math.max(car.was.torque * 1.5, drag * 3)

  if not c.caught then
    -- The engine waits for this script, not for the game's half second. Let go of the key before it fires and it stays off.
    engine.starterThrottleKillCoef, engine.starterThrottleKillTimer = 0, 10
    c.angle = c.angle + speed * dt
    -- Slower against every compression, faster after it. Fewer cylinders and a colder engine make it lumpier.
    local lump = clamp(0.6 / e.cylinders + 0.03, 0.06, 0.25) * (1 + 0.6 * c.cold) * (e.kind == 'diesel' and 1.25 or 1)
    local wanted = aim * (1 - math.exp(-c.time / (0.07 + 0.1 * c.cold))) * (1 - lump * math.cos(c.angle * e.cylinders / 2)) + c.kick
    starter(engine, clamp(drag + inertia * (wanted - speed) / 0.05, 0, strongest), clamp(0.75 - 0.35 * math.min(c.time / 0.25, 1) + 0.2 * c.cold, 0, 0.85))

    -- What brings it closer to starting
    local rate = clamp(speed / math.max(c.speed / RPM, 1), 0, 1.3)
    if e.kind == 'diesel' and c.T < 40 then rate = rate * (0.6 + 0.4 * clamp(car.glow / math.max(M.preheat(c.T), 0.1), 0, 1)) end
    local gas = number(electrics.values.throttle, 0)
    if e.kind == 'carburettor' then
      if gas > 0.3 and c.gas <= 0.3 then
        c.pumps = c.pumps + 1
        if c.pumps == 1 and c.cold > 0.4 then c.done = c.done + 0.12 * c.need elseif c.pumps == 5 then c.need = c.need + 3 * set.hard c.flooded = true end   -- one stroke helps, five drown it
      end
      if c.flooded and gas > 0.9 then rate = rate * 2 end
    end
    c.gas = gas
    c.done = c.done + rate * dt

    -- Single cylinders fire before all of them do.
    local beat = math.floor(c.angle * e.cylinders / (4 * math.pi))
    if beat ~= c.beat then
      c.beat = beat
      local near = (c.done / c.need - 0.55) / 0.45
      if near > 0 and c.need > 0.9 and math.random() < 0.05 + 0.4 * near * near then
        c.kick = math.min(c.kick + aim * (0.25 + 0.4 * math.random()), aim)
        c.fires, car.loud = c.fires + 1, 0.95
      end
    end
    if c.done >= c.need then
      c.caught, c.after = true, 0
      engine.starterThrottleKillCoef, engine.starterThrottleKillTimer = 1, 0
      log('I', 'pfsCold', string.format('Caught after %.1f s, %d single fires', c.time, c.fires))
    end
  end

  if c.caught then
    -- It pulls itself up through the speeds where the game gives it no torque. Cold, that takes longer.
    c.after = c.after + dt
    local up = clamp(drag + inertia * (engine.idleAV / (0.45 + 0.5 * c.cold)), 0, strongest)
    if engine.starterEngagedCoef > 0 then starter(engine, up, 0.3)
    elseif speed < engine.idleAV * 0.6 and c.after < 2 then engine.nitrousOxideTorque = up end
  end
end

local function letGo(car)   -- the key was released, or the engine ran away from the starter
  local c, engine = car.crank, car.engine
  giveBack(car)
  if c.caught then
    if engine.outputAV1 > engine.idleAV * 0.6 then
      car.run, car.crank = { time = 0, cold = c.cold, dies = c.dies and 0.5 + 0.6 * math.random() or nil }, nil
    elseif c.after > 2 or engine.ignitionCoef <= 0 then car.crank, car.credit = nil, 0.5 end
    return
  end
  engine.starterThrottleKillCoef, engine.starterThrottleKillTimer = 1, 0
  if engine.outputAV1 < engine.idleAV * 0.3 then engine.idleThrottle, engine.idleThrottleTarget = 0, 0 end
  car.credit = clamp(c.done / c.need * 0.6, 0, 0.6)
  if car.pack and car.pack.tailId and c.time > 0.4 then
    obj:setVolumePitchCT(car.pack.tailId, number(car.pack.volume, 1) * set.volume, 1, 1, 0)
    obj:cutSFX(car.pack.tailId) obj:playSFX(car.pack.tailId)
  end
  car.crank = nil
end

-- ---------------------------------------------------------------- the first minutes

local function own(engine, key, mine, value, none)   -- values others may set as well: theirs wins
  if engine[key] == none or engine[key] == mine[key] then engine[key], mine[key] = value, value end
end

local function idle(car, on)
  local engine, cold = car.engine, coldness(block(car))
  local r = car.run
  if not on or cold < 0.03 then
    own(engine, 'idleAVOverwrite', car.mine, 0, 0) own(engine, 'maxIdleThrottleOverwrite', car.mine, 0, 0)
    return
  end
  local e = car.e
  local up = (e.kind == 'carburettor' and 0.85 or e.kind == 'injection' and 0.5 or 0.18) * cold
  if r then up = up + 0.2 * cold * math.exp(-r.time / 8) end
  own(engine, 'idleAVOverwrite', car.mine, engine.idleAV * (1 + up), 0)
  own(engine, 'maxIdleThrottleOverwrite', car.mine, clamp(engine.maxIdleThrottle + 0.35 * cold, 0, 0.8), 0)
end

local function thickOil(car, on)
  local engine = car.engine
  if engine.wearFrictionCoef ~= car.mine.wearFrictionCoef then car.wear = number(engine.wearFrictionCoef, 1) end
  local more = on and 1 + line(THICK, oil(car)) or 1
  -- The game seizes an engine whose friction is above what it makes at idle. Stay far from that.
  local torque = number(engine.torqueCurve and engine.torqueCurve[math.floor(engine.idleAV * RPM)], 0)
  local bare = engine.friction * car.wear * number(engine.damageFrictionCoef, 1)
  if bare > 0 then more = clamp(more, 1, math.max(1, 0.35 * torque / bare)) end
  car.mine.wearFrictionCoef = car.wear * more
  engine.wearFrictionCoef = car.mine.wearFrictionCoef
end

local ROUGH = { injection = { 1.5, 7, 0.03, 0.1 }, carburettor = { 4, 22, 0.05, 0.2 }, diesel = { 2, 12, 0.03, 0.18 } }   -- seconds, more when cold, share of misfires, more when cold
local function rough(car, dt)
  local engine, r = car.engine, car.run
  r.time = r.time + dt
  if r.dies and r.time > r.dies then
    engine:cutIgnition(0.05)
    if engine.outputAV1 < engine.starterMaxAV * 0.5 then
      engine.starterThrottleKillCoef = 1
      car.run, car.credit = nil, 0.7
      log('I', 'pfsCold', 'It fired and died')
    end
    return
  end
  local f = ROUGH[car.e.kind]
  local left = 1 - r.time / (f[1] + f[2] * r.cold)
  if left <= 0 then return end
  car.angle = (car.angle or 0) + engine.outputAV1 * dt
  local beat = math.floor(car.angle * car.e.cylinders / (4 * math.pi))
  if beat ~= car.beat then
    car.beat = beat
    -- Only near idle: with the pedal down it clears its throat, and the game would make flames of it.
    local speed = engine.outputAV1
    if speed > engine.idleAV * 0.8 and speed < engine.idleAV * 1.9 and math.random() < (f[3] + f[4] * r.cold) * left * math.min(set.hard, 1.5) then
      -- A light engine drops faster, so its stumbles are shorter: it should shake, not stall.
      local most = 0.13 * engine.idleAV * engine.inertia / math.max(math.abs(engine.frictionTorque), 1)
      engine:cutIgnition(math.min(clamp(4 * math.pi / car.e.cylinders / speed, 0.015, 0.06) * 1.5, most))
    end
  end
end

-- A hundred times a second, from the engine's own steps.
local function step(car, dt)
  local engine = car.engine
  if engine.isDisabled or engine.isBroken then
    if car.crank then giveBack(car) car.crank = nil end
    return
  end
  if engine.starterEngagedCoef > 0 and not car.crank then car.run = nil begin(car) end
  if car.crank then
    if engine.starterEngagedCoef > 0 or car.crank.caught then cranking(car, dt) end
    if engine.starterEngagedCoef <= 0 then letGo(car) end
  elseif car.run then
    if running(car) or car.run.dies then rough(car, dt) else car.run = nil end
  end
end

-- ---------------------------------------------------------------- attaching it to the car

local function guard(f, ...)
  if failed then return end
  local ok, err = pcall(f, ...)
  if ok then return end
  failed = true
  M.error = tostring(err)
  log('E', 'pfsCold', 'Engine starts are the game\'s own again: ' .. M.error)
  M.detach()
end

local function attach()
  for _, engine in pairs(powertrain.getDevicesByCategory('engine') or {}) do
    if engine.type == 'combustionEngine' and engine.starterTorque and engine.invStarterMaxAV and engine.updateFixedStep and engine.outputAV1 then
      local misc = engine.engineMiscSounds or {}
      local car = { engine = engine, e = M.identify(engine), rest = 12, charge = 1, glow = 0, count = 0, loud = 1, wear = 1, mine = { idleAVOverwrite = 0, maxIdleThrottleOverwrite = 0 },
        was = { torque = engine.starterTorque, inv = engine.invStarterMaxAV, step = engine.updateFixedStep, sounds = engine.updateSounds, sound = misc.starterSoundEngine } }
      if block(car) > outside() + 25 then car.rest = 0.1 end   -- the game was told to start cars warm
      engine.updateFixedStep = function(device, dt) car.was.step(device, dt) guard(step, car, dt) end
      if engine.updateSounds then
        engine.updateSounds = function(device, dt)
          -- Turned by the starter it only puffs; every cylinder that fires is heard.
          local c = car.crank
          if c and not c.caught then
            car.loud = 0.1 + (car.loud - 0.1) * math.exp(-dt / 0.11)
            device.engineVolumeCoef = number(device.engineVolumeCoef, 1) * clamp(car.loud, 0, 1)
          else car.loud = 1 end
          car.was.sounds(device, dt)
        end
      end
      cars[#cars + 1] = car
    end
  end
end

function M.detach()
  for _, car in ipairs(cars) do
    local engine, was = car.engine, car.was
    engine.updateFixedStep, engine.updateSounds = was.step, was.sounds
    pcall(function()
      giveBack(car)
      if engine.wearFrictionCoef == car.mine.wearFrictionCoef then engine.wearFrictionCoef = car.wear end
      idle(car, false)
      if car.crank and not car.crank.caught then engine.starterThrottleKillTimer = 0.3 end
      if engine.engineMiscSounds and car.pack then engine.engineMiscSounds.starterSoundEngine = was.sound end
    end)
  end
  cars = {}
end

-- The same car, for what is remembered about it: its model and its engine.
local function key()
  local e = cars[1].e
  return string.format('%s|%s|%d|%.1f|%s', tostring(v and v.data and v.data.vehicleDirectory or v and v.vehicleDirectory or ''), cars[1].engine.name, e.cylinders, e.litres, e.kind):gsub('[^%w%./|_%-]', '')
end

local function toGame(call, ...)   -- to pfs/cold.lua, if it is there
  obj:queueGameEngineLua(string.format("local c = rawget(_G, 'pfs_cold') if c then c.%s(%d, %s) end", call, objectId, table.concat({ ... }, ', ')))
end

local function remember()
  local car = cars[1]
  if not car or not set.keep then return end
  local t = {}
  for k, x in pairs(readHeat(car)) do t[#t + 1] = string.format('%s = %.1f', k, x) end
  toGame('keep', string.format('%q', key()), string.format('{ rest = %.4f, charge = %.3f, heat = { %s } }', running(car) and 0 or car.rest, car.charge, table.concat(t, ', ')))
end

local function start()
  local saved = jsonReadFile(SETTINGS)
  take(type(saved) == 'table' and saved.cold)
  local list = jsonReadFile(SOUNDS)
  packs = type(list) == 'table' and type(list.sounds) == 'table' and list.sounds or nil
  ready = true
  if not set.enabled then return end
  attach()
  if cars[1] then toGame('arrive', string.format('%q', key()), tostring(age < 6)) end
end

-- ---------------------------------------------------------------- the game's calls

-- From pfs/cold.lua: what the car was like when it was last here, and whether it should wait with its engine off.
function M.arrive(was, off)
  guard(function()
    local car = cars[1]
    if not car then return end
    if type(was) == 'table' and set.keep then
      local hours = math.max(number(was.hours, 0), 0)
      writeHeat(car, was.heat, hours)
      car.rest, car.charge = math.max(number(was.rest, 0), 0), clamp(number(was.charge, 1), 0.25, 1)
      stood(car, hours)
    end
    if off and running(car) and number(electrics.values.wheelspeed, 0) < 1 then electrics.setIgnitionLevel(0) end
  end)
end

-- "Let it stand": as if it had been parked for some hours.
function M.stand(hours)
  hours = clamp(number(hours, 0), 0, 24 * 60)
  guard(function()
    if not cars[1] then return end
    electrics.setIgnitionLevel(0)
    for _, car in ipairs(cars) do car.stand, car.credit = hours, nil end
  end)
end

function M.set(values)
  local was = set.enabled
  take(values)
  if not ready or failed then return end
  if set.enabled ~= was then
    if set.enabled then guard(attach) else M.detach() end
  end
end

function M.tell()   -- for the menu
  local car = cars[1]
  if not car then toGame('told', 'nil') return end
  local e, T = car.e, block(car)
  toGame('told', string.format('{ cylinders = %d, inline = %s, litres = %.1f, kind = %q, block = %.1f, oil = %.1f, outside = %.1f, rest = %.4f, charge = %.3f, running = %s, need = %.2f, rpm = %.0f, recorded = %q }',
    e.cylinders, tostring(e.inline), e.litres, e.kind, T, oil(car), outside(), car.rest, car.charge, tostring(running(car)), M.need(e, T, car.rest), M.speed(e, oil(car), outside(), car.charge), car.pack and tostring(car.pack.name or 'yes') or ''))
end

local function frame(car, dt)
  local engine = car.engine
  if car.heat then writeHeat(car, car.heat) car.heat = nil end   -- after a reset
  local on = running(car)
  if on then
    if not car.on then car.credit = nil end
    car.rest, car.charge = 0, clamp(car.charge + dt * 0.0012, 0, 1)
  else
    car.rest = car.rest + dt / 3600
    if car.stand and engine.outputAV1 < 5 then
      writeHeat(car, readHeat(car), car.stand)
      stood(car, car.stand)
      car.stand = nil
      remember()
    end
  end
  if car.on ~= on then car.on = on remember() end
  -- Glow plugs are on with the ignition, and stay warm a moment.
  local level = number(electrics.values.ignitionLevel, 0)
  car.glow = clamp(car.glow + (level >= 2 and dt or -dt * 0.2), 0, 10)
  if car.e.kind == 'diesel' and level == 2 and not on and not car.crank and engine.outputAV1 < 1 and set.hard > 0 and playerInfo.firstPlayerSeated then
    local left = M.preheat(block(car)) - car.glow
    if left > 0 then car.glowing = true guihooks.message('Glow plugs: ' .. math.ceil(left) .. ' s', 1, 'pfsCold')
    elseif car.glowing then car.glowing = nil guihooks.message('Glow plugs are hot', 2, 'pfsCold') end
  end
  thickOil(car, true)
  idle(car, on)
  if car.crank and engine.starterEngagedCoef > 0 then
    car.shown = (car.shown or 0) + (engine.outputAV1 * RPM - (car.shown or 0)) * math.min(dt / 0.06, 1)
    starterSound(car, car.shown)
  else
    car.shown = 0
    choosePack(car)
  end
end

function M.updateGFX(dt)
  if failed or dt <= 0 then return end
  age = age + dt
  -- Traffic keeps the game's own starts until somebody sits in the car.
  if not ready then
    if playerInfo and playerInfo.anyPlayerSeated then guard(start) end
    return
  end
  if #cars == 0 then return end
  for _, car in ipairs(cars) do guard(frame, car, dt) end
  sendIn = sendIn + dt
  if sendIn > 20 then sendIn = 0 guard(remember) end
end

-- Comes before the game resets the engine: its warmth goes over to the car that comes back.
function M.onReset()
  for _, car in ipairs(cars) do
    if set.keep and not car.heat then car.heat = readHeat(car) end
    giveBack(car)
    car.crank, car.run, car.stand, car.credit = nil, nil, nil, nil
    car.mine.idleAVOverwrite, car.mine.maxIdleThrottleOverwrite = 0, 0
  end
end

M.cars = function() return cars end   -- for the tests
return M
