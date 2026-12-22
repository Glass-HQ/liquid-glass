#version 300 es
// One rectangle, given in the target's pixels.
uniform vec4 uRect;
uniform vec2 uTarget;
out vec2 vUnit;
void main() {
  vUnit = vec2(gl_VertexID & 1, gl_VertexID >> 1);
  vec2 position = (uRect.xy + vUnit * uRect.zw) / uTarget * 2.0 - 1.0;
  gl_Position = vec4(position, 0.0, 1.0);
}
