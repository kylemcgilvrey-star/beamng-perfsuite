-- BeamNG Performance Suite: engine sound. Made by the hub, under Sounds.
-- Gives the cars it is switched on for the sound from this mod, once you sit in them, through the game's own engine sound system, and adds pops and bangs.
-- The car's files aren't changed: switched off, its own sound is back at once.
local M = {}

local ROOT = 'art/sound/pfs/'
local SETTINGS = '/settings/perfsuite/suite.json'
local set = { enabled = true, match = true, every = false, cars = '', pick = 1, volume = 1, pops = 0.8, bangs = 1, diesel = false }
local LIMITS = { volume = { 0, 1 }, pops = { 0, 1 }, bangs = { 0, 2 } }

local sounds, info          -- what is in this mod, and the one that plays
local cars = {}             -- the engines that were changed
local loaded, banks = {}, nil -- the bangs of every sound that was picked, and of the one that plays
local clock, retune, failed, look = 0, nil, false, 0
local playing             -- as it is in the log
local last = { gas = 0, gear = 0, rpm = 0, limiter = 0 }
local heat, crackle, crackleFor, nextPop, row = 0, 0, 1, 0, 0

local function clamp(v, lo, hi) return math.max(lo, math.min(hi, v)) end
local function number(v, other) v = tonumber(v) if not v or v ~= v then return other end return v end

local function take(t)
  if type(t) ~= 'table' then return end
  for k, old in pairs(set) do
    local v = t[k]
    if type(v) == type(old) and v == v then set[k] = LIMITS[k] and clamp(v, LIMITS[k][1], LIMITS[k][2]) or v end
  end
end

-- ---------------------------------------------------------------- the engine

local function copy(t) local r = {} for k, v in pairs(t or {}) do r[k] = v end return r end

