-- BeamNG Performance Suite: engine starts. Remembers how warm each car was left, and hands the settings to the cars.
-- The starts themselves are in lua/vehicle/extensions/auto/pfsCold.lua.
local M = {}
local C = function() return extensions.pfs_core end

local FILE = '/settings/perfsuite/cars.json'
local MOST = 60           -- cars remembered
local cars, unsaved, saveIn = nil, false, 0
M.info = nil              -- the player's car, for the menu
local askIn = 0

local function load() if not cars then cars = C().readJson(FILE) or {} end return cars end

local function save()
  if not unsaved then return end
  unsaved = false
  local list = {}
  for k, c in pairs(cars) do list[#list + 1] = { k, tonumber(type(c) == 'table' and c.at) or 0 } end
  table.sort(list, function(a, b) return a[2] > b[2] end)
  for i = MOST + 1, #list do cars[list[i][1]] = nil end
  C().writeJson(FILE, cars)
end
M.save = save

-- Races and missions start with the engine on, whatever the menu says.
local function roaming()
  local s = rawget(_G, 'core_gamestate')
  if not s or type(s.state) ~= 'table' or s.state.state ~= 'freeroam' then return false end
  local m = rawget(_G, 'gameplay_missions_missionManager')
  return not (m and m.getForegroundMissionId and m.getForegroundMissionId())
end

local function tell(vehicle, code) vehicle:queueLuaCommand("local c = rawget(_G, 'pfsCold') if c then " .. code .. ' end') end
local function mine() return be and be.getPlayerVehicle and be:getPlayerVehicle(0) or nil end

local function push()
  local s = C().get('cold')
  if be then
    be:queueAllObjectLua(string.format("local c = rawget(_G, 'pfsCold') if c then c.set({ enabled = %s, hard = %.3f, volume = %.3f, battery = %s, keep = %s, sound = %s }) end",
      tostring(s.enabled), s.hard, s.volume, tostring(s.battery), tostring(s.keep), tostring(s.sound)))
  end
end

-- ---------------------------------------------------------------- from the cars

function M.keep(_, key, data)
  if type(key) ~= 'string' or type(data) ~= 'table' then return end
  data.at = os.time()
  load()[key] = data
  unsaved = true
end

-- Somebody sat down in a car for the first time. New: it has only just been put on the map.
function M.arrive(id, key, new)
  local vehicle = be:getObjectByID(id)
  if not vehicle then return end
  local was, text = load()[key], 'nil'
  if type(was) == 'table' and type(was.heat) == 'table' and C().get('cold', 'keep') then
    local heat = {}
    for k, v in pairs(was.heat) do if type(v) == 'number' and tostring(k):find('^%a+$') then heat[#heat + 1] = string.format('%s = %.1f', k, v) end end
    text = string.format('{ hours = %.4f, rest = %.4f, charge = %.3f, heat = { %s } }', math.max(os.time() - (tonumber(was.at) or 0), 0) / 3600, tonumber(was.rest) or 0, tonumber(was.charge) or 1, table.concat(heat, ', '))
  end
  tell(vehicle, string.format('c.arrive(%s, %s)', text, tostring(new and C().get('cold', 'off') and roaming())))
end

function M.told(_, info) M.info = info end

-- ---------------------------------------------------------------- from the menu

function M.stand(hours)
  local vehicle = mine()
  if vehicle then tell(vehicle, string.format('c.stand(%.3f)', hours)) end
end

local function air() return rawget(_G, 'core_environment') end
function M.outside()
  local e = air()
  local ok, k = pcall(function() return e.getTemperatureK() end)
  return ok and tonumber(k) and k - 273.15 or nil
end
-- Moves the map's whole day, so that it is this warm now. Nil if the game has no temperatures to change here.
function M.setOutside(celsius)
  local e = air()
  return (pcall(function()
    if celsius == nil then e.resetTemperatureProfile() return end
    local average = e.getState().temperatureProfile.averageC
    e.setTemperatureProfile({ averageC = average + celsius - M.outside() })
  end))
end

function M.recorded() return FS:fileExists('/art/sound/pfscold/starter.json') end

function M.tick(dt)
  if unsaved then saveIn = saveIn - dt if saveIn <= 0 then saveIn = 120 save() end end
  if not (extensions.pfs_menu.isOpen() and C().get('menu', 'tab') == 'cold') then askIn = 0 return end
  askIn = askIn - dt
  if askIn <= 0 then
    askIn = 0.5
    local vehicle = mine()
    if vehicle then tell(vehicle, 'c.tell()') else M.info = nil end
  end
end

function M.onExtensionLoaded() C().onChange('cold', function(section) if section == 'cold' then push() end end) end

return M
