-- The script that starts and heats the engines from Engine Lab, with a stand-in for the game's engine and its heat.
-- Usage: luajit tests/enginelab_start_tests.lua enginelab/src/game/start.js
local text = assert(io.open(arg[1])):read('*a'):match('String%.raw`(.*)`')
local failed, passed = 0, 0
local function check(ok, what) if ok then passed = passed + 1 else failed = failed + 1 print('FAIL: ' .. what) end end
local RPM = 60 / (2 * math.pi)
local air, errors, pitch = 20, {}, nil

-- As the app writes it for the Coyote-style V8.
local V8 = 'kind=injection;cylinders=8;need=-40:6.1,-30:4.3,-20:2.7,-10:1.7,0:1.2,10:1,20:0.8,40:0.8,60:0.6,90:0.6;speed=-40:25.4,-30:38,-20:56.2,-10:71.2,0:85.4,10:95.6,20:106,40:111.8,60:113.6,90:115.3;'
  .. 'idle=-40:0.6,-30:0.563,-20:0.5,-10:0.438,0:0.375,10:0.313,20:0.25,40:0.125,60:0,90:0;dies=DIES;missFirst=-40:0.288,-20:0.23,0:0.173,20:0.115,40:0.058,60:0,90:0;missLater=-40:0.038,-20:0.03,0:0.023,20:0.015,40:0.008,60:0,90:0;clear=15;oil=1;'
  .. 'hot=1000:493,3743:584,6486:713,7400:741;slow=20.2;waste=289'
local BURN = { { 0, 0.137 }, { 10, 0.223 }, { 40, 0.343 }, { 70, 0.364 }, { 100, 0.343 } }
local function line(p, x) if x <= p[1][1] then return p[1][2] end for i = 2, #p do local a, b = p[i - 1], p[i] if x <= b[1] then return a[2] + (b[2] - a[2]) * (x - a[1]) / (b[1] - a[1]) end end return p[#p][2] end

