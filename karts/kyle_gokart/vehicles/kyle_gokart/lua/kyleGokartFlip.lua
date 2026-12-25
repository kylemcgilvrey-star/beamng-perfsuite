-- Pushes the kart back onto its wheels after a rollover. The game engine side (lua/ge/extensions/kyleGokart/push.lua)
-- asks for it when somebody on foot stands next to the kart.
-- Every node gets the force of one common turning motion, so nothing bends or breaks and earlier damage stays as it is.
-- The ground does the rest: the kart tips over the edge it lies on.
local M = {}

local GRAVITY = 9.81
local TURN_RATE = 1.7 -- rad/s while going up
local SET_DOWN_RATE = 0.45 -- rad/s just before the wheels touch
local MAX_TURN_ACCEL = 40 -- rad/s^2
local EFFORT_GAIN = 25 -- pushes harder and harder while the kart does not move (heavy with a passenger, or stuck)
local RESPONSE_TIME = 0.12
local SIDE_DAMP_TIME = 0.4
local LIFT = 0.65 -- share of the weight carried while the kart lies down
local DONE_COS = math.cos(math.rad(14))
local ROOF_COS = -0.94 -- closer to upside down than this, the push decides the side
local TIME_LIMIT = 5

local active = false
local time = 0
local effort = 0
local nodes = {}
local nodeCount = 0
local axis = vec3()
local ground = vec3(0, 0, 1)
local away = vec3(1, 0, 0)

local function report(ok)
  obj:queueGameEngineLua(string.format(
    "if kyleGokart_push then kyleGokart_push.onPushDone(%d, %s) end", obj:getId(), tostring(ok)))
end

local function stop()
  active = false
  nodeCount = 0
  nodes = {}
end

-- only what still hangs on the frame: parts that were torn off stay where they are
local function collectNodes()
  nodes = {}
  nodeCount = 0
  local cluster = obj:getNodeCluster(v.data.refNodes[0].ref)
  for _, node in pairs(v.data.nodes) do
    if obj:getNodeCluster(node.cid) == cluster then
      nodeCount = nodeCount + 1
      nodes[nodeCount] = {cid = node.cid, mass = obj:getNodeMass(node.cid), force = vec3()}
    end
  end
end

local function chooseAxis(up)
  if up:dot(ground) < ROOF_COS then
    -- upside down both ways are as long, so roll away from whoever pushes
    axis = obj:getDirectionVector()
    axis = axis - ground * axis:dot(ground)
    axis:normalize()
    if axis:cross(ground):dot(away) < 0 then
      axis = -axis
    end
  else
    axis = up:cross(ground)
    axis:normalize()
  end
end

-- nx, ny, nz: ground normal; ax, ay: direction from the person to the kart
local function push(nx, ny, nz, ax, ay)
  if active then
    return
  end
  ground = vec3(nx, ny, nz)
  away = vec3(ax, ay, 0)
  collectNodes()
  if nodeCount == 0 then
    report(false)
    return
  end
  chooseAxis(obj:getDirectionVectorUp())
  time = 0
  effort = 0
  active = true
  enablePhysicsStepHook()
end

local function updateForces(dt)
  local mass, center, velocity = 0, vec3(), vec3()
  for i = 1, nodeCount do
    local n = nodes[i]
    n.pos = obj:getNodePosition(n.cid)
    n.vel = obj:getNodeVelocityVector(n.cid)
    center = center + n.pos * n.mass
    velocity = velocity + n.vel * n.mass
    mass = mass + n.mass
  end
  center = center / mass
  velocity = velocity / mass

  -- how fast the whole kart turns, from its angular momentum
  local momentum, inertia = vec3(), 0
  for i = 1, nodeCount do
    local n = nodes[i]
    n.pos = n.pos - center
    momentum = momentum + n.pos:cross(n.vel - velocity) * n.mass
    inertia = inertia + axis:cross(n.pos):squaredLength() * n.mass
  end
  local spin = momentum / inertia
  local turnRate = spin:dot(axis)

  local up = obj:getDirectionVectorUp()
  local angle = math.acos(math.max(-1, math.min(1, up:dot(ground))))
  local wantedRate = math.max(SET_DOWN_RATE, math.min(TURN_RATE, angle * 1.4))
  effort = math.max(0, math.min(MAX_TURN_ACCEL, effort + (wantedRate - turnRate) * EFFORT_GAIN * dt))
  local turnAccel = (wantedRate - turnRate) / RESPONSE_TIME + effort
  turnAccel = math.max(-MAX_TURN_ACCEL, math.min(MAX_TURN_ACCEL, turnAccel))
  local angular = axis * turnAccel - (spin - axis * turnRate) / SIDE_DAMP_TIME

  -- less lift as the wheels come down, so that they carry the kart at the end
  local lift = LIFT * math.min(1, angle / 1.2)
  local linear = vec3(0, 0, GRAVITY * lift) - (velocity - ground * velocity:dot(ground)) / SIDE_DAMP_TIME

  for i = 1, nodeCount do
    local n = nodes[i]
    n.force = (linear + angular:cross(n.pos)) * n.mass
  end
  return up:dot(ground)
end

local function updateGFX(dt)
  if not active or dt <= 0 then
    return
  end
  time = time + dt
  local uprightCos = updateForces(dt)
  if uprightCos > DONE_COS then
    stop()
    report(true)
  elseif time > TIME_LIMIT then
    stop()
    report(false)
  elseif uprightCos > ROOF_COS + 0.1 then
    -- follow the shortest way once the side is clear
    local shortest = obj:getDirectionVectorUp():cross(ground)
    if shortest:squaredLength() > 0.01 then
      shortest:normalize()
      if shortest:dot(axis) > 0 then
        axis = shortest
      end
    end
  end
end

local function onPhysicsStep()
  if not active then
    return
  end
  for i = 1, nodeCount do
    local n = nodes[i]
    obj:applyForceVector(n.cid, n.force)
  end
end

local function onInit()
  obj:queueGameEngineLua("extensions.load('kyleGokart_push')")
end

M.push = push
M.onInit = onInit
M.onReset = stop
M.updateGFX = updateGFX
M.onPhysicsStep = onPhysicsStep

return M
