-- BeamNG Performance Suite: what a tire is made of, turned into the numbers BeamNG simulates it with. Only arithmetic, no game calls.
-- Everything counts from the tire the car came with: its make-up is guessed from its numbers (ref), and only the difference between
-- that and what was picked changes them. So a tire nobody changed stays exactly the game's own, on a kart as on a truck.
local M = {}

local RUBBER = 1120        -- kg/m3
local TURN = 2 * math.pi

local function clamp(v, lo, hi) return math.max(lo, math.min(hi, v)) end
local function num(v, other) if type(v) == 'number' and v == v and math.abs(v) < math.huge then return v end return other end

-- Hardness: the Shore A at which the rest of the row holds. mu, full, slope, slide, stribeck: next to each other these are as in the
-- game's own 800 tires. opt: best temperature. cold, hot: how far from it grip is mostly lost, and chill, melt how much. wear: mm of
-- tread for each MJ of sliding. loss: tan delta, how much of the bending turns into heat. wet, snow, ice: next to an all-season tire.
M.COMPOUNDS = {
  { 'eco', 'Eco', H = 68, mu = 1.28, full = 0.50, slope = 1.55, slide = 1.00, exp = 1.5, vel = 1.2, soft = 0.65, opt = 40, cold = 60, hot = 50, chill = 0.12, melt = 0.35, wear = 0.06, loss = 0.10, wet = 1.00, snow = 0.95, ice = 0.95, tip = 'Hard silica rubber that rolls easily and lasts' },
  { 'touring', 'All-season', H = 66, mu = 1.35, full = 0.50, slope = 1.60, slide = 1.00, exp = 1.5, vel = 1.2, soft = 0.70, opt = 45, cold = 60, hot = 50, chill = 0.12, melt = 0.35, wear = 0.08, loss = 0.16, wet = 1.00, snow = 1.00, ice = 1.00, tip = 'What most cars leave the factory with' },
  { 'sport', 'Summer sport', H = 64, mu = 1.46, full = 0.50, slope = 1.60, slide = 1.00, exp = 1.5, vel = 1.4, soft = 0.70, opt = 60, cold = 55, hot = 50, chill = 0.16, melt = 0.35, wear = 0.13, loss = 0.22, wet = 1.05, snow = 0.70, ice = 0.70, tip = 'More grip once warm, stiff and slippery near freezing' },
  { 'semi', 'Semi-slick', H = 56, mu = 1.76, full = 0.58, slope = 2.05, slide = 1.00, exp = 1.75, vel = 1.3, soft = 0.85, opt = 78, cold = 55, hot = 45, chill = 0.25, melt = 0.38, wear = 0.30, loss = 0.28, wet = 0.90, snow = 0.55, ice = 0.55, tip = 'Track day rubber that is still allowed on the road' },
  { 'slick', 'Racing', H = 48, mu = 2.07, full = 0.65, slope = 2.55, slide = 1.00, exp = 2.0, vel = 1.25, soft = 1.00, opt = 92, cold = 55, hot = 42, chill = 0.35, melt = 0.42, wear = 0.65, loss = 0.33, wet = 0.80, snow = 0.45, ice = 0.45, tip = 'Needs heat. Poor when cold, and it wears quickly' },
  { 'drag', 'Drag', H = 45, mu = 2.15, full = 0.65, slope = 2.10, slide = 0.98, exp = 1.75, vel = 1.6, soft = 1.00, opt = 65, cold = 45, hot = 45, chill = 0.35, melt = 0.45, wear = 1.20, loss = 0.42, wet = 0.60, snow = 0.40, ice = 0.40, tip = 'The softest. Do a burnout first' },
  { 'rally', 'Rally', H = 56, mu = 1.24, full = 0.55, slope = 0.55, slide = 1.05, exp = 1.5, vel = 1.2, soft = 1.00, opt = 50, cold = 60, hot = 55, chill = 0.15, melt = 0.35, wear = 0.18, loss = 0.26, wet = 1.00, snow = 0.95, ice = 0.95, tip = 'Tough and soft at once, for gravel and dirt' },
  { 'winter', 'Winter', H = 56, mu = 1.20, full = 0.50, slope = 1.50, slide = 1.00, exp = 1.5, vel = 1.4, soft = 0.90, opt = 12, cold = 55, hot = 45, chill = 0.10, melt = 0.30, wear = 0.22, loss = 0.24, wet = 0.98, snow = 1.35, ice = 1.35, tip = 'Stays soft in the cold, squirms and overheats in summer' },
  { 'offroad', 'Off-road', H = 64, mu = 1.29, full = 0.60, slope = 1.05, slide = 1.02, exp = 1.5, vel = 1.2, soft = 0.70, opt = 45, cold = 60, hot = 55, chill = 0.12, melt = 0.32, wear = 0.10, loss = 0.20, wet = 0.90, snow = 1.00, ice = 0.90, tip = 'Resists cuts and chunking' },
  { 'vintage', 'Vintage', H = 66, mu = 1.32, full = 0.50, slope = 1.35, slide = 0.97, exp = 1.5, vel = 1.2, soft = 0.50, opt = 50, cold = 60, hot = 40, chill = 0.15, melt = 0.38, wear = 0.16, loss = 0.24, wet = 0.75, snow = 0.80, ice = 0.70, tip = 'The hard natural rubber mixes of the sixties' },
}
-- void: the share of the tread that is groove. tread: the game's treadCoef with full depth
M.PATTERNS = {
  { 'slick', 'Slick', void = 0, depth = 4, sipes = 0, tread = 0, tip = 'No grooves: most rubber on a dry road, none to take water away' },
  { 'cut', 'Cut slick', void = 0.10, depth = 5, sipes = 0, tread = 0.25, tip = 'A few grooves, as on semi-slicks' },
  { 'sport', 'Sport', void = 0.28, depth = 8, sipes = 0.2, tread = 0.5, tip = 'Large blocks and wide grooves' },
  { 'road', 'Road', void = 0.33, depth = 8, sipes = 0.5, tread = 0.7, tip = 'Ribs and small blocks' },
  { 'rain', 'Rain', void = 0.40, depth = 8, sipes = 0.4, tread = 0.6, tip = 'V-shaped grooves that throw water to the sides' },
  { 'winter', 'Winter', void = 0.36, depth = 9, sipes = 1, tread = 0.75, tip = 'Many fine cuts that bite into snow and ice' },
  { 'studs', 'Studded', void = 0.36, depth = 9, sipes = 0.8, tread = 0.8, studs = true, tip = 'Steel pins: far better on ice, a little worse on asphalt' },
  { 'rally', 'Gravel', void = 0.38, depth = 9, sipes = 0.2, tread = 0.75, tip = 'Square blocks that dig through loose stones' },
  { 'at', 'All-terrain', void = 0.42, depth = 12, sipes = 0.5, tread = 0.85, tip = 'Between road and mud' },
  { 'mt', 'Mud', void = 0.55, depth = 15, sipes = 0.15, tread = 0.95, tip = 'Large open lugs that clean themselves' },
}
local C, P = {}, {}
for _, c in ipairs(M.COMPOUNDS) do C[c[1]] = c end
for _, p in ipairs(M.PATTERNS) do P[p[1]] = p end
M.compound, M.pattern = C, P

