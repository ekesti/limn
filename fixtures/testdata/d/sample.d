module demo.math;

import std.stdio;

// Line comment
/* Block comment */
/+ Nested /+ block +/ comment +/

alias Count = ulong;

enum Mode { Fast, Safe }

interface Runner {
    void run() @safe;
}

template Pair(T) {
    struct Pair {
        T first;
        T second;
    }
}

@safe @nogc pure nothrow
Count addChecked(const Count a, immutable Count b) {
    return a + b;
}

@property int answer() @trusted {
    return 42;
}

void main() {
    auto raw1 = `raw\nstring`;
    auto raw2 = r"C:\path\to\file";
    auto msg = "hello\n\x41";
    char ch = '\n';
    auto cb = function(int x) => x * 2;
    auto dg = delegate(int x) { return x + 1; };
    auto total = addChecked(10UL, 0x1.8p+2);
    mixin("int y = 1;");
    writeln(raw1, raw2, msg, ch, cb(3), dg(4), total, true, null);
}
