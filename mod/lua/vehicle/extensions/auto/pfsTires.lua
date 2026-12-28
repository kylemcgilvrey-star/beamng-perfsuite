-- BeamNG Performance Suite: tires while driving. Heat, pressure, wear, wet roads, snow and ice, and changes from the menu.
-- What the tire is made of comes with the car's data (v.data.pfsTires, from pfs/tires.lua). A car whose tires nobody changed is left alone.
local M = {}

local SETTINGS = '/settings/perfsuite/suite.json'
local set = { heat = true, wear = 1, warm = false, water = true }
local KELVIN, AIR = 273.15, 101325
local STEP = 0.05          -- seconds between two looks at the tires

-- The game's numbers for what is on the ground
local WET, SLIPPERY, ICE, SNOW = 11, 12, 21, 22
local LOOSE = { [14] = true, [15] = true, [16] = true, [17] = true, [18] = true, [19] = true, [20] = true }

local tires, failed, on, clock, again = {}, false, false, 0, false

local function clamp(v, lo, hi) return math.max(lo, math.min(hi, v)) end
local function number(v, other) if type(v) == 'number' and v == v and math.abs(v) < math.huge then return v end return other end
local function ramp(v, from, to) local x = clamp((v - from) / (to - from), 0, 1) return x * x * (3 - 2 * x) end

local function outside() return clamp(number(obj:getEnvTemperature(), 293.15) - KELVIN, -60, 70) end

local function fresh(t)
  local start = set.heat and set.warm and t.now.opt or outside()
  t.cold = outside()
  t.skin, t.core, t.worn, t.ground, t.grip, t.hydro = start, start, 0, nil, 1, 0
end

-- ---------------------------------------------------------------- the game's nodes, beams and air

local function grip(t, f)
  for _, n in ipairs(t.nodes) do obj:setNodeFrictionSlidingCoefs(n[1], n[2] * f, n[3] * f) end
  t.written = f
end

local function beams(list, spring, damp, stretch)
  for _, cid in pairs(list or {}) do
    local b = v.data.beams[cid]
    if b and type(b.beamSpring) == 'number' and type(b.beamDamp) == 'number' then
      local more, slow = -1, -1   -- as they are
      if type(b.springExpansion) == 'number' then more, slow = b.springExpansion * stretch, number(b.dampExpansion, b.beamDamp) * damp end
      obj:setBeamSpringDamp(cid, b.beamSpring * spring, b.beamDamp * damp, more, slow)
    end
  end
end
local function stiffness(t)
  local k, d, k0, d0 = t.now.k, t.now.d, t.made.k, t.made.d
  local w = t.data
  beams(w.sideBeams, k.side / k0.side, d.side / d0.side, k.stretch / k0.stretch)
  beams(w.reinfBeams, k.reinf / k0.reinf, d.reinf / d0.reinf, k.reinf / k0.reinf)
  beams(w.treadBeams, k.tread / k0.tread, d.tread / d0.tread, 1)
  beams(w.peripheryBeams, k.periphery / k0.periphery, d.periphery / d0.periphery, 1)
end

-- Next to what is in there, so that a car that inflates its tires itself goes on doing so
local function air(t, pascal)
  if not t.air or math.abs(pascal / t.pascal - 1) < 0.002 then return end
  obj:setGroupPressure(t.air, math.max(number(obj:getGroupPressure(t.air), t.pascal) * pascal / t.pascal, AIR))
  t.pascal = pascal
end

local function whole(t) return not (t.wheel.isBroken or t.wheel.isTireDeflated or t.wheel.isPunctured) end

-- ---------------------------------------------------------------- physics

