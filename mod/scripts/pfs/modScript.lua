-- BeamNG Performance Suite: loads the mod's extensions. They stay loaded across maps.
for _, name in ipairs({ 'core', 'status', 'lod', 'camera', 'overlay', 'diagnostics', 'menu', 'main' }) do
  local path = 'pfs/' .. name
  local ok, err = pcall(function()
    load(path)
    setExtensionUnloadMode(path, 'manual')
  end)
  if not ok then log('E', 'PerfSuite', 'Could not load ' .. path .. ': ' .. tostring(err)) end
end
