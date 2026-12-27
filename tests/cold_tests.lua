-- Tests for the engine starts, with a stand-in for an engine. Usage: luajit tests/cold_tests.lua
local root = (arg[0]:match('^(.*)[/\\]tests[/\\]') or '.')
local failed, passed = 0, 0
local function check(ok, what) if ok then passed = passed + 1 else failed = failed + 1; print('FAIL: ' .. what) end end
local RPM = 60 / (2 * math.pi)
local air, errors, files, toGame, sfx, messages

-- An engine that turns, with the names and the order of steps of the game's combustionEngine.
local function newEngine(o)
  local e = { type = 'combustionEngine', name = 'mainEngine', engineNodeID = 3, requiredEnergyType = o.fuel or 'gasoline', idleAV = (o.idle or 800) / RPM, inertia = o.inertia or 0.14, friction = o.friction or 16, initialFriction = o.friction or 16,
    dynamicFriction = 0.024, wearFrictionCoef = 1, damageFrictionCoef = 1, starterTorque = (o.friction or 16) * 15, outputAV1 = 0, ignitionCoef = 0, starterEngagedCoef = 0, starterThrottleKillCoef = 1, starterThrottleKillTimer = 0,
    maxIdleThrottle = 0.15, idleAVOverwrite = 0, maxIdleThrottleOverwrite = 0, idleThrottle = 0, frictionTorque = 0, nitrousOxideTorque = 0, cut = 0, torqueCurve = {}, engineVolumeCoef = 1,
    engineMiscSounds = { starterSoundEngine = 1, starterVolume = 0.76 }, soundConfiguration = { engine = { params = { fundamentalFrequencyRPMCoef = (o.cylinders or 6) / 120, main_gain = -2 } } } }
  for i = 0, 8000 do e.torqueCurve[i] = i < e.idleAV * RPM * 0.3 and 0 or (o.torque or 200) end
  e.starterMaxAV = e.idleAV * 0.7
  e.invStarterMaxAV = 1 / e.starterMaxAV
  e.thermals = {} for _, k in ipairs({ 'engineBlockTemperature', 'cylinderWallTemperature', 'coolantTemperature', 'oilTemperature', 'exhaustTemperature' }) do e.thermals[k] = o.at or air end
  function e:cutIgnition(t) assert(t >= 0 and t < 1) self.cut = t end
  function e:updateFixedStep() local want = math.max(self.idleAV, self.idleAVOverwrite) - self.outputAV1 self.idleThrottle = math.max(0, math.min(want * 0.02, math.max(self.maxIdleThrottle, self.maxIdleThrottleOverwrite))) end
  function e:updateSounds() self.heard = self.engineVolumeCoef end
  function e:key(level)
    electrics.values.ignitionLevel = level
    self.ignitionCoef = level >= 2 and 1 or 0
    if level == 3 then self.starterThrottleKillCoef, self.starterThrottleKillTimer, self.starterEngagedCoef = 0, 0.5, 1
    else if self.starterThrottleKillTimer <= 0 then self.starterThrottleKillCoef = 1 end self.starterThrottleKillTimer, self.starterEngagedCoef = 0, 0 end
  end
  function e:turn(dt)
    local av = self.outputAV1
    local throttle = math.max(self.idleThrottle, electrics.values.throttle) * self.starterThrottleKillCoef * self.ignitionCoef
    local torque = self.torqueCurve[math.min(math.floor(av * RPM), 8000)] * math.min(throttle * 4, 1) + self.nitrousOxideTorque
    if self.cut > 0 then torque, self.cut = 0, self.cut - dt end
    self.frictionTorque = math.min(self.friction * self.wearFrictionCoef * 3 * (throttle > 0 and 0.6 or 1) + self.dynamicFriction * av, av * self.inertia * 2000)
    local starter = self.starterEngagedCoef * self.starterTorque * math.min(math.max(1 - av * self.invStarterMaxAV, -0.5), 1)
    self.outputAV1 = math.max(av + dt * (torque + starter - self.frictionTorque) / self.inertia, 0)
  end
  function e:frame(dt)
    self.starterThrottleKillTimer = math.max(self.starterThrottleKillTimer - dt, 0)
    if self.starterEngagedCoef > 0 then
      if self.starterThrottleKillTimer <= 0 then self.starterThrottleKillCoef = 1 end
      if self.outputAV1 > self.starterMaxAV * 1.1 then self.starterEngagedCoef, self.starterThrottleKillCoef = 0, 1 end
    end
    self.nitrousOxideTorque, self.engineVolumeCoef = 0, 1
    self:updateSounds(dt)
  end
  return e
