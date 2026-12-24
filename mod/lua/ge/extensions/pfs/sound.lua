-- BeamNG Performance Suite: hands the settings of the engine sound to the cars. The sound itself is a mod of its own, made in the hub.
local M = {}
local C = function() return extensions.pfs_core end

local INFO = '/art/sound/pfs/sound.json'

function M.installed() return C().readJson(INFO) end

local function push()
  if not M.installed() then return end
  local s = C().get('sound')
  -- Only cars whose sound is from the mod know this name.
  be:queueAllObjectLua(string.format("local s = rawget(_G, 'pfsSound') if s then s.set({ enabled = %s, volume = %.3f, pops = %.3f, bangs = %.3f, diesel = %s }) end",
    tostring(s.enabled), s.volume, s.pops, s.bangs, tostring(s.diesel)))
end

function M.onExtensionLoaded()
  C().onChange('sound', function(section) if section == 'sound' then push() end end)
end

return M
