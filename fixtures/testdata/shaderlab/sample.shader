// Unity ShaderLab sample with embedded HLSL and GLSL passes
Shader "Custom/LitRim" {
    Properties {
        [Header(Base Surface)]
        [MainTexture] _MainTex ("Albedo", 2D) = "white" {}
        [MainColor] _Color ("Tint", Color) = (1, 1, 1, 1)
        _Roughness ("Roughness", Range(0.0, 1.0)) = 0.5
        [NoScaleOffset] _EnvMap ("Environment", Cube) = "" {}
        [Toggle(_USE_RIM)] _UseRim ("Enable Rim", Float) = 1
        [HideInInspector] _LayerIndex ("Layer", Int) = 0
        _Slices ("Atlas", 2DArray) = "" {}
    }

    SubShader {
        Tags { "RenderType" = "Opaque" "Queue" = "Geometry" }
        LOD 200

        /* Main forward pass */
        Pass {
            Name "ForwardLit"
            Cull Back
            ZWrite On
            ZTest LEqual
            Blend SrcAlpha OneMinusSrcAlpha

            Stencil {
                Ref 1
                Comp Always
                Pass Replace
            }

            HLSLPROGRAM
            #pragma vertex vert
            #pragma fragment frag
            #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"

            struct Attributes {
                float4 positionOS : POSITION;
                float2 uv : TEXCOORD0;
            };

            struct Varyings {
                float4 positionHCS : SV_Position;
                float2 uv : TEXCOORD0;
            };

            half4 _Color;

            Varyings vert(Attributes IN) {
                Varyings OUT;
                OUT.positionHCS = TransformObjectToHClip(IN.positionOS.xyz);
                OUT.uv = IN.uv;
                return OUT;
            }

            half4 frag(Varyings IN) : SV_Target {
                return _Color;
            }
            ENDHLSL
        }

        Pass {
            Name "GLSLFallback"

            GLSLPROGRAM
            #version 300 es
            uniform vec4 _Color;
            out vec4 fragColor;
            void main() {
                fragColor = _Color;
            }
            ENDGLSL
        }
    }

    Fallback "Diffuse"
    CustomEditor "CustomLitShaderGUI"
}
