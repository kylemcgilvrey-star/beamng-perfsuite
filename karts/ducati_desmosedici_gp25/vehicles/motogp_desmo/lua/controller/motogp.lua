-- Rider and electronics for the Desmosedici GP25.
-- Steering is real countersteering: the "rider" pushes the bars, the front tyre leans the bike. The only outside help is a
-- balance couple below about 25 km/h, which stands in for the rider's feet.
local M = {}
M.type = "auxiliary"
M.defaultOrder = 900

local min, max, abs, sqrt, atan2, sin, cos, exp = math.min, math.max, math.abs, math.sqrt, math.atan2, math.sin, math.cos, math.exp
local rad = math.rad
local G = 9.81

local function clampv(x, a, b) return x < a and a or (x > b and b or x) end
local function smooth(x, a, b) local t = clampv((x - a) / (b - a), 0, 1) return t * t * (3 - 2 * t) end

local headN = {}      -- the three heavy points of the head
local n = {}          -- node ids by name
local fv = nil        -- reused force vector
local P = {}          -- parameters
local S = {}          -- state, also read by the test bench
M.state = S
local holds = {}
local grips, wF, wR, engine = {}, nil, nil, nil
local riderOffsets = {}
local AXS = sin(rad(24)) -- steering axis in the bike's own frame: back and up
local AXC = cos(rad(24))

local function pos(i) local p = obj:getNodePosition(i) return p.x, p.y, p.z end
local function vel(i) local p = obj:getNodeVelocityVector(i) return p.x, p.y, p.z end
local function push(i, x, y, z) fv:set(x, y, z) obj:applyForceVector(i, fv) end

local launchControl
local function resetState()
  S.time = 0 S.lean = 0 S.leanRate = 0 S.leanTarget = 0 S.steer = 0 S.steerRate = 0 S.integ = 0 S.v = 0 S.crashed = false S.crashTimer = 0
  S.tcCut = 0 S.awCut = 0 S.slipR = 0 S.slipF = 0 S.pitchRate = 0 S.pitch = 0 S.brakeF = 0 S.brakeR = 0 S.hang = 0 S.tuck = 0 S.sit = 0 S.sitA = 0 S.steerTorque = 0 S.yawRate = 0
  S.shock = 0 S.frontUp = 0 S.rearUp = 0 S.latG = 0 S.pUp = 0 S.pDn = 0 S.hax = 0 S.hv = nil S.whS = 0 S.hpS = nil S.hlS = nil  S.look = 0 S.hroll = 0 S.liftM = 0 S.vz = 0 S.gripLoss = 0 S.brakeCap = 1 S.vForce = 0 S.rideHeight = 0 S.assist = 1 S.steerFilt = 0 S.lonG = 0 S.lastV = 0 S.gfx = 0 S.holdM = 0 S.tcI = 0 S.tcX = 0 S.whF = 0 S.awR = 0 S.Fcap = 0 S.perN = 0
  S.rhdOn = false S.fhdOn = false S.frontDrop = 0 S.fhdF = 0 S.rhdF = 0 S.awI = 0 S.locked = false S.lockR = 0 S.launchT = 0 S.lcR = 0 S.lcI = 0 S.throttleFactor = 1 S.wheelbase = 1.56 S.launch = false S.deltaD = 0 S.muLat = 0
end

-- ------------------------------------------------------------------ measuring the bike
local fx, fy, fz, rx, ry, rz, ux, uy, uz = 0, 0, 0, 0, 0, 0, 0, 0, 0 -- forward, right, up of the chassis
local hx, hy = 0, 0 -- heading on the ground
local ox0, oy0, oz0, ovx, ovy, ovz, wx0, wy0, wz0 = 0, 0, 0, 0, 0, 0, 0, 0, 0 -- middle of the frame, its speed and how fast it turns
local function measure(dt)
  local ax, ay, az = pos(n.fnl) local bx, by, bz = pos(n.fnr)
  local cx, cy, cz = pos(n.spl) local dx, dy, dz = pos(n.spr)
  rx, ry, rz = bx - ax + dx - cx, by - ay + dy - cy, bz - az + dz - cz
  local l = 1 / sqrt(rx * rx + ry * ry + rz * rz) rx, ry, rz = rx * l, ry * l, rz * l
  -- fn is 0.205 ahead of and 0.265 above sp: turn that line into "forward"
  local qx, qy, qz = ax + bx - cx - dx, ay + by - cy - dy, az + bz - cz - dz
  l = 1 / sqrt(qx * qx + qy * qy + qz * qz) qx, qy, qz = qx * l, qy * l, qz * l
  local wx, wy, wz = ry * qz - rz * qy, rz * qx - rx * qz, rx * qy - ry * qx -- right x q
  fx, fy, fz = qx * P.fc - wx * P.fs, qy * P.fc - wy * P.fs, qz * P.fc - wz * P.fs
  ux, uy, uz = ry * fz - rz * fy, rz * fx - rx * fz, rx * fy - ry * fx
  l = 1 / (sqrt(fx * fx + fy * fy) + 1e-6) hx, hy = fx * l, fy * l
  -- lean about the heading, right positive
  S.lean = atan2(-rz, uz)
  -- velocities
  local vax, vay, vaz = vel(n.fnl) local vbx, vby, vbz = vel(n.fnr) local vcx, vcy, vcz = vel(n.spl) local vdx, vdy, vdz = vel(n.spr)
  local vx, vy, vz = (vax + vbx + vcx + vdx) * .25, (vay + vby + vcy + vdy) * .25, (vaz + vbz + vcz + vdz) * .25
  S.v = vx * hx + vy * hy S.vx, S.vy, S.vz = vx, vy, vz
  ox0, oy0, oz0, ovx, ovy, ovz = (ax + bx + cx + dx) * .25, (ay + by + cy + dy) * .25, (az + bz + cz + dz) * .25, vx, vy, vz
  S.speed = sqrt(vx * vx + vy * vy + vz * vz)
  -- angular velocity from pairs of points: right-left gives roll and yaw, front-back gives pitch
  local ex, ey, ez = vbx - vax + vdx - vcx, vby - vay + vdy - vcy, vbz - vaz + vdz - vcz
  local w1 = 1 / (P.wFn + P.wSp)
  local rollRate = -(ex * ux + ey * uy + ez * uz) * w1
  local yawRate = -(ex * fx + ey * fy + ez * fz) * w1 -- about the bike's up axis, right positive... turned to the ground below
  local gx, gy, gz = vax + vbx - vcx - vdx, vay + vby - vcy - vdy, vaz + vbz - vcz - vdz
  local ox, oy, oz = ax + bx - cx - dx, ay + by - cy - dy, az + bz - cz - dz
  local ff, uu = ox * fx + oy * fy + oz * fz, ox * ux + oy * uy + oz * uz
  local gf, gu = gx * fx + gy * fy + gz * fz, gx * ux + gy * uy + gz * uz
  local pr = (gu * ff - gf * uu) / (ff * ff + uu * uu) -- nose up positive
  local tx, ty, tz = ex * w1, ey * w1, ez * w1
  wx0, wy0, wz0 = ry * tz - rz * ty + pr * rx, rz * tx - rx * tz + pr * ry, rx * ty - ry * tx + pr * rz
  local k = min(1, dt * 400)
  S.leanRate = S.leanRate + (rollRate - S.leanRate) * k
  S.pitchRate = S.pitchRate + (pr - S.pitchRate) * k
  local cl = cos(S.lean)
  S.yawRate = S.yawRate + ((yawRate * cl + pr * sin(S.lean)) - S.yawRate) * min(1, dt * 150)
  S.pitch = atan2(fz, sqrt(fx * fx + fy * fy))
  -- steering angle, right positive
  local lx, ly, lz = pos(n.fbl) local mx, my, mz = pos(n.fbr)
  local sx, sy, sz = mx - lx, my - ly, mz - lz
  -- the axis points up and back: k = up*cos - forward*sin ; "ahead" square to it
  local nx, ny, nz = fx * AXC + ux * AXS, fy * AXC + uy * AXS, fz * AXC + uz * AXS
  local sr, sn = sx * rx + sy * ry + sz * rz, sx * nx + sy * ny + sz * nz
  local steer = atan2(-sn, sr)
  S.steerRate = S.steerRate + ((steer - S.steer) / dt - S.steerRate) * min(1, dt * 700)
  S.steer = steer
  S.nx, S.ny, S.nz = nx, ny, nz
end

