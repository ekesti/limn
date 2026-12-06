import { codeLang, cPreproc, cs, esc, p, rule, words } from "../dsl/index.ts";

const hlslSemantics = words({
  foldCase: true,
  const:
    "binormal blendindices blendweight color depth fog normal position positiont psize tangent tessfactor texcoord vface vpos",
});

function hlslVecMatTypes(): string {
  const out: string[] = [];
  for (const base of ["bool", "int", "uint", "half", "float", "double"]) {
    for (let r = 1; r <= 4; r++) {
      out.push(`${base}${r}`);
      for (let c = 1; c <= 4; c++) {
        out.push(`${base}${r}x${c}`);
      }
    }
  }
  for (const base of [
    "min16float",
    "min10float",
    "min16int",
    "min12int",
    "min16uint",
    "float16_t",
    "int16_t",
    "uint16_t",
  ]) {
    for (let r = 2; r <= 4; r++) {
      out.push(`${base}${r}`);
    }
  }
  return out.join(" ");
}

const HLSL_SCALAR_AND_OBJECT_TYPES =
  "void bool int uint dword half float double min16float min10float min16int min12int min16uint int16_t int32_t int64_t uint16_t uint32_t uint64_t float16_t float32_t float64_t string vector matrix Buffer RWBuffer ByteAddressBuffer RWByteAddressBuffer StructuredBuffer RWStructuredBuffer AppendStructuredBuffer ConsumeStructuredBuffer ConstantBuffer Texture1D Texture1DArray Texture2D Texture2DArray Texture2DMS Texture2DMSArray Texture3D TextureCube TextureCubeArray RWTexture1D RWTexture1DArray RWTexture2D RWTexture2DArray RWTexture3D FeedbackTexture2D FeedbackTexture2DArray SamplerState SamplerComparisonState sampler sampler1D sampler2D sampler3D samplerCUBE InputPatch OutputPatch PointStream LineStream TriangleStream RaytracingAccelerationStructure RayQuery BuiltInTriangleIntersectionAttributes";

export default codeLang({
  name: "hlsl",
  aliases: ["fx", "hlsli"],
  group: "systems",
  extensions: ["hlsl", "hlsli", "fx", "fxh"],
  rules: (g, ctx) => {
    const singleAttr = p.seq(
      p.lit("[").emit("punct"),
      p.span(cs.ws),
      p.seq(p.char(cs.identStart), p.span(cs.identCont)).emit("var"),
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
      p.span(cs.ws),
      p.lit("]").emit("punct"),
    );

    return [
      ...cPreproc(g, ctx),
      // HLSL attributes (`[numthreads(8, 8, 1)]`, `[unroll]`, `[branch]`, `[earlydepthstencil]`)
      rule(p.repeat(singleAttr, 1), {
        prevNot: cs.identCont.union(")]"),
      }),
      // Semantics after `:` (`: SV_Position`, `: SV_Target0`, `: TEXCOORD0`, `: COLOR0`)
      rule(
        p.seq(
          p.lit(":").emit("punct"),
          p.notLook(":"),
          p.span(cs.ws),
          p.choice(
            p.seq(p.litFold("SV_"), p.span(cs.identCont, { min: 1 })).emit("const"),
            p.seq(
              p.span(cs.alpha, { min: 1 }).classify(hlslSemantics, "plain", { requireHit: true }),
              p.span(cs.digit).emit("const"),
              p.notLook(p.char(cs.identCont)),
            ),
          ),
        ),
        { prevNot: cs.of(":") },
      ),
      // Generic resource/buffer declarations (`ConstantBuffer<FrameData> cb`, `StructuredBuffer<Particle> buf`)
      rule(
        p.seq(
          p.seq(p.char(cs.upper), p.span(cs.identCont)).emit("type"),
          p.lit("<").emit("oper"),
          p.look(
            p.limit(
              96,
              p.seq(
                p.balanced("<", ">", {
                  requireClose: true,
                  stop: cs.of("\n;{}&|="),
                }),
                p.span(cs.ws, { min: 1 }),
                p.char(cs.identStart),
              ),
            ),
          ),
        ),
        { prevNot: cs.identCont.union("."), trans: g.push(ctx.typeParams!) },
      ),
    ];
  },
  words: {
    keywords:
      "asm asm_fragment break case cbuffer centroid class column_major compile compile_fragment const continue default discard do else export extern for fxgroup groupshared if in inline inout interface line lineadj linear namespace nointerpolation noperspective out packoffset pass pixelfragment point precise register return row_major sample shared snorm stateblock stateblock_state static struct switch tbuffer technique technique10 technique11 template this triangle triangleadj typedef uniform unorm unsigned vertexfragment volatile while",
    types: `${HLSL_SCALAR_AND_OBJECT_TYPES} ${hlslVecMatTypes()}`,
    constants: "true false NULL",
    typeAfter: "struct class interface cbuffer tbuffer",
    typeParams: "<>",
  },
  comments: { line: "//", block: ["/*", "*/"] },
  strings: [{ quote: '"', escape: esc.backslash("hex2", "u4", "oct3") }],
  numberSuffix: p.span(cs.of("uUfFhHlL"), { min: 1, max: 2 }),
});