-- Two layers: the outer two millimetres of the tread, which sliding heats, and the rest, which bending heats
local function heat(t, dt, load, speed, slip, wet, loose)
  local n = t.now
  local out = outside()
  local slide = n.dry * 0.85 * load * math.min(slip / math.max(0.04 * speed, 0.3), 1) * slip   -- W
  local kept = wet and 0.2 or loose and 0.15 or 0.5                                              -- the road takes the rest
  local bend = (0.0015 + 0.045 * n.loss) * load * speed
  local thick = math.max(n.depth - t.worn, 1) / 1000
  local inside = 0.25 * n.area / (thick * 0.5 + 0.002)                                          -- W/K, between the layers
  local wind = n.area * (6 + 1.8 * math.min(speed, 90))
  local pascal = math.max(t.pascal - AIR, 20000)
  local road = load / pascal * (speed > 0.5 and (wet and 5000 or 1000) or 150)
  local c = n.area * 0.002 * 1120 * 1900
  -- Solved for the end of the step, which can't overshoot
  t.skin = (t.skin + dt / c * (slide * kept + inside * t.core + (wind + road) * out)) / (1 + dt / c * (inside + wind + road))
  local rim = n.skin * (6 + 1.6 * math.min(speed, 90))
  c = n.mass * 1500
  t.core = (t.core + dt / c * (bend + inside * t.skin + rim * out)) / (1 + dt / c * (inside + rim))
  t.skin, t.core = clamp(t.skin, -60, 400), clamp(t.core, -60, 300)
  return slide
end
local function temperature(t) return 0.7 * t.skin + 0.3 * t.core end
local function warmth(t)
  local n, x = t.now, temperature(t)
  if x < n.opt then local y = (n.opt - x) / n.cold return 1 - n.chill * (1 - math.exp(-y * y)) end
  local y = (x - n.opt) / n.hot
  return 1 - n.melt * (1 - math.exp(-y * y))
end

local function look(t, dt)
  local n, w = t.now, t.wheel
  local load, slip = clamp(number(w.downForceRaw, 0), 0, 2e5), math.min(math.sqrt(number(w.lastSlip, 0) ^ 2 + number(w.lastSideSlip, 0) ^ 2), 100)
  local speed = math.min(math.abs(number(w.angularVelocity, 0) * number(w.radius, 0.3)), 150)
  local a, b = w.contactMaterialID1, w.contactMaterialID2
  local ground = t.ground
  if load > 1 and a and b and (a >= 0 or b >= 0) then
    ground = 0
    for _, m in ipairs({ a, b }) do if m == WET or m == ICE or m == SNOW or m == SLIPPERY or LOOSE[m] then ground = m end end
  elseif load <= 1 then slip = 0 end
  -- The studs of the suite's own karts are written by their own script when the ground changes; this has the last word.
  if ground ~= t.ground then t.ground, t.late = ground, 2 end

  local slide = 0
  if set.heat then slide = heat(t, dt, load, speed, slip, ground == WET, LOOSE[ground] or ground == SNOW)
  elseif load > 1 then slide = n.dry * 0.85 * load * math.min(slip / math.max(0.04 * speed, 0.3), 1) * slip end
  if set.wear > 0 and ground ~= ICE and ground ~= SNOW then
    local melting = set.heat and 1 + 3 * clamp((temperature(t) - n.opt - n.hot) / 40, 0, 1) or 1
    local rough = LOOSE[ground] and 0.4 or ground == WET and 0.4 or 1
    t.worn = math.min(t.worn + n.wear * slide * dt / 1e6 * 0.4 / n.area / (1 - math.min(n.void, 0.8)) * melting * rough * set.wear, n.depth)
  end

  local left = 1 - t.worn / n.depth
  local f = n.dry / t.made.dry * (1 + 0.167 * (1 - left))
  if left < 0.04 then f = f * 0.65 end   -- down to the cords
  if set.heat then f = f * warmth(t) end
  t.hydro = 0
  if ground == WET then
    f = f * n.wet
    if set.water then
      local drain = clamp(n.void * n.depth / 2.64, 0, 1.4)
      local floats = n.hydro * (0.85 + 0.75 * drain * left) / (0.85 + 0.75 * drain)
      t.hydro = ramp(number(electrics.values.airspeed, speed) * 3.6, floats * 0.7, floats * 1.2)
      f = f * (1 - 0.75 * t.hydro)
    end
  elseif ground == SNOW then f = f * n.snow * (0.75 + 0.25 * left) * t.snow
  elseif ground == ICE or ground == SLIPPERY then f = f * n.ice * (ground == ICE and t.ice or 1)
  elseif LOOSE[ground] and n.void > 0.05 then f = f * (0.8 + 0.2 * left) end
  t.grip = f
  if not whole(t) then return end
  if t.late > 0 or not t.written or math.abs(f / t.written - 1) > 0.003 then grip(t, f) t.late = math.max(t.late - 1, 0) end
  local cold = n.psi * 6894.757 + AIR
  air(t, set.heat and cold * (t.core + KELVIN) / (t.cold + KELVIN) or cold)
end