-- ------------------------------------------------------------------ rider: bars and body
local function ride(dt)
  local v = max(S.v, 0)
  local w = P.balance * (1 - smooth(v, 3.5, 8.5))
  local input = S.input or 0
  -- the lean the rider is asking for: full input is maximum lean at speed, less when slow
  local maxTan = min(math.tan(P.maxLean * (1 - .08 * smooth(v, 32, 55) - .14 * smooth(v, 58, 80))), v * v / (G * 5.5))
  -- what the tyres have left: brakes share the grip with the lean, and on a slippery road the turn falls short of the lean. Both take lean away before the tyres let go
  if v > 8 and not S.crashed then
    S.pull = (S.pull or 0) + (abs(S.yawRate) * v / G - (S.pull or 0)) * min(1, dt * 7) -- sideways pull the tyres are really giving, in g
    local need = min(math.tan(min(abs(S.lean), 1.2)), P.gripN)
    S.still = (abs(S.lean) > .6 and abs(S.leanRate) < .9) and (S.still or 0) + dt or 0 -- the turn itself builds up a moment after the lean
    local short = S.still > P.gripW and clampv((need - S.pull) / need - P.gripA - P.gripT * clampv(electrics.values.throttle or 0, 0, 1), 0, .5) or 0
    S.short = (S.short or 0) + (short - (S.short or 0)) * min(1, dt * (short > (S.short or 0) and 10 or 1.2))
  else S.short = 0 end
  maxTan = maxTan * (1 - P.gripB * (S.short or 0)) * (1 - P.brLean * smooth(S.brakeF or 0, .1, .7))
  local ask = math.atan(maxTan * input) * smooth(v, 1.5, 6)
  local rate = P.rollRate * smooth(v, 2, 12) * (1 - .5 * smooth(v, 45, 95)) -- fast bikes are slow to turn: the wheels act as gyroscopes
  -- ease into the asked lean, so the tyres keep something in hand to stop the roll
  local gap = abs(ask - S.leanTarget)
  if abs(ask) > .5 and abs(ask) > abs(S.leanTarget) and ask * S.leanTarget >= 0 then rate = min(rate, .12 + sqrt(2 * P.ease * gap)) end
  local d = clampv(ask - S.leanTarget, -rate * dt, rate * dt)
  S.leanTarget = S.leanTarget + d
  -- a critically damped follow so the target has no corners
  S.lt1 = (S.lt1 or 0) + (S.leanTarget - (S.lt1 or 0)) * min(1, dt * 14)
  local lt = S.lt1
  local err = lt - S.lean
  local soft = 1 - P.brSoft * smooth(S.brakeF, .15, .45) -- on the brakes the rear tyre carries little: firm hands would start a weave
  local kp, kd = P.kp * soft, P.kd * (.4 + .6 * soft)
  if v > 6 and not S.crashed and abs(err) < P.iGate and abs(S.leanTarget - lt) < .03 and abs(S.leanRate) < .5 then S.integ = clampv(S.integ + err * dt * P.ki, -P.iMax, P.iMax) else S.integ = S.integ * (1 - 1.5 * dt) end
  local acc = clampv(kp * err + S.integ - kd * S.leanRate, -P.rollAcc, P.rollAcc)
  -- lateral acceleration that would give this roll acceleration, then the steering angle that would give that lateral acceleration
  local sl, cl = sin(S.lean), max(cos(S.lean), .3)
  -- side force per newton of load that holds this lean and gives this roll acceleration
  local need = (G * sl - acc * P.hEff) / (cl * G)
  -- where the front contact patch is really going, seen from the frame: bars held there make no side force from slip
  local vs = max(v, 5)
  local side = S.vx * hy - S.vy * hx - S.leanRate * P.hMeas * cl
  S.beta = (S.beta or 0) + (side / vs - (S.beta or 0)) * min(1, dt * P.betaF)
  local free = clampv(S.beta + S.yawRate * P.lf / vs, -.5, .5) * cl / AXC
  -- a leaned tyre already pulls sideways; slip has to make the rest
  local camber = clampv(P.camF * S.lean, -1.2, 1.2)
  -- steady in a turn nothing but the tyres should carry the bike: what the balance aid still holds is slowly handed to the front tyre, so the bike turns as hard as it leans
  local tr = S.trim or 0
  if v > 7 and not S.crashed and abs(S.lean) > .3 and abs(S.leanRate) < .8 then tr = clampv(tr - acc * P.trimK * dt, -P.trimMax, P.trimMax)
  else tr = tr * (1 - min(1, 4 * dt)) end
  if tr * S.lean < 0 then tr = tr * (1 - min(1, 8 * dt)) end
  S.trim = tr
  local slip = clampv((need - camber) / P.cf + tr, -P.slipMax, P.slipMax)
  local delta = free + slip * smooth(v, 2, 6)
  local lim = min(P.lock, P.steerLim + 14 / (v * v + 1))
  delta = clampv(delta, -lim, lim)
  local slow = input * P.lock * .8
  delta = delta * (1 - w) + slow * w
  S.deltaD = delta
  -- deep in a turn the front tyre pulls the bars straight: the hands lean against that, so the wheel really gets to the asked angle
  if v > 7 and not S.crashed and abs(S.lean) > .3 then S.hand = clampv((S.hand or 0) + (delta - S.steer) * P.handK * dt, -P.handM, P.handM)
  else S.hand = (S.hand or 0) * (1 - min(1, 5 * dt)) end
  if S.hand * S.lean < 0 then S.hand = S.hand * (1 - min(1, 10 * dt)) end
  local T = clampv(P.ks * (delta - S.steer) + S.hand - P.cs * S.steerRate, -P.maxT, P.maxT)
  if S.crashed then T = 0 end
  S.steerTorque = T
  -- hands push the clamps, the chassis (through the rider) takes the reaction
  local f = T / P.wClamp
  local nx, ny, nz = S.nx, S.ny, S.nz
  push(n.fbl, nx * f, ny * f, nz * f) push(n.fbr, -nx * f, -ny * f, -nz * f)
  local g = T / P.wFml
  push(n.fml, -nx * g, -ny * g, -nz * g) push(n.fmr, nx * g, ny * g, nz * g)
  -- outside couple about the direction of travel: the rider's feet when slow, and a limited balance aid at speed that lets go when the tyres slide or leave the ground
  S.assist = w
  if not S.crashed then
    local mt = clampv(P.feetK * (0 - S.lean) - P.feetD * S.leanRate, -P.feetMax, P.feetMax) * w
    local aid = clampv(P.aidI * acc, -P.aidMax, P.aidMax) * P.balance * smooth(v, 2, 6) * (S.aidGrip or 1)
    S.aid = aid
    mt = mt + aid
    -- past the limit the rider's knee and elbow on the road hold the bike up for a moment: a save, not a wall
    local past = abs(S.lean) - P.maxLean - P.saveA
    if past > 0 and v > 8 and uz > .15 then
      S.saveT = (S.saveT or 0) + dt
      mt = mt + clampv(-(S.lean > 0 and 1 or -1) * min(past * P.saveK, P.saveM) - S.leanRate * P.saveD, -P.saveM, P.saveM) * (1 - smooth(S.saveT, 1, 1.8))
    else S.saveT = max((S.saveT or 0) - dt, 0) end
    -- the same aid keeps the back of the bike from swinging past the turn
    local light = smooth(S.shock, .0, .03) * (S.brakeF > .05 and 1 or 0) -- rear wheel floating on the brakes: the rider holds the back in line
    local drift = (S.vx * hy - S.vy * hx) / max(v, 8)
    -- on the gas the back may step out: the hold is loose inside the window and firm at its edge, so it slides but does not spin round
    S.drift = drift
    local gas = (S.brakeF > .05 and 0 or 1) * smooth(electrics.values.throttle or 0, .5, .9) * P.loose * (1 - smooth(v, P.gasA, P.gasB)) -- not at speed, where a loose back weaves
    S.gasS = (S.gasS or 0) + (gas - (S.gasS or 0)) * min(1, dt * (gas > (S.gasS or 0) and 12 or 3))
    local win = P.slide + P.slideGas * S.gasS
    local swing = clampv((G * math.tan(clampv(S.lean, -1.15, 1.15)) / max(v, 5) - S.yawRate) * P.yawK * (1 + light) * (1 - P.yawLoose * S.gasS) + (drift * light + clampv(drift - win, 0, 1) + clampv(drift + win, -1, 0)) * P.yawB, -P.yawMax, P.yawMax) * P.balance * (S.burn and 1 or smooth(v, 1.5, 6)) * (S.aidGrip or 1)
    local ys = swing / P.lYaw * .5
    push(n.eg3l, hy * ys, -hx * ys, 0) push(n.eg3r, hy * ys, -hx * ys, 0)
    push(n.shl, -hy * ys, hx * ys, 0) push(n.shr, -hy * ys, hx * ys, 0)
    local q = mt / P.hCouple * .5
    -- sideways on the ground, right positive: (hy, -hx)
    push(n.tkl, hy * q, -hx * q, 0) push(n.tkr, hy * q, -hx * q, 0)
    push(n.sbkl, -hy * q, hx * q, 0) push(n.sbkr, -hy * q, hx * q, 0)
  end
end

-- ------------------------------------------------------------------ air
local function aero(dt)
  local v = S.speed if v < 3 then return end
  local wx, wy, wz = S.vx, S.vy, S.vz
  if obj.getWindVector then local w = obj:getWindVector() if w then wx, wy, wz = wx - w.x, wy - w.y, wz - w.z end end
  local a = sqrt(wx * wx + wy * wy + wz * wz)
  local q = .5 * 1.2 * a
  local fwd = (wx * fx + wy * fy + wz * fz) / (a + 1e-6)
  local cd0 = P.cdaTuck + (P.cdaSit - P.cdaTuck) * (S.sitA or 0)
  local up, dn = S.pUp or 0, S.pDn or 0
  cd0 = cd0 + (max(P.cdaUp, cd0) - cd0) * up + (min(P.cdaDn, cd0) - cd0) * dn * (1 - (S.sitA or 0))
  local cda = cd0 * (1 + 1.6 * (1 - min(1, abs(fwd))))
  local d = -q * cda * .25
  local dx, dy, dz = wx * d, wy * d, wz * d
  local hi = up * (1 - P.cdaDn / cd0) -- the share caught by the raised chest and helmet
  if hi > .01 and n.rcl and #grips > 0 and not S.crashed then
    local w_ = hi * 2
    push(n.rcl, dx * w_, dy * w_, dz * w_) push(n.rcr, dx * w_, dy * w_, dz * w_)
    dx, dy, dz = dx * (1 - hi), dy * (1 - hi), dz * (1 - hi)
  end
  push(n.fml, dx, dy, dz) push(n.fmr, dx, dy, dz) push(n.tkl, dx, dy, dz) push(n.tkr, dx, dy, dz)
  if fwd > .5 and not S.crashed then
    local l = -.5 * 1.2 * a * a * fwd * fwd
    local ff, fr = l * P.claF * .5, l * P.claR * .5
    push(n.fxl, ux * ff, uy * ff, uz * ff) push(n.fxr, ux * ff, uy * ff, uz * ff)
    push(n.stl, ux * fr, uy * fr, uz * fr) push(n.str, ux * fr, uy * fr, uz * fr)
  end
end

