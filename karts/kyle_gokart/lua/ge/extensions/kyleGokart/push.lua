-- Rolled go-kart: hop out, walk up to it and press the button for getting in. While the kart lies on its side or roof,
-- that button pushes it back onto its wheels; once it stands, the button gets the player in again as usual.
-- The push itself runs in the kart (kyleGokartFlip.lua in the lua folder of each kart). The kart loads this extension.
local M = {}

local MODELS = {kyle_gokart = true, kyle_baja = true}
local BUTTON = "toggleWalkingMode"
local MESSAGE_CATEGORY = "walkingmode" -- the game's own "get in" hint, so that only one of the two is on screen
local ROLLED_COS = 0.6 -- tilted by more than about 53 degrees from the ground
local CHECK_INTERVAL = 0.1
local PUSH_TIMEOUT = 8 -- seconds, in case the kart is removed during the push
local GIVE_UP_TIME = 10 -- after a push that failed, the button gets the player in for this long
local JUMP_SPEED = 4.5
local JUMP_UP_SPEED = 2.5

local vecUp = vec3(0, 0, 1)

local walk = nil -- the gameplay_walk table whose toggleWalkingMode is wrapped
local originalToggle = nil
local wrappedToggle = nil
local clock = 0
local checkTimer = 0
local pushedUntil = {} -- by vehicle id
local ignoredUntil = {} -- by vehicle id
local pushedBy = {} -- player by vehicle id
local hinted = {} -- by player

local function getPlayers()
  local players = core_multiseat and core_multiseat.getPlayers()
  if not players or #players == 0 then
    return {0}
  end
  return players
end

local function getKartCenter(veh)
  return vec3(be:getObjectOOBBCenterXYZ(veh:getID()))
end

-- slope of the ground under the kart, from four heights around it
local function getGroundNormal(center)
  local reach = 0.7
  local function height(x, y)
    local z = be:getSurfaceHeightBelow(center + vec3(x, y, 1.2))
    return math.abs(z - center.z) < 2 and z or nil
  end
  local east, west, north, south = height(reach, 0), height(-reach, 0), height(0, reach), height(0, -reach)
  if not (east and west and north and south) then
    return vec3(vecUp)
  end
  local normal = vec3(west - east, south - north, 2 * reach):normalized()
  -- steeper than about 40 degrees is a wall or a ledge, not the ground
  return normal.z > 0.76 and normal or vec3(vecUp)
end

local function isRolled(veh)
  local up = vec3(veh:getDirectionVectorUp())
  if up.z > 0.9 then
    return false
  end
  return up:dot(getGroundNormal(getKartCenter(veh))) < ROLLED_COS
end

-- in a BeamMP session only its owner's game can move a kart
local function isOwnKart(veh)
  if MPCoreNetwork and MPCoreNetwork.isMPSession and MPCoreNetwork.isMPSession() and MPVehicleGE and MPVehicleGE.isOwn then
    return MPVehicleGE.isOwn(veh:getID())
  end
  return true
end

-- the rolled kart this player could push now
local function getKartToPush(player)
  if not gameplay_walk or not gameplay_walk.isWalking(player) then
    return
  end
  local veh = gameplay_walk.getVehicleInFront(player)
  if not veh or not MODELS[veh:getJBeamFilename()] then
    return
  end
  if (ignoredUntil[veh:getID()] or 0) > clock or not gameplay_walk.canToggleWalkingMode(nil, player) then
    return
  end
  if isOwnKart(veh) and isRolled(veh) then
    return veh
  end
end

local function showHint(player)
  guihooks.trigger("Message", {
    ttl = 60,
    category = MESSAGE_CATEGORY,
    icon = "seatArrowInLeft",
    player = player,
    actionItems = fillActionLabels({{action = BUTTON, label = "Push the kart back onto its wheels"}})
  })
end

local function showGetInHint(player)
  guihooks.trigger("Message", {
    ttl = 60,
    category = MESSAGE_CATEGORY,
    icon = "seatArrowInLeft",
    player = player,
    actionItems = fillActionLabelSimple({BUTTON})
  })
end

local function clearHint(player)
  guihooks.trigger("Message", {category = MESSAGE_CATEGORY, player = player, clear = true})
end

