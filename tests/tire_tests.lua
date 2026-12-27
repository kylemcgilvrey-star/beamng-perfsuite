-- Tests for the tires: the numbers a make-up turns into, and the script in the car. Usage: luajit tests/tire_tests.lua
local root = (arg[0]:match('^(.*)[/\\]tests[/\\]') or '.')
local failed, passed = 0, 0
local function check(ok, what) if ok then passed = passed + 1 else failed = failed + 1; print('FAIL: ' .. what) end end
local function near(a, b, e) return type(a) == 'number' and math.abs(a - b) <= (e or 1e-3) end
local T = assert(loadfile(root .. '/mod/lua/ge/extensions/pfs/tiremodel.lua'))()

-- ---------------------------------------------------------------- the model
-- Made-up tires in the range of real ones: a road car's, a kart's, a truck's, and one without the newer grip numbers
local function tire(o)
  local t = { name = 'FL', hasTire = true, radius = 0.32, hubRadius = 0.21, tireWidth = 0.205, numRays = 16, nodeWeight = 0.15, pressurePSI = 30, frictionCoef = 1, slidingFrictionCoef = 1, treadCoef = 0.7, softnessCoef = 0.6,
    noLoadCoef = 1.35, fullLoadCoef = 0.5, loadSensitivitySlope = 0.00017, stribeckExponent = 1.5, stribeckVelMult = 1, wheelSideBeamSpring = 12000, wheelSideBeamDamp = 20, wheelSideBeamSpringExpansion = 261000, wheelSideBeamDampExpansion = 45,
    wheelSideReinfBeamSpring = 11000, wheelSideReinfBeamDamp = 20, wheelSideReinfBeamSpringExpansion = 200000, wheelSideReinfBeamDampExpansion = 40, wheelReinfBeamSpring = 21000, wheelReinfBeamDamp = 90, wheelTreadBeamSpring = 100000,
    wheelTreadBeamDamp = 60, wheelTreadReinfBeamSpring = 90000, wheelTreadReinfBeamDamp = 70, wheelPeripheryBeamSpring = 50000, wheelPeripheryBeamDamp = 40, wheelPeripheryReinfBeamSpring = 60000, wheelPeripheryReinfBeamDamp = 40 }
  for k, v in pairs(o or {}) do if v == '' then t[k] = nil else t[k] = v end end
  return t
end
local CARS = { road = tire(), kart = tire({ radius = 0.13, hubRadius = 0.065, tireWidth = 0.12, nodeWeight = 0.1, pressurePSI = 14, treadCoef = 0, softnessCoef = 1, wheelTreadBeamSpring = 50000 }),
  truck = tire({ radius = 0.52, hubRadius = 0.29, tireWidth = 0.28, nodeWeight = 0.9, pressurePSI = 95, treadCoef = 0.9, wheelSideBeamSpring = 60000 }),
  plain = tire({ noLoadCoef = '', fullLoadCoef = '', loadSensitivitySlope = '', softnessCoef = '', stribeckExponent = '', stribeckVelMult = '', treadCoef = '', slidingFrictionCoef = '' }) }

check(near(T.modulus(60), 3.66, 0.1), 'Shore 60 is about 3.6 MPa: ' .. T.modulus(60))
check(T.stock({ hasTire = false }) == nil and T.stock({}) == nil and T.stock(nil) == nil and T.stock(tire({ radius = 0 / 0 })) == nil and T.stock(tire({ hubRadius = 0.4 })) == nil, 'what isn\'t a tire is left alone')
local function finite(t) for _, v in pairs(t) do if type(v) == 'table' then if not finite(v) then return false end elseif type(v) == 'number' and (v ~= v or math.abs(v) == math.huge) then return false end end return true end
for name, row in pairs(CARS) do
  local s = T.stock(row)
  local r = T.solve(s, {})
  check(next(r.fields) == nil and not r.held and near(r.show.dry, 1) and near(r.show.corner, 1) and r.live.wet == 1, name .. ': nothing picked changes nothing: ' .. tostring(next(r.fields)))
  local fits = true
  for i in ipairs(T.PRESETS) do
    local p = T.solve(s, T.preset(s, i))
    fits = fits and finite(p) and (p.fields.nodeWeight or s.nodeWeight) >= s.nodeWeight and (i == 2 or next(p.fields) ~= nil)
  end
  check(fits, name .. ': every ready-made tire')
  -- Each setting at both ends, together with every rubber and pattern
  for key, range in pairs(T.RANGE) do for _, v in ipairs(range) do
    local p = T.solve(s, { [key] = v })
    if not (finite(p) and p.show.dry > 0.3 and p.show.dry < 2.5) then check(false, name .. ': ' .. key .. ' ' .. v) end
  end end
  for _, c in ipairs(T.COMPOUNDS) do for _, p in ipairs(T.PATTERNS) do
    local x = T.solve(s, { compound = c[1], pattern = p[1] })
    if not (finite(x) and (x.fields.treadCoef or 0) <= 1 and (x.fields.softnessCoef or 1) <= 1) then check(false, name .. ': ' .. c[1] .. ' ' .. p[1]) end
  end end