-- ------------------------------------------------------------------ chain pull between the sprockets (the wheel torque itself comes from the game)
local function chain(dt)
  if P.chain == 0 or not wR then return end
  local T = (wR.propulsionTorque or 0) * (wR.wheelDir or 1)
  S.chainT = (S.chainT or 0) + (T - (S.chainT or 0)) * min(1, dt * 600)
  T = S.chainT
  local F = clampv(T / P.rs, -9000, 9000) -- positive: top run pulls
  local ax, ay, az = pos(n.ral) local bx, by, bz = pos(n.rar)
  local cx, cy, cz = pos(n.spl) local dx, dy, dz = pos(n.spr)
  local rxx, rxy, rxz = (ax + bx) * .5, (ay + by) * .5, (az + bz) * .5
  local psx, psy, psz = (cx + dx) * .5, (cy + dy) * .5, (cz + dz) * .5
  -- countershaft sprocket sits 75 mm ahead of the pivot and 5 mm lower
  local kx, ky, kz = psx + fx * P.csF + ux * P.csU, psy + fy * P.csF + uy * P.csU, psz + fz * P.csF + uz * P.csU
  local s = F >= 0 and 1 or -1 -- the lower run carries engine braking
  local ex, ey, ez = kx - rxx + ux * s * (P.rc - P.rs), ky - rxy + uy * s * (P.rc - P.rs), kz - rxz + uz * s * (P.rc - P.rs)
  local l = 1 / sqrt(ex * ex + ey * ey + ez * ez) ex, ey, ez = ex * l, ey * l, ez * l
  local f = abs(F)
  push(n.ral, ex * f * .5, ey * f * .5, ez * f * .5) push(n.rar, ex * f * .5, ey * f * .5, ez * f * .5)
  -- engine side: the same pull backwards at the countershaft, plus the moment that keeps the whole system free of outside torque
  push(n.spl, -ex * f * .5, -ey * f * .5, -ez * f * .5) push(n.spr, -ex * f * .5, -ey * f * .5, -ez * f * .5)
  -- moments about the bike's right axis, r x F with r measured from the wheel axle, force up = nose-up is about "right"
  local ox, oy, oz = psx - rxx, psy - rxy, psz - rxz
  local of, ou = ox * fx + oy * fy + oz * fz, ox * ux + oy * uy + oz * uz
  local ef, eu = ex * fx + ey * fy + ez * fz, ex * ux + ey * uy + ez * uz
  local mPivot = (of * -eu - ou * -ef) * f -- nose-up moment already made by the pull at the pivot
  local need = T * P.chain - mPivot        -- nose-up reaction to the wheel torque is +T
  local q = need / P.lCouple
  -- couple on engine nodes: front up, rear down
  push(n.eg1l, ux * q * .5, uy * q * .5, uz * q * .5) push(n.eg1r, ux * q * .5, uy * q * .5, uz * q * .5)
  push(n.eg2l, -ux * q * .5, -uy * q * .5, -uz * q * .5) push(n.eg2r, -ux * q * .5, -uy * q * .5, -uz * q * .5)
end

-- ------------------------------------------------------------------ electronics
-- launch control: in first gear the clutch slips at a set torque while the throttle holds the revs, until road speed catches up
function launchControl(dt, thr, cap)
  local e = electrics.values
  local c, g = P.clutch, P.gearbox
  if not c or not g then e.mgpClutch = e.clutchRatio return cap end
  local ratio = 1
  local wi, wo = c.inputAV or 0, c.outputAV1 or 0
  local gear = g.gearIndex or 0
  if gear == 0 then ratio = 1 S.locked = false
  elseif gear >= 1 then
    if gear > 1 and wo > 430 and not S.locked then S.locked = true S.lockR = S.lockR or 0 end
    if S.locked and wo < 420 then S.locked = false S.lockR = 0 end
    if not S.locked then
      if thr < .03 then ratio = 0 S.launchT = 0 -- rolling to a stop in any gear: the clutch opens before the engine is pulled down
      else
        local wt = 480 + P.launchW * thr
        local rev = clampv((wi - 330) / (wt - 330), 0, 1)
        local T = min(P.launchT * (.25 + .75 * thr), S.Fcap * S.perN) * rev * rev
        if thr > .5 and (e.brake or 0) > .5 and S.v < 2 then T = 0 end
        if S.burn then -- rev it up with the clutch in, then let it go at once: the tyre breaks loose instead of pushing the bike
          if wi > P.burnW * .72 then S.burnGo = true end
          T = S.burnGo and 400 or 0 S.launchT = T
        else S.burnGo = nil end
        S.launchT = S.launchT and S.launchT + clampv(T - S.launchT, -dt * 6000, dt * 900) or 0
        T = S.launchT
        local d = max(wi - wo, 0)
        -- the game's clutch: torque grows with the square of the pedal, then in a line, plus a part from the speed difference
        local k, m = c.lockSpring or 3000, c.maxClutchAngle or .374
        ratio = S.lcR or 0
        for _ = 1, 3 do
          local q = max(T - (c.lockDamp or 0) * d * ratio, 0) / k
          ratio = clampv(ratio * .5 + .5 * (q < 1 and sqrt(q) or q) / m, 0, 1)
        end
        S.lcR = ratio
        cap = max(T + 8 + (wt - wi) * .45, 0) -- the engine makes what the clutch takes and holds the revs
        if wi - wo < 12 and wo > 420 then S.locked = true S.lockR = ratio end
      end
    end
    if S.locked then S.lockR = min(1, (S.lockR or 0) + dt * 4) ratio = S.lockR end
  else S.locked = true S.lockR = 1 end
  if (e.clutch_input or 0) > .02 then ratio = min(ratio, 1 - e.clutch_input) end
  if wi < 330 then ratio = ratio * clampv((wi - 285) / 45, 0, 1) end -- never drags the engine under its idle speed
  e.mgpClutch = ratio
  if S.trace and #S.trace < 40000 then S.trace[#S.trace + 1] = string.format("%.4f v %.2f T %.0f r %.3f wi %.0f wo %.0f Tc %.0f sl %.2f fac %.2f aw %.2f lk %s cr %s wT %.0f g %d", S.time, S.v, S.launchT or 0, ratio, wi, wo, c.torqueDiff or 0, S.slipR, cap, S.awCut, tostring(S.locked), tostring(e.clutchRatio), wR and wR.propulsionTorque or 0, gear) end
  return cap
end

