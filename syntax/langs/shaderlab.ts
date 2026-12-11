import {
  blockComment,
  cs,
  defineLang,
  esc,
  ident,
  lineComment,
  lit,
  number,
  p,
  rule,
  string,
  type SyntaxRule,
  words,
} from "../dsl/index.ts";

const shaderlabWords = words({
  kwd: "Shader Properties SubShader Pass GrabPass UsePass Category Fallback CustomEditor Dependency Tags LOD Name PackageRequirements Cull ZWrite ZTest Offset Blend BlendOp AlphaToMask ColorMask Stencil Ref ReadMask WriteMask Comp Fail ZFail Conservative Lighting Material Fog SeparateSpecular Diffuse Ambient Specular Shininess Emission BindChannels Bind SetTexture Combine ConstantColor Matrix",
  type: "Int Integer Float Range Color Vector Cube CubeArray",
  const: "On Off Back Front True False",
});

function shaderEmbedBlock(open: string, close: string, lang: string): SyntaxRule {
  return rule(
    p.seq(
      p.lit(open).emit("kwd"),
      p.wordEnd(),
      p.until(close, {
        afterIn: cs.identCont.invert(),
        body: { embed: lang },
      }),
      p.opt(p.seq(p.lit(close).emit("kwd"), p.wordEnd())),
    ),
    { prevNot: cs.identCont },
  );
}

export default defineLang(
  {
    name: "shaderlab",
    aliases: ["shader"],
    group: "systems",
    extensions: ["shader"],
  },
  (g) => {
    const root = g.mode("root");

    const singleAttr = p.seq(
      p.lit("[").emit("punct"),
      p.span(cs.ws),
      p.seq(p.char(cs.identStart), p.span(cs.identCont)).emit("var"),
      p.opt(
        p.seq(
          p.lit("(").emit("punct"),
          p.balanced("(", ")", {
            requireClose: true,
            body: { embedMode: root },
            closeKind: "punct",
          }),
        ),
      ),
      p.span(cs.ws),
      p.lit("]").emit("punct"),
    );

    root.skipSpaces().rules(
      lineComment("//"),
      blockComment("/*", "*/"),
      string('"', { escape: esc.backslash() }),
      shaderEmbedBlock("CGPROGRAM", "ENDCG", "hlsl"),
      shaderEmbedBlock("CGINCLUDE", "ENDCG", "hlsl"),
      shaderEmbedBlock("HLSLPROGRAM", "ENDHLSL", "hlsl"),
      shaderEmbedBlock("HLSLINCLUDE", "ENDHLSL", "hlsl"),
      shaderEmbedBlock("GLSLPROGRAM", "ENDGLSL", "glsl"),
      shaderEmbedBlock("GLSLINCLUDE", "ENDGLSL", "glsl"),
      // Digit-prefixed ShaderLab texture property types (`2DArray`, `2D`, `3D`)
      rule(p.seq(p.choice("2DArray", "2D", "3D"), p.wordEnd()).emit("type"), {
        prevNot: cs.identCont,
      }),
      // Property attributes (`[Header(...)]`, `[Toggle]`, `[NoScaleOffset]`, `[MainTexture]`)
      rule(p.repeat(singleAttr, 1), {
        prevNot: cs.identCont.union(")]"),
      }),
      number({ dotLeading: true }),
      number(),
      ident({ table: shaderlabWords, fallback: "var" }),
      lit(["=", "+", "-", "*", "/"], "oper"),
      lit(["{", "}", "(", ")", "[", "]", ",", ";", ":", "."], "punct"),
    );
  },
);
