// What the game runs beside an engine from Engine Lab: lua/vehicle/extensions/auto/engineLab_<version>.lua in the mod.
// All mods share that folder, and of two files with one name the game takes either. So each version of the script has a name of its own, and looks after the
// engines that came with it, by the key in their part.
export default String.raw`-- Comes with every engine from Engine Lab. The recordings of such an engine already have its own exhaust and silencer in them. The game would muffle
-- them again with the silencer of the car, so here the exhaust plays as it was recorded. The rest of the sound is the game's own work, as for every
-- other car. No other engine is touched.
local M = {}
local KEY = 'engineLabKey'
local todo = true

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

local function start()
  for _, engine in ipairs(powertrain.getDevicesByType('combustionEngine')) do
    local data = v.data[engine.name]
    if data and data[KEY] then open(engine, data) end
  end
end

function M.updateGFX()
  if not todo then return end
  todo = false
  local ok, why = pcall(start)
  if not ok then log('E', 'engineLab', tostring(why)) end
end
function M.onReset() todo = true end

return M
`;
