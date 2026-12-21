-- BeamNG Performance Suite: level of detail and draw distance.
-- Every value is a multiple of what the game or the map set, and goes back to that when the suite is off.
local M = {}
local function C() return extensions.pfs_core end

-- 'inverse': the game's variable means "less detail" when it is larger.
M.knobs = {
  { id = 'mesh', var = '$pref::TS::detailAdjust', label = 'Object detail',
    hint = 'How far away buildings, trees, props and vehicles keep their detailed models.' },
  { id = 'terrain', var = '$pref::Terrain::lodScale', inverse = true, label = 'Terrain detail',
    hint = 'How far away the ground keeps its fine shape.' },
  { id = 'grassDistance', class = 'GroundCover', fields = { 'radius', 'dissolveRadius', 'shapeCullRadius' }, label = 'Grass distance',
    hint = 'How far away grass and small plants are drawn.' },
  { id = 'drawDistance', class = 'LevelInfo', fields = { 'visibleDistance' }, label = 'Draw distance',
    hint = 'How far away the map is drawn at all.' },
}
M.state = {}          -- knob id -> { base, applied }, shown in the menu
local varBase = {}    -- variable -> { base, applied }
local fieldBase = {}  -- object name .. field -> original number
local watchIn = 2

local function active() return C().get('lod', 'enabled') and not extensions.pfs_status.multiplayer end

local function same(a, b) return a and b and math.abs(a - b) <= 1e-4 * math.max(1, math.abs(b)) end

local function applyVar(knob, factor)
  local cur = C().var(knob.var)
  if not cur then return nil end
  local v = varBase[knob.var]
  -- A value that isn't ours is the game's (its graphics options changed it): the new base.
  if not v then v = { base = cur }; varBase[knob.var] = v
  elseif v.applied and not same(cur, v.applied) then v.base, v.applied = cur, nil
  elseif not v.applied then v.base = cur end
  local target = knob.inverse and v.base / factor or v.base * factor
  if same(factor, 1) then
    if v.applied then C().setVar(knob.var, v.base) end
    v.applied = nil
  elseif C().setVar(knob.var, target) then
    v.applied = C().var(knob.var) or target
  end
  return { base = v.base, applied = v.applied or v.base }
end

local function applyFields(knob, factor)
  local out
  for _, name in ipairs(scenetree.findClassObjects(knob.class) or {}) do
    local obj = scenetree.findObject(name)
    if obj then
      for _, field in ipairs(knob.fields) do
        local key = name .. '|' .. field
        if fieldBase[key] == nil then fieldBase[key] = tonumber(obj:getField(field, 0)) or false end
        local base = fieldBase[key]
        if base and base > 0 then
          local target = base * factor
          if not same(tonumber(obj:getField(field, 0)), target) then
            obj:setField(field, 0, tostring(target))
            pcall(function() obj:postApply() end)
          end
          out = out or { base = base, applied = target }
        end
      end
    end
  end
  return out
end

function M.apply()
  local on = active()
  for _, knob in ipairs(M.knobs) do
    local factor = on and C().get('lod', knob.id) or 1
    local ok, st = pcall(knob.var and applyVar or applyFields, knob, factor)
    if not ok then C().log('W', 'LOD ' .. knob.id .. ': ' .. tostring(st)); st = nil end
    M.state[knob.id] = st
  end
end

function M.restore()
  for var, v in pairs(varBase) do
    if v.applied then C().setVar(var, v.base); v.applied = nil end
  end
  for _, knob in ipairs(M.knobs) do if knob.fields then pcall(applyFields, knob, 1) end end
end

-- The game sets these again when its graphics options change.
function M.tick(dt)
  watchIn = watchIn - dt
  if watchIn > 0 then return end
  watchIn = 2
  for var, v in pairs(varBase) do
    if v.applied and not same(C().var(var), v.applied) then M.apply() return end
  end
end

function M.onLevel() fieldBase = {}; M.apply() end

function M.onExtensionLoaded()
  C().onChange('lod', function(section) if section == 'lod' then M.apply() end end)
  M.apply()
end

return M
