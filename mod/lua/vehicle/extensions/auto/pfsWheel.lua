-- BeamNG Performance Suite: fine tuning of the force feedback, on top of the game's own settings for the wheel.
-- The game's hydros module goes on computing the force. This changes the factors it reads, and adds a small force of its own for
-- what a wheel doesn't feel in the game. pfs/wheel.lua has the menu's side.
local M = {}

local SETTINGS = '/settings/perfsuite/suite.json'
local set = { enabled = true, tyres = 1, parkingOwn = false, parking = 0.3, fullSpeed = 5, limit = 1, compress = 0.9, light = 0, engine = 0, road = 0, slide = 0, abs = 0, cars = '' }
local RANGE = { tyres = { 0, 3 }, parking = { 0, 1.5 }, fullSpeed = { 1, 60 }, limit = { 0.1, 1 }, compress = { 0.3, 1 }, light = { 0, 1 }, engine = { 0, 1 }, road = { 0, 1 }, slide = { 0, 1 }, abs = { 0, 1 } }
local FULL = 10            -- the game's largest force
local MOST = 0.25          -- the share of it one effect reaches at 100%
local BOTH = 0.4           -- and all of them together
local TURN = 2 * math.pi

local failed, trim, hooked, pushing = false, 1, false, false
local kept = {}            -- field: { the car's or the game's own value, what was written over it }
local loads = {}           -- the smoothed load on each front wheel
local now = { engine = 0, hz = 0, road = 0, slide = 0, abs = 0 }
local phase, eased = { engine = 0, slide = 0, abs = 0 }, 0
local lag = 0              -- of the game's smoothing, in seconds. It would swallow most of a vibration
local seen = { frames = 0, full = 0 }

local function clamp(v, lo, hi) return math.max(lo, math.min(hi, v)) end
local function number(v, other) v = tonumber(v) if not v or v ~= v or v == math.huge or v == -math.huge then return other end return v end
local function ramp(v, from, to) local x = clamp((v - from) / (to - from), 0, 1) return x * x * (3 - 2 * x) end

-- Writes f(own value) over a field. When somebody else has written it since, that is the new own value. f nil puts it back.
local function over(name, f)
  local k, v = kept[name], hydros[name]
  if type(v) ~= 'number' then return end
  if not f then
    if k then
      if v == k[2] then hydros[name] = k[1] end
      kept[name] = nil
    end
    return
  end
  if not k then k = { v } kept[name] = k elseif v ~= k[2] then k[1] = v end
  k[2] = f(k[1])
  hydros[name] = k[2]
end

local function quiet()
  if pushing and hydros.setExternalForce then hydros.setExternalForce(0) end
  pushing, eased = false, 0
end
local function letGo()
  for name in pairs(kept) do over(name) end
  quiet()
end

local function guard(f, ...)
  if failed then return end
  local ok, err = pcall(f, ...)
  if ok then return end
  failed = true
  pcall(letGo)
  log('E', 'pfsWheel', 'Force feedback goes back to the game\'s own: ' .. tostring(err))
end

local function take(t)
  if type(t) ~= 'table' then return end
  for k, old in pairs(set) do
    local v = t[k]
    if type(v) == type(old) and v == v then set[k] = RANGE[k] and clamp(v, RANGE[k][1], RANGE[k][2]) or v end
  end
  local model = v and v.data and tostring(v.data.vehicleDirectory or ''):match('vehicles/([^/]+)') or ''
  trim = 1
  for name, value in set.cars:gmatch('([^|=]+)=([%d.]+)') do if name == model then trim = clamp(number(value, 1), 0.2, 3) end end
end

-- True while the player's wheel gets its force from this car. A gamepad only vibrates, which this leaves alone.
local function mine()
  return hydros and hydros.getFFBID and number(hydros.getFFBID(), -1) >= 0 and hydros.enableFFB ~= false and not hydros.enableVibration
end

local function fronts(dt, speed)
  local side, kick, n = 0, 0, 0
  for i = 0, (wheels.wheelCount or 0) - 1 do
    local wd = wheels.wheels[i]
    local name = wd and tostring(wd.name) or ''
    if name:sub(1, 1) == 'F' and not wd.isBroken then
      local load = number(wd.downForceRaw, 0)
      local slow = loads[name] or load
      loads[name] = slow + (load - slow) * math.min(dt / 0.15, 1)
      -- A bump under the left wheel pulls the other way than one under the right.
      local bump = clamp((load - slow) / math.max(slow, 500), -1, 1)
      kick = kick + (name:sub(2, 2) == 'L' and bump or -bump)
      if load > 100 then side = side + math.abs(number(wd.lastSideSlip, 0)) n = n + 1 end
    end
  end
  if speed < 2 then return 0, 0 end
  return clamp(kick, -1, 1), n > 0 and side / n or 0
end

