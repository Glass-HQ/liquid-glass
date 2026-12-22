#version 300 es
// Draws one piece of the page into a backdrop, inside its scroller's rounded clip.
precision highp float;
uniform sampler2D uImage;
uniform vec4 uSource;
// The clip's centre and half size in target pixels, and its radius.
uniform vec4 uClip;
uniform float uClipRadius;
uniform float uOpacity;
uniform float uStraight;
in vec2 vUnit;
out vec4 color;
void main() {
  vec2 q = abs(gl_FragCoord.xy - uClip.xy) - uClip.zw + uClipRadius;
  float distance = min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - uClipRadius;
  float inside = clamp(0.5 - distance, 0.0, 1.0);
  vec4 texel = texture(uImage, uSource.xy + vUnit * uSource.zw);
  texel.rgb *= mix(1.0, texel.a, uStraight);
  color = texel * (uOpacity * inside);
}