-- key: { least, most }
M.RANGE = {
  hardness = { 30, 85 }, depth = { 0.5, 25 }, void = { 0, 0.6 }, sipes = { 0, 1 }, side = { 2, 25 }, sideHardness = { 40, 85 }, plies = { 1, 8 }, belt = { 0.4, 2 },
  psi = { 1, 120 }, grip = { 0.5, 1.5 }, condition = { 0.8, 1 }, load = { 0.5, 2 }, give = { 0.6, 1.8 }, radius = { 0.94, 1.06 }, width = { 0.85, 1.2 },
}

-- Gent's formula: Young's modulus in MPa from Shore A
function M.modulus(shore) return 0.0981 * (56 + 7.62336 * shore) / (0.137505 * (254 - 2.54 * shore)) end

-- ---------------------------------------------------------------- the tire the car came with

local FIELDS = { 'radius', 'hubRadius', 'tireWidth', 'numRays', 'nodeWeight', 'pressurePSI', 'frictionCoef', 'slidingFrictionCoef', 'treadCoef', 'softnessCoef', 'noLoadCoef', 'fullLoadCoef', 'loadSensitivitySlope',
  'stribeckExponent', 'stribeckVelMult', 'wheelSideBeamSpring', 'wheelSideBeamDamp', 'wheelSideBeamSpringExpansion', 'wheelSideBeamDampExpansion', 'wheelSideReinfBeamSpring', 'wheelSideReinfBeamDamp', 'wheelSideReinfBeamSpringExpansion',
  'wheelSideReinfBeamDampExpansion', 'wheelReinfBeamSpring', 'wheelReinfBeamDamp', 'wheelTreadBeamSpring', 'wheelTreadBeamDamp', 'wheelTreadReinfBeamSpring', 'wheelTreadReinfBeamDamp', 'wheelPeripheryBeamSpring', 'wheelPeripheryBeamDamp',
  'wheelPeripheryReinfBeamSpring', 'wheelPeripheryReinfBeamDamp', 'wheelSideBeamDeform', 'wheelSideBeamStrength' }

