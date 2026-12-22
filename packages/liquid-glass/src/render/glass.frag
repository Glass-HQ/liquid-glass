#version 300 es
// Liquid Glass: Apple's `glassBackground` filter and the highlight layer above it, in one pass.
//
// The optics follow QuartzCore as documented by ktiays in IPR (MIT, github.com/ktiays/IPR), and
// the names below are the recipe's (optics/recipe.ts). Distances are CSS pixels, negative inside.
precision highp float;

#define SHAPES 8

uniform sampler2D uBackdrop;
// A lens's own content (its labels), which it bends apart from the page behind it.
uniform sampler2D uContent;
uniform bool uHasContent;
// Pixels to CSS pixels in the surface's own space: scale xy, offset zw.
uniform vec4 uFragment;
// The surface's space to the backdrop's texture: scale xy, offset zw.
uniform vec4 uMap;
// Texels of the backdrop per CSS pixel.
uniform float uDensity;
uniform float uPixel;

uniform int uCount;
// Centre and half size, then the four corner radii (tl, tr, br, bl).
uniform vec4 uShape[SHAPES];
uniform vec4 uRadii[SHAPES];
uniform float uMelt;
uniform float uSoft;

uniform float uRecipe[RECIPE_LENGTH];
uniform vec4 uFace[3];
uniform vec4 uBleed[3];
uniform vec4 uTint[3];
// On light glass the tint reaches as far out as the hairline does.
uniform bool uTintOut;

out vec4 color;

const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);
const float EXPANSION = 1.516390;

float unit(float value) { return clamp(value, 0.0, 1.0); }
vec2 unit2(vec2 value) { return clamp(value, 0.0, 1.0); }
vec3 apply(vec4 rows[3], vec3 c) {
  vec4 v = vec4(c, 1.0);
  return vec3(dot(rows[0], v), dot(rows[1], v), dot(rows[2], v));
}

// ---- The shape: distance to the edge and the direction away from it ----

// A corner whose curvature eases into the straight sides, as Apple draws them. `side` is 1 on an
// axis too short for the ease, where the corner turns into a circle's.
vec3 corner(vec2 p, vec2 halfSize, float radius) {
  float extent = max(radius, 0.001) * EXPANSION;
  vec2 circle = clamp((EXPANSION - halfSize / max(radius, 0.001)) / (EXPANSION - 1.0), 0.0, 1.0);
  float inset = mix(extent, radius, max(circle.x, circle.y));
  vec2 q = p - halfSize + inset;
  vec2 u = max(vec2(0.0), (p - halfSize + extent) / extent);
  float along = length(u);
  float high = max(u.x, u.y);
  float t = high > 0.0 ? min(u.x, u.y) / high : 0.0;
  float ease = (((-0.5398552 * t + 1.8142069) * t - 1.9336953) * t + 0.3369532) * t + 0.4460091;
  float smooth_ = along + 1.0 - 1.0 / (1.0 - t * t * unit(along) * ease);
  float round_ = length(max(EXPANSION * u - (EXPANSION - 1.0), 0.0)) / EXPANSION
    + 1.0 - 1.0 / EXPANSION;
  vec2 mixed = mix(vec2(smooth_), vec2(round_), circle);
  float turn = u.y > u.x ? 1.0 : -1.0;
  float contour = mix(mixed.x, mixed.y, unit(0.5 - turn + turn * t)) - 1.0;
  vec2 outside = max(vec2(0.0), q);
  vec2 normal = dot(outside, outside) > 0.0
    ? normalize(outside)
    : (q.x > q.y ? vec2(1.0, 0.0) : vec2(0.0, 1.0));
  return vec3(min(max(q.x, q.y), 0.0) + extent * contour, normal);
}

