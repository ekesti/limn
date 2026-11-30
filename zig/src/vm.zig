const format = @import("vm/format.zig");
const compile = @import("vm/compile.zig");

pub const WordTableSpec = format.WordTableSpec;
pub const VMSpec = format.VMSpec;
pub const makeVMGrammar = compile.makeVMGrammar;