local function ecu(dt)
  local v = max(S.v, 0)
  local e = electrics.values
  local thr = e.throttle or 0
  local rr = P.RR - (1 - cos(S.lean)) * .102
  local rf = P.RF - (1 - cos(S.lean)) * .060
  local vr = wR and (wR.angularVelocity or 0) * (wR.wheelDir or 1) * rr * P.rollR or v
  local vf = wF and (wF.angularVelocity or 0) * (wF.wheelDir or 1) * rf * P.rollF or v
  S.vr, S.vf = vr, vf
  local slip = (vr - v) / max(v, 4)
  S.slipR = S.slipR + (slip - S.slipR) * min(1, dt * 220)
  S.slipF = S.slipF + ((v - vf) / max(v, 4) - S.slipF) * min(1, dt * 220)
  -- the electronics limit the drive force in newtons, not the throttle: a steady ceiling worked out from the bike's weight, then small corrections
  local gb, en = P.gearbox, P.engine
  local W = P.mass * G
  local g1 = gb and (gb.gearIndex or 0) or 0
  local ratio = gb and g1 > 0 and abs(gb.gearRatio or 0) * P.final or 0
  S.perN = ratio > 0 and rr * P.rollR / (ratio * P.driveEff) or 0 -- engine torque for one newton at the tyre
  -- the force really pushing the bike, from the wheel torque
  -- traction control: a bit less than the tyre has, less when leaned over because the side force uses some of it
  -- burnout: gas and brake together at a standstill. The front brake holds the bike, the rear one is let go and the electronics stand aside
  local bk = e.brake or 0
  if S.burn then S.burn = thr > .3 and bk > .25 and v < 7 and not S.crashed else S.burn = thr > .5 and bk > .35 and v < 2.5 and not S.crashed and g1 > 0 end
  local lo = P.loose
  -- how far the back is out, and where it will be in a moment: the hand eases the gas before the slide gets too big, it does not shut it
  local dr = S.drift or 0
  S.drR = (S.drR or 0) + ((dr - (S.drO or dr)) / dt - (S.drR or 0)) * min(1, dt * 60) S.drO = dr
  S.gov = abs(dr + S.drR * P.govT)
  local lat = min(.96, abs(math.tan(S.lean)) / P.tcLat) * (1 - .7 * lo)
  local Ft = 1e9
  local x = S.slipR - ((P.tcA - .012 * P.tc + P.tcFree * lo * (1 - P.flickTc * (S.flick or 0))) * (1 - P.tcLean * (1 - .8 * lo) * min(1, abs(S.lean) / 1.05)) + .25 / max(v, 6))
  if P.tc > 0 and v > 1 then
    S.tcI = clampv(S.tcI + (x > 0 and x * P.tcKi or x * P.tcKi * .5) * dt, -.15, .9)
    S.tcX = S.tcX + (clampv(x, 0, .5) - S.tcX) * min(1, dt * 90)
    Ft = W * P.tcG * (1 + P.tcMore * lo * (1 - P.flickG * (S.flick or 0))) * (1 - P.govMax * smooth(S.gov - P.flickD * (S.flick or 0), P.slide + P.slideGas * lo * P.govA, P.slide + P.slideGas * lo * P.govB)) * sqrt(1 - lat * lat) * clampv(1 - S.tcI - P.tcKp * S.tcX, .06 + .24 * lo, 1.15)
  else S.tcI = 0 S.tcX = 0 end
  -- anti-wheelie: the push that just balances the bike on its rear wheel, more of it with speed as the wings load the front
  S.shock = obj:getBeamLength(P.shockBeam) - P.shockLen
  local fl = obj:getBeamLength(P.forkBeam) - P.forkLen
  S.fork = fl
  -- nose-up attitude beyond what the squatting suspension explains: that is the front wheel leaving the ground
  S.wheelie = S.pitch - P.pitch0 - (fl - S.shock) / P.wb
  local Fw = 1e9
  if P.aw > 0 and v > .5 then
    S.whF = S.whF + (S.wheelie - S.whF) * min(1, dt * 60)
    S.awR = S.awR + (S.pitchRate - S.awR) * min(1, dt * 20)
    -- a rider sitting up asks for a wheelie: how far the stick is back sets how high the front comes up
    local play = (S.pUp or 0) * (1 - .92 * smooth(v, 42, 72)) * (1 - min(1, abs(S.lean) / .7))
    S.flick = max((S.flick or 0) - dt * 1.6, smooth(abs(S.leanRate), .7, 1.8) * (1 - play)) -- thrown from side to side
    local up = S.whF - (P.awA - .009 * P.aw) + (S.pDn or 0) * .015 - .10 * smooth(abs(S.leanRate), .5, 1.6) - .05 * lo * smooth(abs(S.lean), .3, .7) -- thrown from side to side the bike pitches by itself, that is no wheelie
    S.awI = clampv(S.awI + up * P.awKi * dt * (1 - min(1, play * 4)), -P.awUp, .5)
    Fw = W * P.awG * (1 + S.speed * S.speed * P.awV) * (1 + 1.2 * lo * smooth(abs(S.lean), .35, .75)) * clampv(1 - S.awI - P.awKp * max(up, -.05) - P.awKd * S.awR, max(.12, .75 * (S.flick or 0)), 1.25)
    if play > .02 then
      -- balance on the rear wheel: the push that carries the weight at this angle, corrected toward the asked angle and against the turning speed
      local goal = play * P.wheelA
      local e_ = clampv(goal - S.whF, -.35, .22)
      S.whI = clampv((S.whI or 0) + e_ * dt * .8 * smooth(S.whF, .1, .25), -.25, .15)
      local bal = math.tan(clampv(P.balA - S.whF, .02, 1)) + P.whKp * e_ - P.whKd * S.awR + S.whI
      local Fb = W * clampv(bal, .03, 1.6)
      Fw = Fw + (Fb - Fw) * min(1, play * 5)
      S.whBrake = clampv((S.whF - goal - .10) * 2.5 + S.awR * .35 - .05, 0, .6) * smooth(S.whF, .2, .35)
    else S.whBrake = 0 S.whI = 0 end
  else S.whBrake = 0 S.awI = 0 S.whF = S.wheelie S.awR = 0 end
  S.prSlow = (S.prSlow or 0) + (S.pitchRate - (S.prSlow or 0)) * min(1, dt * P.prF)
  if S.burn then Ft, Fw, S.tcI, S.awI, S.whBrake = 1e9, 1e9, 0, 0, 0 end
  local F = min(Ft, Fw, W * 3)
  -- the ceiling moves, it never jumps
  S.Fcap = S.Fcap + clampv(F - S.Fcap, -dt * W * P.capDn, dt * W * P.capUp)
  -- throttle asks for a share of the torque the engine has at these revs, like the torque maps of the real bike
  local full = 100
  if en then full = max((en.torqueCurve and en.torqueCurve[math.floor((en.outputAV1 or 0) * 9.5493)] or 0), 1) end
  local drag = P.engDrag + .0045 * (en and en.outputAV1 or 0)
  local cap = ratio > 0 and S.Fcap * S.perN + drag or 1e9
  if S.crashed then cap = drag + (en and clampv((340 - (en.outputAV1 or 0)) * .5, 0, 30) or 0) end -- lying on its side it idles, it does not die
  local ask = thr * full
  local fac = clampv(cap / max(ask, 1), 0, 1)
  -- for the lamps, the dash and the log: how much of the asked torque is held back, and by which system
  local held = 1 - fac
  S.tcCut = S.tcCut + ((Ft < Fw and held or 0) - S.tcCut) * min(1, dt * 30)
  S.awCut = S.awCut + ((Fw <= Ft and held or 0) - S.awCut) * min(1, dt * 30)
  local lim = launchControl(dt, thr, cap)
  if S.burn then local we = en and en.outputAV1 or 0 lim = clampv((P.burnW * (.45 + .55 * thr) - we) * P.burnG, 20, 400) end
  if thr > .02 then ask = max(ask, drag) end
  if en then en.maxTorqueLimit = max(min(ask, lim), 0) + (thr < .02 and 1e4 or 0) end
  S.throttleFactor = fac
  S.limT = min(ask, lim)
  e.mgpThrottle = S.crashed and 0 or 1
  -- engine-brake control: opens the throttle just enough that the unloaded rear wheel keeps turning on a closed throttle
  local eb = 0
  if P.eb > 0 and v > 3 and thr < .1 and not S.crashed then
    S.ebI = clampv((S.ebI or 0) + (-S.slipR - (.10 - .012 * P.eb)) * dt * 12, 0, .5)
    eb = clampv((-S.slipR - (.10 - .012 * P.eb)) * 6 + S.ebI, 0, .7)
  else S.ebI = 0 end
  S.ebOpen = eb
  -- idle guard: the electronics open the throttle by themselves when the revs fall toward stalling
  local we = en and en.outputAV1 or 400
  local ig = (e.ignitionLevel or 0) == 2 and we > 60 and clampv((290 - we) / 90, 0, 1) * .6 or 0
  if ig > 0 and en and en.maxTorqueLimit then en.maxTorqueLimit = max(en.maxTorqueLimit, 60) end
  e.mgpTh = S.backing and ig or max(thr, eb, ig)
  -- brakes. Lever goes mostly to the front; the rider feels the rear wheel getting light and the front tyre starting to push
  local b = S.backing and 0 or clampv(e.brake or 0, 0, 1)
  if P.arcadeHold and v < 1 then b = max(b, 0) end
  local bf, br = b, S.burn and 0 or b * .55
  if S.burn then bf = 1 end
  local shock = S.shock
  local ffull = 1
  if P.skill > 0 and v > 2 and not S.burn then
    -- how much the front may do: weight transfer limit with the rider's weight back, helped by drag
    local light = smooth(shock, -.005, .015)
    -- brake close to the known limit; when the rear wheel does come up, let off in step with how far and how fast
    local up = -S.wheelie - P.stopA
    local x = up > 0 and max(up * P.stopP - S.prSlow * P.stopD, 0) * light or 0
    S.slFs = (S.slFs or 0) + (S.slipF - (S.slFs or 0)) * min(1, dt * P.slipT)
    local y = max(S.slFs - P.slipB * (1 - .25 * smooth(v, 25, 65)) * (1 - .5 * min(1, abs(S.lean))), 0) * P.slipK
    S.brI = clampv((S.brI or 0) + ((x + y) * P.stopI - .12) * dt, 0, .5)
    local lat = min(.97, abs(math.tan(S.lean)) / 1.95)
    -- what a level bike can take before the rear wheel lifts, as a share of full lever; feel does the rest
    local ff = min(1, (P.stopG + P.brAid * P.balance / 1370) * 223 * G * P.RF / P.brakeNm * (1 + S.speed * S.speed / P.stopV))
    ffull = ff
    local cap = clampv(ff - x - y - S.brI, .04, 1) * sqrt(1 - lat * lat)
    S.brakeCap = cap
    local want = min(bf, cap)
    S.brakeF = S.brakeF + clampv(want - S.brakeF, -dt * 14, dt * (S.brakeF < cap * .6 and P.brUp or P.brUp2))
    local cr = clampv(1 - max(-S.slipR - .05, 0) * 14, 0, 1) * sqrt(1 - lat * lat) * (1 - .75 * light)
    S.brakeR = S.brakeR + clampv(min(br, cr) - S.brakeR, -dt * 20, dt * 6)
  else S.brakeF = bf S.brakeR = br S.brI = 0 end
  -- hard on the brakes the rider sits up, slides back and pushes on the pegs, which keeps the rear wheel down: a limited nose-up couple on the chassis
  local hold = P.brAid * P.balance * S.brakeF / max(ffull, .1) * smooth(v, 3, 9) * (1 - min(1, abs(S.lean) / 1.0)) * (S.crashed and 0 or 1)
  S.holdM = S.holdM + (hold - S.holdM) * min(1, dt * 25)
  -- weight thrown back and arms pulling lift the front, weight on the bars holds it down
  local lift = 0
  if not S.crashed and abs(S.lean) < .9 then
    lift = ((S.pUp or 0) * P.pullM * clampv((e.throttle or 0) * 1.5, 0, 1) * (1 - smooth(S.wheelie or 0, .30, .62)) - (S.pDn or 0) * P.pushM * smooth(S.wheelie or 0, -.02, .06)) * smooth(v, 1.5, 6) * (1 - abs(S.lean) / .9)
  end
  if not S.crashed then lift = lift - (S.flick or 0) * P.flickM * smooth(S.wheelie or 0, -.01, .08) * smooth(v, 5, 10) end -- changing sides on the gas the rider's weight goes over the front
  if S.burn then lift = -P.burnM - clampv((S.wheelie or 0) * P.burnP + S.pitchRate * P.burnD, -900, 1500) end -- leaning on the bars keeps the front tyre stuck
  S.liftM = (S.liftM or 0) + (lift - (S.liftM or 0)) * min(1, dt * 12)
  -- off a bump or a crest: a rider keeps the bike level in the air with body, gas and brake. Without this one kick of the rear wheel turns it nose down until it lands on its head
  local airM = 0
  if not S.crashed and v > 4 and P.airK > 0 then
    S.air = smooth(S.fork or 0, .012, .028) * smooth(S.shock or 0, .001, .016)
    local quick = S.pitchRate - clampv(S.pitchRate, -P.airR, P.airR)
    airM = -quick * P.airD - S.air * (clampv((S.pitch - P.pitch0) - P.airP, -.6, .6) * P.airK + S.pitchRate * P.airD * .8)
    airM = clampv(airM, -P.airM, P.airM)
  else S.air = 0 end
  if abs(S.holdM + S.liftM + airM) > 1 then
    local q = (S.holdM + S.liftM + airM) / .93 * .5
    push(n.fml, ux * q, uy * q, uz * q) push(n.fmr, ux * q, uy * q, uz * q)
    push(n.shl, -ux * q, -uy * q, -uz * q) push(n.shr, -ux * q, -uy * q, -uz * q)
  end
  e.brakeF = S.brakeF e.brakeR = max(S.brakeR, S.crashed and 0 or S.whBrake or 0) -- the rider's foot on the rear brake catches a wheelie that goes too far