vec3 field(vec2 p) {
  vec3 result = vec3(1e4, 0.0, 0.0);
  vec2 slope = vec2(0.0);
  for (int i = 0; i < SHAPES; i++) {
    if (i >= uCount) break;
    vec2 local = p - uShape[i].xy;
    vec2 halfSize = uShape[i].zw;
    vec2 side = vec2(local.x < 0.0 ? -1.0 : 1.0, local.y < 0.0 ? -1.0 : 1.0);
    vec4 radii = uRadii[i];
    float radius = side.y < 0.0
      ? (side.x < 0.0 ? radii.x : radii.y)
      : (side.x < 0.0 ? radii.w : radii.z);
    vec3 shape = corner(abs(local), halfSize, radius);
    vec2 normal = shape.yz * side;
    vec2 ellipse = vec2(local.x, halfSize.x * local.y / halfSize.y);
    if (uRecipe[ovalization] > 0.0 && dot(ellipse, ellipse) > 0.0)
      normal = normalize(mix(normal, normalize(ellipse), uRecipe[ovalization]));
    vec2 steep = normal;
    if (uSoft > 0.0) {
      // A round shape shrinks as its distances are blurred, and a small one is gone. `cut.ts` cuts
      // a menu's list to what is left.
      float half_ = min(halfSize.x, halfSize.y);
      float middle = max(0.0, shape.x + half_);
      float round_ = unit(radius / half_) * uSoft;
      float blurred = sqrt(middle * middle + 1.57 * round_ * round_);
      steep *= middle / max(blurred, 1e-3);
      shape.x = blurred - half_;
    }
    if (i == 0) {
      slope = steep;
      result = vec3(shape.x, normal);
    } else if (uSoft > 0.0) {
      // The nearer of two distances, both blurred. They are straight enough for Clark's formula.
      float spread = max(uSoft * distance(steep, slope), 1e-3);
      float a = (result.x - shape.x) / spread;
      float t = 1.0 / (1.0 + exp(-1.702 * a));
      result = vec3(
        mix(result.x, shape.x, t) - spread * 0.3989 * exp(-0.5 * a * a),
        mix(result.yz, normal, t)
      );
      slope = mix(slope, steep, t);
    } else {
      // Neighbouring shapes melt together, more where they face each other.
      float width = max(unit(0.5 - 0.5 * dot(normal, result.yz)) * uMelt, 1e-4);
      float t = unit((result.x - shape.x) * 0.5 / width + 0.5);
      result = vec3(
        mix(result.x, shape.x, t) - width * t * (1.0 - t),
        mix(result.yz, normal, t)
      );
    }
  }
  return result;
}

// ---- The backdrop ----

float level(float radius) {
  float texels = radius * uDensity * 1.6;
  return max(0.0, log2(texels < 2.0 ? texels * 0.5 + 1.0 : texels));
}
vec3 page(vec2 p, float radius) {
  vec4 c = textureLod(uBackdrop, p * uMap.xy + uMap.zw, level(radius));
  return c.rgb / max(c.a, 1e-4);
}

// A quarter circle's worth of bend, strongest at the edge and gone at `height`.
float bend(float depth, float amount, float height) {
  float s = unit(depth / height);
  return amount * (1.0 - sqrt((2.0 - s) * s));
}

// The blur's radius at a distance from the edge.
float blurAt(float distance) {
  float inner = unit((distance - uRecipe[blurDepth]) / (-1.0 - uRecipe[blurDepth]));
  float edge = unit(distance + 1.0);
  float share = mix(uRecipe[blurAt0], uRecipe[blurAt1], inner);
  share -= (uRecipe[blurAt1] - uRecipe[blurAt2]) * edge;
  share -= distance >= 0.0 ? uRecipe[blurAt2] - uRecipe[blurAt3] : 0.0;
  return uRecipe[blur] * share;
}

// What a lens shows at `p`: the page behind it, drawn in from around the lens, and on that its own
// content, pushed out.
vec3 lens(vec2 p, vec3 shape) {
  vec2 normal = shape.yz;
  float depth = -shape.x;
  if (depth < 0.0) return page(p, 0.0);
  vec2 local = p - uShape[0].xy;
  vec2 ellipse = vec2(local.x, uShape[0].z * local.y / uShape[0].w);
  vec2 lean = normalize(mix(normal, ellipse / max(length(ellipse), 1e-4), 0.5));
  float inner = bend(depth, uRecipe[innerAmount], uRecipe[innerHeight]);
  float warp = bend(depth - inner, uRecipe[warpAmount], uRecipe[warpHeight]);
  // It looks no further than its own box: past that, the box's edge goes on.
  vec2 half_ = uShape[0].zw - 0.5 * uPixel;
  vec2 from = clamp(local + inner * normal + warp * lean, -half_, half_);
  vec3 c = page(uShape[0].xy + from, uRecipe[blur]);
  if (uHasContent) {
    float outer = bend(depth, uRecipe[contentAmount], uRecipe[contentHeight]);
    float label = bend(depth - outer, uRecipe[labelAmount], uRecipe[labelHeight]);
    vec2 at = p + outer * normal + label * lean;
    vec4 content = textureLod(uContent, at * uMap.xy + uMap.zw, 0.0);
    c = c * (1.0 - content.a) + content.rgb;
  }
  return c;
}

