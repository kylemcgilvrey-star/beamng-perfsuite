-- BeamNG Performance Suite: force feedback. Changes the game's own settings for the wheel, which it keeps with its controls,
-- and hands the fine tuning to the cars (lua/vehicle/extensions/auto/pfsWheel.lua).
local M = {}
local C = function() return extensions.pfs_core end

M.FILE = '/settings/perfsuite/wheel.json'  -- how each wheel was set before the suite changed it
M.info = nil                               -- what the car says about the force right now
M.graph = {}
M.lost = false                             -- the game didn't keep a change
local POINTS = 120

local pending, saveIn, waitFor, tryIn, trying = nil, 0, nil, 0, nil
local askIn, before, clipped, car = 0, nil, 0, nil

-- What the game takes when the file doesn't say. It leaves these out of its list.
local OWN = { isForceEnabled = false, isForceInverted = false, isInverted = false, useLogitechSDK = false, logitechVibrotactileCoef = 1, logitechVibrotactileFreqMax = 50, linearity = 1, deadzoneResting = 0, deadzoneEnd = 0, angle = 0, lockType = 3,
  ['ffb.forceCoef'] = 100, ['ffb.smoothing'] = 150, ['ffb.softlockForce'] = 0.5, ['ffb.gforceCoef'] = 0, ['ffb.lowspeedCoef'] = true, ['ffb.frequency'] = 0, ['ffb.updateType'] = 0, ['ffb.responseCorrected'] = false, ['ffb.responseCurve'] = { { 0, 0 }, { 1, 1 } } }
-- The ones the car takes at once. The game's own way lets the force fade in anew, so these are saved when the car stands.
local LIVE = { ['ffb.forceCoef'] = 'forceCoef', ['ffb.smoothing'] = 'smoothing', ['ffb.softlockForce'] = 'softlockForce', ['ffb.gforceCoef'] = 'gforceCoef', ['ffb.lowspeedCoef'] = 'lowspeedCoef' }

local function copy(t) if type(t) ~= 'table' then return t end local r = {} for k, x in pairs(t) do r[k] = copy(x) end return r end
local same
function same(a, b)
  if type(a) == 'table' and type(b) == 'table' then
    if #a ~= #b then return false end
    for i = 1, #a do if not same(a[i], b[i]) then return false end end
    return true
  end
  return a == b or type(a) == 'number' and type(b) == 'number' and math.abs(a - b) < 1e-4
end
local function read(b, key)
  local inner = key:match('^ffb%.(%w+)$')
  if not inner then return b[key] end
  if type(b.ffb) == 'table' then return b.ffb[inner] end
end
local function write(b, key, value)
  local inner = key:match('^ffb%.(%w+)$')
  if inner then b.ffb = type(b.ffb) == 'table' and b.ffb or {} b.ffb[inner] = value else b[key] = value end
end

local function steering(contents, control)
  for _, b in ipairs(type(contents) == 'table' and type(contents.bindings) == 'table' and contents.bindings or {}) do
    if b.action == 'steering' and not b.unused and (not control or b.control == control) then return b end
  end
end

-- The wheel that steers the first player's car: its entry in the game's list and its steering axis. Gamepads don't count.
function M.find()
  local list, best, axis, most = rawget(_G, 'core_input_bindings'), nil, nil, -1
  if not list or type(list.bindings) ~= 'table' then return end
  for _, d in ipairs(list.bindings) do
    local name, b = tostring(d.devname), steering(d.contents)
    if b and not name:find('^xinput') and not name:find('^keyboard') and not name:find('^mouse') and not name:find('^gamepad') and not name:find('^vinput') then
      local player = type(list.assignedPlayers) == 'table' and list.assignedPlayers[name]
      local points = (name:find('^wheel') and 4 or 0) + (b.isForceEnabled and 2 or 0) + ((player == nil or player == 0) and 1 or 0)
      if points > most then best, axis, most = d, b, points end
    end
  end
  return best, axis
