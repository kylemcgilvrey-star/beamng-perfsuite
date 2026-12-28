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
print('Engine Lab script: fine')