end

local road = T.stock(CARS.road)
local function show(own) return T.solve(road, own).show end
local function fields(own) return T.solve(road, own).fields end
check(show({ hardness = 50 }).dry > 1.05 and show({ hardness = 80 }).dry < 0.95, 'softer rubber grips better')
check(show({ hardness = 50 }).wear > 1.2 and show({ hardness = 50 }).corner < 1, 'wears faster and squirms')
check(show({ side = 4 }).corner < 0.9 and show({ side = 10 }).corner > 1.05, 'a thick sidewall is stiffer')
check(show({ sideHardness = 45 }).corner < show({ sideHardness = 75 }).corner and show({ plies = 1 }).corner < 1, 'and so are hard rubber and more layers')
check(show({ side = 10 }).weight > 0.5, 'and heavier')
check(show({ depth = 2 }).dry > 1.05 and show({ depth = 2 }).wet < 1 and show({ depth = 2 }).hydro < show({}).hydro, 'worn tread: better dry, worse wet')
check(show({ pattern = 'slick' }).dry > 1 and show({ pattern = 'slick' }).wet < 0.9 and show({ pattern = 'slick' }).snow < 0.8, 'a slick')
check(show({ compound = 'winter', pattern = 'winter' }).snow > 1.2 and show({ compound = 'winter', pattern = 'studs' }).ice > 1.8, 'winter tires')
check(show({ psi = 15 }).ride < 0.65 and show({ psi = 15 }).roll > 1.2 and near(fields({ psi = 15 }).pressurePSI, 15), 'low pressure')
check(show({ compound = 'slick' }).dry > show({ compound = 'semi' }).dry and show({ compound = 'semi' }).dry > show({ compound = 'sport' }).dry and show({ compound = 'sport' }).dry > show({ compound = 'eco' }).dry, 'the order of the rubbers')
check(near(fields({ grip = 1.2 }).noLoadCoef, 1.35 * 1.2) and near(fields({ grip = 1.2 }).fullLoadCoef, 0.6), 'grip goes to the game\'s own numbers')
check(near(fields({ width = 1.1 }).tireWidth, 0.2255) and near(fields({ radius = 1.05 }).radius, 0.336), 'size')
check(T.solve(road, { sideHardness = 85, plies = 8, belt = 2 }).held, 'what the game can\'t hold is limited, and said')
check(T.spec(road, { compound = 'nonsense', hardness = 'x', side = 0 / 0, psi = 1e9 }).compound == 'touring' and T.spec(road, { psi = 1e9 }).psi == 120, 'nonsense is left out')
check(T.spec(road, { compound = 'slick' }).hardness == 48 and T.spec(road, { compound = 'slick', hardness = 60 }).hardness == 60, 'a rubber brings its hardness')

