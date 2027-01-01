-- BeamNG Performance Suite: reads what the add-ons and Zip's mod report, and sends the add-ons their settings.
local M = {}
local function C() return extensions.pfs_core end

local SUITE, WARP = '/settings/perfsuite/suite_status.json', '/settings/perfsuite/framewarp_status.json'
local SUITE_REQ, WARP_REQ = '/settings/perfsuite/suite_request.json', '/settings/perfsuite/framewarp_request.json'
local ZIP, RT = '/settings/beamngNative/status.json', '/settings/beamrt/status.json'

M.suite, M.warp, M.zip, M.rt = nil, nil, nil, nil   -- nil unless the part is running right now
M.fg = { requested = 0, state = 'off' }  -- see updateFrameGen
M.multiplayer = false -- on a server that doesn't allow the suite
M.session = false     -- on any server

local feeds = {
  suite = { file = SUITE, stamp = nil, age = 99, limit = 3 },
  warp = { file = WARP, stamp = nil, age = 99, limit = 3 },
  zip = { file = ZIP, stamp = nil, age = 99, limit = 5 },
  rt = { file = RT, stamp = nil, age = 99, limit = 3 },
}
local readIn, writeIn, calibrate, trace = 0, 0, 0, 0
local lastGenerated, lastPresents, stalled = nil, nil, 0

local function bit(value, b) return math.floor((tonumber(value) or 0) / b) % 2 == 1 end

-- requested: the multiplier asked for (0 off). state: off, working, split (see split.lua), hdr, nodlss, stuck, background, loading, waiting, failing.
-- stuck: every BeamNG screenshot leaves a frame in the queue of Zip's mod, and the sixth makes it stop until the picture
-- chain is rebuilt.
function M.updateFrameGen(dt)
  local c, z, fg = C(), M.zip, M.fg
  fg.requested = tonumber(c.zip('fg')) or 0
  if fg.requested < 2 then
    fg.state, fg.multiplier, stalled = 'off', nil, 0
    lastGenerated, lastPresents = z and z.generated, z and z.presents
    return
  end
  -- In split screen the add-on feeds every view, and Zip's counters are about the main view, which isn't drawn.
  if extensions.pfs_split.views > 0 then
    local sp = M.warp and M.warp.split
    stalled, fg.multiplier = 0, type(sp) == 'table' and sp.running and (tonumber(sp.pictures) or 0) + 1 or nil
    fg.state = fg.multiplier and 'working' or 'split'
    if z then lastGenerated, lastPresents = tonumber(z.generated) or 0, tonumber(z.presents) or 0 end
    return
  end
  if not z then fg.state = 'waiting' return end
  local made = lastGenerated and (tonumber(z.generated) or 0) - lastGenerated or 0
  local real = lastPresents and (tonumber(z.presents) or 0) - lastPresents or 0
  lastGenerated, lastPresents = tonumber(z.generated) or 0, tonumber(z.presents) or 0
  if made > 0 then
    stalled, fg.state = 0, 'working'
    if real > 0 then fg.multiplier = 1 + made / real end
    return
  end
  if real <= 0 and made == 0 and fg.state == 'working' and stalled < 1.5 then stalled = stalled + dt return end
  stalled = stalled + dt
  fg.multiplier = nil
  if c.hdrOn() then fg.state = 'hdr'
  elseif not c.dlssPicked() then fg.state = 'nodlss'
  elseif z.fgQueueFault == true then fg.state = 'stuck'
  elseif z.focused == false or bit(z.fgGateBits, 4) then fg.state = 'background'
  elseif (tonumber(z.fgGateBits) or 0) ~= 0 then fg.state = 'loading'
  else fg.state = stalled > 4 and 'failing' or 'waiting' end
end

-- One file per call, in turns: four at once were a small hitch twice a second.
local ORDER = { 'suite', 'warp', 'zip', 'rt' }
local at, round = 0, 0
function M.read(dt)
  round = round + dt
  for _, f in pairs(feeds) do f.idle = (f.idle or 0) + dt end
  at = at % #ORDER + 1
  do
    local name = ORDER[at]
    local f = feeds[name]
    local t = C().readJson(f.file)
    local stamp = t and (t.tick or t.presents or t.frame)
    f.age, f.idle = f.age + f.idle, 0
    if t and stamp ~= f.stamp then
      -- The first read may be a file left by the last session: wait until it changes.
      if f.stamp ~= nil then f.age = 0 end
      f.stamp = stamp
    end
    M[name] = t and f.age < f.limit and t or nil
  end
  if at ~= #ORDER then return end
  M.session, M.multiplayer = C().session(), C().multiplayer()
  M.updateFrameGen(round)
  round = 0
end

-- Reflex makes the game wait, so that a frame starts as late as possible. On its own accord only while Frame Warp uses that.
local function reflex()
  local mode = C().get('reflex', 'mode')
  if M.multiplayer then return 'off' end
  if mode ~= 'auto' then return mode end
  return C().get('warp', 'enabled') and not extensions.pfs_split.resting and M.warp and M.warp.wants ~= false and 'on' or 'off'