local function jumpClear(player, fromKart)
  local person = gameplay_walk.getCurrentUnicycle(player)
  if person then
    person:applyClusterVelocityScaleAdd(person:getRefNodeId(), 1, fromKart.x * JUMP_SPEED, fromKart.y * JUMP_SPEED, JUMP_UP_SPEED)
  end
end

local function pushKart(veh, player)
  local id = veh:getID()
  local center = getKartCenter(veh)
  local normal = getGroundNormal(center)

  local fromKart = vec3(gameplay_walk.getPosXYZ(player)) - center
  fromKart.z = 0
  if fromKart:squaredLength() < 1e-4 then
    fromKart:set(1, 0, 0)
  end
  fromKart:normalize()

  -- on its side the kart comes down where its floor points: whoever stands there has to get out of the way
  local floorDir = -vec3(veh:getDirectionVectorUp())
  if vec3(floorDir.x, floorDir.y, 0):dot(fromKart) > 0.35 then
    jumpClear(player, fromKart)
  end

  pushedUntil[id] = clock + PUSH_TIMEOUT
  pushedBy[id] = player
  clearHint(player)
  hinted[player] = true
  veh:queueLuaCommand(string.format(
    "if kyleGokartFlip then kyleGokartFlip.push(%.4f, %.4f, %.4f, %.4f, %.4f) end",
    normal.x, normal.y, normal.z, -fromKart.x, -fromKart.y))
end

-- called by the kart
local function onPushDone(id, ok)
  local player = pushedBy[id] or 0
  pushedUntil[id] = nil
  pushedBy[id] = nil
  if not ok then
    ignoredUntil[id] = clock + GIVE_UP_TIME
    guihooks.trigger("Message", {
      msg = "The kart is stuck and won't roll over",
      ttl = 4,
      category = "kyleGokartPush",
      icon = "warning",
      player = player
    })
  end
end

local function unwrap()
  -- leave it alone when another mod put its own function on top
  if walk and walk.toggleWalkingMode == wrappedToggle then
    walk.toggleWalkingMode = originalToggle
  end
  walk = nil
  originalToggle = nil
  wrappedToggle = nil
end

local function wrap()
  if not gameplay_walk or walk == gameplay_walk then
    return
  end
  walk = gameplay_walk
  local original = walk.toggleWalkingMode
  originalToggle = original
  wrappedToggle = function(player, ...)
    player = player or 0
    if player >= 0 and M.enabled then
      local front = gameplay_walk.isWalking(player) and gameplay_walk.getVehicleInFront(player)
      if front and (pushedUntil[front:getID()] or 0) > clock then
        return
      end
      local kart = getKartToPush(player)
      if kart then
        pushKart(kart, player)
        return
      end
    end
    return original(player, ...)
  end
  walk.toggleWalkingMode = wrappedToggle
end

local function updateHint(player)
  if not gameplay_walk.isWalking(player) then
    hinted[player] = nil
    return
  end
  local front = gameplay_walk.getVehicleInFront(player)
  local isPushed = front and (pushedUntil[front:getID()] or 0) > clock
  if not isPushed and getKartToPush(player) then
    if not hinted[player] then
      showHint(player)
      hinted[player] = true
    end
  elseif not isPushed and hinted[player] then
    -- it stands again: back to the game's own hint, which only comes up by itself when somebody walks up to the kart
    hinted[player] = nil
    if front and gameplay_walk.isTogglingEnabled() and gameplay_walk.isAtParkingSpeed(player) then
      showGetInHint(player)
    end
  end
end

local function onUpdate(dtReal, dtSim)
  clock = clock + dtSim
  checkTimer = checkTimer + dtReal
  if checkTimer < CHECK_INTERVAL then
    return
  end
  checkTimer = 0
  if not gameplay_walk then
    return
  end
  wrap()
  for _, player in ipairs(getPlayers()) do
    updateHint(player)
  end
end

local function onVehicleDestroyed(id)
  pushedUntil[id] = nil
  ignoredUntil[id] = nil
  pushedBy[id] = nil
end

local function onExtensionUnloaded()
  M.enabled = false
  unwrap()
end

M.enabled = true
M.onPushDone = onPushDone
M.onUpdate = onUpdate
M.onVehicleDestroyed = onVehicleDestroyed
M.onVehicleResetted = onVehicleDestroyed
M.onExtensionUnloaded = onExtensionUnloaded

return M
