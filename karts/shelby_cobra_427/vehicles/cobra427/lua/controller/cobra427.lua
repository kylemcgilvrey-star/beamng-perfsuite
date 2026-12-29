-- Shelby Cobra 427: dash switch clicks, wipers, fan-belt driven props, door panel sounds
local M = {}
M.type = "auxiliary"

local DIR = "vehicles/cobra427/sounds/"
local sfx = {}
local node = 0
local wiperOn, fanOn = false, false
local wiperPhase = 0
local fanAngle, altAngle = 0, 0
local lastSignal, lastStart, lastBrake, lastFlash = 0, false, 0, false
local clickNames = {"toggle_on", "toggle_off", "key", "button_in", "button_out", "stalk", "ratchet_up", "ratchet_down", "door_panel", "panel_tap", "flash_on", "flash_off"}

local function load(name, loop)
  if sfx[name] == nil then
    local ok, id = pcall(function()
      return obj:createSFXSource2(DIR .. name .. ".wav", loop and "AudioDefaultLoop3D" or "AudioDefault3D", "cobra427_" .. name, node, 0)
    end)
    sfx[name] = ok and id or false
  end
  return sfx[name]
end

local function play(name, volume)
  local id = load(name)
  if not id then return end
  pcall(function()
    obj:setVolumePitch(id, volume or 0.6, 1, 0, 0)
    obj:cutSFX(id)
    obj:playSFX(id)
  end)
end

local function click(isOn) play(isOn and "toggle_on" or "toggle_off", 0.55) end

local function toggleWiper()
  wiperOn = not wiperOn
  electrics.values.c427_wiper = wiperOn and 1 or 0
  click(wiperOn)
end

local function toggleFan()
  fanOn = not fanOn
  electrics.values.c427_fan = fanOn and 1 or 0
  click(fanOn)
end

local function key() play("key", 0.6) end

local function starter(down)
  play(down and "button_in" or "button_out", 0.6)
  if down then
    electrics.setIgnitionLevel(3)
  elseif (electrics.values.ignitionLevel or 0) > 2 then
    electrics.setIgnitionLevel(2)
  end
end

-- the coupler system plays the latch itself, this adds the hollow aluminium panel behind it
local function onCouplerAttached(nodeId, obj2id, obj2nodeId, attachSpeed, attachEnergy)
  if M.time > 0.5 and obj2id == obj:getId() then play("door_panel", 0.5) end
end
local function onCouplerDetached(nodeId, obj2id, obj2nodeId)
  if M.time > 0.5 and obj2id == obj:getId() then play("panel_tap", 0.35) end
end

-- limited-slip clutch pack: locks with preload plus a share of the axle torque. The game's own "lsd" and "activeLock" laws make
-- the light wheel hubs chatter, so this uses its smoothed viscous law and moves the limit with the torque
local diff
local function updateDiff()
  if diff == nil then diff = powertrain.getDevice("differential_R") or false end
  if not diff or diff.mode ~= "viscous" then return end
  local t = diff.inputTorque or 0
  local coef = t >= 0 and (diff.lsdLockCoef or 0) or (diff.lsdRevLockCoef or 0)
  diff.viscousTorque = (diff.lsdPreload or 0) + coef * math.abs(t)
end

-- dash instruments, as fractions of each dial's sweep
local needles, deficit = {}, 0.1
local function needle(name, target, dt, rate)
  target = math.max(0, math.min(1, target))
  local now = needles[name] or target
  now = now + (target - now) * math.min(1, dt * rate)
  needles[name] = now
  electrics.values["c427_" .. name] = now
