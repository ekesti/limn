const format = @import("vm/format.zig");
const compile = @import("vm/compile.zig");

pub const WordTableSpec = format.WordTableSpec;
pub const PoolSpec = format.PoolSpec;
pub const CompiledPool = format.CompiledPool;
pub const VMSpec = format.VMSpec;
pub const compilePoolComptime = compile.compilePoolComptime;
pub const makeVMGrammar = compile.makeVMGrammar;
