import { esc, codeLang, cs, hexFloat, lit, p, rule, sigilIdent } from "../dsl/index.ts";

export default codeLang({
  name: "wgsl",
  group: "systems",
  extensions: ["wgsl"],
  rules: (g, ctx) => [
    hexFloat({ suffix: "fh" }),
    rule(
      p.seq(
        p.lit("->").emit("oper"),
        p.span(cs.ws),
        p.seq("@", p.char(cs.identStart), p.span(cs.identCont)).emit("var"),
        p.opt(
          p.seq(
            p.lit("(").emit("punct"),
            p.balanced("(", ")", {
              requireClose: true,
              body: { embedMode: ctx.root },
              closeKind: "punct",
            }),
          ),
        ),
      ),
      { trans: g.push(ctx.typeExpect!) },
    ),
  ],
  words: {
    keywords:
      "alias break case const const_assert continue continuing default diagnostic discard else enable fallthrough fn for if let loop override requires return struct switch var while",
    types:
      "bool f16 f32 i32 u32 vec2 vec3 vec4 vec2f vec3f vec4f vec2h vec3h vec4h vec2i vec3i vec4i vec2u vec3u vec4u mat2x2 mat2x3 mat2x4 mat3x2 mat3x3 mat3x4 mat4x2 mat4x3 mat4x4 mat2x2f mat2x2h mat2x3f mat2x3h mat2x4f mat2x4h mat3x2f mat3x2h mat3x3f mat3x3h mat3x4f mat3x4h mat4x2f mat4x2h mat4x3f mat4x3h mat4x4f mat4x4h array atomic ptr sampler sampler_comparison texture_1d texture_2d texture_2d_array texture_3d texture_cube texture_cube_array texture_multisampled_2d texture_depth_2d texture_depth_2d_array texture_depth_cube texture_depth_cube_array texture_depth_multisampled_2d texture_storage_1d texture_storage_2d texture_storage_2d_array texture_storage_3d texture_external",
    constants: "true false",
    typeAfter: "struct",
    typeAliasAfter: "alias",
    typeAfterArrow: true,
    typeParams: "<>",
    typePrefixRules: [
      sigilIdent("@", { emit: "var" }),
      lit("(", "punct"),
    ],
    funcAfter: "fn",
    paramTypes: "colon",
    varAfter: "let var const override",
    varTyped: true,
  },
  comments: { line: "//", block: ["/*", "*/"], nested: true },
  strings: [{ quote: '"', escape: esc.skip }],
  numberSuffix: p.char(cs.of("iufh")),
  sigils: { prefixes: "@" },
});
