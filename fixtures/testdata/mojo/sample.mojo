# Vector math in Mojo
from math import sqrt

alias Float4 = SIMD[DType.float32, 4]

trait Printable:
    fn show(self) -> String: ...

@value
struct Point(Printable):
    var x: Float64
    var y: Float64

    fn length(read self) -> Float64:
        return sqrt(self.x * self.x + self.y * self.y)

    fn show(self) -> String:
        return "Point\n"

@always_inline
fn scale(mut p: Point, factor: Float64) raises -> Bool:
    let limit: Int = 100
    var active: Bool = True
    p.x *= factor
    p.y *= factor
    if p.length() > Float64(limit):
        raise Error("overflow")
    return active

def main():
    """Entry point docstring."""
    raw = r'raw\path'
    var p = Point(3.0, 4.0)
    try:
        _ = scale(p, 2.0)
    except e:
        print(raw, None)
