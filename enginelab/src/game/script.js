// What the game runs beside an engine from Engine Lab: lua/vehicle/extensions/auto/engineLab_<version>.lua in the mod.
// All mods share that folder, and of two files with one name the game takes either. So each version of the script has a name of its own, and looks after the
// engines that came with it, by the key in their part.
export default String.raw`-- Comes with every engine from Engine Lab. The recordings of such an engine already have its own exhaust and silencer in them. The game would muffle
-- them again with the silencer of the car, so here the exhaust plays as it was recorded. A turbo has recordings of its own, which follow its real speed.
-- The rest of the sound is the game's own work, as for every other car. No other engine is touched.
local M = {}
local KEY = 'engineLabKey'
local todo = true
local spools = {}

local function open(engine, data)
  local c, set = engine.soundConfiguration and engine.soundConfiguration.exhaust, engine.setEngineSoundParameterList
  if engine[KEY] or not set or not c or not c.params or not engine.engineSoundIDExhaust then return end
  local config = v.data[data.soundConfigExhaust] or {}
  local gain, own = tonumber(config.mainGain) or 0, c.blendFile
  engine[KEY] = true
  engine.setEngineSoundParameterList = function(device, id, params, which)
    local mine = device.soundConfiguration.exhaust.blendFile == own   -- not when the hub plays another sound
    if which == 'exhaust' and mine and type(params) == 'table' then
      if params.base_muffled then params.base_muffled = 0 end
      if params.base_gain then params.base_gain = gain end
    end
    return set(device, id, params, which)
  end
  engine:setEngineSoundParameterList(engine.engineSoundIDExhaust, c.params, 'exhaust')
  log('I', 'engineLab', tostring(data[KEY]) .. ': exhaust plays as recorded')
end

-- The turbo: one more sound of the kind the game has for engines, at the speed of its wheel. The game's own whistle stays silent while it plays; without it,
-- that one goes on as before.
local function send(what, id, value) obj:queueGameEngineLua(string.format('core_sounds.%s(%d,%d,%s)', what, objectId, id, serialize(value))) end
local function wind(engine, data)
  local t, c = engine.turbocharger, engine.soundConfiguration and engine.soundConfiguration.engine
  local file, per = string.match(data.engineLabTurbo or '', 'file=([^;]+);per=([%d%.eE%-]+)')
  if not file or not t or not t.turboAV or not c or not c.params or not powertrain.getEngineSoundID then return end
  for _, s in ipairs(spools) do if s.engine == engine then return end end
  local params, gain = {}, tonumber(data.engineLabTurboGain) or 0
  for k, x in pairs(c.params) do params[k] = x end
  params.base_muffled, params.muffled, params.eq_e_gain = 0, 0, 0
  params.eq_a_gain, params.eq_b_gain = (params.eq_a_gain or 0) + gain, (params.eq_b_gain or 0) + gain
  local id = powertrain.getEngineSoundID()
  obj:queueGameEngineLua(string.format('core_sounds.initEngineSound(%d,%d,%q,%s,1,1)', objectId, id, file, serialize({ engine.engineNodeID })))
  send('setEngineSoundParameterList', id, params)
  spools[#spools + 1] = { engine = engine, turbo = t, id = id, per = tonumber(per) * 9.549296596425384, load = 0, own = c.blendFile, quiet = function() end }
  log('I', 'engineLab', tostring(data[KEY]) .. ': the turbo has its own sound')
end
local function spin(s, dt)
  local engine, t = s.engine, s.turbo
  local mine = engine.soundConfiguration.engine.blendFile == s.own   -- not when the hub plays another sound
  if mine and t.updateSounds ~= s.quiet then s.before, t.updateSounds = t.updateSounds, s.quiet elseif not mine and t.updateSounds == s.quiet then t.updateSounds = s.before end
  local rpm, load = math.max(t.turboAV or 0, 0) * s.per, math.max(0, math.min(1, engine.instantEngineLoad or 0))
  s.load = s.load + (load - s.load) * (1 - math.exp(-(load > s.load and 20 or 14) * dt))
  local loud = mine and math.max(0, math.min(1, (rpm - 450) / 450)) or 0
  obj:setEngineSound(s.id, math.max(rpm, 1), s.load, 500, loud)
end

local function start()
  for _, engine in ipairs(powertrain.getDevicesByType('combustionEngine')) do
    local data = v.data[engine.name]
    if data and data[KEY] then open(engine, data) wind(engine, data) end
  end
end

function M.updateGFX(dt)
  if todo then
    todo = false
    local ok, why = pcall(start)
    if not ok then log('E', 'engineLab', tostring(why)) end
  end
  for i = #spools, 1, -1 do
    local ok, why = pcall(spin, spools[i], dt or 0.02)
    if not ok then
      if spools[i].before then spools[i].turbo.updateSounds = spools[i].before end
      table.remove(spools, i)
      log('E', 'engineLab', tostring(why))
    end
  end
end
function M.onReset() todo = true end

return M
`;
