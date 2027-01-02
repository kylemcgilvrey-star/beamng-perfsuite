-- The script that comes with engines from Engine Lab, with a stand-in for the game's engine. Usage: luajit tests/enginelab_tests.lua enginelab/src/game/script.js
local text = assert(io.open(arg[1])):read('*a'):match('String%.raw`(.*)`')
local seen, starts = {}, 0
local function engine(name, muffled)
  local e = { name = name, engineSoundIDExhaust = 7, soundConfiguration = { exhaust = { params = { base_gain = -5, base_muffled = muffled, gainOffset = 0, mufflingOffset = 0 } } } }
  -- As in combustionEngine.lua: the loudest it can be is 0 dB.
  e.setEngineSoundParameterList = function(d, id, p, which) p.main_gain, p.muffled = math.min(0, p.base_gain + p.gainOffset), p.base_muffled + p.mufflingOffset seen[d.name .. which] = p end
  return e
end
local lab, other = engine('mainEngine', 1), engine('second', 1)
v = { data = { mainEngine = { engineLabKey = 'Test', soundConfigExhaust = 'x' }, second = { engineLab = 'From an older mod', soundConfigExhaust = 'x' }, x = { mainGain = -2 } } }
powertrain = { getDevicesByType = function() starts = starts + 1 return { lab, other } end }
function log(l, _, m) assert(l ~= 'E', m) end
local M = assert(loadstring(text))()
M.updateGFX(0.01) M.updateGFX(0.01) assert(starts == 1, 'works once')
assert(seen.mainEngineexhaust.muffled == 0 and seen.mainEngineexhaust.main_gain == -2, 'plays as recorded')
assert(seen.secondexhaust == nil, 'others stay as they are, and engines of another version are left to the script that came with them')
lab:setEngineSoundParameterList(7, { base_gain = -9, base_muffled = 0.8, gainOffset = -1, mufflingOffset = 0.3 }, 'exhaust')
assert(seen.mainEngineexhaust.main_gain == -3 and seen.mainEngineexhaust.muffled == 0.3, 'also after the game sets it again, with what it adds for a while')
lab:setEngineSoundParameterList(6, { base_gain = -9, base_muffled = 0.8, gainOffset = 0, mufflingOffset = 0 }, 'engine') assert(seen.mainEngineengine.muffled == 0.8, 'the engine bay is left alone')
M.onReset() M.updateGFX(0.01) assert(starts == 2)

lab.soundConfiguration.exhaust.blendFile = 'hub'
lab:setEngineSoundParameterList(7, { base_gain = -9, base_muffled = 0.8, gainOffset = 0, mufflingOffset = 0 }, 'exhaust') assert(seen.mainEngineexhaust.muffled == 0.8, 'a sound that the hub plays is left alone')

