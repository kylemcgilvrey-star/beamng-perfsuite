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

function M.packet(n, pos, r, u, f, fov, near)
  return string.format('PFS1 %d %.9g %.9g %.9g %.9g %.9g %.9g %.9g %.9g %.9g %.9g %.9g %.9g %.9g %.6g',
    n, pos.x, pos.y, pos.z, r.x, r.y, r.z, u.x, u.y, u.z, f.x, f.y, f.z, fov, near)
end

function M.onPreRender()
  local st = extensions.pfs_status
  local w = st.warp
  if not w or not w.port or w.port <= 0 or st.multiplayer or not core_camera then return end
  if w.port ~= port then connect(w.port) end
  if not udp then return end
  local pos, r, u, f = core_camera.getPosition(), core_camera.getRight(), core_camera.getUp(), core_camera.getForward()
  if not (pos and r and u and f) then return end
  frame = frame + 1
  if udp:send(M.packet(frame, pos, r, u, f, core_camera.getFovRad(), 0.1)) then M.sent = M.sent + 1 end
end

return M
