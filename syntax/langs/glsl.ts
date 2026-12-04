import { esc, codeLang, cPreproc, cs, p } from "../dsl/index.ts";

export default codeLang({
  name: "glsl",
  aliases: ["vert", "frag"],
  group: "systems",
  extensions: ["glsl", "vert", "frag"],
  rules: (g, ctx) => cPreproc(g, ctx),
  words: {
    keywords:
      "attribute break case centroid const continue default discard do else flat for highp if in inout invariant layout lowp mediump noperspective out patch precise return sample smooth struct subroutine switch uniform varying volatile while",
    types:
      "void bool int uint float double vec2 vec3 vec4 dvec2 dvec3 dvec4 bvec2 bvec3 bvec4 ivec2 ivec3 ivec4 uvec2 uvec3 uvec4 mat2 mat3 mat4 mat2x2 mat2x3 mat2x4 mat3x2 mat3x3 mat3x4 mat4x2 mat4x3 mat4x4 sampler1D sampler2D sampler3D samplerCube sampler2DShadow samplerCubeShadow isampler2D usampler2D image2D",
    constants: "true false",
    typeAfter: "struct",
  },
  comments: { line: "//", block: ["/*", "*/"] },
  strings: [{ quote: '"', escape: esc.backslash() }],
  numberSuffix: p.choice("lf", "LF", p.char(cs.of("uUfF"))),
});
