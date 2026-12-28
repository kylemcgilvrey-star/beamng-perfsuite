// What the game runs beside an engine from Engine Lab: lua/vehicle/extensions/auto/engineLab.lua in the mod.
export default String.raw`-- Comes with every engine from Engine Lab. The recordings of such an engine already have its own exhaust and silencer in them. The game would muffle
-- them again with the silencer of the car, so here the exhaust plays as it was recorded. No other engine is touched.
local M = {}
local todo = true

local function open(engine, data)
  local c, set = engine.soundConfiguration and engine.soundConfiguration.exhaust, engine.setEngineSoundParameterList
  if engine.engineLabOpen or not set or not c or not c.params or not engine.engineSoundIDExhaust then return end
  local config = v.data[data.soundConfigExhaust] or {}
  local gain = tonumber(config.mainGain) or 0
  engine.engineLabOpen = true
  engine.setEngineSoundParameterList = function(device, id, params, which)
    if which == 'exhaust' and type(params) == 'table' then
      if params.base_muffled then params.base_muffled = 0 end
      if params.base_gain then params.base_gain = gain end
    end
    return set(device, id, params, which)
  end
  engine:setEngineSoundParameterList(engine.engineSoundIDExhaust, c.params, 'exhaust')
  log('I', 'engineLab', tostring(data.engineLab) .. ': exhaust plays as recorded')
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
  if not todo then return end
  todo = false
  local ok, why = pcall(start)
  if not ok then log('E', 'engineLab', tostring(why)) end
end
function M.onReset() todo = true end

return M
`;