end

-- left stick, forward and back: +1 lies the rider down behind the screen, -1 sits the rider up and pulls on the bars
local function posture(dt)
  local e = electrics.values
  local y = clampv(tonumber(e.mgpBody_input) or 0, -1, 1)
  -- a hand pushing the stick sideways to steer always moves it a little up or down too: ask for a clear push
  local dead = .18 + .22 * min(1, abs(e.steering_input or 0))
  y = abs(y) > dead and (y > 0 and 1 or -1) * min(1, (abs(y) - dead) / (.92 - dead)) or 0
  if S.crashed or #grips == 0 then y = 0 end
  S.pUp = (S.pUp or 0) + clampv(max(-y, 0) - (S.pUp or 0), -dt * 3.2, dt * 2.6)
  S.pDn = (S.pDn or 0) + clampv(max(y, 0) - (S.pDn or 0), -dt * 3.2, dt * 2.6)
  e.mgpBody = S.pDn - S.pUp
end

-- ------------------------------------------------------------------ rider's body, updated once per drawn frame
local function body(dt)
  posture(dt)
  if #grips == 0 or S.broken then return end
  local e = electrics.values
  local v = max(S.v, 0)
  local hang = clampv((S.lt1 or 0) / P.maxLean, -1, 1) * smooth(v, 6, 18)
  -- the body always moves like a racer's. The head does too when the bike is watched from outside; seen through the helmet it stays calm over the bike (headMove 0..1)
  S.hm = (S.hm or P.headMove) + ((S.inside and P.headMove or 1) - (S.hm or P.headMove)) * min(1, dt * 3)
  local mv = S.hm
  -- the body goes across before the bike leans: it follows the lean the rider is asking for
  S.hang = S.hang + (hang * P.hang0 - S.hang) * min(1, dt * 3.2)
  local br = S.brakeF > .08 and 1 or 0
  S.thrS = (S.thrS or 0) + ((e.throttle or 0) - (S.thrS or 0)) * min(1, dt * 3)
  S.tkOn = abs(S.lean) < (S.tkOn and .6 or .45) and S.thrS > (S.tkOn and .25 or .6)
  local tuck = S.tkOn and smooth(v, 12, 35) or 0
  local up, dn = S.pUp * S.pUp * (3 - 2 * S.pUp), S.pDn * S.pDn * (3 - 2 * S.pDn)
  up = up * (1 - .9 * min(1, abs(S.hang) / P.hang0)) -- hanging off, the outside arm has no length to spare
  tuck = max(tuck * (1 - up), dn)
  S.tuck = S.tuck + (tuck - S.tuck) * min(1, dt * 2.5)
  local sit = v < 4 and .35 or br * (.35 + .65 * smooth(S.hax or 0, -3, -9)) -- chest up, arms straight, the harder the braking the further back
  S.sitA = (S.sitA or 0) + ((v < 4 and .5 or br) - (S.sitA or 0)) * min(1, dt * 3) -- wind on the chest under braking, whatever the head does
  S.sit = S.sit + (sit - S.sit) * min(1, dt * (sit > S.sit and 4 or 2.2))
  -- the inside leg comes off the peg while braking into a corner and goes back on before the knee has to go down
  local way = (S.input or 0) * 1.5 + S.lean * 2.5
  local dg = S.brakeF > .3 and v > 14 and not S.crashed and abs(way) > .12 and (way > 0 and 1 or -1) * (1 - smooth(abs(S.lean), .42, .66)) * smooth(abs(way), .12, .4) or 0
  S.dg = (S.dg or 0) + clampv(dg - (S.dg or 0), -dt * 2.4, dt * 2.4)
  local h, t, s = S.hang * (1 - .35 * up), S.tuck * (1 + .3 * dn), S.sit * (1 - S.tuck) * (1 - up)
  local ld = S.dg
  local ah = abs(h)
  for i = 1, #grips do
    local g = grips[i]
    if not g.head then
      local o = riderOffsets[g.kind]
      local d_ = g.kind == "rk" and riderOffsets.rki or o
      if o.lat2 and (g.right and h > 0 or not g.right and h < 0) then o = riderOffsets[g.kind .. "i"] end -- the arm and leg on the inside of the corner open up, the other side stays against the bike
      -- jbeam frame: left +x, back +y, up +z
      local x = g.dx - h * o.lat + (g.right and -1 or 1) * (up * (o.upX or 0) + (1 - ah) * s * (o.sitX or 0))
      local y = g.dy + (1 - ah) * (t * o.tuckY + s * o.sitY) + ah * o.hangY + up * (o.upY or 0)
      local z = g.dz + (1 - ah) * (t * o.tuckZ + s * o.sitZ) - ah * o.drop + up * (o.upZ or 0)
      if d_.dgX and (g.right and ld > 0 or not g.right and ld < 0) then -- leg out
        local q = abs(ld) x = x + (g.right and -1 or 1) * q * d_.dgX y = y + q * d_.dgY z = z + q * d_.dgZ
      end
      obj:setBeamLength(g.cid, sqrt(x * x + y * y + z * z))
    end
  end
  -- head: looks into the corner before the bike gets there and stays closer to level than the bike. Neck and eyes of a real rider hold the view still while the bike works underneath: the quick part of the bike's pitching, rolling and heaving is taken out here
  local T = S.time
  local inv = 1 / max(dt, .002)
  local ax = clampv((S.v - (S.hv or S.v)) * inv, -16, 14)
  S.hv = S.v
  S.hax = (S.hax or 0) + (ax - (S.hax or 0)) * min(1, dt * 3)
  -- the bike as the rider's balance organs feel it: slow pitch, slow lean, no quick shaking
  -- in a wheelie the bike rises in front of the rider, the eyes stay most of the way down on the road
  S.whS = (S.whS or 0) + (clampv(S.wheelie or 0, 0, .7) * smooth(S.fork or 0, P.forkTop * .75, P.forkTop * .97) - (S.whS or 0)) * min(1, dt * 6)
  local wp = P.pitch0 + (S.wheelie or 0) - S.whS * .7 + (S.pitch - P.pitch0 - (S.wheelie or 0)) * P.headDive -- the slope of the road: dive and squat of the suspension are left out
  S.hpS = (S.hpS or wp) + (wp - (S.hpS or wp)) * min(1, dt * P.headF)
  S.hlS = (S.hlS or S.lean) + (S.lean - (S.hlS or S.lean)) * min(1, dt * P.headR)
  local look = clampv(h + clampv((S.input or 0) * smooth(v, 4, 12) - h, -1, 1) * .35 * mv + S.dg * .3, -1, 1) * mv
  S.look = (S.look or 0) + (look - (S.look or 0)) * min(1, dt * 3)
  S.hroll = (S.hroll or 0) + (h - (S.hroll or 0)) * min(1, dt * 6)
  local wind = clampv(v / 90, 0, 1) ^ 2 * (.0004 + .0016 * up)
  local idle = 1 - smooth(v, 1, 5)
  local yaw = -S.look * P.headYaw + wind * (sin(T * 9) + sin(T * 15 + 1)) + idle * mv * .035 * sin(T * .43) * sin(T * .29 + 1)
  local roll = clampv(S.hlS, -1.1, 1.1) * (1 - (P.headLI + (P.headL - P.headLI) * mv)) + wind * .7 * sin(T * 11 + 2) + idle * .008 * sin(T * .7)
  -- chin up by the same amount in every position, so that the eyes stay on the road ahead and do not nod with throttle and brake
  local pit = -P.chinUp - S.hax * P.headNod * mv + wind * sin(T * 13) + idle * mv * .010 * sin(T * 1.6)
  local cy, sy, cr, sr, cp, sp = cos(yaw), sin(yaw), cos(roll), sin(roll), cos(pit), sin(pit)
  -- where the head should point, in the world
  local cl_, sl_, cq, sq = cos(S.hlS), sin(S.hlS), cos(S.hpS), sin(S.hpS)
  local Fx, Fy, Fz = hx * cq, hy * cq, sq
  local Ax, Ay, Az = -hx * sq, -hy * sq, cq
  local Rx, Ry, Rz = hy * cl_ - Ax * sl_, -hx * cl_ - Ay * sl_, -Az * sl_
  local Ux, Uy, Uz = Ax * cl_ + hy * sl_, Ay * cl_ - hx * sl_, Az * cl_
  for i = 0, #headN do
    local g = headN[i]
    local x, y, z = g.x, g.y, g.z
    y, z = y * cp - z * sp, y * sp + z * cp
    x, z = x * cr + z * sr, -x * sr + z * cr
    x, y = x * cy - y * sy, x * sy + y * cy
    g.tx, g.ty, g.tz = -Rx * x - Fx * y + Ux * z, -Ry * x - Fy * y + Uy * z, -Rz * x - Fz * y + Uz * z
  end
  if headN[0] then -- middle of the head from the middle of the shoulders
    -- the head sits at one place over the bike, not over the shoulders: the body hangs off, dives and bounces underneath it, the eyes stay behind the screen
    local o, k, p = riderOffsets.rc, P.headIn + (.9 - P.headIn) * mv, P.headPost + (1 - P.headPost) * mv
    local ta = max(t * mv, dn * p) -- lying down by itself on the straight does not move the view, the stick does
    headN.sx = headN.cx - h * o.lat -- where the shoulders belong
    headN.sy = headN.cy + (1 - ah) * (t * o.tuckY + s * o.sitY) + ah * o.hangY + up * o.upY
    headN.sz = headN.cz + (1 - ah) * (t * o.tuckZ + s * o.sitZ) - ah * o.drop + up * o.upZ
    headN.lx = headN.bx - h * o.lat * k
    headN.ly = headN.by + (1 - ah) * (ta * o.tuckY + s * mv * o.sitY) + ah * o.hangY * k + up * o.upY
    headN.lz = headN.bz + (1 - ah) * (ta * o.tuckZ + s * mv * o.sitZ) - ah * o.drop * k + up * (o.upZ + .02)
  end
  for i = 1, #grips do
    local g = grips[i]
    if g.head then
      local x, y, z = g.hx, g.hy, g.hz
      y, z = y * cp - z * sp, y * sp + z * cp
      x, z = x * cr + z * sr, -x * sr + z * cr
      x, y = x * cy - y * sy, x * sy + y * cy
      x, y, z = x + g.bx, y + g.by, z + g.bz
      obj:setBeamLength(g.cid, sqrt(x * x + y * y + z * z))
    end
  end