-- ---------------------------------------------------------------- the car
local errors, told, friction, springs, pressure, saved, kelvin = {}, {}, {}, {}, {}, {}, 293.15
function log(l, _, m) if l == 'E' then errors[#errors + 1] = m end end
function jsonReadFile() return { tires = saved } end
objectId = 7
obj = { queueGameEngineLua = function(_, s) assert(loadstring(s), s) told[#told + 1] = s end, getEnvTemperature = function() return kelvin end,
  setNodeFrictionSlidingCoefs = function(_, n, f, s) assert(f == f and s == s) friction[n] = { f, s } end,
  setBeamSpringDamp = function(_, b, ...) springs[b] = { ... } end,
  getGroupPressure = function(_, g) return pressure[g] end, setGroupPressure = function(_, g, p) pressure[g] = p end }
local ASPHALT, W, w = 10, nil, nil
local function live(own) return T.solve(road, own).live end
local function car(own, options, on)
  saved, errors, told, friction, springs = options or {}, {}, {}, {}, {}
  local made = live(own)
  pressure = { [3] = made.psi * 6894.757 + 101325 }
  v = { data = { nodes = { [1] = { frictionCoef = 1, slidingFrictionCoef = 0.9 }, [2] = { frictionCoef = 1 } }, pfsTires = { on = on ~= false, wheels = { FL = { live = made } } },
    beams = { [1] = { beamSpring = 1000, beamDamp = 10, springExpansion = 5000, dampExpansion = 20 }, [2] = { beamSpring = 2000, beamDamp = 10 }, [3] = { beamSpring = 3000, beamDamp = 10 }, [4] = { beamSpring = '1', beamDamp = 1 } },
    wheels = { [0] = { sideBeams = { 1 }, treadBeams = { 2, 99 }, peripheryBeams = { 3, 4 } } } } }
  w = { name = 'FL', cid = 0, treadNodes = { 1, 2 }, pressureGroupId = 3, downForceRaw = 4000, lastSlip = 0, lastSideSlip = 0, angularVelocity = 60, radius = 0.32, contactMaterialID1 = ASPHALT, contactMaterialID2 = -1 }
  wheels = { wheels = { [0] = w, [1] = { name = 'spare', cid = 1 } } }
  electrics = { values = { airspeed = 19 } }
  W = assert(loadfile(root .. '/mod/lua/vehicle/extensions/auto/pfsTires.lua'))()
  W.onExtensionLoaded()
end
local function run(seconds) for _ = 1, seconds * 20 do W.updateGFX(0.05) end end
local function state()
  local got
  pfs_tires = { told = function(_, t) got = t end }
  W.tell() assert(loadstring(told[#told]))()
  return got.wheels.FL, got
end

car({}, nil, false) run(5) check(next(friction) == nil and next(springs) == nil, 'a car nobody changed is left alone')
car({}) run(1) check(near(friction[1][1], 0.98, 0.02) and near(friction[1][2], friction[1][1] * 0.9), 'cold tires grip a little less: ' .. friction[1][1])
car({ compound = 'slick' }) run(1) local cold = state().warmth w.lastSideSlip = 2 run(40)
local s = state() check(cold < 0.8 and s.warmth > cold + 0.1 and s.skin > s.core and s.skin < 200, 'a slick needs to be warmed up: ' .. cold .. ' ' .. s.warmth .. ' ' .. s.skin)
check(s.left < 1 and s.left > 0.9, 'it wears: ' .. s.left)
w.lastSideSlip = 0 run(1200) s = state() check(s.core > 25 and s.core < 90 and s.psi > 30.5 and s.psi < 38, 'rolling warms the air inside: ' .. s.core .. ' ' .. s.psi)
w.lastSlip = 30 run(60) check(state().warmth < 0.8 and state().skin > 130, 'burnouts overheat it: ' .. state().skin) w.lastSlip = 0
car({}, { wear = 50 }) w.lastSideSlip = 5 run(600) check(state().left == 0 and friction[1][1] < 0.85, 'worn through to the cords')
W.fresh() check(state().left == 1, 'fresh ones')
car({}, { heat = false, wear = 0 }) w.lastSideSlip = 5 run(20) check(near(friction[1][1], 1) and state().left == 1 and near(state().psi, 30, 0.01), 'heat and wear off')
w.contactMaterialID1 = 11 run(0.2) local slow = friction[1][1] electrics.values.airspeed = 45 run(0.2) check(near(slow, 1, 0.01) and friction[1][1] < 0.4 and state().hydro > 0.8, 'aquaplaning at speed: ' .. slow .. ' ' .. friction[1][1])
W.options({ water = false }) run(0.2) check(near(friction[1][1], 1, 0.01), 'can be switched off')
car({ compound = 'winter', pattern = 'studs' }, { heat = false }) run(0.2) w.contactMaterialID1 = 21 run(0.2) check(friction[1][1] > 1.8, 'studs on ice: ' .. friction[1][1])
car({}, { warm = true }) check(near(state().skin, 45), 'tire warmers')
-- from the menu
car({}, { heat = false, wear = 0 }) W.set(true, { FL = live({ psi = 20, grip = 1.2, belt = 0.8 }) }) run(0.1)
check(near(friction[1][1], 1.2) and near(pressure[3], 20 * 6894.757 + 101325, 50) and near(springs[2][1], 1600) and springs[2][3] == -1 and near(springs[1][3], 5000) and springs[4] == nil, 'a change arrives at once')
W.set(false, { FL = live({}) }) check(near(friction[1][1], 1) and near(springs[2][1], 2000) and near(pressure[3], 30 * 6894.757 + 101325, 50), 'and goes again')
friction = {} run(1) check(next(friction) == nil, 'then it is left alone')
car({}, { heat = false }) W.set(true, { FL = live({ belt = 0.8 }) }) run(0.1) springs, friction = {}, {} pressure[3] = 30 * 6894.757 + 101325 W.onReset() run(0.1)
check(near(springs[2][1], 1600) and friction[1] ~= nil, 'and is still there after a reset')
w.isTireDeflated, pressure[3] = true, 101325 friction = {} W.set(true, { FL = live({ psi = 40 }) }) run(1) check(pressure[3] == 101325 and next(friction) == nil and state().whole == false, 'a flat tire stays flat')
check(#errors == 0, 'no errors: ' .. tostring(errors[1]))
car({ grip = 1.2 }, { heat = false }) run(0.1) electrics = nil w.contactMaterialID1 = 11 run(1)
local _, all = state() check(#errors == 1 and all.failed == true and near(friction[1][1], 1), 'an error gives plain tires back')
v.data.pfsTires = nil W = assert(loadfile(root .. '/mod/lua/vehicle/extensions/auto/pfsTires.lua'))() W.onExtensionLoaded() run(1) check(#errors == 1, 'a car without tires')
print(passed .. ' passed, ' .. failed .. ' failed')
os.exit(failed == 0 and 0 or 1)
