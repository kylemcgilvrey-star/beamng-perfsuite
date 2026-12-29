-- BeamRT: loads the extension that tells the add-on where the camera, the sun, the cars and the lamps are.
local ok, err = pcall(function()
  load('beamrt/main')
  setExtensionUnloadMode('beamrt_main', 'manual')
end)
if not ok then log('E', 'BeamRT', 'Could not load: ' .. tostring(err)) end
