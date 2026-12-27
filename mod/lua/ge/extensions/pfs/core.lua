-- BeamNG Performance Suite: settings, the game's own settings, and small helpers.
local M = {}

M.VERSION = '@VERSION@'
M.DIR = '/settings/perfsuite/'
M.FILE = M.DIR .. 'suite.json'

-- default, then either { min, max }, a list of allowed values or the pattern a text has to match
local SCHEMA = {
  menu = {
    tab = { 'dlss', { 'dlss', 'rt', 'warp', 'lod', 'overlay', 'sound', 'cold', 'wheel', 'tires', 'help' } },
    opacity = { 0.94, min = 0.5, max = 1 },
    scale = { 1, min = 0.75, max = 1.75 },
    keyFallback = { true },
    greeted = { false },
    updates = { true }, -- setup looks for a newer version when the game starts and installs it after the game closes
  },
  dlss = {
    model = { 0, min = 0, max = 4 }, -- the upscaler's model while DLSS 5 is off. 0 what suits the card, else BeamRT's numbers: 1 DLSS 4.5, 2 M, 3 L, 4 DLSS 4
  },
  reflex = {
    mode = { 'on', { 'off', 'on', 'boost' } },
  },
  warp = {
    enabled = { true },
    reduction = { 0.5, min = 0, max = 1 },
    edgeBlur = { 1.5, min = 0, max = 2 },
    clean = { 2, min = 0, max = 2 },
    withFrameGen = { true },
    followCamera = { true }, -- mouse turns follow the game's camera instead of raw mouse counts
  },
  lod = {
    enabled = { true },
    preset = { 'Game', { 'Performance', 'Game', 'Quality', 'Ultra', 'Custom' } },
    mesh = { 1, min = 0.25, max = 4 },
    grassDistance = { 1, min = 0.25, max = 3 },
    drawDistance = { 1, min = 0.05, max = 2 },
  },
  overlay = {
    enabled = { true },
    corner = { 'topright', { 'topleft', 'topright', 'bottomleft', 'bottomright' } },
    rendered = { true }, shown = { true }, frametime = { true }, latency = { true },
    gpu = { true }, vram = { true }, cpu = { true }, graph = { true },
  },
  sound = { -- the engine sound made in the hub. Its script reads the same names
    enabled = { true },
    match = { true }, -- an engine made by the hub plays its own
    every = { false }, -- in every petrol car, not only in those below
    cars = { '', match = '^[%w_%-%. |]*$' }, -- the models that were switched on: |one|another|
    pick = { 1, min = 1, max = 20 }, -- its place in the mod's list
    volume = { 1, min = 0, max = 1 }, -- the game plays engines at 0 dB at most
    pops = { 0.8, min = 0, max = 1 },
    bangs = { 1, min = 0, max = 2 },
    diesel = { false },
  },
  cold = { -- how engines start. pfsCold.lua in the cars reads the same names
    enabled = { true },
    hard = { 1, min = 0, max = 2 }, -- how much cold and standing count
    volume = { 1, min = 0, max = 2 }, -- of the starter
    battery = { true },
    keep = { true }, -- a car stays as warm as it was left, over a reset and until the next time
    off = { true }, -- in free roam a car arrives with its engine off
    sound = { true }, -- recordings of starters, where a mod brings them
  },
  tires = { -- what each car's tires are made of is in tires.json. pfsTires.lua in the cars reads the same names
    enabled = { true },
    heat = { true }, -- temperature changes grip and pressure
    wear = { 1, min = 0, max = 50 }, -- times the real speed
    warm = { false }, -- tires start at their best temperature
    water = { true }, -- aquaplaning
  },
  wheel = { -- force feedback, on top of the game's own settings. pfsWheel.lua in the cars reads the same names
    enabled = { true },
    tyres = { 1, min = 0, max = 3 }, -- the car's own forces
    parkingOwn = { false },
    parking = { 0.3, min = 0, max = 1.5 }, -- the strength while standing, next to that at speed
    fullSpeed = { 5, min = 1, max = 60 }, -- km/h from which it is all there. 5 is the game's
    limit = { 1, min = 0.1, max = 1 }, -- of the largest force
    compress = { 0.9, min = 0.3, max = 1 }, -- where peaks start to be rounded off. 0.9 is the game's
    light = { 0, min = 0, max = 1 }, -- lighter when the front tyres slide
    engine = { 0, min = 0, max = 1 }, road = { 0, min = 0, max = 1 }, slide = { 0, min = 0, max = 1 }, abs = { 0, min = 0, max = 1 }, -- vibrations
    cars = { '', match = '^[%w_%-%. |=]*$' }, -- models with a strength of their own: |etk800=1.20|pickup=0.80|
  },
}
M.SCHEMA = SCHEMA

M.LOD_PRESETS = {
  Performance = { mesh = 0.6, grassDistance = 0.7, drawDistance = 0.8 },
  Game = { mesh = 1, grassDistance = 1, drawDistance = 1 },
  Quality = { mesh = 1.5, grassDistance = 1.3, drawDistance = 1 },
  Ultra = { mesh = 2.5, grassDistance = 1.75, drawDistance = 1.25 },
}

