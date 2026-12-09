package demo.app

import std.collection.HashMap
import std.io.*

/* Nested /* block */ comments stay commented. */
// TODO: verify overflow strategy

@OverflowWrapping
public const MAX_ITEMS: Int64 = 64

public open class Shape {
    protected var name: String = "shape"

    public init(name: String) {
        this.name = name
    }

    public open func area(): Float64 {
        return 0.0
    }
}

public class Container<T> where T <: Comparable<T> {
    private var items: Array<T> = []

    public func add(item: T): Unit {
        items.add(item)
    }
}

public struct Point {
    var x: Float64
    var y: Float64

    public init(x: Float64, y: Float64) {
        this.x = x
        this.y = y
    }

    public mut func scale(factor: Float64): Unit {
        x *= factor
        y *= factor
    }

    public prop length: Float64 {
        get() {
            return (x ** 2 + y ** 2) ** 0.5
        }
    }
}

public enum Color {
    | Red | Green | Blue
}

public interface Named {
    func label(): String
}

extend Point <: Named {
    public func label(): String {
        return "Point(${x}, ${y})"
    }
}

func sort<T>(items: Array<T>): Array<T> where T <: Comparable<T> {
    return items
}

main(): Int64 {
    let p = Point(3.0, 4.0)
    var total: Float64 = 0.0
    let names = ["仓颉", "Cangjie"]
    let maybe: Option<Int64> = None
    let add: (Int64, Int64) -> Int64 = { a, b => a + b }

    for (item in names) {
        total += 1.0
    }
    while (total > 0.0) {
        total -= 1.0
    }

    match (p) {
        case Point(x, y) => println("${x},${y}")
        case Color.Red => println("red")
        case other: Point => println(other.label())
        case _ => println("unknown")
    }

    try {
        throw Exception("boom")
    } catch (e: Exception) {
        println(e.message)
    } finally {
        println("done")
    }

    if (let Some(v) <- maybe) {
        println(v)
    } else {
        println(maybe ?? 0)
    }

    let range = 0..=MAX_ITEMS
    let sliced = names[0..2]
    let piped = names |> map({ n => n }) ~> count()
    let bits = 0b1010_1010 | 0o755 ^ 0xFF_FF

    spawn { println("async") }
    synchronized (lock) { println("locked") }
    unsafe { let raw = CPointer<Int64>() }
    return 0
}