end
-- The driver is only asked for GPU use, memory and latency while somebody sees them.
local function watched() return C().get('overlay', 'enabled') or extensions.pfs_menu.isOpen() end
local told = ''

function M.write()
  local w, mp = C().get('warp'), M.multiplayer
  local advanced, seq = extensions.pfs_remote.advanced()
  told = reflex() .. tostring(watched())
  C().writeJson(SUITE_REQ, { reflex = reflex(), stats = watched(), updates = C().get('menu', 'updates') })
  C().writeJson(WARP_REQ, {
    enabled = w.enabled and not mp and not extensions.pfs_split.resting, reduction = w.reduction, edgeBlur = w.edgeBlur, clean = math.floor(w.clean + 0.5),
    withFrameGen = w.withFrameGen, mouseTurns = not w.followCamera, calibrate = calibrate, trace = trace,
    advanced = advanced, advancedSeq = seq,
  })
end

function M.requestWrite() writeIn = 0.05 end
-- Frame Warp writes the drawing steps of two frames to ReShade.log (to find where the game draws its UI).
function M.startTrace() trace = trace + 1; M.requestWrite() end
function M.startCalibration() calibrate = calibrate + 1; M.requestWrite() end

-- PC latency with and without what Frame Warp takes back. Nil without a reading.
function M.latency()
  local l = M.suite and tonumber(M.suite.pcLatencyMs)
  if not l or l <= 0 then return nil end
  local lead = M.warp and M.warp.warping and tonumber(M.warp.leadMs) or 0
  return l, math.max(0, math.min(lead, l)), l - math.max(0, math.min(lead, l))
end

-- Rebuilds the picture chain by leaving the display mode for two seconds, which clears a stuck queue.
local modeBack, modeIn = nil, 0
function M.unstick()
  if modeBack then return end
  modeBack, modeIn = C().game('GraphicDisplayModes') or 'Borderless', 2
  C().setGame('GraphicDisplayModes', modeBack == 'Window' and 'Borderless' or 'Window')
  if core_settings_graphic then core_settings_graphic.applyGraphicsState() end
end
local function restoreMode(dt)
  if not modeBack then return end
  modeIn = modeIn - dt
  if modeIn > 0 then return end
  local mode = modeBack
  modeBack = nil
  C().setGame('GraphicDisplayModes', mode)
  if core_settings_graphic then core_settings_graphic.applyGraphicsState() end
end

-- BeamMP leaves the mods it switched off that way. The ones that were on are written down when a session starts and switched
-- on again after it. If the game is closed on the server, the suite's setup does that before the next start.
local OFF = '/settings/perfsuite/beammp.json'
local joined = false
local function modList() local t = C().readJson('/mods/db.json') return t and type(t.mods) == 'table' and t.mods or {} end
local function followSession()
  local now = C().session()
  if now == joined then return end
  joined = now
  if now then
    local on, mods = {}, modList()
    for _, name in ipairs({ 'beamng_perfsuite', 'beamrt' }) do if mods[name] and mods[name].active then on[#on + 1] = name end end
    if #on > 0 then C().writeJson(OFF, { off = on }) end
    return
  end
  local t, mods = C().readJson(OFF), modList()
  for _, name in ipairs(t and t.off or {}) do
    if mods[name] and not mods[name].active then
      C().log('I', 'Switching ' .. name .. ' on again after BeamMP')
      pcall(core_modmanager.activateMod, name)
    end
  end
  if t then C().writeJson(OFF, { off = {} }) end
end

-- What setup's update check found, for the menu: { state, version, text }. Said once after an update.
M.update = nil
local UPDATE, updateIn = '/settings/perfsuite/update.json', 1
local function followUpdate(dt)
  updateIn = updateIn - dt
  if updateIn > 0 then return end
  updateIn = 10
  M.update = C().readJson(UPDATE)
  local u = M.update
  if not u or u.state ~= 'installed' then return end
  guihooks.trigger('toastrMsg', { type = 'info', title = 'Performance Suite', msg = 'Updated to ' .. C().VERSION .. '.' })
  C().writeJson(UPDATE, { state = 'seen', version = u.version, text = '' })
end

local wasMp, every = false, 0.125
function M.tick(dt)
  restoreMode(dt)
  followSession()
  followUpdate(dt)
  readIn = readIn - dt
  if readIn <= 0 then
    M.read(every - readIn)
    -- With nothing on the screen that shows them, once a second for each file is enough.
    every = watched() and 0.125 or 0.25
    if not writeIn and told ~= reflex() .. tostring(watched()) then M.requestWrite() end
    readIn = every
    if M.multiplayer ~= wasMp then
      wasMp = M.multiplayer
      M.requestWrite()
      C().log('I', wasMp and 'This server doesn\'t hand out the suite\'s mod: the suite is off' or 'The suite is on again')
      extensions.pfs_lod.apply()
    end
  end
  if writeIn then
    writeIn = writeIn - dt
    if writeIn <= 0 then writeIn = nil; M.write() end
  end
end

function M.onExtensionLoaded()
  C().onChange('status', function(section) if section == 'warp' or section == 'reflex' or section == 'overlay' or section == 'menu' then M.requestWrite() end end)
end

return M
