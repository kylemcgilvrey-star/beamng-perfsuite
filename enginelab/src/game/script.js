// What the game runs beside an engine from Engine Lab: lua/vehicle/extensions/auto/engineLab.lua in the mod.
export default String.raw`-- Comes with every engine from Engine Lab. The recordings of such an engine already have its own exhaust and silencer in them. The game would muffle
-- them again with the silencer of the car, so here the exhaust plays as it was recorded. No other engine is touched.
local M = {}
local todo = true
local mixes = {}

-- ---------------------------------------------------------------- the mix
-- The game gives an engine two sounds, one under the bonnet and one at the tips, each fading between off the throttle and on it. An engine from
-- Engine Lab has more: at the tips and at the intake four loads each, and the walls of the pipes under the floor. If anything here fails, the two
-- sounds of the game play on.
local function clamp(x, a, b) return x < a and a or x > b and b or x end
local function send(what, id, value) obj:queueGameEngineLua(string.format('core_sounds.%s(%d,%d,%s)', what, objectId, id, serialize(value))) end

-- The node of the car closest to a place, and never the car's own nothing: without one it is the engine's.
local function nodeAt(engine, x, y, z)
  local best, near = engine.engineNodeID, 1e9
  for _, n in pairs(v.data.nodes or {}) do
    local p = n.pos
    if p and n.cid then
      local d = (p.x - x) ^ 2 + (p.y - y) ^ 2 + (p.z - z) ^ 2
      if d < near then best, near = n.cid, d end
    end
  end
  return best
end

local function tips(engine)
  local pairs_ = {}
  for _, n in pairs(engine.thermals and engine.thermals.exhaustEndNodes or {}) do pairs_[#pairs_ + 1] = { n.start, n.finish } end
  if #pairs_ == 0 then pairs_[1] = { engine.engineNodeID, engine.engineNodeID } end
  return pairs_
end

-- Where the intake and the pipes are: the mouth sits on top of the engine towards the near end of the car, the pipes halfway to the tips, low down.
local function places(engine, ends)
  local nodes, at = v.data.nodes or {}, nil
  local sum, count = 0, 0
  for _, n in pairs(nodes) do
    if n.pos then sum, count = sum + n.pos.y, count + 1 end
    if n.cid == engine.engineNodeID then at = n.pos end
  end
  local tip = nodes[ends[1][2]] and nodes[ends[1][2]].pos
  if not at or count == 0 then return engine.engineNodeID, engine.engineNodeID end
  local out = at.y < sum / count and -1 or 1
  local intake = nodeAt(engine, at.x, at.y + out * 0.35, at.z + 0.3)
  if not tip then return intake, engine.engineNodeID end
  return intake, nodeAt(engine, (at.x + tip.x) / 2, (at.y + tip.y) / 2, math.min(at.z, tip.z))
end

local function voice(mix, name, exhaust, where)
  local id = powertrain.getEngineSoundID()
  obj:queueGameEngineLua(string.format('core_sounds.%s(%d,%d,%q,%s,1,1)', exhaust and 'initExhaustSound' or 'initEngineSound', objectId, id, mix.path .. name .. '.sfxBlend2D.json', serialize(where)))
  return id
end

local function build(engine, data)
  local c = engine.soundConfiguration
  if not data.engineLabSounds or not c or not c.engine or not c.exhaust or not engine.updateSounds or not engine.engineSoundIDExhaust or not powertrain.getEngineSoundID then return end
  local ends = tips(engine)
  local intake, floor = places(engine, ends)
  local mix = { engine = engine, path = data.engineLabSounds, file = c.exhaust.blendFile, low = data.engineLabLow or 0.4, high = data.engineLabHigh or 0.62, punch = data.engineLabPunch or 0.6, load = 0, rpm = 0, slow = 0, quiet = 0 }
  mix.tipLow, mix.tipHigh = voice(mix, '_exhaust_low', true, ends), voice(mix, '_exhaust_high', true, ends)
  mix.airLow, mix.airHigh = voice(mix, '_intake_low', false, { intake }), voice(mix, '_intake_high', false, { intake })
  mix.floor = voice(mix, '_pipe', false, { floor })
  mix.per = (c.exhaust.params or {}).fundamentalFrequencyRPMCoef or 8 / 120
  return mix
end

-- The game's own exhaust sound is the plain copy of the two at the tips, so it is silent while they play.
local function follow(mix, params)
  local engine = mix.engine
  send('setEngineSoundParameterList', mix.tipLow, params)
  send('setEngineSoundParameterList', mix.tipHigh, params)
  if mix.on then send('setEngineSoundParameterList', engine.engineSoundIDExhaust, { main_gain = -60 }) end
end
local function around(mix)
  local params = {}
  for k, x in pairs(mix.engine.soundConfiguration.engine.params or {}) do params[k] = x end
  local tip = mix.engine.soundConfiguration.exhaust.params or {}
  params.main_gain = tip.main_gain or 0
  send('setEngineSoundParameterList', mix.airLow, params)
  send('setEngineSoundParameterList', mix.airHigh, params)
  params.muffled = 0.15
  send('setEngineSoundParameterList', mix.floor, params)
end

local function play(mix, dt)
  local engine = mix.engine
  local rpm = math.abs(engine.outputAV1 or 0) * 9.549296596425384
  -- As the game works out the load, but quicker to follow: a stab at the pedal is to be heard as one.
  local most = (engine.torqueCurve and engine.torqueCurve[math.floor(rpm)] or 1) * (engine.intakeAirDensityCoef or 1)
  local base = 0.3 * math.min((engine.idleTorque or 0) / math.max(most, 1), 1)
  local load = clamp(((engine.instantEngineLoad or 0) - base) / (1 - base), 0, 1)
  mix.rpm = mix.rpm + (rpm - mix.rpm) * (1 - math.exp(-40 * dt))
  mix.load = mix.load + (load - mix.load) * (1 - math.exp(-(load > mix.load and 38 or 26) * dt))
  mix.slow = mix.slow + (mix.load - mix.slow) * (1 - math.exp(-3.5 * dt))
  local x, r = mix.load, mix.rpm
  local loud = r > 0.1 and (engine.engineVolumeCoef or 1) or 0
  local hit = 1 - 0.2 * mix.punch * (1 - clamp((x - mix.slow) * 1.6, 0, 1))   -- the first moment of a stab is the loudest
  local w = clamp((x - mix.low) / (mix.high - mix.low), 0, 1) * math.pi / 2
  local a, b = math.cos(w), math.sin(w)
  local down, up = clamp(x / mix.low, 0, 1), clamp((x - mix.high) / (1 - mix.high), 0, 1)
  local tone = sounds and sounds.hzToFMODHz and sounds.hzToFMODHz(r * mix.per) or 0
  obj:setEngineSound(mix.tipLow, r, down, tone, loud * hit * a)
  obj:setEngineSound(mix.tipHigh, r, up, tone, loud * hit * b)
  obj:setEngineSound(mix.airLow, r, down, tone, loud * hit * a)
  obj:setEngineSound(mix.airHigh, r, up, tone, loud * hit * b)
  obj:setEngineSound(mix.floor, r, x, tone, loud)
end

-- Another sound was put on this car, by the hub for example: then these are out of the way.
local function stop(mix)
  if not mix.on then return end
  mix.on = false
  for _, k in ipairs({ 'tipLow', 'tipHigh', 'airLow', 'airHigh', 'floor' }) do
    obj:setEngineSound(mix[k], 0, 0, 0, 0)
    send('setEngineSoundParameterList', mix[k], { main_gain = -60 })
  end
  local tip = mix.engine.soundConfiguration.exhaust
  if tip and tip.blendFile == mix.file and tip.params then send('setEngineSoundParameterList', mix.engine.engineSoundIDExhaust, tip.params) end
end

local function hook(mix)
  local engine, was = mix.engine, mix.engine.updateSounds
  local function own(device, dt)
    was(device, dt)
    if not mix.on then return end
    mix.quiet = 0
    local ok, why = pcall(play, mix, dt or 0.016)
    if not ok then
      log('E', 'engineLab', 'The plain sounds are back: ' .. tostring(why))
      mix.failed = true
      stop(mix)
    end
  end
  engine.updateSounds = own
end

-- ---------------------------------------------------------------- the exhaust as it was recorded

local function open(engine, data)
  local c, set = engine.soundConfiguration and engine.soundConfiguration.exhaust, engine.setEngineSoundParameterList
  if engine.engineLabOpen or not set or not c or not c.params or not engine.engineSoundIDExhaust then return end
  local config = v.data[data.soundConfigExhaust] or {}
  local gain = tonumber(config.mainGain) or 0
  engine.engineLabOpen = true
  local ok, mix = pcall(build, engine, data)
  if not ok then log('W', 'engineLab', 'Only the plain sounds: ' .. tostring(mix)) mix = nil end
  local own = c.blendFile
  engine.setEngineSoundParameterList = function(device, id, params, which)
    local mine = device.soundConfiguration.exhaust.blendFile == own   -- not when the hub plays another sound
    if which == 'exhaust' and mine and type(params) == 'table' then
      if params.base_muffled then params.base_muffled = 0 end
      if params.base_gain then params.base_gain = gain end
    end
    local r = set(device, id, params, which)
    if mix and mix.on and mine and type(params) == 'table' then
      if which == 'exhaust' then follow(mix, params) elseif which == 'engine' then around(mix) end
    end
    return r
  end
  if mix then
    local one, nodes = engine.setEngineSoundParameter, engine.setExhaustSoundNodes
    if one then engine.setEngineSoundParameter = function(device, id, name, value, which)
      if mix.on and which == 'exhaust' and id == engine.engineSoundIDExhaust then one(device, mix.tipLow, name, value, which) one(device, mix.tipHigh, name, value, which) device.soundConfiguration.exhaust.soundID = id end
      return one(device, id, name, value, which)
    end end
    if nodes then engine.setExhaustSoundNodes = function(device, id, list)
      if id == engine.engineSoundIDExhaust then send('setExhaustSoundNodes', mix.tipLow, list) send('setExhaustSoundNodes', mix.tipHigh, list) end
      return nodes(device, id, list)
    end end
    mix.on = true
    mixes[#mixes + 1] = mix
    hook(mix)
  end
  engine:setEngineSoundParameterList(engine.engineSoundIDExhaust, c.params, 'exhaust')
  if mix then around(mix) end
  log('I', 'engineLab', tostring(data.engineLab) .. (mix and ': four places, four loads' or ': exhaust plays as recorded'))
end

-- The hub's realistic starts pick a recorded starter by the engine. This engine brings its own.
local function starter(engine, data)
  local hub = extensions and (extensions.pfsCold or extensions.auto_pfsCold)
  local file = data.engineLabStarter
  if not hub or type(hub.recording) ~= 'function' or not file or hub.engineLab then return end
  local was, own = hub.recording, { name = data.engineLab, volume = 0.8, files = { { file = file, rpm = tonumber(data.engineLabStarterRPM) or 180 } } }
  hub.engineLab = true
  hub.recording = function(list, e) if e and e.kind == 'diesel' then return was(list, e) end return own end
end

local function start()
  for _, engine in ipairs(powertrain.getDevicesByType('combustionEngine')) do
    local data = v.data[engine.name]
    if data and data.engineLab then
      starter(engine, data)
      open(engine, data)
    end
  end
end

function M.updateGFX()
  for _, mix in ipairs(mixes) do
    local tip = mix.engine.soundConfiguration.exhaust
    if tip and tip.blendFile ~= mix.file then stop(mix)
    elseif not mix.on and not mix.failed and tip then
      mix.on = true
      mix.engine:setEngineSoundParameterList(mix.engine.engineSoundIDExhaust, tip.params, 'exhaust')
      around(mix)
    end
    -- The hub hands back the function it found when its own work is done, which may be one from before this.
    mix.quiet = mix.quiet + 1
    if mix.on and mix.quiet > 30 then mix.quiet = 0 hook(mix) end
  end
  if not todo then return end
  todo = false
  local ok, why = pcall(start)
  if not ok then log('E', 'engineLab', tostring(why)) end
end
function M.onReset() todo = true end

return M
`;