-- ---------------------------------------------------------------- the car

local function leave()
  for _, t in pairs(tires) do
    if whole(t) then grip(t, t.now.dry / t.made.dry) air(t, t.now.psi * 6894.757 + AIR) end
  end
end

local function guard(f, ...)
  if failed then return end
  local ok, err = pcall(f, ...)
  if ok then return end
  failed = true
  pcall(leave)
  log('E', 'pfsTires', 'Tires go back to plain ones: ' .. tostring(err))
end

local function find()
  tires = {}
  local d = v and v.data and v.data.pfsTires
  if type(d) ~= 'table' or type(d.wheels) ~= 'table' or not wheels then return end
  on = d.on == true
  for _, wd in pairs(wheels.wheels or {}) do
    local made, data = d.wheels[tostring(wd.name)], v.data.wheels and v.data.wheels[wd.cid]
    if made and made.live and data and wd.treadNodes then
      local nodes = {}
      for _, cid in pairs(wd.treadNodes) do
        local n = v.data.nodes[cid]
        if n then local f = number(n.frictionCoef, 1) nodes[#nodes + 1] = { cid, f, number(n.slidingFrictionCoef, f) } end
      end
      local t = { wheel = wd, data = data, nodes = nodes, made = made.live, now = made.live, air = wd.pressureGroupId, pascal = made.live.psi * 6894.757 + AIR, late = 0,
        ice = number(data.kgIceGrip, 1), snow = number(data.kgSnowGrip, 1) }
      fresh(t)
      tires[tostring(wd.name)] = t
    end
  end
end

local function frame(dt)
  if again then
    again = false
    for _, t in pairs(tires) do if whole(t) and t.touched then stiffness(t) end t.written = nil end
  end
  clock = clock + dt
  if clock < STEP then return end
  local passed = math.min(clock, 0.5)
  clock = 0
  for _, t in pairs(tires) do look(t, passed) end
end
function M.updateGFX(dt) if on and not failed and dt > 0 then guard(frame, dt) end end

-- From the menu: the same tires with other numbers
function M.set(now, list)
  guard(function()
    for name, t in pairs(tires) do
      if type(list[name]) == 'table' then
        -- Tread that is gone stays gone, unless it is another tire.
        if math.abs(list[name].depth - t.now.depth) > 0.01 or math.abs(list[name].opt - t.now.opt) > 0.01 then t.worn = 0 end
        t.now, t.touched, t.written = list[name], true, nil
        if whole(t) then stiffness(t) end
      end
    end
    if not now then leave() end
    on = now == true
  end)
end
function M.options(o)
  for k, old in pairs(set) do if type(o[k]) == type(old) then set[k] = o[k] end end
  if set.wear == 0 then for _, t in pairs(tires) do t.worn = 0 end end
end
function M.fresh() guard(function() for _, t in pairs(tires) do fresh(t) end end) end

function M.tell()
  local r = {}
  for name, t in pairs(tires) do
    r[#r + 1] = string.format('[%q] = { skin = %.1f, core = %.1f, psi = %.2f, left = %.4f, depth = %.2f, grip = %.4f, warmth = %.4f, hydro = %.3f, whole = %s }', name, t.skin, t.core, (t.pascal - AIR) / 6894.757,
      1 - t.worn / t.now.depth, t.now.depth - t.worn, t.grip, set.heat and warmth(t) or 1, t.hydro, tostring(whole(t)))
  end
  table.sort(r)
  obj:queueGameEngineLua(string.format("local w = rawget(_G, 'pfs_tires') if w then w.told(%d, { on = %s, failed = %s, wheels = { %s } }) end", objectId, tostring(on), tostring(failed), table.concat(r, ', ')))
end

function M.onReset()
  again = true
  for _, t in pairs(tires) do
    fresh(t)
    -- The game puts back the air it started with.
    t.pascal, t.written, t.late = t.made.psi * 6894.757 + AIR, nil, 2
  end
end

local function start()
  rawset(_G, 'pfsTires', M)
  guard(function()
    find()
    if not next(tires) then return end   -- traffic doesn't need the settings, and reading them for every car that appears was felt
    local t = jsonReadFile(SETTINGS)
    M.options(type(t) == 'table' and type(t.tires) == 'table' and t.tires or {})
    for _, x in pairs(tires) do fresh(x) end
  end)
end
M.onExtensionLoaded = start

return M
