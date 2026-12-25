-- Second engine: the twin kit doubles the torque of the main engine because both engines turn the same shaft.
-- When the second engine is torn off its mounts, or its mounts are gone, the kart is back to one engine.
local M = {}

local CHECK_INTERVAL = 0.1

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
    engine:scaleOutputTorque(0.5)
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