end

local function newCar(o)
  errors, toGame, sfx, messages, files = {}, {}, {}, {}, { ['/settings/perfsuite/suite.json'] = o.saved and { cold = o.saved }, ['/art/sound/pfscold/starter.json'] = o.pack }
  local e = newEngine(o)
  log = function(l, _, m) if l == 'E' then errors[#errors + 1] = m end end
  jsonReadFile = function(p) return files[p] end
  guihooks = { message = function(m) messages[#messages + 1] = m end }
  playerInfo = { anyPlayerSeated = o.seated ~= false, firstPlayerSeated = true }
  electrics = { values = { ignitionLevel = 0, throttle = 0, wheelspeed = 0 }, setIgnitionLevel = function(l) e:key(l) end }
  powertrain = { getDevicesByCategory = function(c) assert(c == 'engine') return { e } end }
  objectId = 7
  v = { data = { vehicleDirectory = 'vehicles/test/', mainEngine = { starterSample = o.sample, pfsSound = o.hub } },
    config = { partsTree = { id = '', chosenPartName = 'test', children = { a = { id = 'test_engine', chosenPartName = o.part or 'test_engine_i6_3.0', children = { b = { id = 'test_intake', chosenPartName = o.intake or 'test_intake' } } } } } } }
  local made = 1
  obj = { getEnvTemperature = function() return air + 273.15 end, queueGameEngineLua = function(_, s) assert(loadstring(s), s) toGame[#toGame + 1] = s end,
    createSFXSource2 = function(_, f) made = made + 1 sfx[made] = { file = f } return made end, cutSFX = function() end, playSFX = function(_, i) sfx[i].played = true end,
    setVolumePitchCT = function(_, i, volume, pitch) assert(volume >= 0 and volume <= 2 and pitch > 0.3 and pitch < 2) sfx[i] = sfx[i] or {} sfx[i].volume, sfx[i].pitch = volume, pitch end }
  local m = assert(loadfile(root .. '/mod/lua/vehicle/extensions/auto/pfsCold.lua'))()
  local car = { m = m, e = e }
  function car.run(seconds, stop)
    for _ = 1, seconds * 60 do
      for i = 1, 16 do e:turn(1 / 960) if i % 10 == 0 then e:updateFixedStep(1 / 96) end end
      m.updateGFX(1 / 60) e:frame(1 / 60)
      car.time = (car.time or 0) + 1 / 60
      if stop and stop() then return true end
    end
  end
  -- Holds the key until it runs. Returns the seconds and the mean speed of the starter.
  function car.start(longest)
    local from, sum, n = car.time or 0, 0, 0
    e:key(3)
    local ok = car.run(longest or 30, function()
      if m.last and not m.last.caught and m.last.time > 0.4 then sum, n = sum + e.outputAV1 * RPM, n + 1 end
      return e.starterEngagedCoef == 0
    end)
    e:key(2)
    return ok and car.time - from, n > 0 and sum / n or 0
  end
  return car
end
-- The mean of some starts, each with a car of its own that stood overnight.
local function mean(o, times)
  local t, rpm = 0, 0
  for _ = 1, times or 12 do
    local c = newCar(o) c.run(0.1)
    if o.rest then c.m.cars()[1].rest = o.rest end
    if o.glow then c.e:key(2) c.run(o.glow) end
    local s, r = c.start() t, rpm = t + (s or 99), rpm + r
    check(#errors == 0, 'no errors: ' .. tostring(errors[1]))
  end
  return t / (times or 12), rpm / (times or 12)
end
math.randomseed(7)

-- temperature
air = 20 local mild, mildRpm = mean({ rest = 8 })
air = 0 local cool = mean({ rest = 8 })
air = -20 local cold, coldRpm = mean({ rest = 8 })
check(mild < cool and cool < cold and mild < 1.9 and cold > 2.5 and cold < 7, string.format('colder takes longer: %.1f, %.1f, %.1f s', mild, cool, cold))
check(coldRpm < mildRpm * 0.7 and mildRpm > 180 and mildRpm < 250, string.format('and turns slower: %.0f, %.0f rpm', mildRpm, coldRpm))
-- type
local carburettor = mean({ rest = 8, intake = 'test_intake_carb' })
local diesel, waited = mean({ rest = 8, fuel = 'diesel' }), mean({ rest = 8, fuel = 'diesel', glow = 9 })
check(carburettor > cold * 1.5, string.format('a carburettor is worse in the cold than injection: %.1f s', carburettor))
check(diesel > cold and waited < diesel * 0.9, string.format('a diesel starts sooner after its glow plugs: %.1f, %.1f s', diesel, waited))
-- size
air = 20
local _, small = mean({ part = 'test_engine_i4_1.3', cylinders = 4, friction = 10, inertia = 0.07, torque = 80 })
local _, big = mean({ part = 'test_engine_v8_7.5', cylinders = 8, friction = 28, inertia = 0.35, torque = 600 })
check(small > big + 30, string.format('a big engine turns slower: %.0f, %.0f rpm', small, big))
-- time since it ran
local hot, week = mean({ at = 88, rest = 0.01 }), mean({ rest = 168 })
check(hot < mild * 0.9 and week > mild * 1.2, string.format('just ran, overnight, a week: %.1f, %.1f, %.1f s', hot, mild, week))
local fresh, soaked = mean({ at = 88, rest = 0.01, intake = 'x_carb' }), mean({ at = 80, rest = 0.35, intake = 'x_carb' })
check(soaked > fresh + 1, string.format('a hot carburettor boils after parking: %.1f, %.1f s', fresh, soaked))
air = -20 check(mean({ rest = 8, saved = { hard = 0 } }) < 2.5, 'at 0% cold makes no difference to the engine') air = 20

-- the key
air = -10
local c = newCar({}) c.run(0.1) c.e:key(3) c.run(0.5) check(c.e.outputAV1 > 5 and c.e.heard < 0.3 and c.e.starterThrottleKillCoef == 0, 'the starter turns it, and it hardly makes a sound itself')
check(sfx[1].pitch and sfx[1].pitch < 1, 'the starter sounds slower than a warm one')
c.e:key(2) c.run(2) check(c.e.outputAV1 < 1 and c.e.starterTorque == 240 and c.e.invStarterMaxAV == 1 / c.e.starterMaxAV, 'let go too early it stays off, and the starter is the game\'s again')
check(c.start() and #errors == 0, 'the second try works')
c.run(0.3) if c.m.cars()[1].run then c.m.cars()[1].run.dies = nil end
c.run(5) check(c.e.idleAVOverwrite > c.e.idleAV and c.e.outputAV1 > c.e.idleAV * 0.8 and c.e.wearFrictionCoef > 1.2, 'cold it idles higher, on thick oil')
for k in pairs(c.e.thermals) do c.e.thermals[k] = 90 end
c.run(12) check(c.e.idleAVOverwrite == 0 and c.e.maxIdleThrottleOverwrite == 0 and c.e.wearFrictionCoef == 1, 'warm it is as the game made it')
c.e.idleAVOverwrite = 150 c.e.thermals.engineBlockTemperature = 0 c.run(1) check(c.e.idleAVOverwrite == 150, 'a raised idle from the car itself stays') c.e.idleAVOverwrite = 0
c.e.wearFrictionCoef = 1.5 c.run(0.1) c.e.thermals.oilTemperature = 0 c.run(0.1) check(c.m.cars()[1].wear == 1.5 and c.e.wearFrictionCoef > 1.5, 'worn engines stay worn')

-- standing, reset, the next time
for k in pairs(c.e.thermals) do c.e.thermals[k] = 90 end
c.m.stand(2) c.run(4) local block = c.e.thermals.engineBlockTemperature
check(c.e.outputAV1 < 1 and block < 40 and block > -10 and c.m.cars()[1].rest > 1.9, 'let it stand for two hours: ' .. block)
c.m.stand(720) c.run(1) check(math.abs(c.e.thermals.engineBlockTemperature - air) < 0.1 and c.m.cars()[1].charge < 0.95, 'and a month')
c.e.thermals.engineBlockTemperature = 70 c.m.onReset() c.e.thermals.engineBlockTemperature = -10 c.run(0.1) check(c.e.thermals.engineBlockTemperature == 70, 'a reset leaves it warm')
c.m.arrive({ hours = 0.5, rest = 0.25, charge = 0.8, heat = { engineBlockTemperature = 90, oilTemperature = 95 } }) block = c.e.thermals.engineBlockTemperature
check(block > 35 and block < 70 and math.abs(c.m.cars()[1].rest - 0.75) < 1e-6, 'the next time it has cooled down meanwhile: ' .. block)
c.m.arrive({ hours = 0 / 0, heat = { engineBlockTemperature = 1 / 0 } }) c.run(0.1) check(#errors == 0 and c.e.thermals.engineBlockTemperature < 900, 'nonsense does no harm')
c.start() c.run(3) c.m.arrive(nil, true) c.run(3) check(electrics.values.ignitionLevel == 0 and c.e.outputAV1 < 1, 'told to wait with its engine off')
local kept = false for _, s in ipairs(toGame) do kept = kept or s:find('c.keep(7, "vehicles/test/', 1, true) ~= nil end check(kept, 'its state goes to the game')
c.m.tell() check(toGame[#toGame]:find('cylinders = 6', 1, true) and toGame[#toGame]:find('kind = "injection"', 1, true), 'and to the menu')

-- off, and errors
c.m.set({ enabled = false }) check(#c.m.cars() == 0 and c.e.wearFrictionCoef == 1.5 and c.e.starterTorque == 240 and c.e.idleAVOverwrite == 0, 'off gives everything back')
c.e:key(3) c.run(0.7) check(c.e.starterThrottleKillCoef == 1, 'the game starts it its own way')
c.m.set({ enabled = true }) check(#c.m.cars() == 1, 'and on again')
c = newCar({}) c.run(0.1) c.e:key(3) c.run(0.2) c.e.soundConfiguration = { engine = { params = setmetatable({}, { __index = function() error('changed by an update') end }) } } c.run(0.1)
check(#errors == 1 and c.e.starterTorque == 240, 'an error is logged once and the starter is the game\'s') check(c.run(5, function() return c.e.starterEngagedCoef == 0 end), 'and the engine still starts')
c = newCar({ seated = false }) c.run(1) check(#c.m.cars() == 0, 'traffic is left alone')

-- the battery
c = newCar({}) c.run(0.1) c.m.cars()[1].charge = 0.25 local weak = c.m.speed(c.m.cars()[1].e, 0, 0, 0.25) check(weak > 80 and weak < c.m.speed(c.m.cars()[1].e, 0, 0, 1), 'a weak battery still turns it')
check(c.start(), 'and starts it')

-- which engine
local function who(o) local k = newCar(o) k.run(0.05) return k.m.cars()[1].e end
local e = who({ part = 'moonhawk_engine_v8_448', intake = 'moonhawk_intake_v8_big', cylinders = 8, sample = 'event:>Engine>Starter>v8_19xy_eng' })
check(e.kind == 'carburettor' and e.litres > 7.2 and e.litres < 7.5 and not e.inline, 'cubic inches')
e = who({ part = 'autobello_engine_1500', intake = 'autobello_intake', cylinders = 4 }) check(e.litres == 1.5 and e.kind == 'carburettor', 'cubic centimetres')
e = who({ part = 'sunburst2_engine_1_6', cylinders = 4 }) check(e.litres == 1.6 and e.kind == 'injection', 'with an underscore')
e = who({ part = 'pigeon_engine_i3_550', cylinders = 3 }) check(e.litres == 0.55, 'a very small one')
e = who({ part = 'van_engine_i6_4.1', intake = 'van_intake_i6' }) check(e.kind == 'carburettor' and e.inline, 'an early van')
e = who({ part = 'lansdale_engine_v6_3.3', intake = 'lansdale_intake_v6_injection' }) check(e.kind == 'injection' and not e.inline, 'the injected one of two')
e = who({ part = 'something', sample = 'event:>Engine>Starter>v8_19xy_eng', hub = 'Tuner Straight Six' }) check(e.kind == 'injection' and e.inline and not e.old, 'an engine from the hub in an old car')
e = who({ part = 'mod_engine', friction = 40, cylinders = 0 }) check(e.litres > 8 and e.cylinders == 8, 'an unknown one by its friction')

-- a recorded starter
local pack = { sounds = { { cylinders = 6, volume = 0.8, files = { { file = 'slow.wav', rpm = 90 }, { file = 'fast.wav', rpm = 200 } }, tail = 'tail.wav' } } }
air = 20 c = newCar({ pack = pack }) c.run(0.1) local id = c.e.engineMiscSounds.starterSoundEngine check(sfx[id] and sfx[id].file == 'fast.wav', 'a straight six gets the take for its speed')
air = -30 c.e.thermals.oilTemperature = -30 c.run(0.1) id = c.e.engineMiscSounds.starterSoundEngine check(sfx[id].file == 'slow.wav', 'and the slow one in the cold')
c.e:key(3) c.run(1) check(sfx[id].volume > 0.4 and sfx[id].pitch >= 0.75, 'it plays') c.e:key(2) c.run(0.1) local tail for _, s in pairs(sfx) do if s.file == 'tail.wav' then tail = s end end check(tail.played, 'and runs out')
c.m.set({ sound = false }) c.run(1) check(c.e.engineMiscSounds.starterSoundEngine == 1, 'the game\'s own again')
pack.sounds[1].ids = nil c = newCar({ pack = pack, part = 'test_engine_v6_3.0' }) c.run(0.1) check(c.e.engineMiscSounds.starterSoundEngine == 1, 'not for a V6')
pack.sounds[1].ids = nil c = newCar({ pack = pack, fuel = 'diesel' }) c.run(0.1) check(c.e.engineMiscSounds.starterSoundEngine == 1, 'nor for a diesel')

-- several recordings: the hub's engines get their own, the others the closest in size
do
  local many = { sounds = {} }
  for _, p in ipairs({ { 'Tuner Straight Six', 6, true, 3 }, { 'Street Race V8', 8, false, 5 }, { 'Big Block V8', 8, false, 7.5 }, { 'Rally Four', 4, true, 1.6 }, { 'Screaming V10', 10, false, 5.2 } }) do
    many.sounds[#many.sounds + 1] = { name = p[1], engine = p[1], cylinders = p[2], inline = p[3], litres = p[4], files = { { file = p[1] .. '.wav', rpm = 180 } } }
  end
  local function plays(o)
    for _, p in ipairs(many.sounds) do p.ids, p.tailId = nil, nil end
    o.pack = many c = newCar(o) c.run(0.1)
    local i = c.e.engineMiscSounds.starterSoundEngine
    c.m.tell() check(toGame[#toGame]:find('recorded = "' .. (i > 1 and sfx[i].file:gsub('.wav', '') or '') .. '"', 1, true), 'the menu knows which')
    return i > 1 and sfx[i].file or 'own'
  end
  for _, p in ipairs(many.sounds) do check(plays({ hub = p.engine, cylinders = p.cylinders, part = 'hub_engine' }) == p.engine .. '.wav', p.engine .. ' has its own') end
  check(plays({ hub = 'Big Block V8', cylinders = 8, friction = 20 }) == 'Big Block V8.wav', 'by name, not by size')
  check(plays({ part = 'pickup_engine_v8_5.5', cylinders = 8 }) == 'Street Race V8.wav' and plays({ part = 'moonhawk_engine_v8_448', cylinders = 8 }) == 'Big Block V8.wav', 'other V8s by size')
  check(plays({ part = 'covet_engine_i4_1.8', cylinders = 4 }) == 'Rally Four.wav' and plays({ part = 'sunburst_engine_f4_2.0', cylinders = 4 }) == 'own', 'a four in line, not a flat one')
  check(plays({ part = 'x_engine_v6_3.0', cylinders = 6 }) == 'own' and plays({ part = 'x_engine_v8_6.0', cylinders = 8, fuel = 'diesel' }) == 'own', 'nothing for a V6 or a diesel')
end

-- no stalls that weren't meant
local stalls = 0
for _, t in ipairs({ -25, -5, 15 }) do air = t
  for _, o in ipairs({ { cylinders = 4, friction = 10, inertia = 0.06, torque = 66, part = 'x_engine_i4_1.3' }, { cylinders = 8, friction = 25, inertia = 0.4, torque = 450, part = 'x_engine_v8_423', intake = 'x_carb', idle = 600 } }) do
    for _ = 1, 8 do c = newCar(o) c.run(0.1) local ok = c.start() local dies = c.m.last.dies c.run(6) if not ok or (not dies and c.e.outputAV1 < c.e.idleAV * 0.5) then stalls = stalls + 1 end end
  end
end
check(stalls == 0, 'engines that caught keep running: ' .. stalls .. ' of 48 did not')
print(passed .. ' passed, ' .. failed .. ' failed')
os.exit(failed == 0 and 0 or 1)
