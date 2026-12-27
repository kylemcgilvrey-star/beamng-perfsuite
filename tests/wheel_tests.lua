-- Tests for the force feedback in the car, with a stand-in for the game's hydros. Usage: luajit tests/wheel_tests.lua
local root = (arg[0]:match('^(.*)[/\\]tests[/\\]') or '.')
local failed, passed = 0, 0
local function check(ok, what) if ok then passed = passed + 1 else failed = failed + 1; print('FAIL: ' .. what) end end
local function near(a, b) return type(a) == 'number' and math.abs(a - b) < 1e-3 end

local errors, ext, told, hooks, saved, tried = {}, 0, {}, 0, {}, nil
function log(l, _, m) if l == 'E' then errors[#errors + 1] = m end end
function jsonReadFile() return { wheel = saved } end
function enablePhysicsStepHook() hooks = hooks + 1 end
obj = { queueGameEngineLua = function(_, s) assert(loadstring(s), s) told[#told + 1] = s end }
objectId, playerInfo = 7, { anyPlayerSeated = true }

local W
smoothing = 0
local function car(o)
  saved, errors, ext, told, hooks = o or {}, {}, 0, {}, 0
  v = { data = { vehicleDirectory = 'vehicles/etk800/' } }
  hydros = { enableFFB = true, enableVibration = false, wheelPowerSteeringCoef = 0.8, wheelFFBForceCoef = 200, wheelFFBForceCoefLowSpeed = 20, wheelFFBForceCoefCurrent = 200, ffbSpeedFast = 5 / 3.6, wheelFFBForceLimit = 10,
    wheelFFBForceCompressionCoef = 0.9, forceAtDriverNorm = 0.5, forceAtWheelNorm = 0.5, GforceCoef = 0, curForceLimitNorm = 1, getFFBConfig = function() return { smoothing = smoothing } end, getFFBID = function() return 0 end, setExternalForce = function(f) ext = f end, setFFBConfig = function(t) tried = t end }
  electrics = { values = { airspeed = 20, rpm = 900, throttle = 0 } }
  wheels = { wheelCount = 4, wheels = {} }
  for i, n in ipairs({ 'FR', 'FL', 'RR', 'RL' }) do wheels.wheels[i - 1] = { name = n, downForceRaw = 4000, lastSideSlip = 0 } end
  W = assert(loadfile(root .. '/mod/lua/vehicle/extensions/auto/pfsWheel.lua'))()
  W.onExtensionLoaded()
end
local function own() return near(hydros.wheelPowerSteeringCoef, 0.8) and hydros.wheelFFBForceCoefLowSpeed == 20 and near(hydros.ffbSpeedFast, 5 / 3.6) and hydros.wheelFFBForceLimit == 10 and hydros.wheelFFBForceCompressionCoef == 0.9 end
-- One picture, then 2,000 steps a second. Gives back the largest force that was added.
local function run(seconds) local most = 0 for _ = 1, seconds * 50 do W.updateGFX(0.02) for _ = 1, 40 do W.onPhysicsStep(0.0005) most = math.max(most, math.abs(ext)) end end return most end

car() run(1) check(own() and ext == 0 and hooks == 0, 'nothing changes by itself')
car({ tyres = 1.5, limit = 0.5, compress = 0.6, fullSpeed = 36, parkingOwn = true, parking = 0.4, cars = '|etk800=0.50|etk=3.00|' }) run(1)
check(near(hydros.wheelPowerSteeringCoef, 0.8 * 0.75) and hydros.wheelFFBForceLimit == 5 and hydros.wheelFFBForceCompressionCoef == 0.6 and near(hydros.ffbSpeedFast, 10) and near(hydros.wheelFFBForceCoefLowSpeed, 80), 'every factor, once and not again with each picture')
hydros.wheelPowerSteeringCoef = 0.4 run(0.1) check(near(hydros.wheelPowerSteeringCoef, 0.3), 'the car\'s own power steering goes on working')
hydros.wheelPowerSteeringCoef = 0.8 run(0.1)
W.set({ enabled = false }) run(0.1) check(own(), 'off gives everything back')
W.set({ enabled = true }) run(0.1) hydros.enableVibration = true run(0.1) check(own(), 'a gamepad is left alone') hydros.enableVibration = false
run(0.1) playerInfo.anyPlayerSeated = false run(0.1) check(own(), 'and a car nobody sits in') playerInfo.anyPlayerSeated = true

-- The game multiplies the added force by its strength: 200 / 10 of the whole.
car({ engine = 1 }) local most = run(1) check(hooks == 1 and near(most * 200 / 10, 0.25 * 0.4), 'the engine: ' .. most)
hydros.wheelFFBForceCoefCurrent = 20 most = run(1) check(near(most * 20 / 10, 0.25 * 0.4), 'the same with another strength') hydros.wheelFFBForceCoefCurrent = 0 run(0.1) check(ext == 0, 'none while the game gives none')
hydros.wheelFFBForceCoefCurrent = 200 electrics.values.rpm = 0 run(0.1) check(run(0.1) == 0, 'nor with the engine off')
for _, s in ipairs({ 0, 150, 400 }) do
  smoothing = s car({ slide = 1 }) for i = 0, 1 do wheels.wheels[i].lastSideSlip = 9 end
  -- What comes out of a smoothing like the game's
  local out, high = 0, 0
  for n = 1, 100 do W.updateGFX(0.02) for _ = 1, 40 do W.onPhysicsStep(0.0005) out = out + (ext * 200 / 10 - out) * 2 / math.max(s * 0.7, 2) if n > 50 then high = math.max(high, math.abs(out)) end end end
  check(math.abs(high - 0.15) < 0.02, 'a vibration feels the same with smoothing ' .. s .. ': ' .. high)
end
smoothing = 0 car({ engine = 1 })
W.set({ engine = 0 }) run(0.1) check(ext == 0, 'and none after it is switched off')
car({ road = 1 }) run(1) check(run(0.1) < 1e-6, 'a flat road is quiet')
wheels.wheels[1].downForceRaw = 9000 W.updateGFX(0.02) for _ = 1, 40 do W.onPhysicsStep(0.0005) end local left = ext
car({ road = 1 }) run(1) wheels.wheels[0].downForceRaw = 9000 W.updateGFX(0.02) for _ = 1, 40 do W.onPhysicsStep(0.0005) end check(left ~= 0 and near(left, -ext), 'left and right bumps pull different ways')
run(2) check(run(0.1) < 1e-3, 'and fade')
car({ light = 1, slide = 1 }) for i = 0, 1 do wheels.wheels[i].lastSideSlip = 9 end most = run(1)
check(near(hydros.wheelPowerSteeringCoef, 0.8 * 0.3) and most > 0, 'light and shaking when the front slides')
car({ abs = 1 }) check(run(0.5) == 0, 'no ABS, no pulse') electrics.values.absActive = true check(run(0.5) > 0, 'ABS')
car({ engine = 1, road = 1, slide = 1, abs = 1 }) electrics.values.absActive = true for i = 0, 1 do wheels.wheels[i].lastSideSlip = 9 end
W.updateGFX(0.02) wheels.wheels[0].downForceRaw = 90000 most = run(1) check(most * 200 / 10 <= 0.4 + 1e-6, 'never more than 40% together')
W.onReset() check(ext == 0, 'quiet after a reset')

car({ tyres = 99, limit = 0, engine = 0 / 0 }) run(0.1) check(near(hydros.wheelPowerSteeringCoef, 2.4) and hydros.wheelFFBForceLimit == 1, 'wrong values are kept within limits')
W.try({ forceCoef = 300, lowspeedCoef = true, gforceCoef = 0.1 }) check(tried == nil and hydros.wheelFFBForceCoef == 300 and hydros.wheelFFBForceCoefLowSpeed == 30 and hydros.GforceCoef == 0.1, 'the menu\'s preview')
W.try({ forceCoef = 300, lowspeedCoef = false, smoothing = 90 }) check(tried.smoothing == 90 and hydros.wheelFFBForceCoefLowSpeed == 300, 'without weaker while parked')
input = { lowspeedCoefFFB = true } W.try({ forceCoef = 300, lowspeedCoef = false }) check(hydros.wheelFFBForceCoefLowSpeed == 30, 'unless the car says so') input = nil
hydros.forceAtWheelNorm = 0.94 run(0.2) W.tell() check(told[1]:find('full = 0.0000', 1, true), 'just below the limit') told = {} hydros.forceAtWheelNorm = 0.96 hydros.wheelFFBForceLimit = 10 run(0.2) W.tell() check(told[1]:find('on = true', 1, true) and told[1]:find('full = 1.0000', 1, true), 'the menu is told: ' .. told[1])
W.tell() check(told[2]:find('full = 0.0000', 1, true), 'and counted anew')
check(#errors == 0, 'no errors: ' .. tostring(errors[1]))
wheels = nil run(0.1) check(#errors == 1 and near(hydros.wheelPowerSteeringCoef, 0.8) and ext == 0, 'after an error the game\'s own feedback is back')
W.tell() check(told[3]:find('failed = true', 1, true), 'and the menu says so')
hydros = nil car() hydros = nil W.updateGFX(0.02) check(true, 'a car without hydros')
print(passed .. ' passed, ' .. failed .. ' failed')
os.exit(failed == 0 and 0 or 1)