end

-- rear ride-height device: drops the back on a launch and on corner exit for less wheelie, comes back up on the brakes
local function rideHeight(dt)
  if P.rhd <= 0 then return end
  local e = electrics.values
  local v = max(S.v, 0)
  local thr = e.throttle or 0
  if (thr > .7 and (S.pUp or 0) < .3 and v < 70 and abs(S.lean) < rad(30)) and not S.crashed then S.rhdOn = true
  elseif (e.brake or 0) > .05 or thr < .3 or v > 78 or abs(S.lean) > rad(40) or S.crashed then S.rhdOn = false end
  S.rideHeight = S.rideHeight + clampv((S.rhdOn and 1 or 0) - S.rideHeight, -dt * 5, dt * 3)
  local f = 1 - P.rhd * S.rideHeight / P.shockRest
  if f ~= S.rhdF then S.rhdF = f for i = 1, #P.shocks do obj:setBeamLengthRefRatio(P.shocks[i], f) end end
  -- front holeshot device: only for a standing start, lets go at the first braking
  if S.rhdOn and v < 6 then S.fhdOn = true elseif not S.rhdOn and ((e.brake or 0) > .05 or v > 78 or S.crashed) then S.fhdOn = false end
  S.frontDrop = S.frontDrop + clampv((S.fhdOn and 1 or 0) - S.frontDrop, -dt * 5, dt * 3)
  f = 1 - P.fhd * S.frontDrop / P.forkLen
  if f ~= S.fhdF then S.fhdF = f for i = 1, #P.forks do obj:setBeamLengthRefRatio(P.forks[i], f) end end
  e.mgpRHD = S.rideHeight
end

-- the neck muscles: carry the head softly over the shoulders and turn it toward the asked direction in the world. The body gets the same force back
-- three square directions fixed to the chest, from the shoulder points l, r (upper) and L, R (lower)
local function chest(a, b, c, d)
  local lx, ly, lz = a[1] + c[1] - b[1] - d[1], a[2] + c[2] - b[2] - d[2], a[3] + c[3] - b[3] - d[3]
  local wx, wy, wz = a[1] + b[1] - c[1] - d[1], a[2] + b[2] - c[2] - d[2], a[3] + b[3] - c[3] - d[3]
  local q = 1 / max(sqrt(lx * lx + ly * ly + lz * lz), 1e-6) lx, ly, lz = lx * q, ly * q, lz * q
  local bx, by, bz = ly * wz - lz * wy, lz * wx - lx * wz, lx * wy - ly * wx
  q = 1 / max(sqrt(bx * bx + by * by + bz * bz), 1e-6) bx, by, bz = bx * q, by * q, bz * q
  return lx, ly, lz, bx, by, bz, by * lz - bz * ly, bz * lx - bx * lz, bx * ly - by * lx
end
local cp1, cp2, cp3, cp4 = {}, {}, {}, {}

local function holdHead(dt)
  local h, c = headN, headN.on
  if #h == 0 or not h[1].tx then S.nkx = nil return end
  if S.crashed and h.ids then -- down on the road the head goes with the chest
    cp1[1], cp1[2], cp1[3] = pos(h.ids[1]) cp2[1], cp2[2], cp2[3] = pos(h.ids[2]) cp3[1], cp3[2], cp3[3] = pos(h.ids[3]) cp4[1], cp4[2], cp4[3] = pos(h.ids[4])
    local a1, a2, a3, b1, b2, b3, c1, c2, c3 = chest(cp1, cp2, cp3, cp4)
    for i = 0, #h do local g = h[i] g.tx, g.ty, g.tz = a1 * g.ca + b1 * g.cb + c1 * g.cc, a2 * g.ca + b2 * g.cb + c2 * g.cc, a3 * g.ca + b3 * g.cb + c3 * g.cc end
    h.dx, h.dy, h.dz = h[0].tx, h[0].ty, h[0].tz
  end
  local px, py, pz, ax, ay, az = 0, 0, 0, 0, 0, 0
  for i = 1, #h do
    local g = h[i]
    g.px, g.py, g.pz = pos(g.id) g.vx, g.vy, g.vz = vel(g.id)
    px, py, pz, ax, ay, az = px + g.px * g.w, py + g.py * g.w, pz + g.pz * g.w, ax + g.vx * g.w, ay + g.vy * g.w, az + g.vz * g.w
  end
  local qx, qy, qz, bx, by, bz, w = 0, 0, 0, 0, 0, 0, 1 / #c
  for i = 1, #c do
    local x, y, z = pos(c[i]) local vx, vy, vz = vel(c[i])
    qx, qy, qz, bx, by, bz = qx + x * w, qy + y * w, qz + z * w, bx + vx * w, by + vy * w, bz + vz * w
  end
  local ex, ey, ez
  if S.crashed or not h.lx then ex, ey, ez = qx + h.dx - px, qy + h.dy - py, qz + h.dz - pz
  else
    local dx, dy, dz = -rx * h.lx - fx * h.ly + ux * h.lz, -ry * h.lx - fy * h.ly + uy * h.lz, -rz * h.lx - fz * h.ly + uz * h.lz
    -- a hit that throws the body more than a few centimetres takes the head along, so that the neck never stretches
    local ux_, uy_, uz_ = qx - ox0 + rx * h.sx + fx * h.sy - ux * h.sz, qy - oy0 + ry * h.sx + fy * h.sy - uy * h.sz, qz - oz0 + rz * h.sx + fz * h.sy - uz * h.sz
    local m = sqrt(ux_ * ux_ + uy_ * uy_ + uz_ * uz_)
    S.neckOff = m
    m = clampv((m - P.neckFree) / max(m, .001), 0, 1)
    dx, dy, dz = dx + ux_ * m, dy + uy_ * m, dz + uz_ * m
    ex, ey, ez = ox0 + dx - px, oy0 + dy - py, oz0 + dz - pz
    bx, by, bz = ovx + wy0 * dz - wz0 * dy, ovy + wz0 * dx - wx0 * dz, ovz + wx0 * dy - wy0 * dx
  end
  if not S.nkx then S.nkx, S.nky, S.nkz = bx, by, bz end
  local k = P.neckF
  local fx_, fy_, fz_ = clampv(k * (bx - S.nkx), -25, 25), clampv(k * (by - S.nky), -25, 25), clampv(k * (bz - S.nkz), -15, 15)
  S.nkx, S.nky, S.nkz = S.nkx + fx_ * dt, S.nky + fy_ * dt, S.nkz + fz_ * dt
  local kt, ct = P.neckW * P.neckW, 2 * P.neckZ * P.neckW
  local e = sqrt(ex * ex + ey * ey + ez * ez)
  -- soft in the middle, so that the view stays calm, and firm after two centimetres, so that no bump can pull the head off the shoulders
  local far = clampv((e - P.neckG) / max(e, .001), 0, 1)
  local ks, cs = kt + P.neckS * P.neckS * far, ct + 1.3 * P.neckS * smooth(e, P.neckG, P.neckG * 2.5)
  fx_, fy_, fz_ = fx_ + ks * ex + cs * (bx - ax), fy_ + ks * ey + cs * (by - ay), fz_ + ks * ez + cs * (bz - az)
  local fa = sqrt(fx_ * fx_ + fy_ * fy_ + fz_ * fz_)
  if fa > P.neckA then fa = P.neckA / fa fx_, fy_, fz_ = fx_ * fa, fy_ * fa, fz_ * fa end
  fz_ = fz_ + G
  local kp, kd = P.headW * P.headW, 2 * P.headZ * P.headW
  for i = 1, #h do
    local g = h[i]
    push(g.id, g.m * (fx_ + kp * clampv(g.tx - g.px + px, -.05, .05) - kd * (g.vx - ax)), g.m * (fy_ + kp * clampv(g.ty - g.py + py, -.05, .05) - kd * (g.vy - ay)), g.m * (fz_ + kp * clampv(g.tz - g.pz + pz, -.05, .05) - kd * (g.vz - az)))
  end
  local m = -h.m * w
  for i = 1, #c do push(c[i], fx_ * m, fy_ * m, fz_ * m) end
end

-- thrown off: hands, knees and feet let go of the bike for good (until the vehicle is reset)
local function letGo()
  if S.broken or P.noEject then return end
  S.broken = true S.crashed = true
  for i = 1, #holds do obj:breakBeam(holds[i]) end
end

local function checkCrash(dt)
  if S.broken then S.crashed = true return end
  local over = abs(S.lean) > rad(78) or uz < .15
  S.crashTimer = over and S.crashTimer + dt or 0
  if S.crashTimer > .12 and not S.crashed then S.crashed = true end
  if #holds > 0 then
    -- a hard hit stops the bike, the rider keeps going
    local o = S.hit
    if not o then S.hit = {vx = S.vx or 0, vy = S.vy or 0} else
      local k = min(1, dt * 20)
      local dx, dy = (S.vx or 0) - o.vx, (S.vy or 0) - o.vy
      if dx * dx + dy * dy > P.hitV * P.hitV and S.time > .5 then letGo() return end
      o.vx = o.vx + dx * k o.vy = o.vy + dy * k
    end
    -- down on the road at speed the rider slides along on their own
    S.offT = S.crashed and (S.offT or 0) + (over and dt or 0) or 0
    if S.offT > .15 and S.speed > P.slideOff then letGo() return end
  end
  -- only a bike lying down is out of control: back on its wheels, gas, brakes and balance work again
  S.upTimer = (S.crashed and uz > .5 and abs(S.lean) < rad(58)) and (S.upTimer or 0) + dt or 0
  if S.upTimer > .3 then S.crashed = false S.upTimer = 0 S.integ = 0 S.leanTarget = S.lean end
