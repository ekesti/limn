package demo.contextual

// Contextual keywords stay identifiers outside declarations
let open = 1
let sealed = open + 1
var abstract = sealed
let public = abstract
let private = public
let protected = private
let override = protected
let redef = override

let values = [open, sealed, abstract]
values.push(open)
let total = open + sealed
let flag = open == sealed
open(values)
let current = get()
set(1)

// The same words are keywords in declarations
public open class Widget {
    protected var size: Int64 = 0

    public open func grow(): Unit {
        size += 1
    }
}

public abstract class Base {
    public abstract func run(): Unit
}

public sealed class Locked {}

public class Derived <: Base {
    public override func run(): Unit {}
    public redef func grow(): Unit {}
}

public struct Holder {
    private var count: Int64 = 0

    public prop value: Int64 {
        get() {
            return count
        }
        set(v) {
            count = v
        }
    }

    public prop label: String {
        get() {
            return "holder"
        }
    }
}

// Raw identifiers escape keywords
let `if` = 1
let `class` = `if` + 1
