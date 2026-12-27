-- Tests for the engine sound's script, with a stand-in for a car. Usage: luajit tests/sound_tests.lua
local root = (arg[0]:match('^(.*)[/\\]tests[/\\]') or '.')
local failed, passed = 0, 0
local function check(ok, what) if ok then passed = passed + 1 else failed = failed + 1; print('FAIL: ' .. what) end end

local INFO = { name = 'Test', engine = 'e.json', exhaust = 'x.json', engineGain = -5, exhaustGain = 0,
  bangs = { crackle = { 'c0', 'c1', 'c2' }, pop = { 'p0', 'p1' }, bang = { 'b0', 'b1' }, shift = { 's0' } } }
local SECOND = { name = 'Two', engine = 'e2.json', exhaust = 'x2.json', bangs = { pop = { 'q0' } } }
local errors, played, made, files

-- An engine with the functions the game's combustionEngine has.
local function newEngine(more)
  local e = { type = 'combustionEngine', name = 'mainEngine', engineNodeID = 3, maxRPM = 7000, requiredEnergyType = 'gasoline', instantAfterFireCoef = 0.5, sustainedAfterFireCoef = 2,
    thermals = { exhaustEndNodes = { { start = 10, finish = 11 }, { start = 20, finish = 21 } } }, blends = {}, sent = {}, loud = { [0] = -3, [1] = -2 }, engineSoundID = 0, engineSoundIDExhaust = 1 }
  e.soundConfiguration = {
    engine = { blendFile = 'own_engine', soundID = 0, params = { base_gain = -3, base_muffled = 0.5, eq_a_gain = 5, eq_a_freq = 100, onLoadGain = 0.7, offLoadGain = 0.4, mufflingOffset = 0.1 } },
    exhaust = { blendFile = 'own_exhaust', soundID = 1, params = { base_gain = -2, base_muffled = 0.3, eq_b_gain = -4 } } }
  function e:getSoundConfiguration() return self.soundConfiguration end
  function e:initEngineSound(id, file, nodes, _, _, which) assert(type(nodes[1]) == 'number') self.soundConfiguration[which].blendFile = file self.blends[#self.blends + 1] = id .. file end
  function e:initExhaustSound(id, file, nodes, _, _, which) assert(#nodes == 2 and nodes[1][2] == 11) self.soundConfiguration[which].blendFile = file self.blends[#self.blends + 1] = id .. file end
  -- As in the game, this makes the number the engine's.
  function e:setEngineSoundParameterList(id, params, which) assert(params.base_gain <= 0) self.soundConfiguration[which].soundID = id self.sent[which] = { id = id, gain = params.base_gain } self.loud[id] = params.base_gain end
  for k, v in pairs(more or {}) do e[k] = v end
  return e
end

local function newCar(engines, saved, seated)
  errors, played, made, files = {}, {}, {}, { ['/art/sound/pfs/sound.json'] = { sounds = { INFO, SECOND } }, ['/settings/perfsuite/suite.json'] = { sound = saved or { every = true } } }
  v = { data = { vehicleDirectory = '/vehicles/etk800/' } }
  log = function(l, _, m) if l == 'E' then errors[#errors + 1] = m end end
  jsonReadFile = function(p) return files[p] end
  playerInfo = { anyPlayerSeated = seated ~= false }
  local lastID = 1
  powertrain = { getEngineSoundID = function() lastID = lastID + 1 return lastID end, getDevicesByCategory = function(c) assert(c == 'engine') return engines end }
  electrics = { values = { rpm = 900, throttle = 0, gearIndex = 1, ignitionLevel = 2 } }
  objectId = 7
  obj = { setEngineSound = function(_, id, rpm, load, hz, volume) assert(id and rpm == 0 and load == 0 and hz == 0 and volume == 0) end,
    queueGameEngineLua = function(_, code)
      local car, id, gain = code:match('^core_sounds%.setEngineSoundParameterList%((%d+),(%d+),{main_gain=(%-%d+)}%)$')
      assert(car == '7', code) for _, e in ipairs(engines) do e.loud[tonumber(id)] = tonumber(gain) end
    end,
    createSFXSource2 = function(_, file, kind, _, node) assert(kind == 'AudioDefault3D' and node) made[#made + 1] = file return #made - 1 end,
    setVolumePitchCT = function(_, id, v, p) assert(made[id + 1] and v >= 0 and v <= 2 and p > 0.8 and p < 1.2) end,
    cutSFX = function() end, playSFX = function(_, id) played[#played + 1] = made[id + 1] end }
  return assert(loadfile(root .. '/installer/data/pfsSound.lua'))()
end
local function run(m, seconds, f) for i = 1, seconds * 60 do if f then f(i / 60 / seconds) end m.updateGFX(1 / 60) end end
local function ev(rpm, gas, gear) local e = electrics.values e.rpm, e.throttle, e.gearIndex = rpm, gas, gear or e.gearIndex end
-- Only what the engine's own numbers point to may be heard: anything else is an idle that never goes away.
local function alone(e)
  local c = e.soundConfiguration
  for id, gain in pairs(e.loud) do if gain > -50 and id ~= e.engineSoundID and id ~= e.engineSoundIDExhaust then return false end end
  return c.engine.soundID == e.engineSoundID and c.exhaust.soundID == e.engineSoundIDExhaust and e.loud[e.engineSoundID] > -50 and e.loud[e.engineSoundIDExhaust] > -50
end
local function count(p) local n = 0 for _, f in ipairs(played) do if f:find(p) then n = n + 1 end end return n end
math.randomseed(5)

-- the sound goes on, and comes off without a trace
local e = newEngine()
local m = newCar({ e })
run(m, 0.1)
local c = e.soundConfiguration
check(c.engine.blendFile == 'e.json' and c.exhaust.blendFile == 'x.json' and e.blends[1] and #e.blends == 2, 'both sounds are replaced once')
check(c.engine.params.eq_a_gain == 0 and c.engine.params.eq_a_freq == 100 and c.exhaust.params.base_gain == 0 and c.engine.params.base_gain == -5 and c.exhaust.params.base_muffled == 0.04 and c.engine.params.mufflingOffset == 0.1, 'and tuned')
check(e.sent.exhaust.id == e.engineSoundIDExhaust and e.engineSoundID > 1 and e.engineSoundIDExhaust > 1 and alone(e), 'under numbers of its own, and the car\'s own sound is silent')
check(e.instantAfterFireCoef > 1 and e.sustainedAfterFireCoef == 2, 'more flames, never fewer')
check(#made == 8, 'the bangs are loaded')
m.set({ enabled = false })
check(c.engine.blendFile == 'own_engine' and c.exhaust.blendFile == 'own_exhaust' and c.engine.params.eq_a_gain == 5 and c.exhaust.params.base_gain == -2 and c.exhaust.params.base_muffled == 0.3 and e.instantAfterFireCoef == 0.5, 'off gives the car its own back')
check(alone(e) and e.engineSoundID == 0 and e.engineSoundIDExhaust == 1, 'and nothing of this mod plays on')
m.set({ enabled = true, volume = 0.5 })
check(c.exhaust.blendFile == 'x.json' and math.abs(c.exhaust.params.base_gain - (0 - 6.02)) < 0.01, 'on again, quieter')
m.set({ volume = 99, pops = 'x', bangs = 0 / 0 })
check(c.exhaust.params.base_gain == 0, 'values stay within their limits')
c.exhaust.params.base_gain, c.exhaust.blendFile = -2, 'own_exhaust'
m.onReset() run(m, 0.5)
check(c.exhaust.blendFile == 'x.json' and c.exhaust.params.base_gain == 0, 'back after a reset')
check(#errors == 0, 'no errors: ' .. tostring(errors[1]))

-- the car's own exhaust and size are heard
e = newEngine()
sounds = { hzToFMODHz = function(hz) return hz end }
local function pipe(open, change) for _, n in ipairs(e.thermals.exhaustEndNodes) do n.exhaustAudioOpennessCoef, n.exhaustAudioGainChange = open, change end end
e.soundConfiguration.exhaust.params.eq_a_gain, e.soundConfiguration.exhaust.params.eq_a_freq, e.soundConfiguration.exhaust.params.eq_b_freq = 2, 80, 900
pipe(0.2, -5) INFO.litres = 5 pfsCold = { identify = function() return { litres = 2.5 } end }
m = newCar({ e }) run(m, 0.1)
local x = e.soundConfiguration.exhaust.params
check(#errors == 0 and x.base_gain == -3 and math.abs(x.base_muffled - 0.28) < 1e-6 and x.eq_a_gain == -3 and x.eq_b_gain == -1 and x.eq_b_freq == 1500, 'a silenced small engine is quieter, darker and thinner: ' .. table.concat({ x.base_gain, x.base_muffled, x.eq_a_gain, x.eq_b_gain, x.eq_b_freq }, ' '))
pipe(1, 0) x.base_gain = -2 pfsCold = { identify = function() return { litres = 10 } end } run(m, 1.5)
check(x.base_gain == 0 and math.abs(x.base_muffled - 0.04) < 1e-6 and x.eq_a_gain == 3 and x.eq_b_gain == -3, 'another pipe on the way, and a big one is deeper')
pfsCold = { identify = function() error('no') end } m.set({ pops = 1 }) check(x.eq_a_gain == 0 and #errors == 0, 'without a size it is left out')
m.set({ enabled = false }) check(x.eq_a_gain == 2 and x.eq_a_freq == 80 and x.eq_b_gain == -4 and x.eq_b_freq == 900 and x.base_muffled == 0.3, 'and off gives it all back')
pfsCold, sounds, INFO.litres = nil, nil, nil
e = newEngine() m = newCar({ e }) run(m, 0.1) c = e.soundConfiguration

-- another one while driving
m.set({ pick = 2 }) check(c.exhaust.blendFile == 'x2.json' and c.engine.blendFile == 'e2.json' and #made == 9, 'another sound is picked')
m.set({ pick = 1 }) check(c.exhaust.blendFile == 'x.json' and #made == 9, 'and the first again, without loading it twice')
m.set({ pick = 9 }) check(c.exhaust.blendFile == 'x.json', 'one that is gone falls back to the first')
m.set({ enabled = false }) check(c.exhaust.blendFile == 'own_exhaust', 'off after that is still the car\'s own')

m.set({ enabled = true })
for i = 1, 6 do m.set({ pick = i % 2 + 1 }) check(alone(e), 'one engine at a time') end
check(#e.blends == 4, 'and each is loaded once: ' .. #e.blends)

-- pops and bangs
m = newCar({ newEngine() })
ev(900, 0, 1) run(m, 3) check(#played == 0, 'quiet at idle')
run(m, 2, function(t) ev(2000 + 4500 * t, 1, 2) end) check(#played == 0, 'quiet under power')
ev(5000, 1, 3) run(m, 0.05) check(count('s') == 1, 'a bang on the upshift')
run(m, 1.5, function(t) ev(5000 + 1500 * t, 1, 3) end)
local n = #played run(m, 2.5, function(t) ev(6500 - 4500 * t, 0) end)
check(#played - n >= 4 and #played - n < 20, 'a crackle off the pedal: ' .. #played - n)
n = #played run(m, 3, function() ev(1800, 0) end) check(#played == n, 'that ends')
ev(6950, 1) run(m, 1) check(#played - n >= 5, 'the limiter bangs')
run(m, 1) ev(5000, 1, 2) n = #played run(m, 0.2) check(count('s') == 1, 'none on a downshift')
m.set({ pops = 0 }) played = {} run(m, 1) run(m, 2, function(t) ev(6500 - 4000 * t, 0) end) check(#played == 0, 'pops can be switched off')
m.set({ pops = 1 }) run(m, 1, function() ev(6000, 1) end) electrics.values.ignitionLevel = 0 played = {} run(m, 1, function(t) ev(6000 - 4000 * t, 0) end)
check(#played == 0, 'none with the engine switched off')
check(#errors == 0, 'no errors while driving: ' .. tostring(errors[1]))

-- which cars
e = newEngine({ requiredEnergyType = 'diesel' }) m = newCar({ e }) run(m, 0.1)
check(#e.blends == 0, 'diesels keep theirs') m.set({ diesel = true }) check(#e.blends == 2 and #made == 8, 'unless asked') m.set({ diesel = false }) check(e.soundConfiguration.engine.blendFile == 'own_engine', 'and back')
e = newEngine({ type = 'electricMotor' }) m = newCar({ e }) run(m, 1) check(#e.blends == 0 and #made == 0 and #errors == 0, 'electric cars too')
m = newCar({}) run(m, 1) check(#errors == 0, 'a trailer')
e = newEngine() e.soundConfiguration = nil m = newCar({ e }) run(m, 1) check(#errors == 0 and #made == 0, 'an old mod with sounds of its own kind')
e = newEngine() m = newCar({ e }, nil, false) run(m, 1) check(#e.blends == 0, 'traffic keeps its sound') playerInfo.anyPlayerSeated = true run(m, 0.1) check(#e.blends == 2, 'until one sits in it')
e = newEngine() m = newCar({ e }, { enabled = false }) run(m, 0.1) check(#e.blends == 0, 'saved as off')
e = newEngine() e.soundConfiguration.exhaust = nil m = newCar({ e }) run(m, 0.1) check(e.soundConfiguration.engine.blendFile == 'x.json', 'a car with one sound gets the exhaust')
e = newEngine() e.thermals = nil e.initExhaustSound = function(_, _, _, nodes) assert(nodes[1][1] == 3) end m = newCar({ e }) run(m, 0.1) check(#errors == 0, 'a car without an exhaust: ' .. tostring(errors[1]))
e = newEngine() m = newCar({ e }) e.setEngineSoundParameterList = function() error('changed by an update') end run(m, 1)
check(#errors == 1 and e.soundConfiguration.engine.blendFile == 'own_engine' and e.soundConfiguration.exhaust.blendFile == 'own_exhaust', 'an error is logged once and the car gets its own sound back')
-- only the cars that were chosen
e = newEngine() m = newCar({ e }, {}) run(m, 1) ev(6950, 1) run(m, 1)
check(#e.blends == 0 and #made == 0 and #played == 0 and #errors == 0 and e.soundConfiguration.engine.params.base_gain == -3 and e.instantAfterFireCoef == 0.5, 'a car nobody chose is left alone, without bangs')
m.set({ cars = '|pickup|etk800x|' }) check(#e.blends == 0, 'also when others are chosen')
m.set({ cars = '|pickup|etk800|' }) check(#e.blends == 2 and alone(e), 'this one gets it')
m.set({ cars = '' }) check(e.soundConfiguration.exhaust.blendFile == 'own_exhaust' and alone(e), 'and gives it back')
m.set({ every = true }) check(e.soundConfiguration.exhaust.blendFile == 'x.json', 'or all of them')
e = newEngine() m = newCar({ e }, { cars = '|etk800|' }) run(m, 0.1) check(#e.blends == 2, 'saved for this car')
v = nil m = newCar({ newEngine() }, { cars = '|etk800|' }) v = nil run(m, 0.1) check(#errors == 0, 'a car without a folder')

-- the hub's engines name their sound
e = newEngine() m = newCar({ e }, {}) v.data.mainEngine = { pfsSound = 'Two', pfsPops = 0 } run(m, 0.1) c = e.soundConfiguration
check(c.exhaust.blendFile == 'x2.json' and #errors == 0, 'an engine from the hub plays its own sound: ' .. tostring(errors[1]))
check(e.instantAfterFireCoef == 0.5, 'and its electronics say how much it pops')
run(m, 1, function() ev(6500, 1) end) played = {} run(m, 2, function(t) ev(6500 - 4000 * t, 0) end) check(#played == 0, 'down to not at all')
m.set({ match = false }) check(c.exhaust.blendFile == 'own_exhaust' and alone(e), 'unless it is treated like any other car')
m.set({ cars = '|etk800|' }) check(c.exhaust.blendFile == 'x.json' and alone(e), 'then the menu can pick for it')
v.data.mainEngine.pfsSound = 'Gone' m.set({ match = true, pick = 2 }) check(c.exhaust.blendFile == 'x2.json', 'a sound that isn\'t in the mod leaves it to the menu')
e = newEngine() m = newCar({ e }, { every = true }) v.data.mainEngine = { engineLab = 'My V8' } run(m, 0.1) check(e.soundConfiguration.exhaust.blendFile == 'own_exhaust' and #errors == 0, 'an engine from Engine Lab keeps the sound that was made for it')
v = nil
print(passed .. ' passed, ' .. failed .. ' failed')
os.exit(failed == 0 and 0 or 1)