end
local function updateGauges(dt)
  local v = electrics.values
  local rpm, ign, oil = v.rpm or 0, v.ignitionLevel or 0, v.oiltemp or 20
  -- temperatures: both Smiths dials run from 40 to 140 degrees Celsius; colder rests on the first mark
  needle("oilt", (oil - 40) / 100, dt, 2)
  needle("water", ((v.watertemp or 20) - 40) / 100, dt, 2)
  -- oil pressure in psi: rises with revs, thick cold oil reads higher, the relief valve opens at 80
  local thick = math.max(0.7, math.min(1.9, 1.9 - (oil - 15) * 0.0106))
  needle("oilp", rpm > 60 and math.min(80, (10 + rpm * 0.0205) * thick) / 100 or 0, dt, 4)
  -- ammeter: what the alternator makes less what is switched on, down to what the battery will take
  local load = 0
  if ign > 0 then load = 4 + (fanOn and 9 or 0) + (wiperOn and 4 or 0) end
  load = load + ((v.lights or 0) > 0 and 6 + 5 * v.lights or 0) + ((v.brakelights or 0) > 0 and 4 or 0) + ((v.horn or 0) > 0 and 8 or 0)
  if lastFlash then load = load + 4 end
  if ign > 2.5 and rpm < 500 then load = load + 60 end
  local made = v.engineRunning == 1 and 55 * math.max(0, math.min(1, (rpm - 450) / 1800)) or 0
  local amps = math.min(made - load, 3 + 90 * deficit)
  deficit = math.max(0, math.min(1, deficit - amps * dt / 360))
  needle("amps", 0.5 + amps / 120, dt, 8)
end

local function updateGFX(dt)
  M.time = M.time + dt
  local v = electrics.values
  updateDiff()
  updateGauges(dt)
  -- wipers finish their sweep and park when switched off
  local running = wiperOn and (v.ignitionLevel or 0) > 0
  if running or wiperPhase > 0 then
    local p = wiperPhase + dt * 0.85
    if p >= 1 then p = running and p - 1 or 0 end
    wiperPhase = p
  end
  v.c427_wiperang = 0.5 * (1 - math.cos(wiperPhase * 2 * math.pi)) * 102
  -- crank driven pulleys turn at their own ratios
  local rpm = v.rpm or 0
  fanAngle = (fanAngle + rpm * 6 * 0.95 * dt) % 360
  altAngle = (altAngle + rpm * 6 * 1.9 * dt) % 360
  v.c427_fanspin, v.c427_altspin = fanAngle, altAngle
  -- stalk and handbrake noises follow the car, whichever input was used
  local sig = (v.signal_left_input and v.signal_left_input ~= 0) and -1 or ((v.signal_right_input and v.signal_right_input ~= 0) and 1 or 0)
  if sig ~= lastSignal then
    if M.time > 0.5 then play("stalk", 0.5) end
    lastSignal = sig
  end
  -- flasher can: one tick as the lamps come on, a duller one as they go out
  local flash = v.signal_L == 1 or v.signal_L == true or v.signal_R == 1 or v.signal_R == true
  if flash ~= lastFlash then
    if M.time > 0.5 then play(flash and "flash_on" or "flash_off", 0.35) end
    lastFlash = flash
  end
  local pb = v.parkingbrake or 0
  if (pb > 0.5) ~= (lastBrake > 0.5) then
    if M.time > 0.5 then play(pb > 0.5 and "ratchet_up" or "ratchet_down", 0.55) end
    lastBrake = pb
  end
  local loopId = running and load("wiper_loop", true) or sfx.wiper_loop
  if loopId and running ~= M.wiperSound then
    M.wiperSound = running
    pcall(function()
      obj:setVolumePitch(loopId, running and 0.07 or 0, 1, 0, 0)
      if running then obj:playSFX(loopId) else obj:stopSFX(loopId) obj:cutSFX(loopId) end
    end)
  end
end

local function reset()
  wiperOn, fanOn, wiperPhase = false, false, 0
  M.time = 0
  local v = electrics.values
  v.c427_wiper, v.c427_fan, v.c427_wiperang, v.c427_fanspin, v.c427_altspin = 0, 0, 0, 0, 0
end

local function init(jbeamData)
  diff = nil
  needles = {}
  node = jbeamData and jbeamData.soundNode_nodes and jbeamData.soundNode_nodes[1] or 0
  M.wiperSound = false
  reset()
end

local function initSounds()
  for _, n in ipairs(clickNames) do load(n) end
end

M.time = 0
M.init = init
M.reset = reset
M.initSounds = initSounds
M.updateGFX = updateGFX
M.onCouplerAttached = onCouplerAttached
M.onCouplerDetached = onCouplerDetached
M.click = click
M.key = key
M.starter = starter
M.toggleWiper = toggleWiper
M.toggleFan = toggleFan
return M