end

local function update(dt)
  S.time = S.time + dt
  measure(dt)
  if S.time < .02 then S.steerRate = 0 return end
  checkCrash(dt)
  ride(dt)
  aero(dt)
  if S.backing then
    local f = clampv((-.9 - S.v) * 500, -260, 120) * .5
    push(n.fml, hx * f, hy * f, 0) push(n.fmr, hx * f, hy * f, 0)
  end
  if S.burn then -- both feet down, arms straight: the rider holds the bike on the spot
    S.burnX = clampv((S.burnX or 0) + S.v * dt, -.2, .2)
    local f = clampv(-S.v * 4000 - S.burnX * 14000, -P.burnF, P.burnF) * .5
    push(n.fal, hx * f, hy * f, 0) push(n.far, hx * f, hy * f, 0)
  else S.burnX = 0 end
  chain(dt)
  ecu(dt)
  holdHead(dt)
end

-- a wider view from inside the helmet, for this bike only: the game keeps one angle for all vehicles. An angle the player picks with the zoom keys stays
local function helmetView(dt)
  S.fovT = (S.fovT or .3) - dt
  if S.fovT > 0 or not (playerInfo and playerInfo.firstPlayerSeated) or not obj.queueGameEngineLua then return end
  S.fovT = .25
  obj:queueGameEngineLua(string.format([[local o_ = be:getObjectByID(%d) if o_ and core_camera and core_camera.getActiveCamName then o_:queueLuaCommand("electrics.values.mgpInside=" .. (core_camera.getActiveCamName(0) == "driver" and 1 or 0)) end
    local c = core_camera and core_camera.getCameraDataById and core_camera.getCameraDataById(%d)
    for _, k in pairs(c or {}) do local z = type(k) == "table" and k.manualzoom
      if type(z) == "table" and z.uiTxt == "ui.camera.fovDriver" then local s = settings.getValue("cameraDriverFov") or 55
        if (z.mgpBase == nil or z.mgpBase == s) and z.fov == s and s < %d then z.fov = %d z.lastNotifiedFov = nil end
        z.mgpBase = s end end]], obj:getID(), obj:getID(), P.viewFov, P.viewFov))
end

local function updateGFX(dt)
  if not P.clutch then
    P.clutch, P.gearbox, P.engine = powertrain.getDevice("clutch"), powertrain.getDevice("gearbox"), powertrain.getDevice("mainEngine")
  end
  local e = electrics.values
  -- the game plays its closed-throttle sound when torque is held back. On the real bike the throttle stays open and the electronics only skip sparks, so the sound follows the rider's hand
  local en = P.engine
  if en and en.soundLoadSmoother and not en.soundLoadSmoother.mgp then
    local ld = 0
    en.soundLoadSmoother = {mgp = true, set = function(_, x) ld = x or 0 end, reset = function() ld = 0 end,
      get = function(_, x, dts)
        local thr = electrics.values.throttle or 0
        local want = (x or 0)
        if thr > .04 and not S.crashed and (en.ignitionCoef or 1) > 0 then want = max(want, .25 + .75 * thr) end
        ld = ld + (want - ld) * min(1, (dts or .01) * 22)
        return ld
      end}
  end
  -- if it dies all the same, the team's starter spins it up again
  local we = en and en.outputAV1 or 0
  if we > 250 then S.ran = true end
  if S.ran and we < 60 and (e.ignitionLevel or 0) == 2 and not (en and en.isDisabled) then
    S.deadT = (S.deadT or 0) + dt
    if S.deadT > .35 then S.deadT = -2 if electrics.setIgnitionLevel then electrics.setIgnitionLevel(3) end end
  else S.deadT = min(S.deadT or 0, 0) + (((S.deadT or 0) < 0) and dt or 0) end
  if (e.ignitionLevel or 0) < 2 then S.ran = false end
  -- no reverse gear on a race bike: hold the brake at a standstill and the rider walks it backwards
  local bi = e.brake_input or 0
  if bi > .4 and (e.throttle_input or 0) < .05 and S.v < 1 and S.v > -2 and not S.crashed and P.balance > 0 then S.backT = (S.backT or 0) + dt else S.backT = 0 end
  S.backing = S.backT > .8
  S.input = clampv(e.steering_input or 0, -1, 1)
  S.inside = (e.mgpInside or 1) > .5
  local a = (S.v - S.lastV) / max(dt, 1e-3) S.lastV = S.v
  S.lonG = S.lonG + (a / G - S.lonG) * min(1, dt * 8)
  body(dt)
  helmetView(dt)
  rideHeight(dt)
  e.leanAngle = math.deg(S.lean)
  e.mgpLean = math.deg(S.lean) e.mgpTC = S.tcCut e.mgpAW = S.awCut e.mgpSteer = math.deg(S.steer)
  e.tcs = S.tcCut > .05 and 1 or 0
  e.mgpCrashed = S.crashed and 1 or 0
  e.mgpLaunch = S.fhdOn and 1 or 0
  e.mgpTCs = P.tc e.mgpAWs = P.aw e.mgpEBs = P.eb e.mgpSlip = S.slipR or 0 e.mgpCrash = S.crashed and 1 or 0
  if not P.wheelF and wheels and wheels.wheels then for _, w in pairs(wheels.wheels) do if w.name == "F" then P.wheelF = w end end end
  if P.wheelF then e.mgpGlow = smooth(P.wheelF.brakeSurfaceTemperature or 0, 380, 850) end -- carbon discs glow orange in the dark
end

local function beamBroken(id)
  if S.broken then return end
  for i = 1, #grips do if grips[i].cid == id then S.brokenCount = (S.brokenCount or 0) + 1 if S.brokenCount >= 5 then letGo() end return end end
end

