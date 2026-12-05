import { esc, codeLang, cPreproc, cs, p } from "../dsl/index.ts";

export default codeLang({
  name: "glsl",
  aliases: ["vert", "frag"],
  group: "systems",
  extensions: ["glsl", "vert", "frag"],
  rules: (g, ctx) => cPreproc(g, ctx),
  words: {
    keywords:
      "attribute break buffer case centroid coherent const continue default discard do else flat for highp if in inout invariant layout lowp mediump noperspective out patch precise readonly restrict return sample shared smooth struct subroutine switch uniform varying volatile while writeonly",
    types:
      "void bool int uint float double vec2 vec3 vec4 dvec2 dvec3 dvec4 bvec2 bvec3 bvec4 ivec2 ivec3 ivec4 uvec2 uvec3 uvec4 mat2 mat3 mat4 mat2x2 mat2x3 mat2x4 mat3x2 mat3x3 mat3x4 mat4x2 mat4x3 mat4x4 atomic_uint sampler1D sampler2D sampler3D samplerCube sampler1DArray sampler2DArray samplerCubeArray sampler2DMS sampler2DMSArray samplerBuffer sampler2DRect sampler1DShadow sampler2DShadow samplerCubeShadow sampler1DArrayShadow sampler2DArrayShadow samplerCubeArrayShadow sampler2DRectShadow isampler1D isampler2D isampler3D isamplerCube isampler1DArray isampler2DArray isamplerCubeArray isampler2DMS isampler2DMSArray isamplerBuffer isampler2DRect usampler1D usampler2D usampler3D usamplerCube usampler1DArray usampler2DArray usamplerCubeArray usampler2DMS usampler2DMSArray usamplerBuffer usampler2DRect image1D image2D image3D imageCube image1DArray image2DArray imageCubeArray image2DMS image2DMSArray imageBuffer image2DRect iimage1D iimage2D iimage3D iimageCube iimage1DArray iimage2DArray iimageCubeArray iimage2DMS iimage2DMSArray iimageBuffer iimage2DRect uimage1D uimage2D uimage3D uimageCube uimage1DArray uimage2DArray uimageCubeArray uimage2DMS uimage2DMSArray uimageBuffer uimage2DRect",
    constants: "true false",
    typeAfter: "struct",
  },
  comments: { line: "//", block: ["/*", "*/"] },
  strings: [{ quote: '"', escape: esc.backslash() }],
  numberSuffix: p.choice("lf", "LF", p.char(cs.of("uUfF"))),
});