// Over its outer band, a lens splits white into its colours along the edge.
vec3 fringed(vec2 p, vec3 shape) {
  float band = uRecipe[fringe] != 0.0 ? unit(1.0 + shape.x / uRecipe[fringeBand]) : 0.0;
  vec3 c = lens(p, shape);
  if (band <= 0.0) return c;
  float a = uRecipe[fringeAngle];
  vec2 spread = uRecipe[fringe] * vec2(
    sin(a) * shape.y + cos(a) * shape.z,
    cos(a) * shape.y - sin(a) * shape.z
  );
  vec3 sum = vec3(0.0);
  for (int i = -3; i <= 3; i++) {
    float s = float(i) / 3.0;
    vec2 q = p + s * spread;
    sum += (i == 0 ? c : lens(q, field(q))) * vec3(max(0.0, s), 1.0 - abs(s), max(0.0, -s));
  }
  return mix(c, sum * vec3(0.5, 1.0 / 3.0, 0.5), band);
}

vec3 tone(vec3 c) {
  float complement = 1.0 - unit(uRecipe[maxLuma]);
  if (complement > 0.0) {
    float luma = dot(LUMA, c);
    float scale = unit(1.0 - luma * complement);
    c = mix(vec3(scale * luma), scale * c, 1.0 + 0.3 * (1.0 - scale));
  }
  return apply(uFace, c);
}

vec3 face(vec2 p, float distance, vec2 normal) {
  if (uRecipe[labelHeight] > 0.0) return tone(fringed(p, vec3(distance, normal)));
  float depth = -distance;
  float inner = bend(depth, uRecipe[innerAmount], uRecipe[innerHeight]);
  vec3 c = page(p + inner * normal, blurAt(inner + distance));

  if (uRecipe[fillNormal] > 0.0) {
    vec3 fill = page(p, uRecipe[fillBlur]);
    float light = uRecipe[fillLighten];
    float dark = uRecipe[fillDarken];
    c = light * max(c, fill) + dark * min(c, fill) + (1.0 - light - dark) * c;
    c = mix(c, fill, uRecipe[fillNormal]);
  }

  float edge = unit(distance + 1.0);
  if (uRecipe[outerOpacity] * edge > 0.0) {
    float outer = bend(depth, uRecipe[outerAmount], uRecipe[outerHeight]);
    c = mix(c, page(p + outer * normal, blurAt(outer + distance)), uRecipe[outerOpacity] * edge);
  }

  c = tone(c);

  if (uRecipe[bleedOpacity] > 0.0) {
    // Runs from the edge (0) to one point outside (1), so inside it is always whole.
    float shift = bend(depth, uRecipe[bleed], uRecipe[bleed]);
    vec3 beyond = apply(uBleed, page(p + shift * normal, uRecipe[bleedBlur] * 0.5));
    float luma = unit(dot(c, LUMA));
    float amount = mix(1.0 - luma, luma, uRecipe[bleedDarkens]);
    amount *= amount;
    c = mix(c, beyond, amount * amount * uRecipe[bleedOpacity] * unit(1.0 - distance));
  }
  return c;
}

// ---- Light and shadow ----

float falloff(float z) {
  z = clamp(z, -2.0, 2.0);
  float s = z * z;
  return unit(0.5 + z * ((((-0.0005269 * s + 0.0076296) * s - 0.0482727) * s + 0.1836938) * s - 0.565899));
}

// A lit band along the edge, for the light and its opposite.
float lobe(float depth, float height, float cosine, float facing, bool hard) {
  float t = unit(depth / height);
  float band = hard ? mix(t < 1.0 ? 1.0 : 0.0, 1.0 - t, 0.75) : 1.0 - t;
  band *= unit(depth / uPixel + 0.5) * unit((height - depth) / uPixel + 0.5);
  return band * unit((facing - cosine) / max(1.0 - cosine, 1e-4));
}
float shine(float value, float amount) {
  return value / ((1.0 - value) * (1.0 / amount - 2.0) + 1.0);
}

float rim(float distance, vec2 normal) {
  float height = uRecipe[rimHeight];
  if (height <= 0.0) return 0.0;
  float shifted = distance + uRecipe[rimOffset];
  float depth = -shifted;
  bool stroke = uRecipe[rimOffset] < 0.0 && abs(height + uRecipe[rimOffset]) < 0.001;
  float covered = unit(0.5 - distance / uPixel);
  float radial = 1.0;
  float inner = 1.0 - covered;
  if (!stroke) {
    float t = 1.0 - unit(depth / height);
    radial = mix(t != 0.0 ? 1.0 : 0.0, t, 0.75);
    inner = unit((shifted + height) / uPixel + 0.5);
  }
  float envelope = radial * inner * unit(depth / uPixel + 0.5);
  float cosine = cos(uRecipe[rimSpread]);
  vec2 lobes = unit2((vec2(normal.x, -normal.x) - cosine) / max(1.0 - cosine, 1e-4)) * envelope;
  return shine(lobes.x, uRecipe[rimAmount]) + shine(lobes.y, uRecipe[rimAmount]);
}

