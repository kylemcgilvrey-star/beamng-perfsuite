-- BeamNG Performance Suite: the tire editor. Keeps what was picked for each car model, changes the tires while the game puts a car
-- together (its hook onJbeamLoadingPhase1, so no car file is touched), and sends what can change at once to the car on the road.
-- The arithmetic is in tiremodel.lua, heat, wear and wet roads in lua/vehicle/extensions/auto/pfsTires.lua.
local M = {}
local C = function() return extensions.pfs_core end
local T = function() return extensions.pfs_tiremodel end

M.FILE = '/settings/perfsuite/tires.json'
M.info = nil          -- what the car says about its tires right now
local MOST_SAVED = 40

local data, saveIn, sendIn, askIn = nil, nil, nil, 0
local building = setmetatable({}, { __mode = 'k' })   -- the car being put together: what goes along with it
local online = nil

local function copy(t) if type(t) ~= 'table' then return t end local r = {} for k, v in pairs(t) do r[k] = copy(v) end return r end

-- ---------------------------------------------------------------- what was picked

local WORDS = { compound = true, pattern = true, build = true }
local function clean(t)
  local r = {}
  for k, v in pairs(type(t) == 'table' and t or {}) do
    if WORDS[k] and type(v) == 'string' or T().RANGE[k] and type(v) == 'number' and v == v and math.abs(v) < 1e6 then r[k] = v end
  end
  return r
end
local function cleanSet(t) t = type(t) == 'table' and t or {} return { on = t.on == true, link = t.link == true, front = clean(t.front), rear = clean(t.rear) } end

local function load()
  local raw = C().readJson(M.FILE) or {}
  data = { models = {}, saved = {} }
  for name, t in pairs(type(raw.models) == 'table' and raw.models or {}) do data.models[tostring(name)] = cleanSet(t) end
  for _, t in ipairs(type(raw.saved) == 'table' and raw.saved or {}) do
    if type(t) == 'table' and type(t.name) == 'string' and #data.saved < MOST_SAVED then data.saved[#data.saved + 1] = { name = t.name, own = clean(t.own) } end
  end
end
local function all() if not data then load() end return data end
local function save() saveIn = nil if data then C().writeJson(M.FILE, data) end end

-- The game keeps cars it has put together and hands them out again. After a change they have to be made anew.
local function forget() pcall(function() require('jbeam/loader').onFileChanged() end) end

-- On a server the others' cars go through the same loader, and theirs aren't ours to change.
function M.allowed() return not C().session() end
local function active(model) local t = model and all().models[model] return t ~= nil and t.on and C().get('tires', 'enabled') and M.allowed() end

function M.axle(name) return tostring(name):match('^%d*(%a)') == 'F' and 'front' or 'rear' end
local function own(model, axle) return active(model) and all().models[model][axle] or {} end

-- ---------------------------------------------------------------- putting a car together

local function scale(vehicle, wheels)
  for _, body in pairs(type(vehicle.flexbodies) == 'table' and vehicle.flexbodies or {}) do
    local groups = type(body) == 'table' and body['[group]:']
    if type(groups) == 'string' then groups = { groups } end
    -- Tires in the game are modelled around the middle of their wheel. Anything else on the wheel keeps its size.
    if type(groups) == 'table' and type(body.mesh) == 'string' and body.mesh:lower():find('tire') then
      for _, g in pairs(groups) do
        local w = type(g) == 'string' and wheels[g:match('^tire_(.+)$') or '']
        if w then
          local tall, wide = (w.fields.radius or w.stock.radius) / w.stock.radius, (w.fields.tireWidth or w.stock.tireWidth) / w.stock.tireWidth
          if tall ~= 1 or wide ~= 1 then
            local s = type(body.scale) == 'table' and body.scale or {}
            body.scale = { x = (tonumber(s.x) or 1) * wide, y = (tonumber(s.y) or 1) * tall, z = (tonumber(s.z) or 1) * tall }
          end
          break
        end
      end
    end
  end
end

