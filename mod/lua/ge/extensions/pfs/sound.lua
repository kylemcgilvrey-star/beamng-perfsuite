-- BeamNG Performance Suite: hands the settings of the engine sound to the cars. The sound itself is a mod of its own, made in the hub.
local M = {}
local C = function() return extensions.pfs_core end

local INFO = '/art/sound/pfs/sound.json'

-- The sounds in the mod, nil without it
local known, askedAt
function M.installed()
  if known and os.clock() - askedAt < 2 then return known end   -- the menu asks in every frame
  known, askedAt = M.look(), os.clock()
  return known
end
function M.look()
  local t = C().readJson(INFO)
  if t and type(t.sounds) == 'table' and #t.sounds > 0 then return t.sounds end
end

-- The model of the player's car, and whether it was switched on
function M.model()
  local car = be and be.getPlayerVehicle and be:getPlayerVehicle(0)
  local ok, name = pcall(function() return car:getJBeamFilename() end)
  return ok and type(name) == 'string' and name:find('^[%w_%-%. ]+$') and name or nil
end
function M.has(model) return C().get('sound', 'cars'):find('|' .. model .. '|', 1, true) ~= nil end
function M.give(model, on)
  local list = {}
  for name in C().get('sound', 'cars'):gmatch('[^|]+') do if name ~= model then list[#list + 1] = name end end
  if on then list[#list + 1] = model end
  C().set('sound', 'cars', #list > 0 and '|' .. table.concat(list, '|') .. '|' or '')
end

local function push()
  if not M.look() then return end
  local s = C().get('sound')
  -- Only cars whose sound is from the mod know this name.
  be:queueAllObjectLua(string.format("local s = rawget(_G, 'pfsSound') if s then s.set({ enabled = %s, match = %s, every = %s, cars = %q, pick = %d, volume = %.3f, pops = %.3f, bangs = %.3f, diesel = %s }) end",
    tostring(s.enabled), tostring(s.match), tostring(s.every), s.cars, s.pick, s.volume, s.pops, s.bangs, tostring(s.diesel)))
end

function M.onExtensionLoaded()
  C().onChange('sound', function(section) if section == 'sound' then push() end end)
end

return M
