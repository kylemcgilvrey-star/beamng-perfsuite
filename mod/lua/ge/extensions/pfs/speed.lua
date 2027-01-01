-- BeamNG Performance Suite: finds out what costs frames on this PC. It switches one thing at a time off or down, measures the
-- frames the game renders, and puts everything back. The list then says how much each of them is worth, here and now.
local M = {}
local function C() return extensions.pfs_core end
local function S() return extensions.pfs_status end
local function R() return extensions.pfs_remote end

local KEEP = '/settings/perfsuite/speedtest.json'   -- what to put back, should the game end in the middle
local SETTLE, MEASURE = 3, 4

-- Every way to change something: how it is read, and how it is set.
local WAYS = {
  rt = { function() return R().get('rt', 'enabled') end, function(v) R().set('rt', 'enabled', v) end },
  warp = { function() return C().get('warp', 'enabled') end, function(v) C().set('warp', 'enabled', v) end },
  fg = { function() return tonumber(C().zip('fg')) end, function(v) C().setZip('fg', v) end },
  nr = { function() return C().zip('nr') end, function(v) R().setDlssMode(v and '5' or '4.5') end },
  res = { function() return tonumber(C().game('GraphicUpscalingQuality')) end, function(v) C().setGame('GraphicUpscalingQuality', v) end },
  lod = { function() local l = C().get('lod') return { l.preset, l.mesh, l.grassDistance, l.drawDistance } end, function(v)
    if v == 'Performance' then return C().applyLodPreset(v) end
    for i, k in ipairs({ 'preset', 'mesh', 'grassDistance', 'drawDistance' }) do C().set('lod', k, v[i]) end
  end },
}
-- { way, value to try, what it is called, the button's text, whether there is anything to try }
local STEPS = {
  { 'rt', false, 'Ray tracing', 'Turn off', function() return S().rt and S().rt.drawing == true end },
  { 'nr', false, 'DLSS 5', 'Use DLSS 4.5', function() return C().hasZip() and C().zip('nr') == true end },
  { 'fg', 0, 'Frame generation', 'Turn off', function() return C().hasZip() and (tonumber(C().zip('fg')) or 0) > 1 end },
  { 'warp', false, 'Frame Warp', 'Turn off', function() return S().warp ~= nil and C().get('warp', 'enabled') end },
  { 'res', 0.5, 'Render resolution above 50%', 'Use 50%', function() return C().dlssPicked() and (tonumber(C().game('GraphicUpscalingQuality')) or 0) > 0.52 end },
  { 'lod', 'Performance', 'Detail and draw distance', 'Use Performance', function() return C().get('lod', 'enabled') and C().get('lod', 'preset') ~= 'Performance' end },
}
M.STEPS = STEPS

M.results = nil     -- { fps = as it is, ms, list = { { name, fps, gain (ms), step } }, cpu }
M.error = nil
local run, kept

function M.running() return run ~= nil end
function M.progress() return run and (run.at + (run.t / (SETTLE + MEASURE))) / (#run.steps + 1) or 0, run and (run.at == 0 and 'as it is now' or run.steps[run.at][3]) end

local function putBack()
  if not kept then return end
  local k = kept
  kept = nil
  pcall(WAYS[k.way][2], k.value)
  C().writeJson(KEEP, {})
end
function M.stop(why) run = nil; putBack(); M.error = why end

local function begin(at)
  run.at, run.t, run.sum, run.n, run.cpu = at, 0, 0, 0, 0
  if at == 0 then return end
  local s = run.steps[at]
  kept = { way = s[1], value = WAYS[s[1]][1]() }
  C().writeJson(KEEP, kept)
  WAYS[s[1]][2](s[2])
end

function M.start()
  if run then return end
  M.error, M.results = nil, nil
  if S().multiplayer or extensions.pfs_split.views > 0 then M.error = 'Not on a server or in split screen.' return end
  run = { steps = {}, list = {} }
  for _, s in ipairs(STEPS) do if s[5]() then run.steps[#run.steps + 1] = s end end
  begin(0)
end

-- Takes one of the findings over for good.
function M.use(step) if not run then WAYS[step[1]][2](step[2]) end end

function M.tick(dt)
  if not run or dt <= 0 then return end
  if S().session and S().multiplayer then return M.stop('Stopped: a server was joined.') end
  run.t = run.t + dt
  if run.t <= SETTLE then return end
  run.sum, run.n = run.sum + dt, run.n + 1
  run.cpu = run.cpu + (C().var('$fps::cpuTime') or 0)
  if run.t < SETTLE + MEASURE then return end
  local ms, cpu = run.sum / run.n * 1000, run.cpu / run.n
  if run.at == 0 then run.ms, run.cpuMs = ms, cpu
  else
    local s = run.steps[run.at]
    run.list[#run.list + 1] = { name = s[3], fps = 1000 / ms, gain = run.ms - ms, step = s }
  end
  putBack()
  if run.at < #run.steps then return begin(run.at + 1) end
  table.sort(run.list, function(a, b) return a.gain > b.gain end)
  M.results = { fps = 1000 / run.ms, ms = run.ms, cpu = run.cpuMs, list = run.list }
  run = nil
  for _, l in ipairs(M.results.list) do C().log('I', string.format('Speed test: %s costs %.1f ms of %.1f', l.name, l.gain, M.results.ms)) end
end

function M.onExtensionLoaded()
  local k = C().readJson(KEEP)
  if k and WAYS[k.way] and k.value ~= nil then
    if k.way == 'rt' then M.later = k else kept = k; putBack() end   -- BeamRT has to be there to take it
  end
end
-- Called every frame by main.lua until it is done.
function M.recover()
  if M.later and R().ready('rt') then kept, M.later = M.later, nil; putBack() end
end
function M.onExit() M.stop() end

return M