-- An engine that turns, with the names and the order of steps of the game's combustionEngine.
local function newEngine(o)
  local e = { name = 'mainEngine', idleAV = 750 / RPM, inertia = 0.14, friction = 20, dynamicFriction = 0.03, wearFrictionCoef = 1, damageFrictionCoef = 1, starterTorque = 300, outputAV1 = 0, ignitionCoef = 0, starterEngagedCoef = 0,
    starterThrottleKillCoef = 1, starterThrottleKillTimer = 0, maxIdleThrottle = 0.15, idleAVOverwrite = 0, maxIdleThrottleOverwrite = 0, idleThrottle = 0, frictionTorque = 0, nitrousOxideTorque = 0, cut = 0, cuts = 0, torqueCurve = {}, engineVolumeCoef = 1, engineLoad = 0,
    engineMiscSounds = { starterSoundEngine = 1, starterVolume = 0.85 }, gas = 0, work = 0 }
  for i = 0, 9000 do e.torqueCurve[i] = i < 225 and 0 or 480 end
  e.starterMaxAV = e.idleAV * 0.7
  e.invStarterMaxAV = 1 / e.starterMaxAV
  local at = o.at or air
  e.thermals = { engineBlockTemperature = at, cylinderWallTemperature = at, coolantTemperature = at, oilTemperature = at, exhaustTemperature = at, additionalCoolantEnergyPerStep = 0 }
  e.applyRevLimiter, e.revLimiterAV, e.tempRevLimiterAV = o.limiter, o.limiter and 733, 7330
  e.soundLoadSmoother = { at = 0, get = function(s, x, dt) s.at = s.at + (x - s.at) * math.min(1, 20 * dt) return s.at end }
  function e:cutIgnition(t) self.cut, self.cuts = t, self.cuts + 1 end
  function e:updateFixedStep() local want = math.max(self.idleAV, self.idleAVOverwrite) - self.outputAV1 self.idleThrottle = math.max(0, math.min(want * 0.02, math.max(self.maxIdleThrottle, self.maxIdleThrottleOverwrite))) end
  function e:updateSounds() self.heard = self.engineVolumeCoef end
  function e:key(on)
    if on == 3 then self.ignitionCoef, self.starterThrottleKillCoef, self.starterThrottleKillTimer, self.starterEngagedCoef = 1, 0, 0.8, 1
    else self.ignitionCoef = on == 2 and 1 or 0 if self.starterThrottleKillTimer <= 0 then self.starterThrottleKillCoef = 1 end self.starterThrottleKillTimer, self.starterEngagedCoef = 0, 0 end
  end
  function e:turn(dt)
    local av = self.outputAV1
    if self.held then av = self.held / RPM end
    local throttle = math.min(math.max(self.idleThrottle, self.gas) * self.starterThrottleKillCoef * self.ignitionCoef, 1)
    local torque = self.torqueCurve[math.min(math.floor(av * RPM), 9000)] * throttle + self.nitrousOxideTorque
    if self.cut > 0 then torque, self.cut = 0, self.cut - dt end
    self.engineLoad = throttle
    self.work = self.work + torque * av * dt
    self.frictionTorque = math.min(self.friction * self.wearFrictionCoef + self.dynamicFriction * av + 40 * (1 - throttle), av * self.inertia * 2000)
    local starter = self.starterEngagedCoef * self.starterTorque * math.min(math.max(1 - av * self.invStarterMaxAV, -0.5), 1)
    self.outputAV1 = self.held and av or math.max(av + dt * (torque + starter - self.frictionTorque) / self.inertia, 0)
  end
  -- combustionEngineThermals.lua, water-cooled, driving at a speed that gives the radiator plenty of air
  function e:heat(dt)
    local t, waste = self.thermals, self.work * (o.burn == false and 0 or 1 / line(BURN, self.engineLoad * 100) - 1)
    self.work = 0
    local wall, cool, blk, oil = t.cylinderWallTemperature, t.coolantTemperature, t.engineBlockTemperature, t.oilTemperature
    local over = math.min(math.max(cool - 90, 0), 1)
    t.cylinderWallTemperature = wall + (0.5 * waste - ((wall - oil) * 100 + (wall - cool) * 28000 + (wall - blk) * 5000) * dt) / (4 * 450)
    t.coolantTemperature = math.min(cool + (((wall - cool) * 28000 - (cool - air) * (o.radiator or 3000) * over * 0.6 - (cool - blk) * 24000) * dt + t.additionalCoolantEnergyPerStep) / (9 * 4000), 130)
    t.oilTemperature = oil + ((wall - oil) * 100 - (oil - air) * 60 * 0.6 - (oil - blk) * 300) * dt / (5 * 1800)
    t.engineBlockTemperature = blk + ((cool - blk) * 24000 + (wall - blk) * 5000 - (blk - air) * 50 + (oil - blk) * 300) * dt / (170 * 450)
    t.exhaustTemperature = math.max(t.exhaustTemperature + (0.5 * waste - (t.exhaustTemperature - air) ^ 4 * 0.00001 * dt) / (500 * 17), air)
    t.additionalCoolantEnergyPerStep = 0
  end
  function e:frame(dt)
    self.starterThrottleKillTimer = math.max(self.starterThrottleKillTimer - dt, 0)
    if self.starterEngagedCoef > 0 then
      if self.starterThrottleKillTimer <= 0 then self.starterThrottleKillCoef = 1 end
      if self.outputAV1 > self.starterMaxAV * 1.1 then self.starterEngagedCoef, self.starterThrottleKillCoef = 0, 1 end
    end
    if o.thermals ~= false then self:heat(dt) end
    self.nitrousOxideTorque, self.engineVolumeCoef = 0, 1
    self:updateSounds(dt)
  end
  return e
end