local function frame(dt)
  if not mine() then letGo() return end
  -- What the menu shows
  -- Rounding off starts below the limit; a force that asks for exactly the limit ends up halfway between the two.
  local out, most = math.abs(number(hydros.forceAtWheelNorm, 0)), number(hydros.curForceLimitNorm, 1)
  local c = math.min(number(hydros.wheelFFBForceCompressionCoef, 0.9), 0.99)
  seen.frames = seen.frames + 1
  if most > 0.05 and out >= most * (1 + c) / 2 then seen.full = seen.full + 1 end
  if not set.enabled then letGo() return end

  local e = electrics.values
  local speed = math.abs(number(e.airspeed, number(e.wheelspeed, 0)))
  local kick, side = fronts(dt, speed)
  local sliding = ramp(side, 1, 6)
  local tyres = set.tyres * trim * (1 - 0.7 * set.light * sliding)
  over('wheelPowerSteeringCoef', math.abs(tyres - 1) > 1e-4 and function(own) return own * tyres end or nil)
  over('wheelFFBForceCoefLowSpeed', set.parkingOwn and function() return number(hydros.wheelFFBForceCoef, 100) * set.parking end or nil)
  over('ffbSpeedFast', set.fullSpeed ~= 5 and function() return set.fullSpeed / 3.6 end or nil)
  over('wheelFFBForceLimit', set.limit < 1 and function(own) return own * set.limit end or nil)
  over('wheelFFBForceCompressionCoef', math.abs(set.compress - 0.9) > 1e-4 and function() return set.compress end or nil)

  local rpm = number(e.rpm, 0)
  now.engine = rpm > 200 and set.engine * clamp(900 / rpm + 0.4 * number(e.throttle, 0), 0, 1) or 0
  now.hz = clamp(rpm / 60, 8, 45)
  now.road = set.road * kick
  now.slide = speed > 2 and set.slide * sliding or 0
  now.abs = e.absActive and e.absActive ~= 0 and speed > 1 and set.abs or 0
  if set.engine + set.road + set.slide + set.abs <= 0 then quiet() return end
  local own = hydros.getFFBConfig and hydros.getFFBConfig()
  lag = clamp(number(own and own.smoothing, 150), 0, 1000) * 0.7 / 2 / 2000   -- the game smooths over 0.7 of the number, at 2,000 steps a second
  if not hooked and enablePhysicsStepHook then hooked = true enablePhysicsStepHook() end
  pushing = true
end

-- What is left of a vibration after the game's smoothing, turned around, so that it feels the same with any smoothing.
local function lift(hz) return math.min(math.sqrt(1 + (TURN * hz * lag) ^ 2), 12) end

-- Many times for every picture, so that a vibration is one. The game multiplies this force by its strength, which is taken out here:
-- 25% is 25% of what the wheel can do, with any strength and at any speed.
local function push(dt)
  phase.engine = (phase.engine + now.hz * dt) % 1
  phase.slide = (phase.slide + 28 * dt) % 1
  phase.abs = (phase.abs + 16 * dt) % 1
  eased = eased + (now.road - eased) * math.min(dt / 0.01, 1)
  local engine, slide, abs = now.engine * 0.4, now.slide * 0.6, now.abs * 0.8
  local sum = (engine + slide + abs + math.abs(eased)) * MOST
  local share = engine * lift(now.hz) * math.sin(TURN * phase.engine) + eased * lift(8) + slide * lift(28) * math.sin(TURN * phase.slide) + abs * lift(16) * math.sin(TURN * phase.abs)
  local coef = number(hydros.wheelFFBForceCoefCurrent, 0)
  hydros.setExternalForce(coef > 1 and share * MOST * math.min(1, BOTH / math.max(sum, 1e-6)) * set.limit * FULL / coef or 0)
end

-- The settings, once somebody sits in the car. Traffic never needs them.
local known = false
local function read() known = true guard(function() local t = jsonReadFile(SETTINGS) take(type(t) == 'table' and t.wheel or {}) end) end

function M.onPhysicsStep(dt) if pushing and not failed then guard(push, dt) end end
function M.updateGFX(dt) if not failed and dt > 0 and playerInfo then if playerInfo.anyPlayerSeated then if not known then read() end guard(frame, dt) elseif next(kept) or pushing then guard(letGo) end end end

function M.set(t)
  if not known and not (playerInfo and playerInfo.anyPlayerSeated) then return end   -- it reads them itself once somebody gets in
  if not known then read() end
  guard(take, t)
end

-- The game's own settings while a slider moves. They are saved, and sent by the game itself, once it is let go.
local function try(t)
  if t.forceCoef then
    hydros.wheelFFBForceCoef = t.forceCoef
    -- Some cars decide themselves whether they are weaker while parked.
    local weaker = t.lowspeedCoef
    if input and type(input.lowspeedCoefFFB) == 'boolean' then weaker = input.lowspeedCoefFFB end
    hydros.wheelFFBForceCoefLowSpeed = weaker and t.forceCoef / 10 or t.forceCoef
  end
  if t.gforceCoef then hydros.GforceCoef = t.gforceCoef end
  -- This one lets go of the wheel for a moment, so only when it has to.
  if (t.smoothing or t.softlockForce) and hydros.setFFBConfig then hydros.setFFBConfig({ smoothing = t.smoothing, softlockForce = t.softlockForce }) end
end
function M.try(t) if mine() then guard(try, t) end end

function M.tell()
  local on = not failed and mine()
  obj:queueGameEngineLua(string.format("local w = rawget(_G, 'pfs_wheel') if w then w.told(%d, { on = %s, failed = %s, force = %.4f, full = %.4f, speed = %.2f }) end", objectId, tostring(on == true), tostring(failed),
    on and number(hydros.forceAtDriverNorm, 0) or 0, seen.frames > 0 and seen.full / seen.frames or 0, electrics and number(electrics.values.airspeed, 0) or 0))
  seen.frames, seen.full = 0, 0
end

function M.onReset() loads = {} quiet() end

function M.onExtensionLoaded()
  rawset(_G, 'pfsWheel', M)
end

return M