-- Only the numbers of a row of pressureWheels, or nil when it has no tire this can work with
function M.stock(row)
  if type(row) ~= 'table' or row.hasTire == false then return end
  local s = {}
  for _, k in ipairs(FIELDS) do s[k] = num(row[k]) end
  if not (s.radius and s.tireWidth and s.pressurePSI and s.nodeWeight and s.wheelSideBeamSpringExpansion and s.wheelTreadBeamSpring) or s.radius < 0.05 or s.nodeWeight <= 0 then return end
  s.numRays = s.numRays or 10
  s.hubRadius = s.hubRadius or 0.65 * s.radius
  if s.hubRadius >= s.radius then return end
  return s
end

local SIDE = { eco = 5.5, touring = 6.5, sport = 7, semi = 5.5, slick = 4.5, drag = 3.5, rally = 9, winter = 6.5, offroad = 10, vintage = 8 }
function M.ref(s)
  local tread, soft, peak = s.treadCoef or 0.7, s.softnessCoef or 0.6, s.noLoadCoef or 1.35
  local c, p = 'touring', 'road'
  if soft >= 0.95 and (s.slidingFrictionCoef or 1) >= 1.15 then c, p = 'drag', tread <= 0.12 and 'slick' or 'cut'
  elseif tread <= 0.12 then c, p = 'slick', 'slick'
  elseif tread >= 0.82 then c, p = 'offroad', tread >= 0.95 and 'mt' or 'at'
  elseif tread >= 0.72 and soft >= 0.95 then c, p = 'rally', 'rally'
  elseif soft <= 0.5 and tread >= 0.65 then c, p = 'vintage', 'road'
  elseif tread <= 0.3 then c, p = 'semi', 'cut'
  elseif peak >= 1.42 or tread <= 0.55 then c, p = 'sport', 'sport' end
  -- A truck's sidewall is thicker, a kart's thinner. 0.32 m is a car's.
  local size = clamp(s.radius / 0.32, 0.6, 2)
  return { compound = c, pattern = p, hardness = C[c].H, depth = math.floor(P[p].depth * size * 2 + 0.5) / 2, void = P[p].void, sipes = P[p].sipes, side = math.floor(SIDE[c] * size * 2 + 0.5) / 2, sideHardness = 60,
    plies = c == 'vintage' and 4 or c == 'offroad' and 3 or 2, build = c == 'vintage' and 'bias' or 'radial', belt = 1, psi = s.pressurePSI, grip = 1, condition = 1, load = 1, give = 1, radius = 1, width = 1 }, size
end

-- What was picked, on top of the car's own. A compound or pattern brings its hardness, grooves and depth along.
function M.spec(s, own)
  local ref, size = M.ref(s)
  own = type(own) == 'table' and own or {}
  local t = {}
  for k, v in pairs(ref) do t[k] = v end
  if C[own.compound] then t.compound = own.compound if own.compound ~= ref.compound then t.hardness = C[own.compound].H end end
  if P[own.pattern] and own.pattern ~= ref.pattern then
    local p = P[own.pattern]
    t.pattern, t.void, t.sipes, t.depth = own.pattern, p.void, p.sipes, math.floor(p.depth * size * 2 + 0.5) / 2
  end
  if own.build == 'radial' or own.build == 'bias' then t.build = own.build end
  for k, r in pairs(M.RANGE) do if num(own[k]) then t[k] = clamp(own[k], r[1], r[2]) end end
  t.plies = math.floor(t.plies + 0.5)
  return t, ref