end
-- Its number at the maker, as the game writes it: C262046D is Logitech's G920
function M.logitech() local d = M.find() return d ~= nil and tostring(d.contents.vidpid):upper():find('046D$') ~= nil end
function M.name()
  local d = M.find()
  return d and tostring(d.contents.name or d.devname)
end
-- The model of the player's car, for a strength of its own
function M.model()
  local vehicle = be and be.getPlayerVehicle and be:getPlayerVehicle(0)
  local ok, name = pcall(function() return vehicle:getJBeamFilename() end)
  return ok and type(name) == 'string' and name:find('^[%w_%-%. ]+$') and name or nil
end
local function id(d) return tostring(d.contents.vidpid or d.devname) end

function M.get(key)
  if pending and pending.values[key] ~= nil then return pending.values[key] end
  local _, b = M.find()
  if not b then return end
  local x = read(b, key)
  if x == nil then return OWN[key] end
  return x
end

local function remembered() if not before then before = C().readJson(M.FILE) or {} end return before end
local function remember(d, b)
  local all = remembered()
  if all[id(d)] then return end
  all[id(d)] = copy(b)
  C().writeJson(M.FILE, all)
end

local function tell(code)
  local vehicle = be and be.getPlayerVehicle and be:getPlayerVehicle(0)
  if vehicle then vehicle:queueLuaCommand("local w = rawget(_G, 'pfsWheel') if w then " .. code .. ' end') end
  return vehicle
end

function M.set(key, value)
  local d, b = M.find()
  if not b or type(value) == 'number' and value ~= value then return end
  remember(d, b)
  if not pending or pending.dev ~= d.devname then pending = { dev = d.devname, control = b.control, values = {} } end
  pending.values[key] = value
  saveIn, waitFor, M.lost = 0.4, nil, false
  if LIVE[key] then
    trying = trying or {}
    if type(value) == 'number' then trying[LIVE[key]] = value end
    if key == 'ffb.forceCoef' or key == 'ffb.lowspeedCoef' then trying.forceCoef, trying.lowspeedCoef = M.get('ffb.forceCoef'), M.get('ffb.lowspeedCoef') end
  end
end

-- Weak forces get lost in the gears or belts of many wheels. A response curve that starts higher brings them out. Nil: the wheel has a measured curve.
function M.least()
  if M.get('ffb.responseCorrected') ~= true then return 0 end
  local c = M.get('ffb.responseCurve')
  if type(c) ~= 'table' or #c < 3 then return 0 end
  local ok = #c == 3 and type(c[2]) == 'table' and same(c[1], { 0, 0 }) and same(c[3], { 1, 1 }) and same(c[2][2], 0.001)
  return ok and c[2][1] or nil
end
function M.setLeast(value)
  local on = value > 0.001
  M.set('ffb.responseCurve', on and { { 0, 0 }, { value, 0.001 }, { 1, 1 } } or { { 0, 0 }, { 1, 1 } })
  M.set('ffb.responseCorrected', on)
end

-- True while the car already has every change and is still driving
local function holding()
  if pending.whole or not (M.info and M.info.on and (tonumber(M.info.speed) or 0) > 1) then return false end
  for k in pairs(pending.values) do if not LIVE[k] then return false end end
  return true
end
function M.unsaved() return pending ~= nil and not waitFor and holding() end

-- Everything as it was before the first change
function M.canUndo() local d = M.find() return d ~= nil and remembered()[id(d)] ~= nil end
function M.undo()
  local d, b = M.find()
  local was = d and remembered()[id(d)]
  if not was then return false end
  pending = { dev = d.devname, control = b.control, values = {}, whole = copy(was) }
  saveIn, waitFor = 0, nil
  return true
end

-- The game writes the file, reads it again and tells every car, as after a change in its own options.
local function save()
  local d = M.find()
  local list = rawget(_G, 'core_input_bindings')
  if not d or d.devname ~= pending.dev then pending = nil return end
  local contents = copy(d.contents)
  local b = steering(contents, pending.control)
  if not b then pending = nil return end
  if pending.whole then
    for k in pairs(b) do if k ~= 'control' and k ~= 'action' and k ~= 'player' then b[k] = nil end end
    for k, x in pairs(pending.whole) do if k ~= 'control' and k ~= 'action' and k ~= 'player' then b[k] = copy(x) end end
  end
  for k, x in pairs(pending.values) do write(b, k, x) end
  list.saveBindingsToDisk(contents)
  if pending.whole then pending = nil else waitFor = 3 end