local function build(vehicle, model)
  local rows, wheels = {}, {}
  for _, row in pairs(type(vehicle.pressureWheels) == 'table' and vehicle.pressureWheels or {}) do
    local s = type(row) == 'table' and row.name and T().stock(row)
    if s then
      local r = T().solve(s, own(model, M.axle(row.name)))
      rows[row] = r.fields
      wheels[tostring(row.name)] = { stock = s, fields = r.fields, live = r.live, mass = r.fields.nodeWeight or s.nodeWeight }
    end
  end
  if not next(wheels) then return end
  -- Everything is worked out before the first number is written, so an error leaves the car as it was.
  for row, fields in pairs(rows) do for k, v in pairs(fields) do row[k] = v end end
  scale(vehicle, wheels)
  building[vehicle] = { model = model, on = active(model) == true, wheels = wheels }
end

function M.onJbeamLoadingPhase1(_, _, vehicle, _, config)
  local ok, err = pcall(build, vehicle, type(config) == 'table' and config.model or nil)
  if not ok then C().log('E', 'Tires: this car keeps its own: ' .. tostring(err)) end
end
-- It travels with the car's data, which the car's own Lua and the menu both read.
function M.onJbeamLoadingPhase2(_, _, vehicle)
  if building[vehicle] then vehicle.pfsTires, building[vehicle] = building[vehicle], nil end
end

-- ---------------------------------------------------------------- the car on the road

local function player() return be and be.getPlayerVehicle and be:getPlayerVehicle(0) end
-- The first player's car: its model, and how its tires were made
function M.car()
  local v = player()
  if not v then return end
  local ok, bundle = pcall(function() return core_vehicle_manager.getVehicleData(v:getID()) end)
  local d = ok and type(bundle) == 'table' and type(bundle.vdata) == 'table' and bundle.vdata.pfsTires
  return v:getJBeamFilename(), type(d) == 'table' and d or nil, v
end

local function solved(d, model)
  local r = {}
  for name, w in pairs(d.wheels) do r[name] = T().solve(w.stock, own(model, M.axle(name)), w.mass) end
  return r
end

