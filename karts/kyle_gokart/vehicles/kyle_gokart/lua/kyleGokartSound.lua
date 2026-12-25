-- Go-kart engine sound: keeps its own recordings and turns them up for the open cockpit view.
-- Sound mods that swap engine sounds ask each engine for its sound configuration and skip engines that have none.
-- The game itself only asks for it in the sound debug window, so the kart answers with nothing.
local M = {}

-- The engine sits right behind the seats with nothing in between, so the cockpit gets the full level.
local INSIDE = {
  engine = {gain = 4, muffling = -0.15},
  exhaust = {gain = 3, muffling = -0.2}
}
local OUTSIDE = {gain = 0, muffling = 0}
local CHECK_INTERVAL = 0.15

local inside = false
local checkTimer = 0

local function noSoundConfiguration()
  return nil
end

local function keepOwnSound()
  for _, engine in pairs(powertrain.getDevicesByCategory("engine") or {}) do
    if engine.getSoundConfiguration then
      engine.getSoundConfiguration = noSoundConfiguration
    end
  end
end

local function applyLevel(engine, reference, soundID)
  local config = engine.soundConfiguration and engine.soundConfiguration[reference]
  local params = config and config.params
  if not soundID or not params or not params.base_gain or not params.base_muffled then
    return
  end
  local level = inside and INSIDE[reference] or OUTSIDE
  -- the game resets the offsets when the kart respawns or the exhaust breaks, so compare instead of setting once
  if params.gainOffset ~= level.gain or params.mufflingOffset ~= level.muffling then
    params.gainOffset = level.gain
    params.mufflingOffset = level.muffling
    engine:setEngineSoundParameterList(soundID, params, reference)
  end
end

-- answer from the game engine side: is the player's camera sitting in this kart?
local function setInside(isInside)
  inside = isInside
end

local function updateGFX(dt)
  checkTimer = checkTimer + dt
  if checkTimer < CHECK_INTERVAL then
    return
  end
  checkTimer = 0

  local id = obj:getId()
  obj:queueGameEngineLua(string.format(
    "local k = be:getObjectByID(%d) if k and core_camera and core_camera.isCameraInside then " ..
    "local i = be:getPlayerVehicleID(0) == %d and core_camera.isCameraInside(0, core_camera.getPosition()) == 1 " ..
    "if i ~= %s then k:queueLuaCommand('if kyleGokartSound then kyleGokartSound.setInside(' .. tostring(i) .. ') end') end end",
    id, id, tostring(inside)))

  for _, engine in pairs(powertrain.getDevicesByCategory("engine") or {}) do
    if engine.setEngineSoundParameterList then
      applyLevel(engine, "engine", engine.engineSoundID)
      applyLevel(engine, "exhaust", engine.engineSoundIDExhaust)
    end
  end
end

M.onInit = keepOwnSound
M.onVehicleLoaded = keepOwnSound
M.updateGFX = updateGFX
M.setInside = setInside

return M
