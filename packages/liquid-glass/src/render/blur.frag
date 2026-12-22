#version 300 es
// One level of the blur chain: a 13 tap diamond over the level above, whose repeated use is a
// Gaussian. The weights are QuartzCore's.
precision highp float;
uniform sampler2D uImage;
uniform vec2 uTexel;
uniform float uLevel;
in vec2 vUnit;
out vec4 color;
vec4 tap(float x, float y) { return textureLod(uImage, vUnit + vec2(x, y) * uTexel, uLevel); }
void main() {
  color = tap(0.0, 0.0) * 0.105004
    + (tap(-1.0, 0.0) + tap(1.0, 0.0) + tap(0.0, -1.0) + tap(0.0, 1.0)) * 0.089989
    + (tap(-1.0, -1.0) + tap(1.0, -1.0) + tap(-1.0, 1.0) + tap(1.0, 1.0)) * 0.077120
    + (tap(-2.0, 0.0) + tap(2.0, 0.0) + tap(0.0, -2.0) + tap(0.0, 2.0)) * 0.056640;
}