end

-- ---------------------------------------------------------------- one tire's own numbers

-- What a make-up is worth by itself. solve() divides two of these.
local function worth(t, s, size)
  local c, p = C[t.compound], P[t.pattern]
  local E, own = M.modulus(t.hardness), M.modulus(c.H)
  local softer = own / E
  local full = p.depth * size
  local w = { E = E }
  -- Softer rubber grips better, by about 0.6% a point (an estimate: nobody publishes a general number). Less tread means less movement and
  -- more dry grip, 10% with 60% of it gone (arXiv 2305.18422). Grooves take rubber off the road.
  w.dry = c.mu * clamp(1 + 0.006 * (c.H - t.hardness), 0.85, 1.12) * (1 - 0.22 * t.void) * (1 + 0.167 * clamp(1 - t.depth / full, -0.5, 1)) * (p.studs and 0.94 or 1) * t.grip * t.condition
  w.full = c.full * w.dry / c.mu
  w.slope = c.slope * w.dry / c.mu * t.load / t.width
  w.slide = c.slide
  w.soft = c.soft + 0.02 * (c.H - t.hardness)
  w.tread = p.tread * (0.35 + 0.65 * clamp(t.depth / full, 0, 1)) * (p.void > 0 and math.sqrt(clamp(t.void / p.void, 0, 2)) or 1) + (p.void == 0 and t.void * 1.8 or 0)
  w.vel = c.vel * t.give
  w.drain = clamp(t.void * t.depth / (0.33 * 8), 0, 1.4)
  w.wet = c.wet * (0.72 + 0.28 * math.min(w.drain, 1)) * (0.97 + 0.06 * t.sipes) * softer ^ 0.1
  local bite = clamp(t.depth / 8, 0.1, 1.4)
  w.snow = c.snow * (0.55 + 0.25 * bite * math.min(t.void / 0.33, 1.3) + 0.2 * t.sipes) * softer ^ 0.15
  w.ice = c.ice * (0.85 + 0.15 * t.sipes) * softer ^ 0.2 * (p.studs and 1.9 or 1)
  -- Metres of rubber
  local r = s.radius * t.radius
  w.area = TURN * r * s.tireWidth * t.width
  w.mass = w.area * t.depth / 1000 * (1 - t.void) * RUBBER + 2 * math.pi * (r * r - s.hubRadius ^ 2) * t.side / 1000 * RUBBER
  return w
end

local GROUPS = { -- what of a tire a beam belongs to; how many of them hold each node of the tread
  side = { 'wheelSideBeam', 2 }, sideReinf = { 'wheelSideReinfBeam', 2 }, reinf = { 'wheelReinfBeam', 1 }, tread = { 'wheelTreadBeam', 2 }, treadReinf = { 'wheelTreadReinfBeam', 2 },
  periphery = { 'wheelPeripheryBeam', 2 }, peripheryReinf = { 'wheelPeripheryReinfBeam', 2 },
}
local OF = { side = 'side', sideReinf = 'side', reinf = 'reinf', tread = 'tread', treadReinf = 'tread', periphery = 'periphery', peripheryReinf = 'periphery' }

-- All springs and dampers that pull at one node, with their factors
local function pull(s, k, d)
  local spring, damp = 0, 0
  for name, g in pairs(GROUPS) do
    local a, b, group = s[g[1] .. 'Spring'] or 0, s[g[1] .. 'Damp'] or 0, OF[name]
    a, b = a * k[group], b * d[group]
    if group == 'side' then a, b = math.max(a, (s[g[1] .. 'SpringExpansion'] or 0) * k.stretch), math.max(b, (s[g[1] .. 'DampExpansion'] or 0) * d.side) end
    spring, damp = spring + a * g[2], damp + b * g[2]
  end
  return spring, damp