-- Where sounds come from: the camera's place decides between the engine and the tips. y points to the back of the car, as in the game's cars.
lab.soundConfiguration.exhaust.blendFile, lab.engineNodeID, lab.engineSoundID = nil, 1, 6
local at, asked, ends_, spot = { [1] = { x = 0, y = -1.5, z = 0.6 }, [2] = { x = 0, y = 2.2, z = 0.3 }, [3] = { x = 0, y = 1, z = 1.2 } }, {}, nil, nil
objectId = 42
obj = { getNodePosition = function(_, cid) return at[cid] end, queueGameEngineLua = function(_, t) asked[#asked + 1] = t end }
v.data.nodes = {} for cid, p in pairs(at) do v.data.nodes[cid] = { cid = cid, pos = p } end
getObjectByID = function(id) assert(id == 42) return { getPosition = function() return { x = 100, y = 200, z = 5 } end, queueLuaCommand = function(_, t) assert(loadstring(t))() end } end
core_camera = { getPositionXYZ = function() return 100 + spot[1], 200 + spot[2], 5 + spot[3] end }
local M2 = assert(loadstring(text))()
local car = engine('car', 1)
car.engineNodeID, car.engineSoundID, car.thermals = 1, 6, { exhaustEndNodes = {} }
car.soundConfiguration.exhaust.blendFile, car.soundConfiguration.engine = 'e', { blendFile = 'b', params = { base_gain = 0, base_muffled = 0, gainOffset = 0, mufflingOffset = 0, eq_a_gain = 8.5, eq_b_gain = 8.5 } }
car.setExhaustSoundNodes = function(_, id, list) assert(id == 7) ends_ = list end
v.data.car = { engineLabKey = 'Test', soundConfigExhaust = 'x' } lab = car other = engine('none', 1)
local function look(x, y, z) spot = { x, y, z } for _ = 1, 60 do M2.updateGFX(0.03) for _, t in ipairs(asked) do assert(loadstring(t))() end asked = {} end return seen.carexhaust, seen.carengine end
local tail = look(0, 7, 1.8)
assert(ends_[1][2] == 2, 'a car that names no exhaust end still has it at the back, low down')
assert(tail.main_gain == -2 and tail.muffled == 0, 'behind the car the exhaust plays in full')
local x, e = look(0, -0.9, 1.3)
assert(x.main_gain < -7 and x.muffled > 0.1 and e.eq_a_gain > 12, 'over the hood the engine and its intake lead: ' .. x.main_gain .. ' ' .. e.eq_a_gain)
x, e = look(0, -9, 1.5) assert(x.main_gain < -7 and e.eq_b_gain > 12, 'and in front of the car too')
x, e = look(4, 0.3, 1.5) assert(x.main_gain < -2.5 and x.main_gain > -6, 'beside it one hears both ' .. x.main_gain)
x, e = look(0, 7, 1.8) assert(x.main_gain == -2 and x.muffled == 0 and e.eq_a_gain == 8.5, 'and it all goes back')
car:setExhaustSoundNodes(7, { { 1, 3 } }) assert(ends_[1][2] == 3, 'a real end is used as it is')

-- The engine brake: by itself in a car, by its lever in a truck.
local M3, volume, set = assert(loadstring(text))(), nil, {}
local truck = engine('truck', 1)
truck.engineNodeID, truck.outputAV1, truck.throttle, truck.requestedThrottle = 1, 190, 0, 0
truck.soundConfiguration.exhaust.blendFile = 'e'
truck.setCompressionBrakeCoef = function(d, c) set[#set + 1] = c d.compressionBrakeCoefActual = c end
v.data.truck = { engineLabKey = 'Test', soundConfigExhaust = 'x', engineLabBrake = 'file=art/b.json;from=950' } lab, other = truck, engine('none', 1)
powertrain.getEngineSoundID = function() return 31 end
serialize = function() return '{}' end
electrics = { values = { clutchRatio = 1 } }
obj.setEngineSound = function(_, id, rpm, load, _, loud) assert(id == 31 and load == 1) volume = loud end
local function drive(av, throttle, clutch) truck.outputAV1, truck.requestedThrottle, electrics.values.clutchRatio = av, throttle, clutch for _ = 1, 40 do M3.updateGFX(0.02) end return volume end
assert(drive(190, 0, 1) > 0.9 and set[#set] == 1, 'it brakes when one lifts off')
assert(drive(190, 0.5, 1) == 0 and set[#set] == 0, 'not on the gas')
assert(drive(190, 0, 0) == 0, 'not with the clutch open') assert(drive(190, 0, 1) > 0.9) assert(drive(60, 0, 1) == 0, 'and not near idle')
electrics.values.truck_compressionBrake_setting = 0 local calls = #set assert(drive(190, 0, 1) == 0 and #set == calls, 'a truck with a lever leaves it to the driver')
truck.compressionBrakeCoefActual = 0.66 assert(drive(190, 0, 1) > 0.6, 'and is heard when the lever is on')
print('Engine Lab script: fine')
