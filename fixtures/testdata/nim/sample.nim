## Module documentation comment
##[
  Nested doc block comment
  ##[ inner doc ]##
]##
import std/[strformat, tables]

#[ Regular nested
   #[ inner block ]#
   comment ]#

type
  Vec2* = object
    x*, y*: float64

  NodeRef = ref object
    label: string
    children: seq[NodeRef]

  Color = enum
    colRed, colGreen, colBlue

proc `+`*(a, b: Vec2): Vec2 {.inline, noSideEffect.} =
  ## Vector addition using backtick operator identifier
  Vec2(x: a.x + b.x, y: a.y + b.y)

func clampVal[T: Ordinal](val, lo, hi: T): T =
  if val < lo: lo
  elif val > hi: hi
  else: val

iterator countDown(n: Natural): int =
  var i: int = n
  while i > 0:
    yield i
    dec i

template withGuard(body: untyped) =
  defer:
    echo "cleanup"
  body

proc main() =
  let a = 0'u32
  let b = 1.5'f64
  let c = 0xff'i64
  let ch = '\n'
  let raw = r"C:\Users\demo""quoted"""
  let rawUpper = R"C:\" # trailing comment after uppercase raw
  let cstr = cstring"C:\" # trailing comment after generalized raw
  let pat = re"\d+\s+"
  let query = sql"SELECT ""id"" FROM items"
  let multi = """
Triple-quoted raw string
with \n preserved literally
"""
  let trailingQuote = """ends with "quote""""
  let msg = fmt"values: a={a}, b={b:.2f}, {{escaped}}"
  var `type` = "backtick ident"
  var tbl = initTable[string, int]()
  tbl[`type`] = clampVal[int](int(c), 0, 100)

  withGuard:
    for idx in 0 ..< 3:
      case idx
      of 0: discard a
      of 1: echo msg, ch, raw, multi
      else:
        try:
          if idx notin [0, 1]:
            echo Vec2(x: b, y: 2.0) + Vec2(x: 1.0, y: 3.0)
        except ValueError as e:
          raise e

when isMainModule:
  main()