end
-- The stiffest twentieth of the game's own tires, in N/m for each kg of a node
local CAPS = { reinf = 2.61e5, tread = 9.44e5, treadReinf = 1.28e6, periphery = 5.2e5, peripheryReinf = 9.69e5 }
local ONE = { side = 1, stretch = 1, reinf = 1, tread = 1, periphery = 1 }

-- s: M.stock. own: what was picked. mass: of a node of the tread as it is now, when the car is already on the road
function M.solve(s, own, mass)
  local t, ref = M.spec(s, own)
  local size = clamp(s.radius / 0.32, 0.6, 2)
  local a, b = worth(t, s, size), worth(ref, s, size)
  local c, cr = C[t.compound], C[ref.compound]
  local out = { spec = t, ref = ref }

  -- Never lighter than it came: BeamNG needs that weight to keep the same springs steady.
  local node = mass or clamp(s.nodeWeight + (a.mass - b.mass) / (2 * s.numRays), s.nodeWeight, s.nodeWeight * 2.5)
  local soft, thick, plies = M.modulus(t.sideHardness) / M.modulus(ref.sideHardness), t.side / ref.side, t.plies / ref.plies
  local bias = (t.build == 'bias' and 1 or 0) - (ref.build == 'bias' and 1 or 0)
  -- Air carries most of the car, so the sidewall mostly changes how the tire moves sideways.
  local wall = clamp(soft * thick ^ 1.5 * plies ^ 0.5, 0.25, 3)
  -- Tread blocks bend like short columns, in series with the carcass. They are 38.5% of what gives in a new tire (same measurements).
  local block = t.depth / ref.depth * b.E / a.E * (1 - math.min(ref.void, 0.8)) / (1 - math.min(t.void, 0.8)) * (1 + 0.15 * (t.sipes - ref.sipes))
  local firm = clamp(1 / (0.615 + 0.385 * block), 0.6, 1.5)
  local psi = t.psi / math.max(s.pressurePSI, 1)
  local k = {
    side = clamp(psi * (0.7 + 0.3 * wall) * 1.15 ^ bias, 0.05, 6),
    stretch = 1,
    reinf = wall * 0.6 ^ bias,
    tread = clamp(t.belt * firm * 0.95 ^ bias, 0.3, 3),
    periphery = clamp(t.belt * firm * 0.7 ^ bias, 0.3, 3),
  }
  -- In compression a sidewall never gets near what its cords hold in tension.
  local cords = (s.wheelSideBeamSpringExpansion or 0) * 0.6
  if (s.wheelSideBeamSpring or 0) > 0 then k.side = math.min(k.side, math.max(1, cords / s.wheelSideBeamSpring)) end
  local loss = c.loss / cr.loss
  local d = {}
  for name, x in pairs(k) do d[name] = clamp((loss * x) ^ 0.5, 0.5, 1.35) end

  -- BeamNG works in steps of half a millisecond. Springs that are too stiff for the weight between them shake a tire to pieces, so the
  -- sum on each node stays below what three quarters of the game's own tires have there for their weight, or below this tire's own.
  local spring0, damp0 = pull(s, ONE, ONE)
  local room, calm = node * math.max(spring0 / s.nodeWeight, 1.1e7), node * math.max(damp0 / s.nodeWeight, 4400)
  local want = {}
  for name, x in pairs(k) do want[name] = x end
  for name, most in pairs(CAPS) do
    local g, group = GROUPS[name], OF[name]
    local x = s[g[1] .. 'Spring'] or 0
    if x * k[group] > math.max(x, node * most) * 1.0001 then k[group] = math.max(x, node * most) / x end
  end
  local spring = pull(s, k, d)
  if spring > room * 1.0001 then
    k.stretch = clamp(1 - (spring - room) / (2 * math.max(s.wheelSideBeamSpringExpansion or 1, 1)), 0.8, 1)
    spring = pull(s, k, d)
    if spring > room then local x = room / spring for name in pairs(k) do k[name] = k[name] * x end end
  end
  out.held = false
  for name, x in pairs(want) do if name ~= 'stretch' and k[name] < x * 0.87 then out.held = true end end
  local _, damp = pull(s, k, d)
  if damp > calm then local x = calm / damp for name in pairs(d) do d[name] = d[name] * x end end
  out.k, out.d = k, d

  -- ------------------------------ the row the game builds the wheel from
  local f = {}
  for name, g in pairs(GROUPS) do
    local group = OF[name]
    if s[g[1] .. 'Spring'] then f[g[1] .. 'Spring'] = s[g[1] .. 'Spring'] * k[group] end
    if s[g[1] .. 'Damp'] then f[g[1] .. 'Damp'] = s[g[1] .. 'Damp'] * d[group] end
    if group == 'side' then
      if s[g[1] .. 'SpringExpansion'] then f[g[1] .. 'SpringExpansion'] = s[g[1] .. 'SpringExpansion'] * k.stretch end
      if s[g[1] .. 'DampExpansion'] then f[g[1] .. 'DampExpansion'] = s[g[1] .. 'DampExpansion'] * d.side end
    end
  end
  local tough = clamp((thick * plies) ^ 0.5, 0.5, 3)
  for _, n in ipairs({ 'wheelSideBeamDeform', 'wheelSideBeamStrength' }) do if s[n] then f[n] = s[n] * tough end end
  f.nodeWeight = node
  f.pressurePSI = t.psi
  if t.radius ~= 1 then f.radius = math.max(s.radius * t.radius, s.hubRadius + 0.02) end
  if t.width ~= 1 then f.tireWidth = s.tireWidth * t.width end
  local dry = a.dry / b.dry
  -- A tire without these has the same grip under any load, so the grip goes where the game looks for it.
  f.noLoadCoef = (s.noLoadCoef or 1) * dry
  if s.fullLoadCoef then f.fullLoadCoef = math.min(s.fullLoadCoef * a.full / b.full, f.noLoadCoef) end
  if s.loadSensitivitySlope then f.loadSensitivitySlope = s.loadSensitivitySlope * a.slope / b.slope end
  f.slidingFrictionCoef = (s.slidingFrictionCoef or s.frictionCoef or 1) * a.slide / b.slide
  f.treadCoef = clamp((s.treadCoef or 1) + a.tread - b.tread, 0, 1)
  f.softnessCoef = clamp((s.softnessCoef or 0.6) + a.soft - b.soft, 0.2, 1)
  if t.compound ~= ref.compound then f.stribeckExponent = c.exp end
  f.stribeckVelMult = clamp((s.stribeckVelMult or 1) * a.vel / b.vel, 0.7, 4)
  -- A number that didn't change isn't written, so rounding never touches the car's own tire.
  for n, x in pairs(f) do if s[n] and math.abs(x - s[n]) <= math.abs(s[n]) * 1e-9 then f[n] = nil elseif not s[n] and math.abs(dry - 1) < 1e-9 and (n == 'noLoadCoef' or n == 'treadCoef') then f[n] = nil end end
  if not s.softnessCoef and math.abs(a.soft - b.soft) < 1e-9 then f.softnessCoef = nil end
  if not s.stribeckVelMult and math.abs(a.vel / b.vel - 1) < 1e-9 then f.stribeckVelMult = nil end
  if not s.slidingFrictionCoef and a.slide == b.slide then f.slidingFrictionCoef = nil end
  out.fields = f

  -- ------------------------------ what the car needs while driving (pfsTires.lua)
  local r, wide = f.radius or s.radius, f.tireWidth or s.tireWidth
  local kpa = t.psi * 6.894757
  local softer = M.modulus(c.H) / a.E
  local opt = c.opt + 0.6 * (t.hardness - c.H)
  -- NASA's hydroplaning speed for a smooth tire, raised by what the grooves carry away from about a millimetre of water
  local hydro = 6.36 * math.sqrt(kpa) * (0.85 + 0.75 * a.drain) * (0.205 / wide) ^ 0.3
  out.live = {
    dry = a.dry, slide = a.slide, psi = t.psi, k = { side = k.side, stretch = k.stretch, reinf = k.reinf, tread = k.tread, periphery = k.periphery },
    d = { side = d.side, reinf = d.reinf, tread = d.tread, periphery = d.periphery },
    opt = opt, cold = c.cold, hot = c.hot, chill = c.chill, melt = c.melt, wear = c.wear * clamp(softer, 0.4, 3) ^ 0.8, depth = t.depth, void = t.void, area = a.area, mass = a.mass + 3 * size ^ 3,
    skin = TURN * (r * r - s.hubRadius ^ 2), loss = c.loss, wet = a.wet / b.wet, snow = a.snow / b.snow, ice = a.ice / b.ice, hydro = hydro,
  }
  -- ------------------------------ for the menu
  -- Fitted to runs of the game's own wheel builder in a small simulation: a tire pressed on a plane, then pushed sideways.
  out.show = {
    dry = dry, wet = dry * a.wet / b.wet, snow = dry * a.snow / b.snow, ice = dry * a.ice / b.ice, ride = psi ^ 0.92 * (k.side / psi) ^ 0.1, corner = k.reinf ^ 0.3 * k.tread ^ 0.4 * psi ^ 0.12, hydro = hydro, opt = opt,
    weight = (node - s.nodeWeight) * 2 * s.numRays, wear = out.live.wear / cr.wear, roll = (0.0015 + 0.045 * c.loss) / (0.0015 + 0.045 * cr.loss) * (a.mass / b.mass) ^ 0.5 / math.max(psi, 0.05) ^ 0.4,
  }
  return out
