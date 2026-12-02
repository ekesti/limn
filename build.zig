const std = @import("std");

pub fn build(b: *std.Build) void {
    const target = b.standardTargetOptions(.{});
    const optimize = b.standardOptimizeOption(.{});

    const limn_mod = b.addModule("limn", .{
        .root_source_file = b.path("zig/src/root.zig"),
        .target = target,
        .optimize = optimize,
    });

    const c_mod = b.createModule(.{
        .root_source_file = b.path("zig/src/c_api.zig"),
        .target = target,
        .optimize = optimize,
        .link_libc = true,
    });
    c_mod.addImport("limn", limn_mod);

    const static_lib = b.addLibrary(.{
        .linkage = .static,
        .name = "limn",
        .root_module = c_mod,
    });
    static_lib.installHeader(b.path("zig/include/limn.h"), "limn.h");
    b.installArtifact(static_lib);

    const shared_lib = b.addLibrary(.{
        .linkage = .dynamic,
        .name = "limn",
        .root_module = c_mod,
    });
    b.installArtifact(shared_lib);

    const install_shared = b.addInstallArtifact(shared_lib, .{});
    const install_shared_header = b.addInstallHeaderFile(b.path("zig/include/limn.h"), "limn.h");
    const shared_step = b.step("shared", "Build and install the C99 shared library and header");
    shared_step.dependOn(&install_shared.step);
    shared_step.dependOn(&install_shared_header.step);

    const core_tests = b.addTest(.{
        .name = "core_test",
        .root_module = b.createModule(.{
            .root_source_file = b.path("zig/test/core_test.zig"),
            .target = target,
            .optimize = optimize,
            .imports = &.{
                .{ .name = "limn", .module = limn_mod },
            },
        }),
    });
    const run_core_tests = b.addRunArtifact(core_tests);

    const c_test_exe = b.addExecutable(.{
        .name = "c_api_test",
        .root_module = b.createModule(.{
            .target = target,
            .optimize = optimize,
            .link_libc = true,
        }),
    });
    c_test_exe.root_module.addCSourceFile(.{
        .file = b.path("zig/test/c_api_test.c"),
        .flags = &.{ "-std=c99", "-Wall", "-Wextra", "-Werror" },
    });
    c_test_exe.root_module.addIncludePath(b.path("zig/include"));
    c_test_exe.root_module.linkLibrary(static_lib);
    const run_c_tests = b.addRunArtifact(c_test_exe);

    const lib_tests = b.addTest(.{
        .name = "lib_test",
        .root_module = limn_mod,
    });
    const run_lib_tests = b.addRunArtifact(lib_tests);

    const test_step = b.step("test", "Run Zig unit tests and C ABI tests");
    test_step.dependOn(&run_lib_tests.step);
    test_step.dependOn(&run_core_tests.step);
    test_step.dependOn(&run_c_tests.step);

    const bench_exe = b.addExecutable(.{
        .name = "limn_bench",
        .root_module = b.createModule(.{
            .root_source_file = b.path("zig/bench/bench.zig"),
            .target = target,
            .optimize = optimize,
            .imports = &.{
                .{ .name = "limn", .module = limn_mod },
            },
        }),
    });
    const run_bench = b.addRunArtifact(bench_exe);
    const bench_step = b.step("bench", "Run Zig throughput benchmarks");
    bench_step.dependOn(&run_bench.step);

    const parity_exe = b.addExecutable(.{
        .name = "limn_parity",
        .root_module = b.createModule(.{
            .root_source_file = b.path("zig/test/parity.zig"),
            .target = target,
            .optimize = optimize,
            .imports = &.{
                .{ .name = "limn", .module = limn_mod },
            },
        }),
    });
    const install_parity = b.addInstallArtifact(parity_exe, .{});
    const parity_step = b.step("parity", "Build the parity test adapter binary");
    parity_step.dependOn(&install_parity.step);
}
