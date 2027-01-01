-- BeamNG Performance Suite: setup check and the diagnostics report. Neither changes anything.
local M = {}
local function C() return extensions.pfs_core end
local function S() return extensions.pfs_status end

M.FILE = '/settings/perfsuite/diagnostics.json'

-- What keeps the graphics card from its full speed right now. Only said while it has work to do: an idle card slows down on purpose.
function M.card()
  local s = S().suite
  local c = s and type(s.card) == 'table' and s.card
  local out = {}
  if not c or (tonumber(s.gpuUsage) or 0) < 85 then return out end
  local function n(k) return tonumber(c[k]) or 0 end
  if c.heldBy == 'heat' then out[#out + 1] = string.format('The graphics card slows itself down because it is too hot (%.0f °C). Clean its fans and the case, or raise the fan speed.', n('temp')) end
  if c.heldBy == 'supply' then out[#out + 1] = 'The graphics card slows itself down because its power supply isn\'t steady. Check the power cables to the card.' end
  if c.heldBy ~= 'heat' and c.heldBy ~= 'supply' and n('mhz') > 0 and n('maxMhz') > 0 and n('mhz') < 0.65 * n('maxMhz') then
    out[#out + 1] = string.format('The graphics card runs at %.0f of %.0f MHz although it is busy. Look for a power limit in MSI Afterburner or a similar tool, and for "Prefer maximum performance" in the NVIDIA app.', n('mhz'), n('maxMhz')) end
  if n('pcieWidth') > 0 and n('pcieWidth') < 8 then out[#out + 1] = string.format('The graphics card is connected with %.0f lanes instead of 16. Seat it firmly in the top slot of the mainboard.', n('pcieWidth')) end
  return out
end

-- Each entry: ok (true, false, or nil when it can't be told yet), text, and an optional fix { label, action }.
function M.checks()
  local c, s, out = C(), S(), {}
  local function add(ok, text, fix) out[#out + 1] = { ok = ok, text = text, fix = fix } end
  local suite, warp = s.suite, s.warp
  if suite then add(true, 'Suite add-on ' .. tostring(suite.version) .. ' is running')
  else add(false, 'The suite add-on isn\'t running. Run the installer and press Reinstall; ReShade must be installed with add-on support.') end
  if suite and suite.api ~= 'd3d12' then add(false, 'The game isn\'t on Direct3D 12. Pick the D3D12 renderer in the BeamNG launcher.') end
  if suite and suite.gpu then
    add(suite.gpu.series and suite.gpu.series >= 20, string.format('%s, driver %s', tostring(suite.gpu.name), tostring(suite.gpu.driver)))
  end
  for _, w in ipairs(M.card()) do add(false, w) end
  if warp then
    add(warp.latewarp == true, warp.latewarp and ('Frame Warp ' .. tostring(warp.version) .. ' is running')
      or 'Frame Warp is loaded, but NVIDIA\'s nvngx_latewarp.dll isn\'t. Get it in the installer.')
  else add(false, 'The Frame Warp add-on isn\'t running. Run the installer and press Reinstall.') end
  local dlss = c.dlssPicked()
  add(dlss, dlss and 'DLSS is picked in the game' or 'DLSS isn\'t picked in the game',
    not dlss and { 'Turn on DLSS', function() c.setGame('GraphicAntialiasType', 'dlss') end } or nil)
  if c.hasZip() then
    add(s.zip ~= nil and true or nil, s.zip and 'DLSS 5 (Zip\'s mod) is running' or 'DLSS 5 (Zip\'s mod) is installed and hasn\'t reported yet')
  else add(false, 'DLSS 5 (Zip\'s mod) isn\'t installed. Use "Add DLSS 5" in the installer.') end
  if (tonumber(c.zip('fg')) or 0) > 1 then
    local hdr = c.hdrOn()
    add(not hdr, hdr and 'HDR is on, so frame generation makes no frames' or 'HDR is off, as frame generation needs',
      hdr and { 'Turn off HDR', function() c.setGame('GraphicHDREnabled', false) end } or nil)
  end
  local split, good = extensions.pfs_split.report()
  if split then add(good, split) end
  if s.multiplayer then add(false, 'This BeamMP server doesn\'t hand out the suite\'s mod, so the suite is off. For your own server, press BeamMP in the suite\'s setup')
  elseif s.session then add(true, 'This BeamMP server hands out the suite\'s mod') end
  return out
end

local function bindings(key)
  local hits, seen = {}, {}
  local function walk(t, depth)
    if type(t) ~= 'table' or seen[t] or depth > 6 then return end
    seen[t] = true
    if type(t.control) == 'string' and t.control:lower() == key and t.action then hits[#hits + 1] = tostring(t.action) end
    for _, v in pairs(t) do walk(v, depth + 1) end
  end
  local b = rawget(_G, 'core_input_bindings')
  pcall(function() walk(b and b.bindings, 0) end)
  return hits
end

function M.run()
  local c, s = C(), S()
  local r = {
    suite = c.VERSION, game = tostring(beamng_versionb or beamng_version), time = os.date('!%Y-%m-%dT%H:%M:%SZ'),
    settings = c.data, lod = extensions.pfs_lod.state, addon = s.suite, frameWarp = s.warp, dlss5 = s.zip, beamRT = s.rt, dlssModel = extensions.pfs_remote.modelState(), frameGen = s.fg,
    cameraPackets = extensions.pfs_camera.sent, cameraError = extensions.pfs_camera.error, multiplayer = s.multiplayer,
    keys = { f3 = bindings('f3'), f4 = bindings('f4') }, split = { views = extensions.pfs_split.views, upscaled = extensions.pfs_split.upscaled, fixed = extensions.pfs_split.fixed, error = extensions.pfs_split.error, pictures = extensions.pfs_split.pictures(), report = (extensions.pfs_split.report()), details = extensions.pfs_split.views > 0 and extensions.pfs_split.details() or nil }, errors = extensions.pfs_main.errors, gameSettings = {}, checks = {},
  }
  for _, k in ipairs({ 'GraphicAntialiasType', 'GraphicAntialias', 'GraphicUpscalingQuality', 'GraphicUpscalingSharpness', 'GraphicHDREnabled',
    'GraphicDisplayModes', 'GraphicMeshQuality', 'GraphicTerrainQuality', 'GraphicGrassDensity', 'fpsLimit', 'fpsLimitEnabled', 'vsync' }) do
    r.gameSettings[k] = c.game(k)
  end
  for _, k in pairs(c.ZIP) do r.gameSettings[k] = c.game(k) end
  for _, x in ipairs(M.checks()) do r.checks[#r.checks + 1] = { ok = x.ok, text = x.text } end
  c.writeJson(M.FILE, r)
  local copied = pcall(function() ui_imgui.SetClipboardText(jsonEncodePretty and jsonEncodePretty(r) or jsonEncode(r)) end)
  return r, copied
end

return M
