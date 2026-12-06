package demo

import "core:fmt"
import "core:slice"

/* Nested /* block */ comment */

@(private="file")
MAX_ITEMS :: 64

Color :: enum u8 {
    Red,
    Green,
    Blue,
}

Flags :: bit_set[Color; u8]

Header :: bit_field u32 {
    version: u8 | 4,
    length:  u16 | 12,
    tag:     u16 | 16,
}

Node :: struct #packed {
    id:    u64le,
    value: f32,
    next:  ^Node,
}

Result :: union #no_nil {
    int,
    string,
}

foreign import libc "system:c"
@(default_calling_convention="c")
foreign libc {
    puts :: proc(s: cstring) -> i32 ---
}

@(require_results)
sum_slice :: proc(items: []$T, loc := #caller_location) -> T where size_of(T) <= 8 {
    total: T
    #no_bounds_check for i in 0..<len(items) {
        total += items[i]
    }
    return total
}

@private
parse_first :: proc(m: map[string]int, key: string) -> (val: int, ok: bool) {
    v := m[key] or_return
    return v, true
}

main :: proc() {
    arr := make([dynamic]int, 0, MAX_ITEMS)
    defer delete(arr)

    for i in 0..=4 {
        append(&arr, i * 2)
    }

    when ODIN_OS == .Linux {
        raw := `raw multiline
string with \n untouched`
        triple_raw := ```triple raw with `backticks`
preserved```
        triple_esc := """triple quoted
with \n escape and "quotes" inside"""
        ch := '\n'
        z := 1.5 + 2.0i
        bits := 0h3f80_0000
        fmt.println(raw, triple_raw, triple_esc, ch, z, bits, sum_slice(arr[:]))
    }

    #partial switch Color.Red {
    case .Red:
        x := auto_cast 42
        y := transmute(u32) f32(1.0)
        _ = cast(i64) x + i64(y)
    }
}
