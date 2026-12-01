#version 300 es
// One direction of a progressive blur: a Gaussian whose radius grows along the band, from none at
// its weak side to `uMax` at its strong side. Run twice, across the band and then along it. Taps
// are spread over three sigma and read from the mip level whose texels are as wide as the step
// between them, so a wide blur costs what a narrow one does and still averages every texel.
precision highp float;

uniform sampler2D uSource;
// CSS px of the source texture's top-left corner, and the CSS px it spans
uniform vec2 uSourceOrigin;
uniform vec2 uSourceSize;
// CSS px of the source that holds content; reads outside it repeat its edge
uniform vec4 uValid;
// CSS px of output pixel (0, 0)'s top-left corner, and where that pixel is in the target
uniform vec2 uOrigin;
uniform vec2 uSpot;
// device px per CSS px, for the output and the source alike
uniform float uDpr;
// > 0: the target is the bottom-up canvas, this tall
uniform float uFlip;
// direction of this pass
uniform vec2 uAxis;
// the coordinate the blur grows along (0: x, 1: y), where it is none, and where it is full
uniform int uAlong;
uniform vec2 uRamp;
// sigma at the strong side, CSS px
uniform float uMax;
// share of the band, from its weak side, over which the output fades in (0: no fade)
uniform float uFade;

out vec4 outColor;

const int TAPS = 16;

void main() {
  vec2 frag = gl_FragCoord.xy;
  if (uFlip > 0.0) frag.y = uFlip - frag.y;
  vec2 p = uOrigin + (frag - uSpot) / uDpr;
  float along = uAlong == 0 ? p.x : p.y;
  float t = clamp((along - uRamp.x) / (uRamp.y - uRamp.x), 0.0, 1.0);
  // Eased in: the eye reads blur by its radius's ratio, so a linear ramp looks like a sudden
  // step near the weak side. Squared, the blur creeps in and deepens towards the edge.
  float sigma = uMax * t * t;

  vec4 sum = vec4(0.0);
  float weights = 0.0;
  float sigmaPx = sigma * uDpr;
  if (sigmaPx < 0.3) {
    vec2 q = clamp(p, uValid.xy, uValid.zw);
    sum = textureLod(uSource, (q - uSourceOrigin) / uSourceSize, 0.0);
    weights = 1.0;
  } else {
    float step = max(1.0, 3.0 * sigmaPx / float(TAPS));
    float lod = log2(step);
    for (int k = -TAPS; k <= TAPS; k += 1) {
      float x = float(k) * step;
      float w = exp(-0.5 * x * x / (sigmaPx * sigmaPx));
      vec2 q = clamp(p + uAxis * (x / uDpr), uValid.xy, uValid.zw);
      sum += w * textureLod(uSource, (q - uSourceOrigin) / uSourceSize, lod);
      weights += w;
    }
  }
  vec4 color = sum / weights;
  // The band cross-fades with the content it lies under between 30% and 80% of the way to the
  // edge (see GlassProgressiveBlur's mask), where its blur is already a few px: a copy a frame
  // behind the scrolling content is soft there, never a sharp double.
  if (uFade > 0.0) color *= smoothstep(0.3, 0.8, t);
  outColor = color;
}