function M.log(level, msg) log(level, 'PerfSuite', tostring(msg)) end

-- ImGui treats text as a printf format.
function M.esc(s) return (tostring(s):gsub('%%', '%%%%')) end

-- ---------------------------------------------------------------- files

function M.readJson(path)
  if not FS:fileExists(path) then return nil end
  local ok, t = pcall(jsonReadFile, path)
  if ok and type(t) == 'table' then return t end
end

function M.writeJson(path, data)
  if not FS:directoryExists(M.DIR) then FS:directoryCreate(M.DIR, true) end
  return (pcall(jsonWriteFile, path, data, true))
end

-- ---------------------------------------------------------------- settings

local function clean(spec, v)
  local def = spec[1]
  if type(v) ~= type(def) then return def end
  if type(def) == 'number' then
    if v ~= v then return def end
    return math.max(spec.min, math.min(spec.max, v))
  end
  if type(def) == 'string' then
    if spec.match then return v:find(spec.match) and v or def end
    for _, c in ipairs(spec[2]) do if c == v then return v end end
    return def
  end
  return v
end

M.data = nil
local listeners, saveIn = {}, nil

function M.load()
  local raw = M.readJson(M.FILE) or {}
  M.data = {}
  for section, keys in pairs(SCHEMA) do
    M.data[section] = {}
    for key, spec in pairs(keys) do
      M.data[section][key] = clean(spec, type(raw[section]) == 'table' and raw[section][key] or nil)
      if type(spec[1]) == 'boolean' and type(raw[section]) == 'table' and raw[section][key] == false then M.data[section][key] = false end
    end
  end
end

function M.save()
  saveIn = nil
  if M.data then M.writeJson(M.FILE, M.data) end
end

function M.get(section, key)
  if not M.data then M.load() end
  if key then return M.data[section][key] end
  return M.data[section]
end

local function notify(section, key)
  for _, f in pairs(listeners) do pcall(f, section, key) end
end

function M.set(section, key, value)
  if not M.data then M.load() end
  value = clean(SCHEMA[section][key], value)
  if M.data[section][key] == value then return end
  M.data[section][key] = value
  saveIn = 0.5
  notify(section, key)
end

-- One listener per name, so a Lua reload never leaves two.
function M.onChange(name, f) listeners[name] = f end

function M.applyLodPreset(name)
  local p = M.LOD_PRESETS[name]
  if not p then return end
  for k, v in pairs(p) do M.data.lod[k] = v end
  M.data.lod.preset = name
  saveIn = 0.5
  notify('lod')
end

function M.tick(dt)
  if saveIn then
    saveIn = saveIn - dt
    if saveIn <= 0 then M.save() end
  end
end

-- ---------------------------------------------------------------- the game's settings and variables

function M.game(key)
  local ok, v = pcall(settings.getValue, key)
  if ok then return v end
end

-- What the game's own Options menu calls: saves, applies, and tells every mod.
function M.setGame(key, value) return (pcall(settings.setState, { [key] = value })) end

function M.var(name)
  local ok, v = pcall(VariableRegistry.get, name)
  if ok then return tonumber(v) end
end

function M.setVar(name, value) return (pcall(VariableRegistry.set, name, value)) end

M.ZIP = {
  nr = 'BeamNGNativeNR', strength = 'BeamNGNativeNRStrength', scale = 'BeamNGNativeNRScale', style = 'BeamNGNativeNRStyle',
  model = 'BeamNGNativeNRModel', library = 'BeamNGNativeNRLibrary', fg = 'BeamNGNativeFG', fgMode = 'BeamNGNativeFGMode',
  fgReflex = 'BeamNGNativeFGReflex', fgTarget = 'BeamNGNativeFGTarget', fgWheel = 'BeamNGNativeFGWheelStability',
}
function M.zip(role) return M.game(M.ZIP[role]) end
function M.setZip(role, value) return M.setGame(M.ZIP[role], value) end
function M.hasZip() return rawget(_G, 'beamngNativeController') ~= nil and M.zip('fg') ~= nil end

function M.dlssPicked() return M.game('GraphicAntialiasType') == 'dlss' or tonumber(M.game('GraphicAntialias')) == 4 end
function M.hdrOn() return M.game('GraphicHDREnabled') == true end

-- True on a BeamMP server, or while joining one. Read with rawget: indexing `extensions` would load an extension.
function M.session()
  local mp = rawget(_G, 'MPCoreNetwork')
  if not mp then return false end
  for _, f in ipairs({ 'isMPSession', 'isGoingMPSession' }) do
    if type(mp[f]) == 'function' then
      local ok, v = pcall(mp[f])
      if ok and v then return true end
    end
  end
  return false
end
-- BeamMP switches off every mod the server doesn't hand out. What is loaded already would go on running, so the suite asks
-- as well: it stays on only where the server hands out its zip.
function M.allowed(zip)
  local mods = rawget(_G, 'MPModManager')
  local ok, v = pcall(function() return mods.isModAllowed('multiplayer' .. zip) end)
  return ok and v == true
end
function M.multiplayer() return M.session() and not M.allowed('beamng_perfsuite') end

function M.onExtensionLoaded() M.load() end

return M