local function lua(t)
  local r = {}
  for k, v in pairs(t) do
    if type(v) == 'table' then r[#r + 1] = string.format('[%q] = %s', k, lua(v)) elseif type(v) == 'number' then r[#r + 1] = string.format('[%q] = %.6f', k, v) end
  end
  table.sort(r)
  return '{ ' .. table.concat(r, ', ') .. ' }'
end
local function send()
  local model, d, v = M.car()
  if not d then return end
  local wheels = {}
  for name, r in pairs(solved(d, model)) do wheels[name] = r.live end
  v:queueLuaCommand(string.format("local w = rawget(_G, 'pfsTires') if w then w.set(%s, %s) end", tostring(active(model) == true), lua(wheels)))
end

-- What only comes when the car is put together again
local LATER = { 'treadCoef', 'softnessCoef', 'fullLoadCoef', 'loadSensitivitySlope', 'stribeckExponent', 'stribeckVelMult', 'slidingFrictionCoef', 'nodeWeight', 'radius', 'tireWidth', 'wheelSideBeamStrength' }
function M.waiting()
  local model, d = M.car()
  if not d then return false end
  for name, w in pairs(d.wheels) do
    local f = T().solve(w.stock, own(model, M.axle(name))).fields
    for _, k in ipairs(LATER) do
      local a, b = f[k] or w.stock[k] or 0, w.fields[k] or w.stock[k] or 0
      if math.abs(a - b) > 1e-6 + math.abs(b) * 1e-3 then return true end
    end
  end
  return false
end

function M.fit()
  if not player() then return false end
  forget()
  save()
  return (pcall(function() core_vehicle_manager.reloadVehicle(0) end))
end

-- ---------------------------------------------------------------- for the menu

local function changed()
  saveIn, sendIn = saveIn or 0.5, sendIn or 0.1
  forget()
end
local function set(model)
  local m = all().models
  if not m[model] then m[model] = { on = true, link = true, front = {}, rear = {} } end
  return m[model]
end
function M.tuned(model) local t = all().models[model] return t ~= nil and (next(t.front) ~= nil or next(t.rear) ~= nil) end
function M.active(model) return active(model) == true end
function M.on(model) local t = all().models[model] return t == nil or t.on end
function M.setOn(model, on) set(model).on = on == true changed() end
function M.linked(model) local t = all().models[model] return t == nil or t.link end
function M.setLinked(model, on, from)
  local t = set(model)
  t.link = on == true
  if on then t[from == 'rear' and 'front' or 'rear'] = copy(t[from]) end
  changed()
end

-- One tire of that axle: solve()'s answer, with the car's own numbers
function M.look(d, model, axle)
  for _, name in ipairs(axle == 'front' and { 'FL', 'FR' } or { 'RL', 'RR' }) do
    if d.wheels[name] then return T().solve(d.wheels[name].stock, M.on(model) and all().models[model] and all().models[model][axle] or {}), d.wheels[name].stock end
  end
  local names = {}
  for name in pairs(d.wheels) do if M.axle(name) == axle then names[#names + 1] = name end end
  table.sort(names)
  if names[1] then return T().solve(d.wheels[names[1]].stock, M.on(model) and all().models[model] and all().models[model][axle] or {}), d.wheels[names[1]].stock end
end

local function axles(model, axle) return M.linked(model) and { 'front', 'rear' } or { axle } end
function M.change(model, axle, key, value)
  local t = set(model)
  t.on = true
  for _, a in ipairs(axles(model, axle)) do
    -- Another rubber or pattern brings its own hardness and grooves.
    if key == 'compound' then t[a].hardness = nil elseif key == 'pattern' then t[a].depth, t[a].void, t[a].sipes = nil, nil, nil end
    t[a][key] = value
  end
  changed()
end
function M.put(model, axle, own_, d)
  local t = set(model)
  t.on = true
  for _, a in ipairs(axles(model, axle)) do
    if type(own_) == 'number' then
      local _, stock = M.look(d, model, a)
      if stock then t[a] = T().preset(stock, own_) end
    else t[a] = clean(own_) end
  end
  changed()
end
function M.back(model) all().models[model] = nil changed() end

function M.saved() return all().saved end
function M.keep(model, axle, name)
  local s, t = all().saved, all().models[model]
  if #s >= MOST_SAVED then return false end
  s[#s + 1] = { name = name, own = copy(t and t[axle] or {}) }
  saveIn = saveIn or 0.5
  return true
end
function M.drop(at) table.remove(all().saved, at) saveIn = saveIn or 0.5 end

-- New tires: full tread, at the temperature of the air
function M.fresh() local v = player() if v then v:queueLuaCommand("local w = rawget(_G, 'pfsTires') if w then w.fresh() end") end end

function M.told(id, info) local v = player() if v and v:getID() == id then M.info = info end end

local OPTIONS = { 'heat', 'wear', 'warm', 'water' }
local function push()
  if not be or not be.queueAllObjectLua then return end
  local s, t = C().get('tires'), {}
  for i, k in ipairs(OPTIONS) do t[i] = k .. ' = ' .. tostring(s[k]) end
  be:queueAllObjectLua("local w = rawget(_G, 'pfsTires') if w then w.options({ " .. table.concat(t, ', ') .. ' }) end')
end

function M.tick(dt)
  local now = M.allowed()
  if online ~= now then if online ~= nil then forget() sendIn = 0 end online = now end
  if saveIn then saveIn = saveIn - dt if saveIn <= 0 then save() end end
  if sendIn then sendIn = sendIn - dt if sendIn <= 0 then sendIn = nil send() end end
  if not (extensions.pfs_menu.isOpen() and C().get('menu', 'tab') == 'tires') then askIn, M.info = 0, nil return end
  askIn = askIn - dt
  if askIn <= 0 then
    askIn = 0.2
    local v = player()
    if v then v:queueLuaCommand("local w = rawget(_G, 'pfsTires') if w then w.tell() end") else M.info = nil end
  end
end
function M.onVehicleSwitched() M.info = nil end
function M.onExit() if saveIn then save() end end

function M.onExtensionLoaded()
  load()
  forget()   -- cars from before this was loaded know nothing of it
  C().onChange('tires', function(section, key)
    if section ~= 'tires' then return end
    if key == 'enabled' then forget() sendIn = 0 else push() end
  end)
end

return M
