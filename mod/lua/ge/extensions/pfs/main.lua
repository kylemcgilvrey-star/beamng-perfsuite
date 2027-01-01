-- BeamNG Performance Suite: entry point.
local M = {}
local function C() return extensions.pfs_core end

M.errors = {} -- newest error per part
local failures, clock, lastToggle = {}, 0, -1

-- One failing part never stops the game or the other parts; after 20 errors it is left alone.
local function guard(name, f, ...)
  if (failures[name] or 0) >= 20 then return end
  local ok, err = pcall(f, ...)
  if not ok then
    failures[name] = (failures[name] or 0) + 1
    M.errors[name] = tostring(err)
    C().log('E', name .. ': ' .. tostring(err))
  end
end

function M.toggleMenu(source)
  -- The input action and the ImGui check can both see one key press.
  if clock - lastToggle < 0.25 then return end
  lastToggle = clock
  guard('menu', extensions.pfs_menu.toggle)
  C().log('I', 'Menu ' .. (extensions.pfs_menu.isOpen() and 'opened' or 'closed') .. ' (' .. tostring(source) .. ')')
end

local function message(text) guihooks.message(text, 3, 'perfsuite') end

function M.toggleWarp()
  local on = not C().get('warp', 'enabled')
  C().set('warp', 'enabled', on)
  message('Frame Warp ' .. (not on and 'off' or extensions.pfs_split.resting and 'on, but it rests until the split screen ends' or 'on'))
end

function M.toggleOverlay() C().set('overlay', 'enabled', not C().get('overlay', 'enabled')) end

-- Some screens keep keys from the input actions; ImGui still sees them. Shift+F3 is ReShade's.
local function pollKey()
  local im = ui_imgui
  if not C().get('menu', 'keyFallback') or not im.Key_F3 then return end
  local io = im.GetIO()
  if io.KeyShift or io.KeyCtrl or io.KeyAlt then return end
  if im.IsKeyPressed(im.Key_F3, false) then M.toggleMenu('key check') end
end

-- A server hands the mod to everyone on it. Without the add-on there is nothing to show them unless they press F3.
local function guest() local s = extensions.pfs_status return s.session and not s.suite end

function M.onUpdate(dtReal, _, dtRaw)
  local dt = dtRaw or dtReal or 0
  clock = clock + dt
  guard('key', pollKey)
  guard('settings', C().tick, dt)
  guard('status', extensions.pfs_status.tick, dt)
  guard('add-on settings', extensions.pfs_remote.tick, dt)
  guard('control tool', extensions.pfs_control.tick, dt)
  guard('split screen', extensions.pfs_split.tick, dt)
  guard('lod', extensions.pfs_lod.tick, dt)
  guard('force feedback', extensions.pfs_wheel.tick, dt)
  guard('tires', extensions.pfs_tires.tick, dt)
  guard('stats', extensions.pfs_overlay.push, dt)
  guard('speed test', extensions.pfs_speed.recover)
  guard('speed test', extensions.pfs_speed.tick, dt)
  if not guest() then guard('overlay', extensions.pfs_overlay.render) end
  guard('menu', extensions.pfs_menu.render, dt)
end

function M.onClientPostStartMission()
  guard('lod', extensions.pfs_lod.onLevel)
  if not C().get('menu', 'greeted') and not guest() then
    C().set('menu', 'greeted', true)
    guihooks.trigger('toastrMsg', { type = 'info', title = 'Performance Suite', msg = 'Press F3 for the menu. Change the key in Options > Controls.' })
  end
end

function M.onExtensionLoaded()
  -- The game reads input files before mods mount; tell it about ours.
  local path = '/lua/ge/extensions/core/input/actions/pfs.json'
  guard('keys', function()
    if core_input_actions and core_input_actions.onFileChanged then core_input_actions.onFileChanged(path) end
    if core_input_bindings and core_input_bindings.onFileChanged then core_input_bindings.onFileChanged(path) end
  end)
  extensions.pfs_status.requestWrite()
  C().log('I', 'Performance Suite ' .. C().VERSION .. ' loaded')
end

local function leave()
  guard('speed test', extensions.pfs_speed.onExit)   -- first: it puts settings back
  guard('save', C().save)
  guard('add-on settings', extensions.pfs_remote.onExit)
  guard('force feedback', extensions.pfs_wheel.onExit)
  guard('tires', extensions.pfs_tires.onExit)
  guard('lod', extensions.pfs_lod.restore)
  guard('control tool', extensions.pfs_control.onExit)
end
M.onExtensionUnloaded, M.onExit, M.onPreExit = leave, leave, leave

return M
