import { esc, codeLang, cs, hexFloat, p } from "../dsl/index.ts";

export default codeLang({
  name: "wgsl",
  group: "systems",
  extensions: ["wgsl"],
  rules: [hexFloat({ suffix: "fh" })],
  words: {
    keywords:
      "alias break case const const_assert continue continuing default diagnostic discard else enable fallthrough fn for if let loop override requires return struct switch var while",
    types:
      "bool f16 f32 i32 u32 vec2 vec3 vec4 vec2f vec3f vec4f vec2i vec3i vec4i vec2u vec3u vec4u mat2x2 mat2x3 mat2x4 mat3x2 mat3x3 mat3x4 mat4x2 mat4x3 mat4x4 mat2x2f mat3x3f mat4x4f array atomic ptr sampler sampler_comparison texture_1d texture_2d texture_2d_array texture_3d texture_cube texture_storage_2d",
    constants: "true false",
    typeAfter: "struct alias",
    typeAfterArrow: true,
    typeParams: "<>",
    funcAfter: "fn",
    paramTypes: "colon",
  },
  comments: { line: "//", block: ["/*", "*/"], nested: true },
  strings: [{ quote: '"', escape: esc.skip }],
  numberSuffix: p.char(cs.of("iufh")),
  sigils: { prefixes: "@" },
});