local function init(d)
  fv = vec3(0, 0, 0)
  local mass = 0
  for _, q in pairs(v.data.nodes) do mass = mass + (tonumber(q.nodeWeight) or 0) if q.name then n[q.name] = q.cid end end
  P.maxLean = rad(d.maxLean or 62) P.tc = d.tc or 1 P.aw = d.aw or 5 P.prF = d.prF or 400 local solo = mass > 80 and mass < 215 P.stopG = d.stopG or 1.6 P.brakeNm = d.brakeNm or 1250 P.slipB = d.slipB or (solo and .09 or .18) P.tcA = d.tcA or .33 P.tcLean = d.tcLean or .8 P.eb = d.eb or 4 P.stopA = d.stopA or .042 P.slide = d.slide or .07 P.yawB = d.yawB or 12000 P.stopV = d.stopV or 50000 P.brUp = d.brUp or 10 P.brUp2 = d.brUp2 or 2.5 P.slipT = d.slipT or 400 P.slipK = d.slipK or (solo and 5 or 8) P.stopP = d.stopP or 5 P.stopD = d.stopD or .4 P.stopI = d.stopI or 1.5 P.skill = d.brakeSkill or 1 P.balance = d.balance or 1
  P.loose = d.loose or clampv((5 - P.tc) / 5, 0, 1) P.slideGas = d.slideGas or .27 P.gasA = d.gasA or 25 P.gasB = d.gasB or 45 P.yawLoose = d.yawLoose or .3 P.tcFree = d.tcFree or .35 P.tcMore = d.tcMore or 1.2 P.burnW = d.burnW or 1300 P.burnM = d.burnM or 400 P.burnF = d.burnF or 3500 P.burnG = d.burnG or .6 P.burnP = d.burnP or 0 P.burnD = d.burnD or 1200 P.flickM = d.flickM or 1100 P.flickD = d.flickD or .2 P.flickG = d.flickG or 1 P.flickTc = d.flickTc or 1 P.govMax = d.govMax or .6 P.govA = d.govA or .3 P.govB = d.govB or 1.3 P.govT = d.govT or .2
  P.iGate = d.iGate or .2 P.ease = d.ease or 4 P.iMax = d.iMax or 25 P.kp = d.kp or 45 P.kd = d.kd or 8 P.ki = d.ki or 8 P.rollAcc = d.rollAcc or 25 P.rollRate = rad(d.rollRate or 130)
  P.brAid = d.brAid or 650 P.brSoft = d.brSoft or .6 P.mass = d.mass or (mass > 80 and mass * .855) or 223 -- the load the tyres can use, with or without a rider
  P.final = d.final or 2.875 P.driveEff = d.driveEff or .95 P.engDrag = 5 P.tcG = d.tcG or 1.35 P.tcLat = d.tcLat or 1.9 P.tcKp = d.tcKp or 1.6 P.tcKi = d.tcKi or 2 P.awG = d.awG or 1.1 P.awV = d.awV or 1e-4 P.awKp = d.awKp or 3 P.awKd = d.awKd or .35 P.awKi = d.awKi or 4 P.awUp = d.awUp or .1 P.capUp = d.capUp or 6 P.capDn = d.capDn or 16
  P.handK = d.handK or 300 P.handM = d.handM or 60 P.trimK = d.trimK or .01 P.trimMax = d.trimMax or .08
  P.gripA = d.gripA or .35 P.gripN = d.gripN or 1.1 P.gripT = d.gripT or .1 P.gripW = d.gripW or .35 P.gripB = d.gripB or 1.5 P.brLean = d.brLean or .15 P.saveA = d.saveA or .09 P.saveK = d.saveK or 12000 P.saveM = d.saveM or 1400 P.saveD = d.saveD or 250
  P.hitV = d.hitV or 6 P.slideOff = d.slideOff or 9 P.noEject = d.noEject
  P.hEff = d.hEff or .80 P.wb = 1.56 P.comp = d.comp or .0165 P.hMeas = .62 P.lf = .78 P.betaF = d.betaF or 60 P.camF = d.camF or 1.1 P.cf = d.cf or 10 P.slipMax = d.slipMax or .12
  P.ks = d.ks or 220 P.yawK = d.yawK or 200 P.yawMax = d.yawMax or 2200 P.lYaw = 1.0 P.aidI = d.aidI or 100 P.aidMax = d.aidMax or 1500 P.cs = d.cs or 10 P.maxT = d.maxT or 95 P.lock = rad(21) P.steerLim = d.steerLim or .12
  P.feetK = 5200 P.feetD = 900 P.feetMax = 1500 P.hCouple = .635
  P.wClamp = .21 P.wFml = .41 P.wFn = .40 P.wSp = .23
  P.cdaTuck = d.cdaTuck or .285 P.cdaSit = d.cdaSit or .42 P.claF = d.claF or .11 P.claR = d.claR or .06
  P.chain = d.chain or 1 P.rs = .098 P.rc = .036 P.csF = .075 P.csU = -.005 P.lCouple = .30
  P.RF = .300 P.RR = .345 P.rollF = d.rollF or 1.025 P.rollR = d.rollR or 1.01
  local a = math.atan2(.265, .205) P.fc, P.fs = cos(a), sin(a)
  P.pitch0 = d.pitch0 or 0 P.lcS = d.lcS or .16 P.launchT = d.launchT or 95 P.launchW = d.launchW or 520 P.awA = d.awA or .085 P.rhd = d.rhd or .02 P.fhd = d.fhd or .05
  P.headYaw = d.headYaw or .42 P.headL = d.headL or .42 P.headLI = d.headLI or .55 P.headNod = d.headNod or .003 P.headMove = clampv(d.headMove or (tonumber(d.headMovePct) or 0) * .01, 0, 1) P.hang0 = d.hang0 or .9 P.headIn = d.headIn or .15 P.headPost = d.headPost or .8 P.headDive = d.headDive or .5 P.sag = d.sag or .035 P.neckFree = d.neckFree or .04 P.chinUp = d.chinUp or .17 P.headKeep = d.headKeep or .45 P.headF = d.headF or 1.5 P.headR = d.headR or 6 P.headW = d.headW or 45 P.viewFov = d.viewFov or 62 P.headZ = d.headZ or 1.4 P.airK = d.airK or 1500 P.airD = d.airD or 420 P.airR = d.airR or 1.6 P.airP = d.airP or .03 P.airM = d.airM or 2600 P.neckS = d.neckS or 55 P.neckG = d.neckG or .02 P.neckA = d.neckA or 350
  P.neckW = d.neckW or 35 P.neckZ = d.neckZ or .8 P.neckF = d.neckF or 8 P.headUp = d.headUp or 0
  P.pullM = d.pullM or 650 P.pushM = d.pushM or 180 P.wheelA = d.wheelA or .50 P.balA = d.balA or .78 P.whKp = d.whKp or 2 P.whKd = d.whKd or .7 P.cdaUp = d.cdaUp or .62 P.cdaDn = d.cdaDn or .257
  -- how far each part of the body moves at full lean, solved from the arm and leg lengths and race photos
  riderOffsets = {
    rp = {upY = .06, upZ = .0, lat = .20, tuckY = .05, tuckZ = -.035, sitY = .055, sitZ = .0, hangY = .02, drop = .03},
    rk = {lat = 0.080, lat2 = true, tuckY = .0, tuckZ = .0, sitY = .0, sitZ = .0, hangY = 0.095, drop = -0.090},
    rki = {dgX = .05, dgY = .01, dgZ = -.03, lat = 0.177, tuckY = .0, tuckZ = .0, sitY = .0, sitZ = .0, hangY = 0.059, drop = 0.032},
    rf = {lat = 0, hangY = 0, drop = 0, tuckY = 0, tuckZ = 0, sitY = 0, sitZ = 0, dgX = .165, dgY = -.16, dgZ = -.155},
    rt = {lat = 0, hangY = 0, drop = 0, tuckY = 0, tuckZ = 0, sitY = 0, sitZ = 0, dgX = .165, dgY = -.16, dgZ = -.155},
    rc = {upY = .10, upZ = .125, lat = .18, tuckY = -.02, tuckZ = -.075, sitY = .085, sitZ = .085, hangY = -.045, drop = .09},
    re = {upX = -.10, upY = -.05, upZ = .08, lat = 0.149, lat2 = true, tuckY = -.01, tuckZ = -.03, sitX = -.07, sitY = -.03, sitZ = .055, hangY = -0.026, drop = -0.046},
    rei = {upX = -.10, upY = -.05, upZ = .08, lat = 0.061, tuckY = -.01, tuckZ = -.03, sitX = -.07, sitY = -.03, sitZ = .055, hangY = -0.098, drop = 0.117}
  }
  holds = {} grips = {} P.shocks = {} P.forks = {} headN = {}
  for _, q in pairs(v.data.nodes) do
    if q.name == "rh1" or q.name == "rh2" or q.name == "rh3" then headN[#headN + 1] = {id = q.cid, m = q.nodeWeight, x = q.pos.x, y = q.pos.y, z = q.pos.z} end
  end
  local mt, mx, my, mz = 0, 0, 0, 0
  for _, q in ipairs(headN) do mt = mt + q.m mx = mx + q.x * q.m my = my + q.y * q.m mz = mz + q.z * q.m end
  for _, q in ipairs(headN) do q.w = q.m / mt q.x = q.x - mx / mt q.y = q.y - my / mt q.z = q.z - mz / mt end
  if mt > 0 then
    local c, ox, oy, oz = {}, 0, 0, 0
    for _, q in pairs(v.data.nodes) do
      if q.name == "rcl" or q.name == "rcr" or q.name == "rsl" or q.name == "rsr" then c[#c + 1] = q.cid ox = ox + q.pos.x oy = oy + q.pos.y oz = oz + q.pos.z end
    end
    headN.on, headN.m = c, mt + (d.headM or 1.35)
    headN.ox, headN.oy, headN.oz = 0 - ox / #c, -.13 - oy / #c, 1.12 - oz / #c -- foot of the neck from the shoulders
    local a_, b_, c_, d_ = v.data.nodes[n.fnl].pos, v.data.nodes[n.fnr].pos, v.data.nodes[n.spl].pos, v.data.nodes[n.spr].pos
    headN.bx, headN.by, headN.bz = mx / mt - (a_.x + b_.x + c_.x + d_.x) * .25, my / mt - (a_.y + b_.y + c_.y + d_.y) * .25, mz / mt - (a_.z + b_.z + c_.z + d_.z) * .25 - P.sag
    headN.cx, headN.cy, headN.cz = ox / #c - (a_.x + b_.x + c_.x + d_.x) * .25, oy / #c - (a_.y + b_.y + c_.y + d_.y) * .25, oz / #c - (a_.z + b_.z + c_.z + d_.z) * .25
    headN[0] = {x = mx / mt, y = my / mt + .13, z = mz / mt - 1.12}
    local by = {}
    for _, q in pairs(v.data.nodes) do if q.name then by[q.name] = q end end
    local function p_(q) return {q.pos.x, q.pos.y, q.pos.z} end
    if by.rsl and by.rsr and by.rcl and by.rcr then
      headN.ids = {by.rsl.cid, by.rsr.cid, by.rcl.cid, by.rcr.cid}
      local a1, a2, a3, b1, b2, b3, c1, c2, c3 = chest(p_(by.rsl), p_(by.rsr), p_(by.rcl), p_(by.rcr))
      for i = 0, #headN do
        local g = headN[i]
        local x, y, z = g.x, g.y, g.z
        if i == 0 then x, y, z = mx / mt - ox / 4, my / mt - oy / 4, mz / mt - oz / 4 end
        g.ca, g.cb, g.cc = x * a1 + y * a2 + z * a3, x * b1 + y * b2 + z * b3, x * c1 + y * c2 + z * c3
      end
    end
  end
  for _, b in pairs(v.data.beams) do
    local a_, b_ = v.data.nodes[b.id1], v.data.nodes[b.id2]
    if a_.name and b_.name then
      local k = a_.name:sub(1, 2)
      if b.mgpHold or b.mgpGrip == 1 then holds[#holds + 1] = b.cid end
      if b.name == "mgpFork" then P.forkBeam = b.cid P.forkLen = (vec3(a_.pos) - vec3(b_.pos)):length() end
      if b.name == "mgpFork" or b.name == "mgpForkR" then P.forks[#P.forks + 1] = b.cid end
      if b.name == "mgpShock" or b.name == "mgpShockR" then P.shocks[#P.shocks + 1] = b.cid end
      if b.name == "mgpShock" then P.shockBeam = b.cid P.shockLen = (vec3(a_.pos) - vec3(b_.pos)):length() P.shockRest = P.shockLen end
      if b.mgpGrip == 2 then -- neck beams: head node seen from the base of the neck, and from the body node it hangs on
        local nx, ny, nz = 0, -.13, 1.12
        if a_.name:sub(1, 2) ~= "rh" then a_, b_ = b_, a_ end
        grips[#grips + 1] = {cid = b.cid, head = true, hx = a_.pos.x - nx, hy = a_.pos.y - ny, hz = a_.pos.z - nz, bx = nx - b_.pos.x, by = ny - b_.pos.y, bz = nz - b_.pos.z}
      elseif riderOffsets[k] and b.mgpGrip == 1 then
        grips[#grips + 1] = {cid = b.cid, kind = k, right = a_.name:sub(-1) == "r", dx = a_.pos.x - b_.pos.x, dy = a_.pos.y - b_.pos.y, dz = a_.pos.z - b_.pos.z}
      end
    end
  end
  P.forkTop = d.forkTop or .035 P.shockTop = d.shockTop or .045
  resetState()
end

local function initSecondStage()
  wF, wR = nil, nil
  for _, w in pairs(wheels.wheelRotators) do if w.name == "F" then wF = w elseif w.name == "R" then wR = w end end
end

local function reset()
  local s = S.lt1 resetState() S.lt1 = 0 S.broken = false S.hit = nil S.offT = 0 S.brokenCount = 0 S.tcI = 0 S.ebI = 0 S.brI = 0 S.chainT = 0
end

M.init = init
M.initSecondStage = initSecondStage
M.reset = reset
M.update = update
M.updateGFX = updateGFX
M.beamBroken = beamBroken
M.params = P
return M
