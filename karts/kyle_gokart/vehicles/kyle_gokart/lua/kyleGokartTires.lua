-- Winter and ice tires: the game knows one friction value per tire, so studs, screws, chains and siped winter
-- rubber would grip dry asphalt as much as ice. This scales the tread friction with the ground under each wheel.
-- The factors come from the tire parts: kgIceGrip / kgIceSlide (ice) and kgSnowGrip / kgSnowSlide (snow).
local M = {}

local MATERIAL_ICE = 21
local MATERIAL_SNOW = 22

local tires = {}
local tireCount = 0

local function setGrip(tire, surface)
  local grip, slide = 1, 1
  if surface == MATERIAL_ICE then
    grip, slide = tire.iceGrip, tire.iceSlide
  elseif surface == MATERIAL_SNOW then
    grip, slide = tire.snowGrip, tire.snowSlide
  end
  for _, node in ipairs(tire.nodes) do
    obj:setNodeFrictionSlidingCoefs(node.cid, node.friction * grip, node.sliding * slide)
  end
  tire.surface = surface
end

local function findTires()
  tires = {}
  tireCount = 0
  for _, wd in pairs(wheels.wheels or {}) do
    local data = v.data.wheels and v.data.wheels[wd.cid]
    if data and data.kgIceGrip and wd.treadNodes then
      local nodes = {}
      for _, cid in pairs(wd.treadNodes) do
        local node = v.data.nodes[cid]
        if node then
          local friction = type(node.frictionCoef) == "number" and node.frictionCoef or 1
          local sliding = type(node.slidingFrictionCoef) == "number" and node.slidingFrictionCoef or friction
          table.insert(nodes, {cid = cid, friction = friction, sliding = sliding})
        end
      end
      tireCount = tireCount + 1
      tires[tireCount] = {
        wheel = wd,
        nodes = nodes,
        surface = 0,
        iceGrip = data.kgIceGrip,
        iceSlide = data.kgIceSlide or data.kgIceGrip,
        snowGrip = data.kgSnowGrip or 1,
        snowSlide = data.kgSnowSlide or data.kgSnowGrip or 1
      }
    end
  end
end

local function onReset()
  for i = 1, tireCount do
    setGrip(tires[i], 0)
  end
end

local function updateGFX()
  for i = 1, tireCount do
    local tire = tires[i]
    local wd = tire.wheel
    -- in the air the last ground is kept; a flat tire is left to the game's own damage code
    if not wd.isBroken and not wd.isTireDeflated then
      local a, b = wd.contactMaterialID1, wd.contactMaterialID2
      if a and b and (a >= 0 or b >= 0) then
        local surface = 0
        if a == MATERIAL_ICE or b == MATERIAL_ICE then
          surface = MATERIAL_ICE
        elseif a == MATERIAL_SNOW or b == MATERIAL_SNOW then
          surface = MATERIAL_SNOW
        end
        if surface ~= tire.surface then
          setGrip(tire, surface)
        end
      end
    end
  end
end

M.onInit = findTires
M.onReset = onReset
M.updateGFX = updateGFX

return M
