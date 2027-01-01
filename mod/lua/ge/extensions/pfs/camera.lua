-- BeamNG Performance Suite: sends the game's camera to Frame Warp over localhost, once per rendered frame.
-- BeamNG eases the mouse into its cameras, so the warp has to follow this camera and not the mouse.
local M = {}

local udp, port, frame = nil, nil, 0
M.sent, M.error = 0, nil

local function connect(p)
  if udp then pcall(function() udp:close() end) end
  udp, port = nil, p
  local ok, err = pcall(function()
    local s = assert(require('socket').udp())
    s:settimeout(0)
    assert(s:setpeername('127.0.0.1', p))
    udp = s
  end)
  M.error = not ok and tostring(err) or nil
end

function M.packet(n, pos, r, u, f, fov, near, kind, pivot, hold)
  return string.format('PFS1 %d %.9g %.9g %.9g %.9g %.9g %.9g %.9g %.9g %.9g %.9g %.9g %.9g %.9g %.6g %d %.5g %d',
    n, pos.x, pos.y, pos.z, r.x, r.y, r.z, u.x, u.y, u.z, f.x, f.y, f.z, fov, near, kind, pivot, hold and 1 or 0)
end

-- Frame Warp pauses while frame generation is being switched (see suite_link.cpp).
local last, known, holdUntil = {}, false, 0
function M.hold()
  local c, now = extensions.pfs_core, os.clock()
  local a, b, x, y = c.zip('fg'), c.zip('fgMode'), c.hdrOn(), c.dlssPicked()
  if known and (a ~= last[1] or b ~= last[2] or x ~= last[3] or y ~= last[4]) then holdUntil = now + 2 end
  known, last[1], last[2], last[3], last[4] = true, a, b, x, y
  return now < holdUntil
end

-- What the camera turns around: 0 itself, anywhere (free camera); 1 itself, on or in the car; 2 the car, at a distance.
function M.kind(pos, f)
  if not commands or commands.isFreeCamera() then return 0, 0 end
  local veh = getPlayerVehicle and getPlayerVehicle(0)
  if not veh then return 0, 0 end
  local ok, x, y, z = pcall(function() return be:getObjectOOBBCenterXYZ(veh:getID()) end)
  if not ok or not z then return 1, 0 end
  if core_camera.isCameraInside and core_camera.isCameraInside(0, pos) == 1 then return 1, 0 end
  local ahead = (x - pos.x) * f.x + (y - pos.y) * f.y + (z - pos.z) * f.z
  if ahead < 1 then return 1, 0 end
  return 2, math.min(ahead, 5000)
end

function M.onPreRender()
  local st = extensions.pfs_status
  local w = st.warp
  if not w or not w.port or w.port <= 0 or st.multiplayer or not core_camera then return end
  if w.wants == false then return end   -- switched off: nobody reads them
  if extensions.pfs_split.active() then return end   -- several cameras: split.lua sends them, and Frame Warp rests
  if w.port ~= port then connect(w.port) end
  if not udp then return end
  local pos, r, u, f = core_camera.getPosition(), core_camera.getRight(), core_camera.getUp(), core_camera.getForward()
  if not (pos and r and u and f) then return end
  frame = frame + 1
  local kind, pivot = M.kind(pos, f)
  if udp:send(M.packet(frame, pos, r, u, f, core_camera.getFovRad(), 0.1, kind, pivot, M.hold())) then M.sent = M.sent + 1 end
end

return M
