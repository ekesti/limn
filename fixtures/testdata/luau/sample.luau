--[[ Luau multiline comment ]]
export type Point = { x: number, y: number }
type Callback = (Point) -> string

-- Single line comment
local raw = [=[literal text]=]

local function formatPoint(p: Point): string
  local label = `({p.x}, {p.y})`
  return label
end

local origin: Point = { x = 0, y = 0 }
local ok: boolean = true
print(formatPoint(origin))