vec3 tinted(vec3 c) {
  float amount = uRecipe[tintAmount];
  return amount > 0.0 ? mix(c, clamp(apply(uTint, c), 0.0, 1.0), amount) : c;
}

vec3 deepen(vec3 c, float hairline) {
  return c * (1.0 + uRecipe[rimBias] * hairline * (3.0 - 2.0 * c));
}

void main() {
  vec2 p = gl_FragCoord.xy * uFragment.xy + uFragment.zw;
  vec3 shape = field(p);
  float distance = shape.x;
  vec2 normal = shape.yz;
  float covered = unit(0.5 - distance / uPixel);

  vec4 result = vec4(0.0);
  if (covered < 1.0 && uRecipe[shadowOpacity] > 0.0) {
    float d = field(p - vec2(0.0, uRecipe[shadowOffset])).x;
    float a = falloff(d / uRecipe[shadowRadius]) * uRecipe[shadowOpacity];
    result = vec4(vec3(uRecipe[shadowRed], uRecipe[shadowGreen], uRecipe[shadowBlue]), 1.0)
      * (uRecipe[shadowAlpha] * a);
  }

  if (covered > 0.0) {
    vec3 c = face(p, distance, normal);
    result = mix(result, vec4(tinted(c), 1.0), covered);
  }

  if (uRecipe[ringOpacity] > 0.0 && (covered > 0.0 || uRecipe[ringMask] < 1.0)) {
    float d = field(p - vec2(0.0, uRecipe[ringOffset])).x / uRecipe[ringBlur];
    float band = unit(
      falloff(d * 0.70710678) - falloff((d + uRecipe[ringWidth] / uRecipe[ringBlur]) * 0.70710678)
    );
    float ring = uRecipe[ringOpacity] * band * mix(1.0, covered, uRecipe[ringMask]);
    result = result * (1.0 - ring) + vec4(0.0, 0.0, 0.0, ring);
  }

  float hairline = rim(distance, normal);
  if (hairline > 1e-5) {
    // Partly outside the glass, where it deepens the page itself.
    vec3 behind = vec3(0.0);
    vec3 c = result.rgb;
    float over = hairline;
    if (result.a < 1.0) {
      behind = page(p, 0.0);
      vec3 toned = tone(behind);
      toned = uRecipe[rimBias] < 0.0 ? min(toned, behind) : max(toned, behind);
      toned = deepen(mix(behind, toned, hairline), hairline);
      if (uTintOut && uRecipe[tintAmount] > 0.0) {
        float reached = unit(0.5 - (distance + uRecipe[rimOffset]) / uPixel);
        toned = mix(toned, tinted(toned), reached);
        over = max(over, reached * uRecipe[tintAmount]);
      }
      c = deepen(c, hairline) + toned * (1.0 - result.a);
    } else c = deepen(c, hairline);
    float a = result.a + (1.0 - result.a) * over;
    result = vec4(c - (1.0 - a) * behind, a);
  }

  if (uRecipe[highlight] > 0.0 && distance < uPixel) {
    float cosine = cos(uRecipe[highlightSpread]);
    float soft = cos(uRecipe[highlightSpread] * 0.65);
    float light = 0.0;
    for (float up = -1.0; up < 2.0; up += 2.0) {
      light += shine(lobe(-distance, 1.0, cosine, normal.y * up, true), 0.5);
      light += shine(lobe(-distance, 8.0, soft, normal.y * up, false), 0.5 * 0.15);
    }
    light = unit(light * uRecipe[highlight]);
    // Brightens what is there and deepens its colour rather than laying white over it.
    float luma = dot(result.rgb, LUMA);
    vec3 vivid = uRecipe[highlightSaturation] * (result.rgb - luma) + uRecipe[highlightGain] * luma
      + uRecipe[highlightLift] * result.a;
    result.rgb = mix(result.rgb, clamp(vivid, 0.0, result.a), light);
  }

  if (uRecipe[glowFill] + uRecipe[glow] > 0.0 && covered > 0.0) {
    // Light under a finger: some all over, more around the finger.
    float luma = dot(result.rgb, LUMA);
    result.rgb = mix(result.rgb, luma + 1.2 * (result.rgb - luma) + 0.05, uRecipe[glowFill] * covered);
    float d = length(p - vec2(uRecipe[glowX], uRecipe[glowY])) / uRecipe[glowRadius];
    vec3 lit = (luma + 1.5 * (result.rgb - luma)) * uRecipe[glowGain];
    result.rgb = mix(result.rgb, clamp(lit, 0.0, 1.0), uRecipe[glow] * covered * 0.393 * exp(-1.2 * d * d));
  }

  color = clamp(result, 0.0, 1.0) * uRecipe[opacity];
}
