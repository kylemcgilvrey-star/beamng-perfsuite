-- Second engine: the twin kit adds the torque of a second engine to the main one because both turn the same shaft.
-- When the second engine is torn off its mounts, or its mounts are gone, only the share of the main engine is left.
-- The share comes from the jbeam, because either engine can have more upgrades than the other.
local M = {}

local CHECK_INTERVAL = 0.1
local DEFAULT_MAIN_SHARE = 0.5

local mountBeam = nil
local isLost = false
local checkTimer = 0

local function findMount()
  mountBeam = nil
  isLost = false
  checkTimer = 0
  for _, beam in pairs(v.data.beams or {}) do
    if beam.name == "engine2" then
      mountBeam = beam.cid
      return
    end
  end
end

local function loseSecondEngine()
  isLost = true
  local engine = powertrain.getDevice("mainEngine")
  if engine and engine.scaleOutputTorque then
    local kit = v.data.kyleGokartTwin
    engine:scaleOutputTorque(kit and kit.mainShare or DEFAULT_MAIN_SHARE)
  end
  guihooks.message("Second engine lost", 5, "vehicle.damage.engine2")
end

local function updateGFX(dt)
  if not mountBeam or isLost then
    return
  end
  checkTimer = checkTimer + dt
  if checkTimer < CHECK_INTERVAL then
    return
  end
  checkTimer = 0
  if obj:beamIsBroken(mountBeam) then
    loseSecondEngine()
  end
end

M.onInit = findMount
M.onReset = findMount
M.updateGFX = updateGFX

return M
