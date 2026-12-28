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
v = { data = { mainEngine = { engineLab = 'Test', soundConfigExhaust = 'x', engineLabStarter = 'a.wav', engineLabStarterRPM = 116.3 }, second = {}, x = { mainGain = -2 } } }
powertrain = { getDevicesByType = function() starts = starts + 1 return { lab, other } end }
extensions = { pfsCold = { recording = function() return 'hub' end } }
function log(l, _, m) assert(l ~= 'E', m) end
local M = assert(loadstring(text))()
M.updateGFX(0.01) M.updateGFX(0.01) assert(starts == 1, 'works once')
assert(seen.mainEngineexhaust.muffled == 0 and seen.mainEngineexhaust.main_gain == -2, 'plays as recorded')
assert(seen.secondexhaust == nil and extensions.pfsCold.recording(nil, { kind = 'diesel' }) == 'hub', 'others stay as they are')
lab:setEngineSoundParameterList(7, { base_gain = -9, base_muffled = 0.8, gainOffset = -1, mufflingOffset = 0.3 }, 'exhaust')
assert(seen.mainEngineexhaust.main_gain == -3 and seen.mainEngineexhaust.muffled == 0.3, 'also after the game sets it again, with what it adds for a while')
lab:setEngineSoundParameterList(6, { base_gain = -9, base_muffled = 0.8, gainOffset = 0, mufflingOffset = 0 }, 'engine') assert(seen.mainEngineengine.muffled == 0.8, 'the engine bay is left alone')
local own = extensions.pfsCold.recording(nil, { kind = 'injection' }) assert(own.files[1].file == 'a.wav' and own.files[1].rpm == 116.3, 'its own starter')
M.onReset() M.updateGFX(0.01) assert(starts == 2)

-- The mix: more places and loads than the game knows.
local loud, sent, next_ = {}, {}, 20
objectId = 3
function serialize(x) if type(x) ~= 'table' then return tostring(x) end local t = {} for k, y in pairs(x) do t[#t + 1] = tostring(k) .. '=' .. serialize(y) end table.sort(t) return '{' .. table.concat(t, ',') .. '}' end
obj = { queueGameEngineLua = function(_, t) sent[#sent + 1] = t end, setEngineSound = function(_, id, rpm, load, _, gain) loud[id] = { rpm = rpm, load = load, gain = gain } end }
powertrain.getEngineSoundID = function() next_ = next_ + 1 return next_ end
sounds = { hzToFMODHz = function(x) return x end }
local function node(cid, x, y, z) return { cid = cid, pos = { x = x, y = y, z = z } } end
local car = engine('mainEngine', 1)
car.engineSoundID, car.engineNodeID, car.outputAV1, car.instantEngineLoad, car.idleTorque, car.torqueCurve = 6, 1, 0, 0, 0, setmetatable({}, { __index = function() return 400 end })
car.soundConfiguration.engine, car.soundConfiguration.exhaust.blendFile = { params = { base_gain = 0, gainOffset = 0, base_muffled = 0.2, mufflingOffset = 0 } }, 'own'
car.thermals = { exhaustEndNodes = { { start = 4, finish = 5 } } }
local nodesSet = 0
car.setExhaustSoundNodes = function() nodesSet = nodesSet + 1 end
car.setEngineSoundParameter = function() end
local plain = 0
local function original() plain = plain + 1 end
car.updateSounds = original
v.data = { mainEngine = { engineLab = 'Test', soundConfigExhaust = 'x', engineLabSounds = 'art/key', engineLabLow = 0.4, engineLabHigh = 0.62 }, x = { mainGain = 0 },
  nodes = { [1] = node(1, 0, -1.4, 0.5), [2] = node(2, 0, -1.7, 0.85), [3] = node(3, 0, 0.3, 0.25), [4] = node(4, 0, 1.9, 0.3), [5] = node(5, 0, 2.1, 0.3), [6] = node(6, 0, 0.4, 1.2) } }
powertrain.getDevicesByType = function() return { car } end
M = assert(loadstring(text))() M.updateGFX(0.01)
local function find(t) for _, x in ipairs(sent) do if x:find(t, 1, true) then return x end end end
assert(find('initExhaustSound(3,21,"art/key_exhaust_low.sfxBlend2D.json",{1={1=4,2=5}}'), 'two at the tips')
assert(find('initEngineSound(3,23,"art/key_intake_low.sfxBlend2D.json",{1=2}'), 'the intake on top, to the front') assert(find('initEngineSound(3,25,"art/key_pipe.sfxBlend2D.json",{1=3}'), 'the pipes under the floor')
assert(sent[#sent - 3]:find('3,7,{main_gain=-60}', 1, true), 'the plain exhaust is silent')
local function run(load, seconds) car.outputAV1, car.instantEngineLoad = 400, load for _ = 1, seconds * 60 do car:updateSounds(1 / 60) M.updateGFX(1 / 60) end end
run(0, 1) assert(loud[21].gain > 0.8 and loud[21].load < 0.01 and loud[22].gain < 0.01 and math.abs(loud[21].rpm - 3820) < 5)
run(1, 0.12) local stab = loud[22].gain run(1, 3) assert(loud[22].load > 0.99 and loud[21].gain < 0.01 and stab > loud[22].gain * 1.05, 'a stab at the pedal is louder than holding it')
run(0.51, 3) assert(math.abs(loud[21].gain ^ 2 + loud[22].gain ^ 2 - 0.88 ^ 2) < 0.001 and loud[21].load == 1 and loud[22].load == 0, 'half load: both, and as loud as one')
assert(plain > 100, 'the game goes on with its own sounds')
car.updateSounds = original run(1, 2) assert(loud[22].load > 0.99, 'comes back when the hub hands back an older function')
car:setExhaustSoundNodes(7, { { 4, 4 } }) assert(nodesSet == 1 and find('setExhaustSoundNodes(3,22,'), 'a broken exhaust moves them too')
car.soundConfiguration.exhaust.blendFile = 'hub' run(1, 1) assert(loud[21].gain == 0 and loud[22].gain == 0 and loud[25].gain == 0, 'silent while the hub plays another sound')
car.soundConfiguration.exhaust.blendFile = 'own' run(1, 1) assert(loud[22].gain > 0.5, 'and back')
car.torqueCurve = 5 local logged log = function(l) logged = logged or l == 'E' end run(1, 0.1) assert(logged and loud[22].gain == 0 and sent[#sent]:find('3,7,', 1, true) and not sent[#sent]:find('-60'), 'the plain sounds take over when something breaks')
print('Engine Lab script: fine')
