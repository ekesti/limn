shader_type spatial;
render_mode blend_mix, depth_draw_opaque, cull_back;

#include "res://shaders/common.gdshaderinc"
#define RIM_POWER 3.0
#ifdef USE_TINT
const vec3 TINT_BIAS = vec3(0.05, 0.02, 0.0);
#endif

/* Godot 4 spatial shader sample */
group_uniforms surface;
uniform vec4 albedo_color : source_color = vec4(1.0, 0.85, 0.7, 1.0);
uniform float roughness : hint_range(0.0, 1.0, 0.01) = 0.45;
uniform sampler2D albedo_tex : source_color, filter_linear_mipmap, repeat_enable;
uniform sampler2D normal_tex : hint_normal, filter_nearest;
instance uniform float pulse_phase = 0.0;

struct WaveData {
    vec3 offset;
    float energy;
};

varying vec3 world_pos;

void vertex() {
    float angle = mod(TIME + pulse_phase, TAU) + PI * 0.5;
    WaveData wave = WaveData(vec3(0.0, sin(angle) * 0.1, 0.0), E);
    VERTEX += wave.offset;
    world_pos = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz;
}

void fragment() {
    vec4 tex = texture(albedo_tex, UV);
    if (tex.a < 0.1) {
        discard;
    }
    ALBEDO = tex.rgb * albedo_color.rgb;
    ROUGHNESS = roughness;
    NORMAL_MAP = texture(normal_tex, UV).rgb;
}
