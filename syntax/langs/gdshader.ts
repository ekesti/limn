import { codeLang, cPreproc, cs, esc, p } from "../dsl/index.ts";

const GDSHADER_KEYWORDS =
  "break case const continue default discard do else flat for global group_uniforms highp if in inout instance lowp mediump out render_mode return shader_type smooth struct switch uniform varying void while";

const GDSHADER_HINTS =
  "filter_linear filter_linear_mipmap filter_linear_mipmap_anisotropic filter_nearest filter_nearest_mipmap filter_nearest_mipmap_anisotropic hint_anisotropy hint_color hint_default_black hint_default_transparent hint_default_white hint_depth_texture hint_normal hint_normal_roughness_texture hint_range hint_roughness_a hint_roughness_b hint_roughness_g hint_roughness_gray hint_roughness_normal hint_roughness_r hint_screen_texture repeat_disable repeat_enable source_color";

const GDSHADER_TYPES =
  "bool bvec2 bvec3 bvec4 float int isampler2D isampler2DArray isampler3D ivec2 ivec3 ivec4 mat2 mat3 mat4 sampler2D sampler2DArray sampler3D samplerCube samplerCubeArray uint usampler2D usampler2DArray usampler3D uvec2 uvec3 uvec4 vec2 vec3 vec4";

export default codeLang({
  name: "gdshader",
  group: "systems",
  extensions: ["gdshader", "gdshaderinc"],
  rules: (g, ctx) => cPreproc(g, ctx),
  words: {
    keywords: `${GDSHADER_KEYWORDS} ${GDSHADER_HINTS}`,
    types: GDSHADER_TYPES,
    constants: "true false PI TAU E",
    typeAfter: "struct",
  },
  comments: { line: "//", block: ["/*", "*/"] },
  strings: [{ quote: '"', escape: esc.backslash() }],
  numberSuffix: p.char(cs.of("uUfF")),
});
