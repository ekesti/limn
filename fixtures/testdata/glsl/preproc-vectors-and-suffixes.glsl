#version 450 core
#define SCALE 2.0f

layout(location = 0) in vec3 aPos;
uniform mat4 uMvp;
uniform sampler2D uTex;

struct Light {
    vec3 color;
    double intensity;
};

void main() {
    /* compute clip-space position */
    double energy = 1.5lf;
    uint mask = 0xFFu;
    gl_Position = uMvp * vec4(aPos * SCALE, 1.0f);
}
