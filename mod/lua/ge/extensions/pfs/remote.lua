-- BeamNG Performance Suite: settings that live in the add-ons, BeamRT and Frame Warp's advanced ones.
-- The add-on's own file is the truth: the menu shows what the add-on reports and sends only what was changed. Changes are
-- collected until the add-on answers with their number, so none is lost when several come quickly.
local M = {}
local function C() return extensions.pfs_core end
local function S() return extensions.pfs_status end

local RT_REQ = '/settings/beamrt/menu_request.json'

-- pending: changes not answered yet. age: since the last send
local function box() return { pending = {}, seq = nil, last = 0, sendIn = nil, age = 0 } end
local boxes = { rt = box(), warp = box() }

local function source(name)
  if name == 'rt' then
    local r = S().rt
    if r and type(r.settings) == 'table' then return r.settings, r.options or {}, r.menuSeq end
  else
    local w = S().warp
    if w and type(w.advanced) == 'table' then return w.advanced, nil, w.advancedSeq end
  end
end

function M.ready(name) return source(name) ~= nil end
function M.get(name, key)
  local v = boxes[name].pending[key]
  if v ~= nil then return v end
  local a, b = source(name)
  if not a then return nil end
  if a[key] ~= nil then return a[key] end
  return b and b[key]
end
function M.set(name, key, value)
  local b = boxes[name]
  if M.get(name, key) == value then return end
  if key == 'preset' then b.pending = {} end   -- a preset replaces what was changed before it
  b.pending[key] = value
  b.sendIn = b.sendIn or 0.1
  b.seq = nil
end

local function number(b, seen)
  -- Text, because not every JSON writer keeps all digits of a large number.
  b.last = math.max(os.time(), b.last + 1, (tonumber(seen) or 0) + 1)
  return string.format('%d', b.last)
end
function M.advanced() local b = boxes.warp return b.sent or {}, b.seq or '' end

local function send(name, b, seen)
  b.seq, b.age, b.sendIn = number(b, seen), 0, nil
  if name == 'rt' then C().writeJson(RT_REQ, { seq = b.seq, set = b.pending })
  else
    b.sent = {}
    for k, v in pairs(b.pending) do b.sent[k] = v end
    S().requestWrite()
  end
end

-- ---------------------------------------------------------------- the DLSS model

-- DLSS picks its model when it starts. Moving the render resolution by one percent and back makes the game start it again.
local MODEL_TRIES = 2
local nudge = { back = nil, to = nil, left = 0, wait = 0, tries = 0, model = nil }
M.nudge = nudge
local function restore()
  if nudge.back and math.abs((tonumber(C().game('GraphicUpscalingQuality')) or 0) - nudge.to) < 0.001 then C().setGame('GraphicUpscalingQuality', nudge.back) end
  nudge.back = nil
end
-- 'active', 'starting' (being changed), 'waiting' (DLSS isn't running), 'old' (the DLL has no such model), 'restart' (needs a restart), nil: unknown
function M.modelState()
  local r = S().rt
  if not r or type(r.dlss) ~= 'table' then return nil end
  local want = tonumber(M.get('rt', 'dlssModel')) or 0
  if r.dlss.old and want >= 1 and want <= 3 then return 'old' end
  if tonumber(r.dlss.asked) == want then return 'active' end
  if nudge.back then return 'starting' end
  if not r.dlss.running or not C().dlssPicked() then return 'waiting' end
  return nudge.model == want and nudge.tries >= MODEL_TRIES and nudge.wait <= 0 and 'restart' or 'starting'
end
-- Either DLSS 5 or DLSS 4.5, never both. DLSS 5 works on an upscaled picture, so the lighter DLSS 4 model upscales for it.
function M.dlssMode() return C().hasZip() and C().zip('nr') == true and '5' or '4.5' end
function M.setDlssMode(mode)
  if C().hasZip() then C().setZip('nr', mode == '5') end
  M.keepModel()
end
-- NVIDIA made the DLSS 4.5 models for RTX 40 and newer. RTX 20 and 30 cards have no FP8 and lose much of the gain with them.
function M.olderCard() local g = S().suite and S().suite.gpu local n = g and tonumber(g.series) or 0 return n == 20 or n == 30 end
function M.model45()
  local m = C().get('dlss', 'model')
  if m ~= 0 then return m end
  return M.olderCard() and 4 or 1
end
-- Also follows when DLSS 5 is switched in its own mod.
function M.keepModel()
  if M.get('rt', 'dlssModel') == nil then return end
  M.set('rt', 'dlssModel', M.dlssMode() == '5' and 4 or M.model45())
end

local function tickModel(dt)
  if nudge.back then
    nudge.left = nudge.left - dt
    if nudge.left <= 0 then restore(); nudge.wait = 6 end
    return
  end
  nudge.wait = nudge.wait - dt
  local want = M.get('rt', 'dlssModel')
  if want ~= nudge.model then nudge.model, nudge.tries, nudge.wait = want, 0, math.max(nudge.wait, 2) return end
  if S().multiplayer or nudge.wait > 0 or nudge.tries >= MODEL_TRIES or next(boxes.rt.pending) or M.modelState() ~= 'starting' then return end
  local q = tonumber(C().game('GraphicUpscalingQuality'))
  if not q then return end
  nudge.tries, nudge.back, nudge.left = nudge.tries + 1, q, 1.5
  nudge.to = q > 0.5 and q - 0.01 or q + 0.01
  C().setGame('GraphicUpscalingQuality', nudge.to)
  C().log('I', 'Starting DLSS again for the chosen model')
end

function M.tick(dt)
  for name, b in pairs(boxes) do
    local a, _, seen = source(name)
    b.age = b.age + dt
    if a then
      if b.seq and seen == b.seq then
        b.seq = nil
        if next(b.pending) then
          b.pending = {}
          if name == 'warp' then b.sent = {}; S().requestWrite() end   -- so the next start doesn't apply them again
        end
      elseif b.seq and next(b.pending) and b.age > 3 then b.sendIn = 0 end   -- no answer: once more
      if b.sendIn then
        b.sendIn = b.sendIn - dt
        if b.sendIn <= 0 then send(name, b, seen) end
      end
    elseif b.age > 10 then b.pending, b.seq, b.sendIn = {}, nil, nil end   -- the add-on is gone
  end
  M.keepModel()
  tickModel(dt)
end

function M.onExit() restore() end

return M
