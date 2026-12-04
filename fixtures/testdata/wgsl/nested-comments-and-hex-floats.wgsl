/* Outer /* nested */ block comment */
struct Uniforms {
    mvp: mat4x4f,
    scale: f16,
};

@group(0) @binding(0) var<uniform> u: Uniforms;

@fragment
fn fs_main(@location(0) uv: vec2f) -> @location(0) vec4f {
    let half_val = 0x1.8p-1h;
    let factor = 2.0f;
    return vec4f(uv * factor, half_val, 1.0f);
}
