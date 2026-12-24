-- BeamNG Performance Suite: hands the settings of the engine sound to the cars. The sound itself is a mod of its own, made in the hub.
local M = {}
local C = function() return extensions.pfs_core end

local INFO = '/art/sound/pfs/sound.json'

-- The sounds in the mod, nil without it
function M.installed()
  local t = C().readJson(INFO)
  if t and type(t.sounds) == 'table' and #t.sounds > 0 then return t.sounds end
end

local function push()
  if not M.installed() then return end
  local s = C().get('sound')
  -- Only cars whose sound is from the mod know this name.
  be:queueAllObjectLua(string.format("local s = rawget(_G, 'pfsSound') if s then s.set({ enabled = %s, match = %s, pick = %d, volume = %.3f, pops = %.3f, bangs = %.3f, diesel = %s }) end",
    tostring(s.enabled), tostring(s.match), s.pick, s.volume, s.pops, s.bangs, tostring(s.diesel)))
end

function M.onExtensionLoaded()
  C().onChange('sound', function(section) if section == 'sound' then push() end end)
end

return M
