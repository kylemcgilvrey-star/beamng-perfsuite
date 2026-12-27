-- BeamNG Performance Suite: loads the mod's extensions. They stay loaded across maps.
for _, name in ipairs({ 'core', 'status', 'remote', 'lod', 'camera', 'split', 'overlay', 'sound', 'cold', 'wheel', 'tiremodel', 'tires', 'diagnostics', 'menu', 'control', 'main' }) do
  local path = 'pfs/' .. name
  local ok, err = pcall(function()
    load(path)
    setExtensionUnloadMode('pfs_' .. name, 'manual')  -- its name, not its path: the main menu unloads every other extension
  end)
  if not ok then log('E', 'PerfSuite', 'Could not load ' .. path .. ': ' .. tostring(err)) end
end
