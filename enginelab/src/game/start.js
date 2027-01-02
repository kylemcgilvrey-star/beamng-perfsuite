// The second script in every mod: how an engine from Engine Lab starts, runs while it is cold, and gets hot. The numbers come from src/core/cold.js.
// Grown out of the hub's engine starts (mod/lua/vehicle/extensions/auto/pfsCold.lua), which it takes its own engines over from where that is installed.
export default String.raw`-- Comes with every engine from Engine Lab: cold starts by the weather and the warmth of the engine, and an exhaust that gets as hot as it should.
-- What an engine needs is in its part, as it was set in the app. No other engine is touched.
local M = {}
local KEY = 'engineLabKey'
local RPM = 60 / (2 * math.pi)           -- rad/s to rpm
local cars, ready, failed = {}, false, false

local function clamp(x, a, b) return math.max(a, math.min(b, x)) end
local function number(x, other) x = tonumber(x) if not x or x ~= x or x == math.huge or x == -math.huge then return other end return x end
-- Straight lines between { x, y } points.
local function line(points, x)
  if x <= points[1][1] then return points[1][2] end
  for i = 2, #points do
    local a, b = points[i - 1], points[i]
    if x <= b[1] then return a[2] + (b[2] - a[2]) * (x - a[1]) / (b[1] - a[1]) end
  end
  return points[#points][2]
end

-- kind=injection;need=-40:6.1,-30:4.3 ... The game would take a table of tables for one of its own with a head.
function M.read(text)
  local e = {}
  for k, x in tostring(text or ''):gmatch('(%w+)=([^;]*)') do
    if x:find(':', 1, true) then
      local t = {}
      for a, b in x:gmatch('([-%d.]+):([-%d.]+)') do t[#t + 1] = { tonumber(a), tonumber(b) } end
      e[k] = t
    else e[k] = tonumber(x) or x end
  end
  if type(e.need) ~= 'table' or type(e.speed) ~= 'table' or not e.need[1] or not e.speed[1] then return nil end
  return e
end

-- Extra friction in the running engine from thick oil
local THICK = { { -40, 1.6 }, { -30, 1.15 }, { -20, 0.75 }, { 0, 0.32 }, { 20, 0.12 }, { 70, 0 } }
local function coldness(T) return clamp((60 - T) / 80, 0, 1.2) end

-- ---------------------------------------------------------------- heat

local HEAT = { 'engineBlockTemperature', 'cylinderWallTemperature', 'coolantTemperature', 'oilTemperature', 'exhaustTemperature' }
local function outside() return obj:getEnvTemperature() - 273.15 end
-- Some cars have no heat in them at all. Their engines warm up here.
local function block(car) return car.own or number(car.engine.thermals and car.engine.thermals.engineBlockTemperature, outside()) end
local function oil(car) return car.own or number(car.engine.thermals and car.engine.thermals.oilTemperature, block(car)) end
local function running(car) return car.engine.outputAV1 > car.engine.starterMaxAV * 0.8 and car.engine.ignitionCoef > 0 and car.engine.starterEngagedCoef <= 0 end

local function readHeat(car)
  local r, t = {}, car.engine.thermals or {}
  for _, k in ipairs(HEAT) do r[k] = tonumber(t[k]) end
  return r
end
local function writeHeat(car, heat)
  local t = car.engine.thermals
  for _, k in ipairs(HEAT) do
    local was = number(heat[k])
    if t and was and type(t[k]) == 'number' then t[k] = clamp(was, -60, 900) end
  end
end

-- The game warms the exhaust as one lump of steel under the whole car. It would lose its heat with the fourth power of its
-- temperature, and never get hotter than a kitchen oven. Here it is the header: it goes towards what the app measured at this speed and load.
local function heat(car, dt, on)
  local engine, t, e = car.engine, car.engine.thermals, car.e
  local air = outside()
  if car.own then
    car.own = car.own + ((on and 88 or air) - car.own) * (1 - math.exp(-dt / (on and 200 or 2400)))
    return
  end
  if type(t.exhaustTemperature) == 'number' and e.hot and e.hot[1] then
    local load = clamp(number(engine.engineLoad, 0), 0, 1)
    local goal = on and air + (line(e.hot, engine.outputAV1 * RPM) - air) * (0.38 + 0.62 * load ^ 0.7) or air
    local is, slow = car.pipe or t.exhaustTemperature, number(e.slow, 20)
    car.pipe = is + (goal - is) * (1 - math.exp(-dt / (not on and slow * 9 or goal > is and slow or slow * 2)))
    t.exhaustTemperature = car.pipe
  end
  if not on then return end
  -- The oil of a strong engine gets hotter than that of the engine this car came with. It brings a cooler of its own.
  if type(t.oilTemperature) == 'number' and t.oilTemperature > 125 then t.oilTemperature = t.oilTemperature - (t.oilTemperature - 125) * (1 - math.exp(-dt / 4)) end
  -- A radiator that belongs to a small engine would boil behind a big one. As long as nothing leaks, this engine brings the cooling it needs.
  local leaks = damageTracker and damageTracker.getDamage and damageTracker.getDamage('engine', 'radiatorLeak')
  local waste = number(e.waste, 0) * 1000
  if leaks or waste <= 0 then return end
  if type(t.coolantTemperature) == 'number' and type(t.additionalCoolantEnergyPerStep) == 'number' then
    local over = t.coolantTemperature - (car.thermostat + 8)
    if over > 0 then t.additionalCoolantEnergyPerStep = t.additionalCoolantEnergyPerStep - waste * clamp(over / 10, 0, 1.5) * dt end
  elseif type(t.engineBlockTemperature) == 'number' then   -- cooled by air
    if t.engineBlockTemperature > 118 then t.engineBlockTemperature = t.engineBlockTemperature - (t.engineBlockTemperature - 118) * (1 - math.exp(-dt / 2)) end
    if type(t.cylinderWallTemperature) == 'number' then t.cylinderWallTemperature = math.min(t.cylinderWallTemperature, math.max(145, t.engineBlockTemperature + 5)) end
  end
end

-- ---------------------------------------------------------------- the starter's sound

local function starterSound(car, rpm)
  local misc = car.engine.engineMiscSounds
  if not misc or not misc.starterSoundEngine then return end
  local usual = line(car.e.speed, 60)
  local pitch, loud = car.e.every and car.crank and car.crank.tempo or clamp(rpm / math.max(car.recorded, 60), 0.5, 1.35), 0.85 + 0.15 * clamp(rpm / usual, 0, 1)
  local c = car.engine.soundConfiguration and car.engine.soundConfiguration.engine
  obj:setVolumePitchCT(misc.starterSoundEngine, number(misc.starterVolume, 1) * loud, pitch, number(c and c.params and c.params.main_gain, 0), 0)
end

-- ---------------------------------------------------------------- one start

local function begin(car)
  local e, T = car.e, block(car)
  local need = line(e.need, T)
  local c = { time = 0, done = 0, fires = 0, angle = math.random() * 6.28, beat = 0, kick = 0, cold = coldness(T), T = T, speed = line(e.speed, oil(car)), need = math.max(need * (0.88 + 0.24 * math.random()), 0.3) }
  if car.credit then c.need = math.max(c.need * (1 - car.credit), 0.35) end   -- it has fired already: warm and wet inside
  if e.every then   -- a kick starter: it fires at the start of a kick, never between two
    c.tempo = math.max(0.5, (c.speed / math.max(car.recorded, 60)) ^ 0.8)
    c.kicks = math.max(1, math.ceil((c.need - 0.2) / e.every))
    c.need = (c.kicks - 1) * e.every + 0.2
  end
  c.dies = not car.credit and math.random() < line(e.dies or { { 0, 0 } }, T)
  car.crank, car.run = c, nil
  M.last = c
  log('I', 'engineLab', string.format('Starts at %.0f C: about %.1f s at %.0f rpm%s', T, c.need, c.speed, c.dies and ', and it will not stay on' or ''))
end

local function giveBack(car) car.engine.starterTorque, car.engine.invStarterMaxAV = car.was.torque, car.was.inv end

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
  local aim = c.speed / RPM
  local drag, inertia = math.abs(number(engine.frictionTorque, 0)), engine.inertia
  local strongest = math.max(car.was.torque * 1.5, drag * 3)
  if not c.caught then
    -- The engine waits for this script, not for the game's half second. Let go of the key before it fires and it stays off.
    engine.starterThrottleKillCoef, engine.starterThrottleKillTimer = 0, 10
    c.angle = c.angle + speed * dt
    -- Slower against every compression, faster after it. Fewer cylinders and a colder engine make it lumpier.
    local lump = clamp(0.6 / e.cylinders + 0.03, 0.06, 0.25) * (1 + 0.6 * c.cold) * (e.kind == 'diesel' and 1.25 or 1)
    local wanted = aim * (1 - math.exp(-(e.every and c.time * c.tempo % e.every or c.time) / (0.07 + 0.1 * c.cold))) * (1 - lump * math.cos(c.angle * e.cylinders / 2)) + c.kick
    local push = not e.every or c.time * c.tempo % e.every < number(e.stroke, 0.3)   -- between two kicks nothing turns it
    starter(engine, push and clamp(drag + inertia * (wanted - speed) / 0.05, 0, strongest) or 0, e.every and 0 or clamp(0.75 - 0.35 * math.min(c.time / 0.25, 1) + 0.2 * c.cold, 0, 0.85))
    c.done = e.every and c.time * c.tempo or c.done + clamp(speed / math.max(aim, 1), 0, 1.3) * dt
    -- Single cylinders fire before all of them do.
    local beat = math.floor(c.angle * e.cylinders / (4 * math.pi))
    if beat ~= c.beat then
      c.beat = beat
      local near = (c.done / c.need - 0.55) / 0.45
      if push and near > 0 and c.need > 0.9 and math.random() < 0.05 + 0.4 * near * near then
        c.kick = math.min(c.kick + aim * (0.25 + 0.4 * math.random()), aim)
        c.fires, car.loud = c.fires + 1, 0.95
      end
    end
    if c.done >= c.need then
      c.caught, c.after = true, 0
      engine.starterThrottleKillCoef, engine.starterThrottleKillTimer = 1, 0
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
      car.run, car.crank = { time = 0, cold = c.cold, dies = c.dies and 0.5 + 0.7 * math.random() or nil }, nil
      if not car.run.dies then car.credit = nil end
    elseif c.after > 2 or engine.ignitionCoef <= 0 then car.crank, car.credit = nil, 0.5 end
    return
  end
  engine.starterThrottleKillCoef, engine.starterThrottleKillTimer = 1, 0
  if engine.outputAV1 < engine.idleAV * 0.3 then engine.idleThrottle, engine.idleThrottleTarget = 0, 0 end
  car.credit = clamp(c.done / c.need * 0.6, 0, 0.6)
  car.crank = nil
end

-- ---------------------------------------------------------------- the first minutes

local function own(engine, key, mine, value, none)   -- values others may set as well: theirs wins
  if engine[key] == none or engine[key] == mine[key] then engine[key], mine[key] = value, value end
end

local function idle(car, on, dt)
  local engine, T = car.engine, block(car)
  local cold, up = coldness(T), line(car.e.idle or { { 0, 0 } }, T)
  -- A stumble takes the spark away for a blink. That is not an engine that was switched off.
  car.away = on and 0 or (car.away or 1) + (dt or 1)
  on = on or car.away < 0.4 and not car.crank and car.engine.outputAV1 > car.engine.starterMaxAV * 0.5
  if not on or up < 0.01 then
    own(engine, 'idleAVOverwrite', car.mine, 0, 0) own(engine, 'maxIdleThrottleOverwrite', car.mine, 0, 0)
    if not on then car.ran = 0 end
    return
  end
  -- It races for a moment after the start, and half of it goes within the first minutes.
  car.ran = (car.ran or 0) + dt
  up = up * (0.5 + 0.5 * math.exp(-car.ran / 80) + 0.35 * math.exp(-car.ran / 6))
  own(engine, 'idleAVOverwrite', car.mine, engine.idleAV * (1 + up), 0)
  own(engine, 'maxIdleThrottleOverwrite', car.mine, clamp(engine.maxIdleThrottle + 0.35 * math.max(cold, up), 0, 0.8), 0)
end

local function thickOil(car, on)
  local engine = car.engine
  if engine.wearFrictionCoef ~= car.mine.wearFrictionCoef then car.wear = number(engine.wearFrictionCoef, 1) end
  local more = on and 1 + line(THICK, oil(car)) * number(car.e.oil, 1) or 1
  -- The game seizes an engine whose friction is above what it makes at idle. Stay far from that.
  local torque = number(engine.torqueCurve and engine.torqueCurve[math.floor(engine.idleAV * RPM)], 0)
  local bare = engine.friction * car.wear * number(engine.damageFrictionCoef, 1)
  if bare > 0 then more = clamp(more, 1, math.max(1, 0.35 * torque / bare)) end
  car.mine.wearFrictionCoef = car.wear * more
  engine.wearFrictionCoef = car.mine.wearFrictionCoef
end

local function pressed(engine)
  local e = electrics and electrics.values
  return math.max(number(e and e.throttle, 0), number(e and e.throttle_input, 0)) > 0.04
end

local function rough(car, dt)
  local engine, r, e = car.engine, car.run, car.e
  r.time = r.time + dt
  -- With the pedal down it clears its throat and pulls. Nothing takes the spark away from a driver who asks for power.
  if pressed(engine) then r.dies = nil return end
  if r.dies and r.time > r.dies then
    engine:cutIgnition(0.05)
    if engine.outputAV1 < engine.starterMaxAV * 0.5 then
      engine.starterThrottleKillCoef = 1
      car.run, car.credit = nil, 0.6
      log('I', 'engineLab', 'It fired and died')
    end
    return
  end
  local T = block(car)
  if T > 60 then car.run = nil return end
  local left = clamp(1 - r.time / (number(e.clear, 15) * (0.3 + r.cold)), 0, 1)
  local first, later = line(e.missFirst or { { 0, 0 } }, T), line(e.missLater or { { 0, 0 } }, T)
  local share = later + (first - later) * left
  car.angle = (car.angle or 0) + engine.outputAV1 * dt
  local beat = math.floor(car.angle * e.cylinders / (4 * math.pi))
  if beat ~= car.beat then
    car.beat = beat
    -- Only near idle: the game would make flames of it.
    local speed, goal = engine.outputAV1, math.max(engine.idleAV, number(engine.idleAVOverwrite, 0))
    if speed > goal * 0.75 and speed < goal * 1.6 and math.random() < share then
      -- A light engine drops faster, so its stumbles are shorter: it should shake, not stall.
      local most = 0.13 * engine.idleAV * engine.inertia / math.max(math.abs(number(engine.frictionTorque, 0)), 1)
      engine:cutIgnition(math.min(clamp(4 * math.pi / e.cylinders / speed, 0.015, 0.06) * 1.5, most))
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
  if engine.starterEngagedCoef > 0 and not car.crank then begin(car) end
  if car.crank then
    if engine.starterEngagedCoef > 0 or car.crank.caught then cranking(car, dt) end
    if engine.starterEngagedCoef <= 0 then letGo(car) end
  elseif car.run then
    if running(car) or car.run.dies then rough(car, dt) else car.run = nil end
  end
end

-- ---------------------------------------------------------------- the rev limiter

-- The game's own limiter takes the fuel away for a fixed time. An engine that turns freely overshoots it by 500 revs and more and then falls for half a second
-- before it fires again, and all that time the game plays its sound off the throttle: it cuts out. On the road every such cut is a kick in the back on top, and
-- the power is gone for the blink that a shift needs. So here the engine is held at its limit. Standing, it bounces off it some twelve times a second as a
-- real one does, by a hundred revs. And it is heard hitting it: full load with short dips, not silence, as long as the foot is down. A soft limiter has no dips.
local HOLD, BEAT = 60 / RPM, 12
local function moving()
  local e = electrics and electrics.values
  return e ~= nil and math.abs(number(e.wheelspeed, 0)) > 4 and number(e.clutchRatio, 1) > 0.5 and number(e.gearIndex, 0) ~= 0
end
local function limiter(car)
  local engine, was = car.engine, car.engine.applyRevLimiter
  if type(was) ~= 'function' or not engine.revLimiterAV then return end
  local soft, last, rise, beat, near = engine.revLimiterType == 'soft', engine.outputAV1, 0, 0, 0
  engine.applyRevLimiter = function(device, av, throttle, dt)
    -- A lower limit for the start, or one of a damaged engine, is somebody else's business.
    if car.gone or number(device.tempRevLimiterAV, math.huge) < device.revLimiterAV then near = 0 return was(device, av, throttle, dt) end
    device.revLimiterActive = false
    if dt > 0 then rise, last = rise + ((av - last) / dt - rise) * math.min(1, dt * 200), av end
    local top = device.revLimiterAV
    if not moving() then
      -- The throttle takes a moment to shut, so an engine that shoots up is caught before it gets there.
      av = av + math.max(rise, 0) * 0.03
      if not soft then top = top - 100 / RPM * (beat % 1) end
    end
    near = math.max(near - dt, 0)
    if throttle > 0.3 and av > top - HOLD * 0.5 then near = 0.12 end
    beat = near > 0 and beat + dt * BEAT or 0
    return throttle * clamp(1 - (av - top) / HOLD, 0, 1)
  end
  local smooth = engine.soundLoadSmoother
  if type(smooth) ~= 'table' or type(smooth.get) ~= 'function' then return end
  engine.soundLoadSmoother = setmetatable({ get = function(_, load, dt)
    if near > 0 and not car.gone then load = math.max(load, (soft or beat % 1 < 0.6) and 1 or 0.2) end
    return smooth:get(load, dt)
  end }, { __index = function(_, k) local x = smooth[k] if type(x) == 'function' then return function(_, ...) return x(smooth, ...) end end return x end })
end

-- ---------------------------------------------------------------- electronics that hold the torque

-- Some cars (the Ducati) come with electronics that limit what the pistons make (maxTorqueLimit), worked out for the friction and the light crankshaft of
-- their own engine. What they mean is the torque at the clutch. So what this engine needs beyond the old one for its friction and for turning itself
-- faster comes on top. They go on holding the wheel as they did.
local function held(car, text)
  local h = {}
  for k, x in string.gmatch(text or '', '(%w+)=([%d%.eE%-]+)') do h[k] = tonumber(x) end
  local engine, was = car.engine, car.engine.applyRevLimiter
  if not h.friction or not h.drag or not h.brake or not h.inertia or not h.peak or type(was) ~= 'function' then return end
  if (h.gear or 1) ~= 1 then car.gear = h.gear end
  local asked, mine, last, rise = nil, nil, engine.outputAV1, 0
  engine.applyRevLimiter = function(device, av, throttle, dt)
    local limit = device.maxTorqueLimit
    if limit ~= mine then asked = limit end
    if dt > 0 then rise, last = rise + ((av - last) / dt - rise) * math.min(1, dt * 40), av end
    if not car.gone and type(asked) == 'number' and asked < 9000 then
      local own = device.friction * number(device.wearFrictionCoef, 1) * number(device.damageFrictionCoef, 1) + device.dynamicFriction * number(device.wearDynamicFrictionCoef, 1) * number(device.damageDynamicFrictionCoef, 1) * math.abs(av)
      local brake = number(device.engineBrakeTorque, 0)
      local most = math.max((device.torqueCurve[math.floor(av * RPM)] or 0) * number(device.forcedInductionCoef, 1) - own, 1)
      local net = asked - h.friction - h.drag * math.abs(av) - h.brake * (1 - math.min(asked / h.peak, 1))
      local spin = math.max(device.inertia - h.inertia, 0) * clamp(rise, 0, 4000) * 0.9
      mine = math.max(asked, (net + own + brake + spin) / (1 + brake / most))
      device.maxTorqueLimit = mine
    else mine = nil end
    return was(device, av, throttle, dt)
  end
end

-- ---------------------------------------------------------------- attaching it to the car

function M.detach()
  for _, car in ipairs(cars) do
    pcall(function()
      local engine = car.engine
      car.gone = true
      giveBack(car)
      if engine.wearFrictionCoef == car.mine.wearFrictionCoef then engine.wearFrictionCoef = car.wear end
      idle(car, false)
      if car.crank and not car.crank.caught then engine.starterThrottleKillTimer = 0.3 end
    end)
  end
  cars = {}
end

local function guard(f, ...)
  if failed then return end
  local ok, err = pcall(f, ...)
  if ok then return end
  failed = true
  M.error = tostring(err)
  log('E', 'engineLab', 'Starts are the game\'s own again: ' .. M.error)
  M.detach()
end

-- Up to its version 1.15 the hub starts every engine its own way. Two hands on one starter is one too many, so it lets go of this one.
local function takeOver(engine)
  local hub = extensions and (rawget(extensions, 'pfsCold') or rawget(extensions, 'auto_pfsCold')) or rawget(_G, 'pfsCold')
  local list = type(hub) == 'table' and type(hub.cars) == 'function' and hub.cars()
  if type(list) ~= 'table' then return end
  for i = #list, 1, -1 do
    local other = list[i]
    if type(other) == 'table' and other.engine == engine then
      local was, mine = other.was or {}, other.mine or {}
      engine.starterTorque, engine.invStarterMaxAV = was.torque or engine.starterTorque, was.inv or engine.invStarterMaxAV
      if engine.engineMiscSounds and was.sound then engine.engineMiscSounds.starterSoundEngine = was.sound end
      if mine.wearFrictionCoef and engine.wearFrictionCoef == mine.wearFrictionCoef then engine.wearFrictionCoef = other.wear or 1 end
      if engine.idleAVOverwrite == mine.idleAVOverwrite then engine.idleAVOverwrite = 0 end
      if engine.maxIdleThrottleOverwrite == mine.maxIdleThrottleOverwrite then engine.maxIdleThrottleOverwrite = 0 end
      other.engine, other.crank, other.run = { isDisabled = true }, nil, nil
      table.remove(list, i)
      log('I', 'engineLab', 'The hub leaves the starts of this engine to it')
    end
  end
end

local function attach()
  for _, engine in ipairs(powertrain.getDevicesByType('combustionEngine')) do
    local data = v.data[engine.name]
    local e = data and data[KEY] and M.read(data.engineLabStart)
    if e and engine.starterTorque and engine.invStarterMaxAV and engine.updateFixedStep and engine.outputAV1 then
      takeOver(engine)
      e.cylinders = clamp(number(e.cylinders, 8), 0.3, 24)
      local car = { engine = engine, e = e, loud = 1, wear = 1, recorded = number(data.engineLabStarterRPM, 180), thermostat = number(data.thermostatTemperature, 90), mine = { idleAVOverwrite = 0, maxIdleThrottleOverwrite = 0 },
        was = { torque = engine.starterTorque, inv = engine.invStarterMaxAV } }
      if not data.thermalsEnabled or not engine.thermals then car.own = settings and settings.getValue and settings.getValue('startThermalsPreHeated') and 80 or outside() end
      local fixed, sounds = engine.updateFixedStep, engine.updateSounds
      engine.updateFixedStep = function(device, dt) fixed(device, dt) if not car.gone then guard(step, car, dt) end end
      if sounds then
        engine.updateSounds = function(device, dt)
          -- Turned by the starter it only puffs; every cylinder that fires is heard.
          local c = car.crank
          if c and not c.caught and not car.gone then
            car.loud = 0.1 + (car.loud - 0.1) * math.exp(-dt / 0.11)
            device.engineVolumeCoef = number(device.engineVolumeCoef, 1) * clamp(car.loud, 0, 1)
          else car.loud = 1 end
          sounds(device, dt)
        end
      end
      limiter(car)
      held(car, data.engineLabHeld)
      cars[#cars + 1] = car
    end
  end
end

local function frame(car, dt)
  local engine = car.engine
  takeOver(engine)
  if car.gear and electrics and electrics.values then electrics.values.rpm = engine.outputAV1 * RPM / car.gear end   -- of the crankshaft, for the gauges
  if car.heat then writeHeat(car, car.heat) car.heat, car.pipe = nil, nil end   -- after a reset
  local on = running(car)
  heat(car, dt, on)
  thickOil(car, true)
  idle(car, on, dt)
  if car.crank and engine.starterEngagedCoef > 0 then
    car.shown = (car.shown or 0) + (engine.outputAV1 * RPM - (car.shown or 0)) * math.min(dt / 0.06, 1)
    starterSound(car, car.shown)
  else car.shown = 0 end
end

function M.updateGFX(dt)
  if failed or dt <= 0 then return end
  if not ready then
    -- Traffic keeps the game's own starts until somebody sits in the car.
    if not playerInfo or playerInfo.anyPlayerSeated then ready = true guard(attach) end
    return
  end
  for _, car in ipairs(cars) do guard(frame, car, dt) end
end

-- Comes before the game resets the engine: its warmth goes over to the car that comes back.
function M.onReset()
  for _, car in ipairs(cars) do
    if not car.heat then car.heat = readHeat(car) end
    giveBack(car)
    car.crank, car.run, car.credit = nil, nil, nil
    car.mine.idleAVOverwrite, car.mine.maxIdleThrottleOverwrite = 0, 0
  end
end

M.cars = function() return cars end   -- for the tests
return M
`;
