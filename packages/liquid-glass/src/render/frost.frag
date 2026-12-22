#version 300 es
// What an element that filters the page behind it does to a backdrop, by `backdrop-filter` or as
// GlassProgressiveBlur. Copies the rest.
precision highp float;
uniform sampler2D uImage;
// The element's box in target pixels, and the centre, half size and corners of what shows of it.
uniform vec4 uBox;
uniform vec4 uClip;
uniform float uClipRadius;
uniform float uOpacity;
// The blur's radius in target pixels, and where it comes from: 0 all over, or from the top,
// right, bottom or left.
uniform float uBlur;
uniform int uSide;
uniform vec4 uColor[3];
in vec2 vUnit;
out vec4 color;

// GlassProgressiveBlur's five blurs, each reaching less far than the one before.
const float share[5] = float[](0.0625, 0.125, 0.25, 0.5, 1.0);
const float reach[5] = float[](1.0, 0.82, 0.66, 0.5, 0.36);

void main() {
  vec2 q = abs(gl_FragCoord.xy - uClip.xy) - uClip.zw + uClipRadius;
  float distance = min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - uClipRadius;
  float inside = clamp(0.5 - distance, 0.0, 1.0) * uOpacity;
  float radius = uBlur;
  if (uSide > 0) {
    vec2 depth = (gl_FragCoord.xy - uBox.xy) / uBox.zw;
    float away = uSide == 1 ? depth.y : uSide == 2 ? 1.0 - depth.x : uSide == 3 ? 1.0 - depth.y : depth.x;
    float sum = 0.0;
    for (int i = 0; i < 5; i++) {
      float part = share[i] * (1.0 - smoothstep(0.0, reach[i], away));
      sum += part * part;
    }
    radius *= sqrt(sum);
  }
  float texels = radius * 1.6;
  float level = max(0.0, log2(texels < 2.0 ? texels * 0.5 + 1.0 : texels));
  vec4 soft = textureLod(uImage, vUnit, level);
  vec4 c = vec4(soft.rgb / max(soft.a, 1e-4), 1.0);
  c.rgb = clamp(vec3(dot(uColor[0], c), dot(uColor[1], c), dot(uColor[2], c)), 0.0, 1.0);
  color = mix(textureLod(uImage, vUnit, 0.0), vec4(c.rgb * soft.a, soft.a), inside);
}