end

local function saved()
  local _, b = M.find()
  if not b then return false end
  for k, x in pairs(pending.values) do
    local y = read(b, k)
    if y == nil then y = OWN[k] end
    if not same(x, y) then return false end
  end
  return true
end

-- ---------------------------------------------------------------- the fine tuning

local ORDER = { 'enabled', 'tyres', 'parkingOwn', 'parking', 'fullSpeed', 'limit', 'compress', 'light', 'engine', 'road', 'slide', 'abs', 'cars' }
local function push()
  if not be then return end
  local s, t = C().get('wheel'), {}
  for i, k in ipairs(ORDER) do t[i] = k .. ' = ' .. (type(s[k]) == 'number' and string.format('%.4f', s[k]) or type(s[k]) == 'string' and string.format('%q', s[k]) or tostring(s[k])) end
  be:queueAllObjectLua("local w = rawget(_G, 'pfsWheel') if w then w.set({ " .. table.concat(t, ', ') .. ' }) end')
end

-- How strong this model is, next to the others: |etk800=1.20|pickup=0.80|
function M.trim(model) return tonumber(C().get('wheel', 'cars'):match('|' .. model:gsub('%p', '%%%0') .. '=([%d.]+)|')) or 1 end
function M.setTrim(model, value)
  local list = {}
  for name, x in C().get('wheel', 'cars'):gmatch('([^|=]+)=([%d.]+)') do if name ~= model then list[#list + 1] = name .. '=' .. x end end
  if math.abs(value - 1) > 0.001 then list[#list + 1] = string.format('%s=%.2f', model, value) end
  C().set('wheel', 'cars', #list > 0 and '|' .. table.concat(list, '|') .. '|' or '')
end

function M.reset()
  for k, spec in pairs(C().SCHEMA.wheel) do C().set('wheel', k, spec[1]) end
end

-- ---------------------------------------------------------------- from the car

function M.told(id, info)
  -- Another car has the saved settings, not the ones that were tried.
  if car ~= id then car = id if pending and not waitFor then M.info = nil saveIn = 0 return end end
  M.info = info
  M.graph[#M.graph + 1] = tonumber(info.force) or 0
  if #M.graph > POINTS then table.remove(M.graph, 1) end
  clipped = clipped + ((tonumber(info.full) or 0) - clipped) * 0.05   -- over about two seconds
end
-- The share of the time the wheel is at its limit, where it can't show any more detail
function M.clipping() return clipped end

function M.tick(dt)
  if trying then
    tryIn = tryIn - dt
    if tryIn <= 0 then
      tryIn = 0.1
      local t = {}
      for k, x in pairs(trying) do t[#t + 1] = k .. ' = ' .. (type(x) == 'number' and string.format('%.4f', x) or tostring(x)) end
      table.sort(t)
      trying = nil
      tell('w.try({ ' .. table.concat(t, ', ') .. ' })')
    end
  end
  if pending then
    if waitFor then
      waitFor = waitFor - dt
      if saved() then pending, waitFor = nil, nil elseif waitFor <= 0 then pending, waitFor, M.lost = nil, nil, true end
    elseif not ui_imgui.IsMouseDown(0) then
      saveIn = saveIn - dt
      if saveIn <= 0 and not holding() then save() end
    end
  end
  if not (pending or extensions.pfs_menu.isOpen() and C().get('menu', 'tab') == 'wheel') then askIn, clipped = 0, 0 if M.info then M.info, M.graph = nil, {} end return end
  askIn = askIn - dt
  if askIn <= 0 then
    askIn = 0.1
    if not tell('w.tell()') then M.info = nil end
  end
end

function M.onExit() if pending and not waitFor then save() end end

function M.onExtensionLoaded() C().onChange('wheel', function(section) if section == 'wheel' then push() end end) end

return M