local function newCar(o)
  errors = {}
  local e = newEngine(o)
  if o.thermals == false then e.thermals = { engineBlockTemperature = 0 } end
  log = function(l, _, m) if l == 'E' then errors[#errors + 1] = m end end
  extensions, damageTracker, playerInfo, settings = {}, { getDamage = function() return o.leaks end }, { anyPlayerSeated = o.seated ~= false }, { getValue = function() return false end }
  powertrain = { getDevicesByType = function() return { e } end }
  obj = { getEnvTemperature = function() return air + 273.15 end, setVolumePitchCT = function(_, _, volume, p) assert(volume >= 0 and volume <= 2) pitch = p end }
  v = { data = { mainEngine = { engineLabKey = not o.other and 'Test' or nil, thermalsEnabled = o.thermals ~= false, engineLabStarterRPM = 115.3, engineLabHeld = o.held, engineLabStart = (o.text or V8):gsub('DIES', o.dies and '-40:1,90:1' or '-40:0,90:0') } } }
  if o.hub then o.hub(e) end
  local m = assert(loadstring(text))()
  local car = { m = m, e = e, time = 0 }
  function car.run(seconds, stop)
    for _ = 1, math.ceil(seconds * 60) do
      for i = 1, 16 do e:turn(1 / 960) if i % 10 == 0 then e:updateFixedStep(1 / 96) end end
      m.updateGFX(1 / 60) e:frame(1 / 60)
      car.time = car.time + 1 / 60
      if stop and stop() then return true end
    end
  end
  function car.start(longest)
    local from, sum, n = car.time, 0, 0
    e:key(3)
    local ok = car.run(longest or 30, function() if m.last and not m.last.caught and m.last.time > 0.5 then sum, n = sum + e.outputAV1 * RPM, n + 1 end return e.starterEngagedCoef == 0 end)
    e:key(2)
    return ok and car.time - from or 99, n > 0 and sum / n or 0
  end
  return car
end
local function mean(o) local t, r = 0, 0 for _ = 1, 12 do local c = newCar(o) c.run(0.1) local a, b = c.start() t, r = t + a / 12, r + b / 12 check(#errors == 0, 'no errors: ' .. tostring(errors[1])) end return t, r end
math.randomseed(7)

air = 20 local mild, mildRpm = mean({})
air = -20 local cold, coldRpm = mean({}) local warm = mean({ at = 88 })
check(mild < 2 and cold > mild * 1.8 and cold < 5 and warm < mild, string.format('colder takes longer, a warm engine does not care: %.1f, %.1f, %.1f s', mild, cold, warm))
check(mildRpm > 90 and mildRpm < 125 and coldRpm < 70 and coldRpm > 40, string.format('and turns slower: %.0f, %.0f rpm', mildRpm, coldRpm))
local c = newCar({}) c.run(0.1) c.e:key(3) c.run(0.8) check(pitch < 0.75 and c.e.heard < 0.4 and c.e.starterThrottleKillCoef == 0, 'the starter sounds slow, and the engine only puffs')
c.e:key(2) c.run(2) check(c.e.outputAV1 < 1 and c.e.starterTorque == 300 and c.e.invStarterMaxAV == 1 / c.e.starterMaxAV, 'let go too early it stays off, and the starter is the game\'s again')
check(c.start() < 5, 'the next try works') c.run(5) check(c.e.idleAVOverwrite > c.e.idleAV * 1.4 and c.e.outputAV1 > c.e.idleAV * 1.1 and c.e.wearFrictionCoef > 1.4 and c.e.cuts > 10, 'cold it idles high and rough on thick oil: ' .. c.e.cuts)
for k, x in pairs(c.e.thermals) do if k ~= 'additionalCoolantEnergyPerStep' then c.e.thermals[k] = 88 end end
c.run(3) local cuts = c.e.cuts c.run(10) check(c.e.idleAVOverwrite == 0 and c.e.maxIdleThrottleOverwrite == 0 and c.e.wearFrictionCoef == 1 and c.e.cuts == cuts, 'warm it runs as the game made it')
c.m.onReset() for k in pairs(c.e.thermals) do c.e.thermals[k] = -20 end c.run(0.05) check(c.e.thermals.engineBlockTemperature > 60, 'a reset leaves it warm')
do
  local was = air
  air = 20 local d = newCar({}) d.run(0.1) d.start() d.run(3) local up = d.e.idleAVOverwrite / d.e.idleAV
  check(up > 1.2, 'on a mild day it idles high after the start, too: ' .. up)
  d.run(100) local later = d.e.idleAVOverwrite / d.e.idleAV
  check(later < up, 'and comes down: ' .. later)
  air = was
end
do -- electronics that hold the torque (the Ducati) hold it at the clutch, and the gauge shows the crankshaft
  local m0, h = nil, 'gear=2;friction=5;drag=0.0045;brake=14;inertia=0.0068;peak=162'
  local d = newCar({ held = h, limiter = function(_, _, _, throttle) return throttle or 1 end }) d.run(0.1) local e = d.e
  e.friction, e.dynamicFriction, e.engineBrakeTorque, e.inertia, e.maxTorqueLimit, e.outputAV1, e.wearFrictionCoef = 20, 0.02, 50, 0.09, 75, 700, 1
  for _ = 1, 2000 do e:applyRevLimiter(700, 1, 0.0005) end
  local function net(limit, f, dr, b, most) return limit - f - dr * 700 - b * (1 - math.min(limit / most, 1)) end
  local most = e.torqueCurve[math.floor(700 * RPM)] - 20 - 14
  check(math.abs(net(e.maxTorqueLimit, 20, 0.02, 50, most) - net(75, 5, 0.0045, 14, 162)) < 0.5, 'as much reaches the clutch as with the old engine: ' .. e.maxTorqueLimit)
  local once = e.maxTorqueLimit for _ = 1, 50 do e:applyRevLimiter(700, 1, 0.0005) end check(math.abs(e.maxTorqueLimit - once) < 1e-6, 'it does not add up')
  e.maxTorqueLimit = math.huge e:applyRevLimiter(700, 1, 0.0005) check(e.maxTorqueLimit == math.huge, 'without a limit there is nothing to do')
  electrics = { values = {} } d.m.updateGFX(1 / 60) check(math.abs(electrics.values.rpm - e.outputAV1 * RPM / 2) < 1, 'the gauge shows the crankshaft') electrics = nil
end
do -- nobody loses the spark with the pedal down, and in gear the limiter holds instead of cutting
  local was = air air = -20
  local d = newCar({ dies = true }) d.run(0.1) d.start() electrics = { values = { throttle = 1 } } d.e.gas = 0.3 d.run(6) check(d.e.cuts == 0 and d.e.outputAV1 > d.e.idleAV and #errors == 0, 'no stumble with the pedal down: ' .. d.e.cuts)
  electrics = nil air = was
  local hits = 0
  local g = newCar({ limiter = function(e) hits = hits + 1 return 0 end }) g.run(0.1) local e = g.e
  electrics = { values = { gearIndex = 3, wheelspeed = 30, clutchRatio = 1 } }
  check(e:applyRevLimiter(700, 1, 0.01) == 1 and e:applyRevLimiter(733 + 3, 1, 0.01) > 0.3 and e:applyRevLimiter(733 + 3, 1, 0.01) < 0.7 and hits == 0, 'in gear it holds')
  electrics.values.gearIndex, e.tempRevLimiterAV = 1, 400 check(e:applyRevLimiter(500, 1, 0.01) == 0 and hits == 1, 'a limiter for the start is the game\'s own')
  -- Out of gear: an engine that shoots up bounces off the limit, often and by little, and is heard doing it.
  electrics.values.gearIndex, e.tempRevLimiterAV = 0, 7330
  local av, gas, heard, n, swings, low, high, quiet, was = 600, 1, 0, 0, 0, 1e9, 0, 0, true
  for i = 1, 4000 do
    gas = gas + (e:applyRevLimiter(av, 1, 0.0005) - gas) * 0.0005 / 0.02   -- the throttle takes its time
    av = av + (gas * 440 - 55) / 0.16 * 0.0005
    if i % 33 == 0 then heard = e.soundLoadSmoother:get(gas < 0.3 and 0 or gas, 0.0165) if i > 800 then n = n + 1 if heard < 0.3 then quiet = quiet + 1 end if (heard > 0.6) ~= was then was = not was swings = swings + 1 end end end
    if i > 800 then low, high = math.min(low, av), math.max(high, av) end
  end
  check(high < 733 + 15 and low > 733 - 30, string.format('it bounces by a little: %.0f to %.0f rpm', low * RPM, high * RPM))
  check(quiet == 0 and swings > 14 and swings < 60, string.format('it is never silent, %d swings, quiet %d of %d', swings, quiet, n))
  for _ = 1, 400 do e:applyRevLimiter(500, 0, 0.0005) end for _ = 1, 30 do heard = e.soundLoadSmoother:get(0, 0.0165) end check(heard < 0.05, 'and off the pedal it is off the pedal')
  electrics = nil
end
c = newCar({ dies = true }) c.run(0.1) c.start() c.run(4) check(c.e.outputAV1 < 1 and #errors == 0, 'it can fire and die') local again = c.start() c.run(4) check(again < 3 and c.e.outputAV1 > c.e.idleAV, 'the second try takes less and holds: ' .. again)

-- heat: full throttle now and then, as on a fast road
air = 20
local function drive(o, minutes)
  local d = newCar(o) d.run(0.1) d.start() d.run(2)
  local hottest, top = 0, 0
  for i = 1, minutes * 6 do
    d.e.held, d.e.gas = 3500, i % 3 == 0 and 1 or 0.2 d.run(10)
    local t = d.e.thermals hottest, top = math.max(hottest, t.exhaustTemperature), math.max(top, t.coolantTemperature)
  end
  check(#errors == 0, 'no errors while driving: ' .. tostring(errors[1]))
  return d.e.thermals, hottest, top
end
local before = select(2, drive({ burn = false, text = V8:gsub('hot=[^;]*;', ''):gsub('waste=%d+', '') }, 4))
local t, hottest, top = drive({}, 4)
check(before < 60 and hottest > 380 and hottest < 800, string.format('the exhaust gets hot: %.0f C before, %.0f C now', before, hottest))
check(t.coolantTemperature > 85 and top < 112 and t.oilTemperature > 50, string.format('the coolant reaches its thermostat and stays below boiling: %.0f, at most %.0f, oil %.0f', t.coolantTemperature, top, t.oilTemperature))
local flat = newCar({}) flat.run(0.1) flat.start() flat.e.held, flat.e.gas = 6000, 1 flat.run(90) check(flat.e.thermals.exhaustTemperature > 620 and flat.e.thermals.coolantTemperature < 115, string.format('flat out: %.0f C, coolant %.0f', flat.e.thermals.exhaustTemperature, flat.e.thermals.coolantTemperature)) print(string.format('exhaust: %.0f C on a fast road, %.0f C flat out', hottest, flat.e.thermals.exhaustTemperature))
local _, _, small = drive({ radiator = 300 }, 6) check(small < 116, string.format('a radiator too small for it holds as well: %.0f', small))
local _, _, leaking = drive({ radiator = 300, leaks = true }, 6) check(leaking > 120, 'but not one that leaks: ' .. leaking)
c = newCar({}) c.run(0.1) c.start() c.run(120) local calm = c.e.thermals.exhaustTemperature check(calm > 120 and calm < 330, 'at idle it is much cooler: ' .. calm)
c.e:key(0) c.run(900) check(c.e.thermals.exhaustTemperature < 60, 'and cools down once it stands: ' .. c.e.thermals.exhaustTemperature)

-- cars without any heat in them, other engines, the hub
air = -20 c = newCar({ thermals = false }) c.run(0.1) check(c.start() > 1.5, 'cold where the game knows no heat, too') c.run(400) check(c.m.cars()[1].own > 60 and c.e.idleAVOverwrite == 0 and #errors == 0, 'and warm after a while')
c = newCar({ other = true }) c.run(1) check(#c.m.cars() == 0, 'other engines are left alone')
c = newCar({ seated = false }) c.run(1) check(#c.m.cars() == 0, 'and so is traffic')
local steps, theirs = 0, nil
c = newCar({ hub = function(e)
  local step = e.updateFixedStep
  theirs = { { engine = e, was = { torque = 300, inv = e.invStarterMaxAV, sound = 1 }, mine = { idleAVOverwrite = 90, maxIdleThrottleOverwrite = 0.4, wearFrictionCoef = 1.7 }, wear = 1, crank = {} } }
  local car = theirs[1]
  e.starterTorque, e.idleAVOverwrite, e.maxIdleThrottleOverwrite, e.wearFrictionCoef, e.engineMiscSounds.starterSoundEngine = 900, 90, 0.4, 1.7, 44
  e.updateFixedStep = function(d, dt) step(d, dt) if not car.engine.isDisabled then steps = steps + 1 end end
  extensions.pfsCold = { cars = function() return theirs end }
end }) c.run(0.05) steps = 0 c.run(1)
check(steps == 0 and #theirs == 0 and c.e.engineMiscSounds.starterSoundEngine == 1 and c.e.starterTorque == 300 and c.m.cars()[1].wear == 1, 'the hub lets go of this engine')
check(c.start() < 6 and #errors == 0, 'which starts by itself')
c = newCar({}) c.run(0.1) c.m.cars()[1].e.need = nil c.e:key(3) c.run(1) check(#errors == 1 and #c.m.cars() == 0, 'when something breaks the game takes over')
print(string.format('Engine Lab starts: %d passed, %d failed', passed, failed))
os.exit(failed == 0 and 0 or 1)