end

-- ---------------------------------------------------------------- ready-made

-- Without a pressure, because what is right for a car isn't for a kart. air: next to the car's own
M.PRESETS = {
  { 'Eco', { compound = 'eco', pattern = 'road', side = 0.85 }, 1.1, 'Rolls easily, less grip' },
  { 'Touring', { compound = 'touring', pattern = 'road' }, 1, 'A normal road tire' },
  { 'Sport', { compound = 'sport', pattern = 'sport', side = 1.05 }, 1, 'Summer tire with a firm sidewall' },
  { 'Semi-slick', { compound = 'semi', pattern = 'cut', belt = 1.2 }, 0.95, 'For track days' },
  { 'Racing slick', { compound = 'slick', pattern = 'slick', belt = 1.3 }, 0.85, 'Dry track, needs warming up' },
  { 'Racing rain', { compound = 'slick', pattern = 'rain', hardness = 42, belt = 1.1 }, 0.95, 'Very soft rubber with deep grooves' },
  { 'Drag', { compound = 'drag', pattern = 'slick', side = 0.6, sideHardness = 48, build = 'bias' }, 0.55, 'Thin sidewalls that wrinkle at the start' },
  { 'Drift', { compound = 'touring', pattern = 'sport', hardness = 76, side = 1.15, sideHardness = 70 }, 1.2, 'Hard rubber that slides evenly and lasts' },
  { 'Rally', { compound = 'rally', pattern = 'rally', side = 1.3 }, 0.95, 'Gravel, with strong sidewalls' },
  { 'Winter', { compound = 'winter', pattern = 'winter' }, 1, 'Snow and cold roads' },
  { 'Studded', { compound = 'winter', pattern = 'studs' }, 1, 'Ice' },
  { 'All-terrain', { compound = 'offroad', pattern = 'at', side = 1.2 }, 0.9, 'Road and trail' },
  { 'Mud', { compound = 'offroad', pattern = 'mt', side = 1.3, hardness = 58 }, 0.65, 'Mud and deep ground, aired down' },
  { 'Rock crawling', { compound = 'offroad', pattern = 'mt', hardness = 46, side = 0.9, sideHardness = 48 }, 0.35, 'Sticky, wrapping itself around rocks' },
  { 'Vintage', { compound = 'vintage', pattern = 'road', build = 'bias' }, 0.85, 'Bias-ply, lets go early and gently' },
}
-- The sidewall is given next to the one the car came with.
function M.preset(s, at)
  local p = M.PRESETS[at]
  if not p then return end
  local ref, t = M.ref(s), {}
  for k, v in pairs(p[2]) do t[k] = v end
  if t.side then t.side = clamp(math.floor(t.side * ref.side * 2 + 0.5) / 2, M.RANGE.side[1], M.RANGE.side[2]) end
  if p[3] ~= 1 then t.psi = clamp(math.floor(s.pressurePSI * p[3] * 2 + 0.5) / 2, M.RANGE.psi[1], M.RANGE.psi[2]) end
  return t
end

return M
