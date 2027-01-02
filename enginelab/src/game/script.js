// What the game runs beside an engine from Engine Lab: lua/vehicle/extensions/auto/engineLab_<version>.lua in the mod.
// All mods share that folder, and of two files with one name the game takes either. So each version of the script has a name of its own, and looks after the
// engines that came with it, by the key in their part.
export default String.raw`-- Comes with every engine from Engine Lab. The recordings of such an engine already have its own exhaust and silencer in them. The game would muffle
-- them again with the silencer of the car, so here the exhaust plays as it was recorded. A turbo has recordings of its own, which follow its real speed.
-- The rest of the sound is the game's own work, as for every other car. No other engine is touched.
local M = {}
local KEY = 'engineLabKey'
local todo = true
local spools, places = {}, {}

local function clamp(x, a, b) return math.max(a, math.min(b, x)) end
-- Where the exhaust ends. Some cars name no end, and the game then lets the exhaust sound from the engine: there it comes from the back of the car instead.
local function rear(engine)
  local nodes, best, far = v.data.nodes, nil, nil
  local from = nodes and nodes[engine.engineNodeID] and nodes[engine.engineNodeID].pos
  if not from then return nil end
  for _, n in pairs(nodes) do
    local p = type(n) == 'table' and n.pos
    if p and n.cid and p.z <= from.z and p.y > from.y + 0.6 and (not far or p.y > far) then best, far = n.cid, p.y end
  end
  return best
end
local function ends(place, pairs_)
  local only, list = true, {}
  for _, p in ipairs(pairs_ or {}) do list[#list + 1] = p[2] if p[2] ~= place.engine.engineNodeID then only = false end end
  if only and place.rear then list, pairs_ = { place.rear }, { { place.rear, place.rear } } end
  place.tips = list
  return pairs_
end

local function open(engine, data)
  local c, set = engine.soundConfiguration and engine.soundConfiguration.exhaust, engine.setEngineSoundParameterList
  if engine[KEY] or not set or not c or not c.params or not engine.engineSoundIDExhaust then return end
  local config = v.data[data.soundConfigExhaust] or {}
  local gain, own, bay = tonumber(config.mainGain) or 0, c.blendFile, engine.soundConfiguration.engine
  local place = { engine = engine, x = 0, cut = 0, lift = 0, dull = 0, tips = {}, own = own, bay = bay and bay.params and bay.blendFile }
  place.a, place.b = bay and bay.params and bay.params.eq_a_gain, bay and bay.params and bay.params.eq_b_gain
  local found, node = pcall(rear, engine)
  place.rear = found and node or nil
  engine[KEY] = true
  engine.setEngineSoundParameterList = function(device, id, params, which)
    local mine = device.soundConfiguration.exhaust.blendFile == own   -- not when the hub plays another sound
    if which == 'exhaust' and mine and type(params) == 'table' then
      if params.base_muffled then params.base_muffled = place.dull end
      if params.base_gain then params.base_gain = gain + place.cut end
    elseif which == 'engine' and place.bay and device.soundConfiguration.engine.blendFile == place.bay and type(params) == 'table' then
      if place.a and params.eq_a_gain then params.eq_a_gain = place.a + place.lift end
      if place.b and params.eq_b_gain then params.eq_b_gain = place.b + place.lift end
    end
    return set(device, id, params, which)
  end
  engine:setEngineSoundParameterList(engine.engineSoundIDExhaust, c.params, 'exhaust')
  if engine.setExhaustSoundNodes then
    local move, now = engine.setExhaustSoundNodes, {}
    for _, e in pairs(engine.thermals and engine.thermals.exhaustEndNodes or {}) do now[#now + 1] = { e.start, e.finish } end
    engine.setExhaustSoundNodes = function(device, id, list) return move(device, id, id == device.engineSoundIDExhaust and ends(place, list) or list) end
    engine:setExhaustSoundNodes(engine.engineSoundIDExhaust, #now > 0 and now or { { engine.engineNodeID, engine.engineNodeID } })
    places[#places + 1] = place
  end
  log('I', 'engineLab', tostring(data[KEY]) .. ': exhaust plays as recorded')
end

-- Who stands in front of a car, or looks over its hood, hears the engine, its intake and its turbo, and the exhaust from far behind, duller, with the whole
-- car in between. Behind the car it is the other way round. The game only makes sounds quieter with distance, so the rest is done here: the camera's place,
-- asked for 20 times a second, against those of the engine and of the tips. Without an answer everything stays as it is heard from behind.
local EAR = 'engineLabEar_' .. KEY
local ASK = [[pcall(function()
  local o = getObjectByID(%d)
  if not o then return end
  local x, y, z = core_camera.getPositionXYZ()
  local p = o:getPosition()
  o:queueLuaCommand(string.format('if powertrain.%s then powertrain.%s(%%.3f,%%.3f,%%.3f) end', x - p.x, y - p.y, z - p.z))
end)]]
local ear, since = nil, 0
local function away(cid)
  local p = obj:getNodePosition(cid)
  return math.sqrt((p.x - ear[1]) ^ 2 + (p.y - ear[2]) ^ 2 + (p.z - ear[3]) ^ 2), p
end
local function stand(place, dt)
  local engine, want = place.engine, 0
  if ear and #place.tips > 0 then
    local de, pe = away(engine.engineNodeID)
    local dx, apart = math.huge, 0
    for _, cid in ipairs(place.tips) do
      local d, p = away(cid)
      if d < dx then dx, apart = d, math.sqrt((p.x - pe.x) ^ 2 + (p.y - pe.y) ^ 2 + (p.z - pe.z) ^ 2) end
    end
    -- -1 right behind the tips, 1 in front of the engine, at any distance
    local u = clamp(((dx - de) / math.max(apart, 0.1) + 0.55) / 1.45, 0, 1)
    want = u * u * (3 - 2 * u) * math.min(1, apart / 1.8)
  end
  place.x = place.x + (want - place.x) * (1 - math.exp(-8 * dt))
  if math.abs(place.x - (place.told or 0)) < 0.03 and not (place.x < 0.01 and (place.told or 0) > 0) then return end
  place.told = place.x < 0.01 and 0 or place.x
  place.cut, place.lift, place.dull = -7 * place.told, 5 * place.told, 0.2 * place.told
  local c = engine.soundConfiguration
  if c.exhaust.blendFile == place.own then engine:setEngineSoundParameterList(engine.engineSoundIDExhaust, c.exhaust.params, 'exhaust') end
  if place.bay and engine.engineSoundID and c.engine.blendFile == place.bay then engine:setEngineSoundParameterList(engine.engineSoundID, c.engine.params, 'engine') end
end
local function listen(dt)
  since = since + dt
  if since > 0.05 then
    since = 0
    powertrain[EAR] = function(x, y, z) ear = { x, y, z } end
    obj:queueGameEngineLua(string.format(ASK, objectId, EAR, EAR))
  end
  for _, place in ipairs(places) do stand(place, dt) end
end

-- The turbo: one more sound of the kind the game has for engines, at the speed of its wheel. The game's own whistle stays silent while it plays; without it,
-- that one goes on as before.
local function send(what, id, value) obj:queueGameEngineLua(string.format('core_sounds.%s(%d,%d,%s)', what, objectId, id, serialize(value))) end
local function wind(engine, data)
  local t, c = engine.turbocharger, engine.soundConfiguration and engine.soundConfiguration.engine
  local file, per = string.match(data.engineLabTurbo or '', 'file=([^;]+);per=([%d%.eE%-]+)')
  if not file or not t or not t.turboAV or not c or not c.params or not powertrain.getEngineSoundID then return end
  for _, s in ipairs(spools) do if s.engine == engine then return end end
  local params, gain = {}, tonumber(data.engineLabTurboGain) or 0
  for k, x in pairs(c.params) do params[k] = x end
  params.base_muffled, params.muffled, params.eq_e_gain = 0, 0, 0
  params.eq_a_gain, params.eq_b_gain = (params.eq_a_gain or 0) + gain, (params.eq_b_gain or 0) + gain
  local id = powertrain.getEngineSoundID()
  obj:queueGameEngineLua(string.format('core_sounds.initEngineSound(%d,%d,%q,%s,1,1)', objectId, id, file, serialize({ engine.engineNodeID })))
  send('setEngineSoundParameterList', id, params)
  spools[#spools + 1] = { engine = engine, turbo = t, id = id, per = tonumber(per) * 9.549296596425384, fall = tonumber(string.match(data.engineLabTurbo, 'fall=([%d%.]+)')) or 0.5, shown = 0, load = 0, own = c.blendFile, a = params.eq_a_gain, b = params.eq_b_gain, lift = 0, quiet = function() end }
  log('I', 'engineLab', tostring(data[KEY]) .. ': the turbo has its own sound')
end
local function spin(s, dt)
  local engine, t = s.engine, s.turbo
  local mine = engine.soundConfiguration.engine.blendFile == s.own   -- not when the hub plays another sound
  if mine and t.updateSounds ~= s.quiet then s.before, t.updateSounds = t.updateSounds, s.quiet elseif not mine and t.updateSounds == s.quiet then t.updateSounds = s.before end
  -- A wheel runs down for seconds after a lift. The game's stops in a blink, and the best part of a turbo would never be heard.
  s.shown = math.max(math.max(t.turboAV or 0, 0) * s.per, s.shown * math.exp(-dt / s.fall))
  local rpm, load = s.shown, math.max(0, math.min(1, engine.instantEngineLoad or 0))
  for _, place in ipairs(places) do
    if place.engine == engine and math.abs(place.lift * 1.2 - s.lift) > 0.01 then
      s.lift = place.lift * 1.2
      send('setEngineSoundParameterList', s.id, { eq_a_gain = s.a + s.lift, eq_b_gain = s.b + s.lift })
    end
  end
  s.load = s.load + (load - s.load) * (1 - math.exp(-(load > s.load and 20 or 14) * dt))
  local loud = mine and math.max(0, math.min(1, (rpm - 450) / 450)) or 0
  obj:setEngineSound(s.id, math.max(rpm, 1), s.load, 500, loud)
end

-- The engine brake of a diesel. The game does the braking; the bark is a sound of its own, at the tips, on top of the exhaust. A truck of the game has a
-- lever for it. In any other car it comes on by itself when the driver lifts off, and goes when the clutch opens or the engine falls near its idle speed.
local barks = {}
local function brakeOf(engine, data)
  local c = engine.soundConfiguration and engine.soundConfiguration.exhaust
  local file, from = string.match(data.engineLabBrake or '', 'file=([^;]+);from=([%d%.]+)')
  if not file or not c or not c.params or not engine.setCompressionBrakeCoef or not powertrain.getEngineSoundID then return end
  for _, b in ipairs(barks) do if b.engine == engine then return end end
  local params = {}
  for k, x in pairs(c.params) do params[k] = x end
  params.base_muffled, params.muffled, params.eq_e_gain = 0, 0, 0
  local b = { engine = engine, id = powertrain.getEngineSoundID(), gear = tonumber(string.match(data.engineLabBrake, 'gear=([%d%.]+)')) or 1, from = tonumber(from), loud = 0, own = c.blendFile, gain = params.main_gain or 0, told = 0, params = params }
  local node = engine.engineNodeID
  for _, place in ipairs(places) do if place.engine == engine and place.tips[1] then node, b.place = place.tips[1], place end end
  obj:queueGameEngineLua(string.format('core_sounds.initEngineSound(%d,%d,%q,%s,1,1)', objectId, b.id, file, serialize({ node })))
  send('setEngineSoundParameterList', b.id, params)
  barks[#barks + 1] = b
  log('I', 'engineLab', tostring(data[KEY]) .. ': the engine brake has its own sound')
end
local function bark(b, dt)
  local engine, rpm = b.engine, math.max(b.engine.outputAV1 or 0, 0) * 9.549296596425384 / b.gear
  local values = electrics and electrics.values or {}
  if values[engine.name .. '_compressionBrake_setting'] == nil then
    local clutch, off = values.clutchRatio, (engine.requestedThrottle or engine.throttle or 0) <= 0
    local on = off and (not clutch or clutch >= 1) and rpm > b.from * (b.on and 0.9 or 1.05) and (engine.ignitionCoef or 1) > 0
    if on ~= (b.on or false) then b.on = on engine:setCompressionBrakeCoef(on and 1 or 0) end
  end
  local want = engine.soundConfiguration.exhaust.blendFile == b.own and rpm > b.from * 0.8 and math.min(1, math.max(0, engine.compressionBrakeCoefActual or 0)) or 0
  b.loud = b.loud + (want - b.loud) * (1 - math.exp(-(want > b.loud and 14 or 30) * dt))
  local cut = b.place and b.place.cut or 0
  if math.abs(cut - b.told) > 0.2 then b.told = cut send('setEngineSoundParameterList', b.id, { main_gain = b.gain + cut }) end
  obj:setEngineSound(b.id, math.max(rpm, 1), 1, 500, b.loud < 0.01 and 0 or b.loud ^ 0.6)
end

local function start()
  for _, engine in ipairs(powertrain.getDevicesByType('combustionEngine')) do
    local data = v.data[engine.name]
    if data and data[KEY] then open(engine, data) wind(engine, data) brakeOf(engine, data) end
  end
end

function M.updateGFX(dt)
  if todo then
    todo = false
    local ok, why = pcall(start)
    if not ok then log('E', 'engineLab', tostring(why)) end
  end
  if #places > 0 then
    local ok, why = pcall(listen, dt or 0.02)
    if not ok then places = {} log('E', 'engineLab', tostring(why)) end
  end
  for i = #barks, 1, -1 do
    local ok, why = pcall(bark, barks[i], dt or 0.02)
    if not ok then table.remove(barks, i) log('E', 'engineLab', tostring(why)) end
  end
  for i = #spools, 1, -1 do
    local ok, why = pcall(spin, spools[i], dt or 0.02)
    if not ok then
      if spools[i].before then spools[i].turbo.updateSounds = spools[i].before end
      table.remove(spools, i)
      log('E', 'engineLab', tostring(why))
    end
  end
end
function M.onReset() todo = true end

return M
`;