local function exhaustEnds(engine)
  local pairs_, ends = {}, engine.thermals and engine.thermals.exhaustEndNodes
  for _, n in pairs(ends or {}) do if n.start and n.finish then pairs_[#pairs_ + 1] = { n.start, n.finish } end end
  if #pairs_ == 0 and engine.engineNodeID then pairs_[1] = { engine.engineNodeID, engine.engineNodeID } end
  return pairs_
end

local function decibel(v) return v <= 0.01 and -60 or 20 * math.log(v) / math.log(10) end

-- How open the car's own exhaust is, from 0 to 1, and the decibels its parts take away: the game works both out from the silencers and pipes that are fitted.
local function exhaustOf(engine)
  local open, change
  for _, e in pairs(engine.thermals and engine.thermals.exhaustEndNodes or {}) do
    if type(e.exhaustAudioOpennessCoef) == 'number' then open = math.max(open or 0, e.exhaustAudioOpennessCoef) end
    if type(e.exhaustAudioGainChange) == 'number' then change = math.max(change or -99, e.exhaustAudioGainChange) end
  end
  return clamp(open or 1, 0, 1), clamp(change or 0, -10, 0)
end

-- How much bigger than the engine of the sound this one is, in doublings. The engine starts' script knows a car's litres, if it is there.
local function sizeOf(car)
  local ok, e = pcall(function() return rawget(_G, 'pfsCold').identify(car.engine) end)
  local litres, own = ok and type(e) == 'table' and not e.hub and tonumber(e.litres), tonumber(info.litres)
  return litres and own and litres > 0 and own > 0 and clamp(math.log(litres / own) / math.log(2), -1.5, 1.5) or 0
end

-- The car's equaliser was made for the car's own recording, so it is taken out. In its place: a bigger engine is deeper, a silenced exhaust darker.
local function tune(car, which, gain, muffle)
  local params = car.config[which].params
  if type(params) ~= 'table' then return end
  for k, v in pairs(params) do
    if type(v) == 'number' and type(k) == 'string' and k:find('^eq_.*gain$') then params[k] = 0 end
  end
  local open, change = exhaustOf(car.engine)
  local game = rawget(_G, 'sounds')
  local low, high = 3 * sizeOf(car), 0
  high = -low
  if muffle < 0.1 then   -- the exhaust
    gain, muffle, high = gain + 0.6 * change, muffle + 0.30 * (1 - open), high - 5 * (1 - open)
  end
  for band, v in pairs({ eq_a = { low, 120 }, eq_b = { high, 1500 } }) do   -- the low and the high shelf
    if v[1] ~= 0 and type(params[band .. '_gain']) == 'number' then
      params[band .. '_gain'] = v[1]
      if type(params[band .. '_freq']) == 'number' and game and game.hzToFMODHz then params[band .. '_freq'] = game.hzToFMODHz(v[2]) end
    end
  end
  params.base_gain = math.min(0, gain + decibel(set.volume))   -- the game takes nothing above 0
  car.gain = car.gain or {}
  car.gain[which] = params.base_gain
  if type(params.base_muffled) == 'number' then params.base_muffled = muffle end
  if type(params.onLoadGain) == 'number' then params.onLoadGain = 1 end
  if type(params.offLoadGain) == 'number' then params.offLoadGain = 1 end
  car.engine:setEngineSoundParameterList(car.config[which].soundID, params, which)
end

-- Every sound of a car has a number of its own, and the game sends the engine speed only to the number in the engine. A sound that is replaced
-- under the same number plays on at the speed it last had: an idle that never goes away. So each one gets its own number, and the old one is silenced.
local FIELD = { engine = 'engineSoundID', exhaust = 'engineSoundIDExhaust' }

-- Not through the engine's own function: that one would make this number the engine's again.
local function silence(id)
  obj:setEngineSound(id, 0, 0, 0, 0)
  obj:queueGameEngineLua(string.format('core_sounds.setEngineSoundParameterList(%d,%d,{main_gain=-60})', objectId, id))
end

local function blend(car, which, file)
  local engine, config = car.engine, car.config[which]
  local old, ids = config.soundID, car.was[which].ids
  local id = ids[file]
  if not id and powertrain.getEngineSoundID and engine[FIELD[which]] == old then id = powertrain.getEngineSoundID() end
  if id and id ~= old then
    local first = not ids[file]
    ids[file], engine[FIELD[which]], config.soundID, config.blendFile = id, id, id, file
    silence(old)
    if not first then return end
  end
  id = id or old
  if which == 'exhaust' then engine:initExhaustSound(id, file, exhaustEnds(engine), 1, 1, which)
  else engine:initEngineSound(id, file, { engine.engineNodeID }, 1, 1, which) end
end

-- Every other car keeps its own sound: only those switched on in the F3 menu get this one, or all of them if that is asked for.
local function wanted()
  if not set.enabled then return false end
  if set.match and cars[1].sound then return true end   -- an engine from the hub
  local model = tostring(v and (v.data and v.data.vehicleDirectory or v.vehicleDirectory) or ''):match('vehicles/([^/]+)')
  return set.every or model ~= nil and set.cars:find('|' .. model .. '|', 1, true) ~= nil
end

local function apply(car)
  car.on = true   -- first, so an error halfway is undone as well
  local both = car.config.exhaust ~= nil
  for which in pairs(car.was) do
    -- A car with one sound only gets the exhaust: that is the part one hears.
    local file = (which == 'exhaust' or not both) and info.exhaust or info.engine
    if car.config[which].blendFile ~= file then blend(car, which, file) end
    if which == 'exhaust' or not both then tune(car, which, number(info.exhaustGain, 0), 0.04) else tune(car, which, number(info.engineGain, -5), 0.3) end
  end
  -- More flames from the game's own afterfire.
  for k, v in pairs({ instantAfterFireCoef = 1.5, sustainedAfterFireCoef = 1.5 }) do
    if type(car.fire[k]) == 'number' then car.engine[k] = math.max(car.fire[k], v * set.pops * car.pops) end
  end
end

local function restore(car)
  if not car.on then return end
  for which, was in pairs(car.was) do if car.config[which].blendFile ~= was.file then blend(car, which, was.file) end end
  for which, was in pairs(car.was) do
    local params = car.config[which].params
    if type(params) == 'table' then
      -- Muffling and gain change while driving, so only what was changed here goes back.
      for k, v in pairs(was.params) do if k == 'base_gain' or k == 'base_muffled' or k == 'onLoadGain' or k == 'offLoadGain' or tostring(k):find('^eq_.*gain$') or tostring(k):find('^eq_.*freq$') then params[k] = v end end
      car.engine:setEngineSoundParameterList(car.config[which].soundID, params, which)
    end
  end
  for k, v in pairs(car.fire) do car.engine[k] = v end
  car.on = false
end

-- The engines made by the hub say in their parts which sound is theirs, and how much they pop: that comes with their electronics.
local function part(engine, key)
  local data = v and v.data and v.data[engine.name]
  return type(data) == 'table' and data[key] or nil
end

local function find()
  cars = {}
  for _, engine in pairs(powertrain.getDevicesByCategory('engine') or {}) do
    local config = engine.type == 'combustionEngine' and engine.getSoundConfiguration and engine:getSoundConfiguration()
    -- Engines from Engine Lab bring a sound of their own, made for exactly that engine.
    if type(config) == 'table' and not part(engine, 'engineLab') and (set.diesel or engine.requiredEnergyType ~= 'diesel') then
      local car = { engine = engine, config = config, was = {}, sound = part(engine, 'pfsSound'), pops = clamp(number(part(engine, 'pfsPops'), 1), 0, 1.5), fire = { instantAfterFireCoef = engine.instantAfterFireCoef, sustainedAfterFireCoef = engine.sustainedAfterFireCoef } }
      for _, which in ipairs({ 'engine', 'exhaust' }) do
        local c = config[which]
        if c and c.blendFile and c.soundID then car.was[which] = { file = c.blendFile, params = copy(c.params), ids = { [c.blendFile] = c.soundID } } end
      end
      if next(car.was) then cars[#cars + 1] = car end
    end
  end
end

-- ---------------------------------------------------------------- pops and bangs

local function loadBangs()
  banks = loaded[info]
  if banks then return end
  banks = {}
  loaded[info] = banks
  local engine = cars[1].engine
  local ends = exhaustEnds(engine)
  local count = 0
  for kind, files in pairs(info.bangs) do
    local bank = { next = 1 }
    for _, file in ipairs(files) do
      count = count + 1
      local node = ends[(count - 1) % #ends + 1]
      if node then bank[#bank + 1] = obj:createSFXSource2(file, 'AudioDefault3D', 'pfsBang' .. info.name .. count, node[2], 0) end
    end
    banks[kind] = bank
  end
end

local function bang(kind, loud)
  local bank = banks and banks[kind]
  if not bank or #bank == 0 or set.bangs <= 0 then return end
  -- In turn, starting anywhere: the one that ended longest ago, so no tail is cut off.
  local id = bank[bank.next]
  bank.next = bank.next % #bank + 1
  if math.random() < 0.3 then bank.next = bank.next % #bank + 1 end
  obj:setVolumePitchCT(id, clamp(loud * set.bangs * (0.8 + 0.3 * math.random()), 0, 2), 0.93 + 0.12 * math.random(), 1, 0)   -- 1: not muffled
  obj:cutSFX(id)
  obj:playSFX(id)
  M.count = M.count + 1
end
M.count = 0

local function pops(dt)
  local engine = cars[1].engine
  local e = electrics.values
  local rpm, gas, gear = number(e.rpm, 0), number(e.throttle, 0), number(e.gearIndex, 0)
  local top = math.max(1000, number(engine.maxRPM, number(e.maxrpm, 7000)))
  local speed = rpm / top
  local much = set.pops * cars[1].pops
  local running = rpm > 400 and not engine.isBroken and not engine.isStalled and number(e.ignitionLevel, 2) > 1
  -- Fuel and heat collect in the pipe with the pedal down.
  heat = clamp(heat + (gas > 0.5 and speed > 0.35 and speed * dt * 2.2 or -dt * 0.22), 0, 1)
  if not running or much <= 0 then crackle = 0 last.gas, last.gear, last.rpm = gas, gear, rpm return end

  -- Off the pedal: one bang, then a crackle that thins out.
  if gas < 0.12 and last.peak and last.peak > 0.45 and speed > 0.38 and heat > 0.12 then
    bang(speed > 0.6 and math.random() < 0.35 + 0.6 * much and 'bang' or 'pop', 0.65 + 0.35 * speed)
    crackleFor = (0.6 + 1.1 * much) * (0.4 + 0.6 * heat) * (0.5 + 0.6 * speed)
    crackle, nextPop, row, last.peak = crackleFor, 0.16, 2, 0
  end
  last.peak = math.max(gas, (last.peak or 0) - dt * 2.5)

  -- An upshift under power.
  if gear > last.gear and last.gear > 0 and last.rpm / top > 0.5 and heat > 0.15 then bang('shift', 0.7 + 0.3 * speed) end

  -- The limiter.
  last.limiter = last.limiter - dt
  if gas > 0.8 and speed > 0.975 and last.limiter <= 0 then
    bang(math.random() < 0.3 * much and 'bang' or 'pop', 0.7)
    last.limiter = (0.11 + 0.04 * math.random()) / clamp(much, 0.4, 1)
  end

  if crackle > 0 then
    if gas > 0.25 or speed < 0.2 then crackle = 0
    else
      crackle, nextPop = crackle - dt, nextPop - dt
      if nextPop <= 0 then
        local left = clamp(crackle / crackleFor, 0, 1)
        local d = math.random()
        bang(d < 0.14 * much and 'bang' or d < 0.8 and 'pop' or 'crackle', 0.5 + 0.5 * left)
        -- In rows with an even beat, bap-bap-bap, and then a breath.
        row = row > 0 and row - 1 or math.random(1, 3)
        nextPop = (row > 0 and 0.095 + 0.015 * math.random() or 0.26 + 0.3 * math.random()) * (1.25 - 0.4 * left) / math.max(0.4, much)
      end
    end
  end
  last.gas, last.gear, last.rpm = gas, gear, rpm
end

-- ---------------------------------------------------------------- the game's calls

-- An error here never stops the car: it is written down once and the car's own sound stays.
local function guard(f, ...)
  if failed then return end
  local ok, err = pcall(f, ...)
  if ok then return end
  failed = true
  M.error = tostring(err)
  log('E', 'pfsSound', 'Engine sound stopped: ' .. M.error)
  for _, car in ipairs(cars) do pcall(restore, car) end
end

local function refresh()
  info = sounds[math.floor(set.pick)] or sounds[1]
  if #cars == 0 then return end
  if set.match and cars[1].sound then
    for _, s in ipairs(sounds) do if s.name == cars[1].sound then info = s end end
  end
  local on = wanted()
  local now = on and tostring(info.name) or 'the car\'s own'
  if now ~= playing then playing = now log('I', 'pfsSound', 'Engine sound: ' .. now) end
  if on then loadBangs() for _, car in ipairs(cars) do apply(car) end
  else for _, car in ipairs(cars) do restore(car) end end
end

local function start()
  local list = jsonReadFile('/' .. ROOT .. 'sound.json') or jsonReadFile(ROOT .. 'sound.json')
  sounds = type(list) == 'table' and list.sounds
  if type(sounds) ~= 'table' or not sounds[1] then error('sound.json is missing') end
  local saved = jsonReadFile(SETTINGS)
  take(type(saved) == 'table' and saved.sound)
  find()
  refresh()
end

-- From the F3 menu, while driving.
function M.set(values)
  local diesel = set.diesel
  take(values)
  if not info then return end
  guard(function()
    if set.diesel ~= diesel then
      for _, car in ipairs(cars) do restore(car) end
      find()
    end
    refresh()
  end)
end

function M.updateGFX(dt)
  if failed or dt <= 0 then return end
  -- Other cars keep their own sound until somebody sits in them. That also saves memory in traffic.
  if not info then
    if playerInfo and playerInfo.anyPlayerSeated then guard(start) if not info then failed = true end end
    return
  end
  if #cars == 0 then return end
  clock = clock + dt
  if retune and clock > retune then retune = nil guard(refresh) end
  if clock > look then   -- a pipe that breaks off makes the game set its own values again
    look = clock + 1
    for _, car in ipairs(cars) do for which, gain in pairs(car.on and car.gain or {}) do if car.config[which].params.base_gain ~= gain then retune = retune or clock end end end
  end
  if cars[1].on then guard(pops, dt) end
end

-- After a reset the game sets the car's own gains again.
function M.onReset()
  heat, crackle, last.peak = 0, 0, 0
  if info then retune = clock + 0.25 end
end

return M
