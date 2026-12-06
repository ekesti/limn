#include "common.hlsli"
#define MAX_LIGHTS 4
#pragma warning(disable: 3571)

/* Multi-line PBR compute & pixel shader sample */
cbuffer FrameData : register(b0, space1) {
    row_major float4x4 g_ViewProj : packoffset(c0);
    float3 g_CameraPos : packoffset(c4);
    float g_Time : packoffset(c4.w);
};

struct Particle {
    float4 position : SV_Position;
    nointerpolation uint id : TEXCOORD0;
    centroid float2 uv : TEXCOORD1;
    snorm float4 tint : COLOR0;
};

ConstantBuffer<FrameData> g_Frame : register(b1, space0);
StructuredBuffer<Particle> g_Input : register(t0);
RWStructuredBuffer<Particle> g_Output : register(u0);
Texture2D<float4> g_Albedo : register(t1);
RWTexture2D<unorm float4> g_Target : register(u1);
SamplerState g_LinearSampler : register(s0);
ByteAddressBuffer g_Meta : register(t2);

groupshared min16float4 s_TileColor[64];

[numthreads(8, 8, 1)]
void CSMain(uint3 tid : SV_DispatchThreadID, uint gidx : SV_GroupIndex) {
    Particle p = g_Input[tid.x];
    float3 dir = normalize(p.position.xyz - g_CameraPos);
    float ndotl = saturate(dot(dir, float3(0.0f, 1.0f, 0.0f)));
    half weight = clamp(half(ndotl), 0.0h, 1.0h);

    s_TileColor[gidx] = min16float4(lerp(p.tint.rgb, float3(1.0f, 0.5f, 0.25f), weight), 1.0h);
    AllMemoryBarrierWithGroupSync();

    [unroll]
    for (uint i = 0u; i < MAX_LIGHTS; ++i) {
        p.position = mul(g_ViewProj, p.position);
    }

    uint prev = 0u;
    InterlockedAdd(g_Output[tid.x].id, 1u, prev);

    [branch]
    if (prev > 0u) {
        g_Target[tid.xy] = g_Albedo.SampleLevel(g_LinearSampler, p.uv, 0.0f);
    }
}

[earlydepthstencil]
float4 PSMain(in Particle input, out float depth : SV_Depth) : SV_Target0 {
    const float4 RIGHT = float4(1.0f, 1.0f, 1.0f, 1.0f);
    float4 base = tex2D(g_LinearSampler, input.uv);
    float3 up = cross(float3(1.0f, 0.0f, 0.0f), float3(0.0f, 0.0f, 1.0f));
    depth = input.position.z;
    return (depth > 0.0f) ? (base * float4(up, 1.0f)) : RIGHT;
}
