-- Minimal JSON encode/decode for the test harness (stands in for BeamNG's jsonEncode/jsonDecode).
local M = {}

local function esc(s)
  return s:gsub('[%c"\\]', function(c)
    local map = { ['"'] = '\\"', ['\\'] = '\\\\', ['\n'] = '\\n', ['\r'] = '\\r', ['\t'] = '\\t' }
    return map[c] or string.format('\\u%04x', c:byte())
  end)
end

local function isArray(t)
  local n = 0
  for k in pairs(t) do
    if type(k) ~= 'number' then return false end
    n = n + 1
  end
  for i = 1, n do if t[i] == nil then return false end end
  return true, n
end

function M.encode(v)
  local t = type(v)
  if t == 'nil' then return 'null'
  elseif t == 'boolean' then return tostring(v)
  elseif t == 'number' then
    if v ~= v or v == math.huge or v == -math.huge then return 'null' end
    if v == math.floor(v) and math.abs(v) < 1e15 then return string.format('%d', v) end
    return string.format('%.10g', v)
  elseif t == 'string' then return '"' .. esc(v) .. '"'
  elseif t == 'table' then
    local arr, n = isArray(v)
    local parts = {}
    if arr and n > 0 then
      for i = 1, n do parts[i] = M.encode(v[i]) end
      return '[' .. table.concat(parts, ',') .. ']'
    end
    local keys = {}
    for k in pairs(v) do table.insert(keys, tostring(k)) end
    table.sort(keys)
    for _, k in ipairs(keys) do
      local val = v[k]
      if val == nil then val = v[tonumber(k)] end
      table.insert(parts, '"' .. esc(k) .. '":' .. M.encode(val))
    end
    return '{' .. table.concat(parts, ',') .. '}'
  end
  return 'null'
end

function M.decode(s)
  local pos = 1
  local function ws() pos = s:find('[^%s]', pos) or #s + 1 end
  local value
  local function str()
    pos = pos + 1
    local out = {}
    while true do
      local c = s:sub(pos, pos)
      if c == '' then error('unterminated string') end
      if c == '"' then pos = pos + 1; break end
      if c == '\\' then
        local n = s:sub(pos + 1, pos + 1)
        local map = { n = '\n', r = '\r', t = '\t', ['"'] = '"', ['\\'] = '\\', ['/'] = '/', b = '\b', f = '\f' }
        if n == 'u' then
          table.insert(out, string.char(tonumber(s:sub(pos + 2, pos + 5), 16) % 256)); pos = pos + 6
        else table.insert(out, map[n] or n); pos = pos + 2 end
      else table.insert(out, c); pos = pos + 1 end
    end
    return table.concat(out)
  end
  function value()
    ws()
    local c = s:sub(pos, pos)
    if c == '{' then
      pos = pos + 1
      local t = {}
      ws()
      if s:sub(pos, pos) == '}' then pos = pos + 1; return t end
      while true do
        ws()
        local k = str()
        ws()
        if s:sub(pos, pos) ~= ':' then error('expected : at ' .. pos) end
        pos = pos + 1
        t[k] = value()
        ws()
        local d = s:sub(pos, pos)
        pos = pos + 1
        if d == '}' then return t end
        if d ~= ',' then error('expected , at ' .. pos) end
      end
    elseif c == '[' then
      pos = pos + 1
      local t = {}
      ws()
      if s:sub(pos, pos) == ']' then pos = pos + 1; return t end
      while true do
        table.insert(t, value())
        ws()
        local d = s:sub(pos, pos)
        pos = pos + 1
        if d == ']' then return t end
        if d ~= ',' then error('expected , in array') end
      end
    elseif c == '"' then return str()
    elseif s:sub(pos, pos + 3) == 'true' then pos = pos + 4; return true
    elseif s:sub(pos, pos + 4) == 'false' then pos = pos + 5; return false
    elseif s:sub(pos, pos + 3) == 'null' then pos = pos + 4; return nil
    else
      local num = s:match('^-?%d+%.?%d*[eE]?[-+]?%d*', pos)
      if not num or num == '' then error('bad json at ' .. pos) end
      pos = pos + #num
      return tonumber(num)
    end
  end
  return value()
end

return M
