export const VERT = /* glsl */ `
out vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`

export const SIM_FRAG = /* glsl */ `
in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uState;
uniform vec2 uTexel;
uniform vec2 uResolution;
// Up to 10 impulses this substep (your pointer, hands and the auto cursors): position and
// velocity (x, y, vx, vy) and how much height each adds.
uniform vec4 uImp[10];
uniform float uImpAmt[10];
uniform int uImpCount;
uniform float uRadius;
uniform float uDt;
uniform float uC2;
uniform float uDamp;
uniform float uBlur;
uniform float uTime;
// The visible frame (x0, y0, x1, y1 in UV, y up). Waves live and reflect inside it.
uniform vec4 uFrame;

float hash21(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}

float impulseAt(vec2 uv, vec2 at, vec2 vel) {
  vec2 rel = (uv - at) * vec2(uResolution.x / max(uResolution.y, 1.0), 1.0);
  float wob = (hash21(floor(uv * 16.0 + uTime * 0.7)) - 0.5) * uRadius * 0.7;
  float sp = length(vel);
  vec2 axis = sp > 0.04 ? vel / sp : vec2(1.0, 0.0);
  float stretch = clamp(sp * 0.45, 0.0, 1.5);
  float along = dot(rel, axis);
  float across = length(rel - axis * along) + wob;
  float ra = max(uRadius * (1.2 + stretch), 1e-4);
  float rb = max(uRadius * 0.82, 1e-4);
  return exp(-(along * along) / (ra * ra) - (across * across) / (rb * rb));
}

// Mirror at the frame: a sample past the edge reads the edge itself, so the wave
// has no slope across the border and reflects back instead of being absorbed.
float sampleH(vec2 uv) {
  vec2 lo = max(uFrame.xy + uTexel * 0.5, uTexel * 0.5);
  vec2 hi = min(uFrame.zw - uTexel * 0.5, 1.0 - uTexel * 0.5);
  return texture(uState, clamp(uv, lo, hi)).r;
}

void main() {
  if (any(lessThan(vUv, uFrame.xy)) || any(greaterThan(vUv, uFrame.zw))) {
    fragColor = vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }
  vec4 s = texture(uState, vUv);
  float h = s.r;
  float vel = s.g;
  float tx = uTexel.x;
  float ty = uTexel.y;
  float hL = sampleH(vUv - vec2(tx, 0.0));
  float hR = sampleH(vUv + vec2(tx, 0.0));
  float hD = sampleH(vUv - vec2(0.0, ty));
  float hU = sampleH(vUv + vec2(0.0, ty));
  float avg = (hL + hR + hD + hU) * 0.25;
  float hb = mix(h, avg, uBlur);
  float lap = (hL + hR + hD + hU) - 4.0 * hb;
  vel += lap * uC2 * uDt;
  vel *= exp(-uDamp * uDt);
  h = hb + vel * uDt;
  // Reflecting edges keep every drop of height that a stroke adds, so without a leak
  // the surface slowly rises and flattens until ripples, their ring and the mesh
  // stretch all vanish (after a minute or two of painting). This drains the overall
  // level in about two seconds while barely touching the travelling waves.
  h *= exp(-uDt * 0.5);

  float room = 1.0 - smoothstep(0.55, 0.95, abs(h));
  float add = 0.0;
  for (int i = 0; i < 10; i++) {
    if (i >= uImpCount) break;
    add += impulseAt(vUv, uImp[i].xy, uImp[i].zw) * uImpAmt[i];
  }
  h += add * room;
  h = clamp(h, -1.0, 1.0);
  vel = clamp(vel, -5.0, 5.0);
  if (abs(h) < 0.01 && abs(vel) < 0.08 && abs(lap) < 0.04) {
    float fade = exp(-uDt * 12.0);
    h *= fade;
    vel *= fade;
  }
  if (abs(h) < 0.0008 && abs(vel) < 0.008) {
    h = 0.0;
    vel = 0.0;
  }
  fragColor = vec4(h, vel, 0.0, 1.0);
}
`

export const PRESENCE_FRAG = /* glsl */ `
in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uPresence;
uniform sampler2D uFluid;
uniform vec2 uResolution;
uniform vec2 uTexel;
uniform float uDt;
uniform float uLifeDt;
uniform float uPersist;
uniform float uRadius;

uniform float uSeed;
uniform float uTime;
// Up to 10 strokes this frame (your pointer, hands and the auto cursors). A: the segment swept
// (u0, v0, u1, v1). B: paint, wave gain, stir, brush radius scale. Vel: drag velocity.
uniform vec4 uSegA[10];
uniform vec4 uSegB[10];
uniform vec2 uSegVel[10];
uniform vec3 uSegInk[10];
uniform vec3 uSegCrest[10];
uniform int uSegCount;
uniform sampler2D uCoverage;
uniform float uBudget;
uniform vec4 uFrame;
uniform float uTilePx;

// Looking past the frame edge reads the edge itself: outside is empty, and treating it
// as "no paint" made tiles along the frame shrink, split and leak away.
vec2 inFrame(vec2 uv) {
  return clamp(uv, uFrame.xy + uTexel * 0.5, uFrame.zw - uTexel * 0.5);
}

float hash21(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}

// Steps below were tuned as "per frame" at 60 Hz. frames60 turns them into "per
// second", so a 120 Hz screen paints and erodes at the same rate as a 60 Hz one.
float frames60() {
  return clamp(uDt * 60.0, 0.0, 3.0);
}

vec3 dyeOf(vec4 s) {
  return s.gba;
}

vec4 advect(vec2 uv) {
  float tx = uTexel.x;
  float ty = uTexel.y;
  float hL = texture(uFluid, inFrame(uv - vec2(tx, 0.0))).r;
  float hR = texture(uFluid, inFrame(uv + vec2(tx, 0.0))).r;
  float hD = texture(uFluid, inFrame(uv - vec2(0.0, ty))).r;
  float hU = texture(uFluid, inFrame(uv + vec2(0.0, ty))).r;
  vec2 push = vec2(0.0);
  for (int i = 0; i < 10; i++) {
    if (i >= uSegCount) break;
    vec2 fromPtr = uv - uSegA[i].zw;
    float pd = length(fromPtr);
    float local = exp(-(pd * pd) / (0.008 * 0.81));
    if (pd > 1e-4) push += (fromPtr / pd) * 0.08 * local * uSegB[i].z;
    push += uSegVel[i] * 0.35 * local;
  }
  vec2 flow = vec2(hR - hL, hU - hD) + push;
  vec2 curl = vec2(-flow.y, flow.x) * 0.35;
  flow += curl;
  vec2 delta = flow * uDt * 2.4;
  vec2 src = clamp(uv - delta, vec2(0.002), vec2(0.998));
  vec2 dyeSrc = clamp(uv - delta * 1.1, vec2(0.002), vec2(0.998));
  vec4 c = texture(uPresence, inFrame(src));
  vec4 dyeC = texture(uPresence, inFrame(dyeSrc));
  vec3 acc = dyeOf(dyeC) * dyeC.r;
  float w = dyeC.r;
  vec2 o[4];
  o[0] = vec2(tx, 0.0);
  o[1] = vec2(-tx, 0.0);
  o[2] = vec2(0.0, ty);
  o[3] = vec2(0.0, -ty);
  float np = 0.0;
  float k = frames60();
  for (int i = 0; i < 4; i++) {
    vec4 nb = texture(uPresence, inFrame(src + o[i]));
    np += nb.r;
    vec4 nearDye = texture(uPresence, inFrame(dyeSrc + o[i]));
    acc += dyeOf(nearDye) * nearDye.r * 0.066 * k;
    w += nearDye.r * 0.066 * k;
    vec4 farDye = texture(uPresence, inFrame(dyeSrc + o[i] * 3.0));
    acc += dyeOf(farDye) * farDye.r * 0.04 * k;
    w += farDye.r * 0.04 * k;
  }
  float p = mix(c.r, c.r * 0.9 + np * 0.025, k);
  vec3 dye = w > 1e-4 ? acc / w : dyeOf(dyeC);
  return vec4(p, dye);
}

void main() {
  vec4 s = advect(vUv);
  // Coverage budget: the share of the screen that is lit, measured last frame. Shapes
  // may be large and solid, but once the screen passes its budget new paint thins out
  // and older tiles die a little sooner, so it never settles into one static grid.
  float coverage = texture(uCoverage, vec2(0.5)).r;
  float pressure = smoothstep(uBudget - 0.12, uBudget + 0.1, coverage);
  float p = s.r * exp(-uDt / max(uPersist, 0.5));
  // Death works from the rim inward. Paint with little paint around it (the rim of a
  // shape) fades fast; paint deep inside fades slowly. As the rim goes, the next ring
  // becomes the rim, so a shape recedes like the reference instead of every tile
  // shrinking at once into a uniform grid of dots.
  vec2 reach = vec2(uTilePx * 2.0) / max(uResolution, vec2(1.0));
  float a8 = 0.0;
  for (int i = 0; i < 8; i++) {
    float ang = float(i) * 0.7853982;
    a8 += texture(uPresence, inFrame(vUv + vec2(cos(ang), sin(ang)) * reach)).r;
  }
  a8 *= 0.125;
  float rim = 1.0 - smoothstep(0.55, 0.97, a8 / max(s.r, 0.02));
  // Faint paint (a tile already shrinking) always finishes fast, so no halo of dots
  // lingers around a receding shape and its last tiles go quickly too.
  float faint = 1.0 - smoothstep(0.12, 0.24, s.r);
  p *= exp(-uLifeDt * (0.15 + rim * 5.0 + faint * 4.0)) * exp(-uLifeDt * pressure * 0.5);
  vec3 dye = s.gba;

  float around = texture(uPresence, inFrame(vUv)).r;
  around += texture(uPresence, inFrame(vUv + vec2(uTexel.x * 3.0, 0.0))).r;
  around += texture(uPresence, inFrame(vUv - vec2(uTexel.x * 3.0, 0.0))).r;
  around += texture(uPresence, inFrame(vUv + vec2(0.0, uTexel.y * 3.0))).r;
  around += texture(uPresence, inFrame(vUv - vec2(0.0, uTexel.y * 3.0))).r;
  around *= 0.2;
  float room = mix(0.75, 1.0, 1.0 - smoothstep(0.45, 0.85, around)) * (1.0 - 0.85 * pressure);

  float h = texture(uFluid, inFrame(vUv)).r;
  float hx = texture(uFluid, inFrame(vUv + vec2(0.012, 0.0))).r - texture(uFluid, inFrame(vUv - vec2(0.012, 0.0))).r;
  float hy = texture(uFluid, inFrame(vUv + vec2(0.0, 0.012))).r - texture(uFluid, inFrame(vUv - vec2(0.0, 0.012))).r;
  float ring = smoothstep(0.035, 0.08, length(vec2(hx, hy))) * smoothstep(0.1, 0.24, abs(h));
  // One smooth brush, no random gating: strokes form round, liquid shapes whose
  // rims fall off gradually, and the per-tile pass turns that falloff into a graded rim.
  // A crest reveals tiles only near the pointer. Ripples now bounce around the whole
  // frame, and without this falloff every passing crest left a haze of faint paint.
  // Each stroke paints along the segment it swept since the last frame (so a fast flick
  // is one continuous stroke), and the colour comes from whichever stroke adds most here.
  vec2 aspect = vec2(uResolution.x / max(uResolution.y, 1.0), 1.0);
  float paintSum = 0.0;
  float waveNear = 0.0;
  float best = -1.0;
  vec3 ink = vec3(0.0);
  vec3 crest = vec3(0.0);
  for (int i = 0; i < 10; i++) {
    if (i >= uSegCount) break;
    vec2 pa = (vUv - uSegA[i].xy) * aspect;
    vec2 ba = (uSegA[i].zw - uSegA[i].xy) * aspect;
    float along = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-8), 0.0, 1.0);
    float dist = length(pa - ba * along);
    float r = uRadius * uSegB[i].w;
    float brush = exp(-(dist * dist) / max(r * r, 1e-5)) * uSegB[i].x;
    float nearW = exp(-(dist * dist) / (0.28 * 0.28)) * uSegB[i].y;
    paintSum += brush;
    waveNear = max(waveNear, nearW);
    float score = brush + ring * nearW;
    if (score > best) {
      best = score;
      ink = uSegInk[i];
      crest = uSegCrest[i];
    }
  }
  float add = min((paintSum + ring * waveNear) * room, 0.34);
  ink = mix(ink, crest, clamp(ring * 1.4, 0.0, 1.0));
  float fresh = smoothstep(0.02, 0.1, add) * (1.0 - smoothstep(0.04, 0.22, s.r));
  float k = frames60();
  if (add > 0.015) {
    float take = clamp(fresh + add * 1.2, 0.0, 1.0);
    dye = mix(dye, ink, 1.0 - pow(1.0 - take, k));
  }
  p = clamp(p + add * k * (1.0 - p * 0.35), 0.0, 1.0);
  // Nothing lives outside the frame: when the frame shrinks, tiles beyond it are gone.
  bool outside = any(lessThan(vUv, uFrame.xy)) || any(greaterThan(vUv, uFrame.zw));
  if (p < 0.008 || outside) {
    p = 0.0;
    dye = vec3(0.0);
  }
  fragColor = vec4(p, dye);
}
`

/** Noise and the procedural field, shared by the per-tile pass and the display pass. */
const FIELD_COMMON = /* glsl */ `
uniform sampler2D uFluid;
uniform float uTime;
uniform float uSeed;
uniform float uNoiseIntensity;
uniform float uNoiseScale;
uniform float uNoiseSpeed;
uniform float uPattern;
// The visible frame (x0, y0, x1, y1 in UV, y up).
uniform vec4 uFrame;
// Loop length in seconds, or 0 when not looping. uTime then runs 0..uLoopT and wraps.
uniform float uLoopT;

// How far something drifting at velocity v has moved by now. Not looping: v * t, a
// straight line. Looping: the velocity turns once around the circle over the loop, so the
// drift starts the same way, keeps the same speed, and is back where it began at the
// end of the loop (the integral of a rotating vector over a full turn is zero).
vec2 drift(vec2 v) {
  if (uLoopT <= 0.0) return v * uTime;
  float a = 6.2831853 * uTime / uLoopT;
  float k = uLoopT / 6.2831853;
  float s = sin(a);
  float c1 = 1.0 - cos(a);
  return k * vec2(s * v.x - c1 * v.y, c1 * v.x + s * v.y);
}

// Looking past the frame edge reads just inside it (outside is empty).
vec2 inFrame(vec2 uv) {
  return clamp(uv, uFrame.xy + vec2(0.0008), uFrame.zw - vec2(0.0008));
}

vec3 mod289(vec3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec2 mod289(vec2 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec3 permute(vec3 x) { return mod289(((x * 34.0) + 1.0) * x); }

float snoise(vec2 v) {
  const vec4 C = vec4(0.211324865405187, 0.366025403784439, -0.577350269189626, 0.024390243902439);
  vec2 i = floor(v + dot(v, C.yy));
  vec2 x0 = v - i + dot(i, C.xx);
  vec2 i1 = (x0.x > x0.y) ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
  vec4 x12 = x0.xyxy + C.xxzz;
  x12.xy -= i1;
  i = mod289(i);
  vec3 p = permute(permute(i.y + vec3(0.0, i1.y, 1.0)) + i.x + vec3(0.0, i1.x, 1.0));
  vec3 m = max(0.5 - vec3(dot(x0, x0), dot(x12.xy, x12.xy), dot(x12.zw, x12.zw)), 0.0);
  m = m * m;
  m = m * m;
  vec3 x = 2.0 * fract(p * C.www) - 1.0;
  vec3 h = abs(x) - 0.5;
  vec3 ox = floor(x + 0.5);
  vec3 a0 = x - ox;
  m *= 1.79284291400159 - 0.85373472095314 * (a0 * a0 + h * h);
  vec3 g;
  g.x = a0.x * x0.x + h.x * x0.y;
  g.yz = a0.yz * x12.xz + h.yz * x12.yw;
  return 130.0 * dot(m, g);
}

vec2 hash2(vec2 p) {
  p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
  return fract(sin(p) * 43758.5453);
}

float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  float sum = 0.0;
  for (int i = 0; i < 4; i++) {
    v += a * snoise(p);
    sum += a;
    p = p * 2.03 + vec2(1.7, 9.2);
    a *= 0.5;
  }
  return v / sum * 0.5 + 0.5;
}

float worley(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  float d = 1.0;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec2 g = vec2(float(x), float(y));
      vec2 o = hash2(i + g);
      vec2 r = g + o - f;
      d = min(d, dot(r, r));
    }
  }
  return 1.0 - clamp(sqrt(d), 0.0, 1.0);
}

float worleyFbm(vec2 p) {
  float v = 0.0;
  float a = 0.55;
  float sum = 0.0;
  for (int i = 0; i < 3; i++) {
    v += a * worley(p);
    sum += a;
    p = p * 2.02 + vec2(4.1, 1.3);
    a *= 0.5;
  }
  return v / sum;
}

float ridgedFbm(vec2 p) {
  float v = 0.0;
  float a = 0.55;
  float sum = 0.0;
  for (int i = 0; i < 4; i++) {
    float n = 1.0 - abs(snoise(p));
    n = n * n;
    v += a * n;
    sum += a;
    p = p * 2.07 + vec2(2.2, 5.1);
    a *= 0.5;
  }
  return v / sum;
}

vec2 fluidGrad(vec2 uv) {
  float dx = 0.007;
  float dy = 0.007;
  float hx = texture(uFluid, inFrame(uv + vec2(dx, 0.0))).r - texture(uFluid, inFrame(uv - vec2(dx, 0.0))).r;
  float hy = texture(uFluid, inFrame(uv + vec2(0.0, dy))).r - texture(uFluid, inFrame(uv - vec2(0.0, dy))).r;
  vec2 g = vec2(hx, hy);
  g *= smoothstep(0.002, 0.012, length(g));
  return g;
}

float detailAt(vec2 p) {
  if (uPattern < 0.5) return fbm(p);
  if (uPattern < 1.5) return worleyFbm(p);
  return ridgedFbm(p);
}

// Tiles run full size to the frame; only the outermost sliver eases off.
float edgeMask(vec2 uv) {
  vec2 c = (uFrame.xy + uFrame.zw) * 0.5;
  vec2 hs = max((uFrame.zw - uFrame.xy) * 0.5, vec2(1e-4));
  vec2 q = abs(uv - c) / hs;
  float r = max(q.x, q.y);
  return 1.0 - smoothstep(0.985, 1.02, r);
}

float procedural(vec2 uv) {
  vec2 p = uv + fluidGrad(uv) * 0.2;
  float seed = uSeed * 0.017;
  float shape = snoise(uv * vec2(1.15, 1.45) + vec2(seed, 2.2) + drift(vec2(0.35, 0.08) * uNoiseSpeed));
  shape = shape * 0.5 + 0.5;
  float detail = detailAt(p * uNoiseScale + drift(vec2(1.0, 0.22) * uNoiseSpeed) + seed);
  float n = mix(detail, shape, 0.5);
  return clamp((n - 0.5) * uNoiseIntensity + 0.5, 0.0, 1.0);
}

`

/**
 * One texel per quarter tile (each tile is a 2x2 block of sub-cells). Works out each
 * sub-cell's scale and flat colour once per frame, so the display pass only reads it.
 * A tile whose four quarters are all well inside a shape draws whole; near a rim it
 * splits once into four, so the edge of a shape steps down in size like a mesh.
 * Output: r = scale (0..1), gba = colour (OKLab).
 */
export const CELL_FRAG = /* glsl */ `
in vec2 vUv;
out vec4 fragColor;

${FIELD_COMMON}
uniform sampler2D uPresence;
uniform vec2 uResolution;
uniform vec2 uOrigin;
uniform float uTile;
uniform vec3 uStopLab[10];
uniform float uDyeMix;

float broad(vec2 p) {
  return (snoise(p) * 0.68 + snoise(p * 2.07 + vec2(3.7, 1.3)) * 0.32) * 0.5 + 0.5;
}

vec3 paletteLab(float t) {
  float x = clamp(t, 0.0, 1.0) * 9.0;
  float i = min(floor(x), 8.0);
  float k = x - i;
  k = k * k * (3.0 - 2.0 * k);
  vec3 a = uStopLab[0];
  vec3 b = uStopLab[1];
  for (int j = 0; j < 9; j++) {
    if (float(j) == i) {
      a = uStopLab[j];
      b = uStopLab[j + 1];
    }
  }
  return mix(a, b, k);
}

void main() {
  vec2 sid = floor(gl_FragCoord.xy);
  vec2 rest = uOrigin + (sid + 0.5) * (uTile * 0.5);
  vec2 cuv = rest / uResolution;
  vec4 ink = texture(uPresence, inFrame(cuv));
  float seed = uSeed * 0.017;

  // Scale: a smooth function of how much paint is here, so a shape's rim is a band of
  // tiles stepping down in size. A slow, large wobble keeps rims organic, not ragged.
  float wob = snoise(cuv * 2.2 + vec2(seed, 0.0) + drift(vec2(0.0, 0.03))) * 0.035 * smoothstep(0.02, 0.12, ink.r);
  float shaped = ink.r + wob;
  float born = smoothstep(0.04, 0.22, ink.r);
  // Faint paint stays hidden, so a shape's rim is a narrow graded band rather than a
  // wide field of dots. Tiles then shrink evenly over the rest of their life.
  float life = pow(smoothstep(0.13, 0.38, shaped), 0.6);
  // No fade at the frame: tiles run full size to it and the display cuts them there.
  float sc = life * born;

  // Colour: one flat colour per tile, read from a slowly flowing, marbled palette
  // field. Ripples drag that field, so tiles change colour as a wave passes and a
  // large shape always holds a gradient instead of one flat colour.
  vec2 g = fluidGrad(cuv);
  vec2 q = cuv * vec2(uResolution.x / max(uResolution.y, 1.0), 1.0);
  // Broad, low-frequency marbling: a few colour bands per screen, so neighbouring
  // tiles differ a little and the gradient reads across many tiles.
  vec2 w = vec2(
    broad(q * 0.9 + vec2(seed, 0.0) + drift(vec2(0.0, 0.05))),
    broad(q * 0.9 + vec2(5.2 + seed, 1.7) + drift(vec2(0.0, -0.045)))
  );
  float v = broad(q * 0.75 + (w - 0.5) * 1.5 + g * 2.5 + drift(vec2(0.03, -0.02)));
  v = clamp((v - 0.5) * 1.6 + 0.47, 0.0, 1.0);
  // Skip the near-black first stop (shapes should glow, not show holes) and the palest
  // last one (white numbers need a tile to sit on).
  vec3 lab = paletteLab(mix(0.14, 0.9, v));
  // The ink a stroke laid down tints the field, so each gesture still adds its colour.
  lab = mix(lab, ink.gba, uDyeMix * smoothstep(0.1, 0.5, ink.r));

  // Ripple ring: tiles darken as the travelling crest and the trough behind it pass.
  float h = texture(uFluid, inFrame(cuv)).r;
  // The wave's slope and trough darken, its crest lifts a little: a clear, travelling
  // light-and-shadow ring rather than a faint tint.
  float shade = smoothstep(0.015, 0.075, length(g)) * 0.5 + smoothstep(0.03, 0.25, -h) * 0.35;
  lab.x *= 1.0 - clamp(shade, 0.0, 0.7);
  lab.x += smoothstep(0.06, 0.3, h) * 0.07;

  fragColor = vec4(sc, lab);
}
`

export const DISPLAY_FRAG = /* glsl */ `
in vec2 vUv;
out vec4 fragColor;

${FIELD_COMMON}
uniform sampler2D uCells;
uniform ivec2 uCellCount;
// Around the frame: surround colour (sRGB), how framed it is (0 for Fit, 1 for a fixed
// ratio, eased between), and one CSS pixel in device pixels.
uniform vec3 uSurround;
uniform float uFramed;
uniform float uPx;
uniform float uSplitAt;
uniform sampler2D uWarp;
uniform sampler2D uPresence;
uniform sampler2D uAtlas;
uniform sampler2D uMedia;

uniform vec2 uResolution;
uniform vec2 uOrigin;
uniform vec2 uGridSize;
uniform float uTile;
uniform vec2 uPointer;

uniform float uShift;

uniform vec3 uStopColors[10];
uniform float uStopPos[10];
uniform vec3 uBackground;
uniform vec3 uGapColor;
uniform float uGap;
uniform float uCutoff;

uniform float uContent;
uniform float uGlyphFrac;
uniform float uGlyphPx;
uniform float uScaleWithTile;
uniform float uAutoContrast;
uniform vec3 uTextColor;
uniform float uSymbolBase;
uniform float uSymbolCount;
uniform float uHasMedia;
uniform float uMediaBlend;
uniform vec2 uMediaSize;
uniform float uSlotCount;
// Custom tile text: up to 16 entries, each the atlas slots of its two characters
// (-1 for none). The tile's field value picks the entry.
uniform vec2 uTokens[16];
uniform float uTokenCount;
// Scramble effect: how likely a tile on a passing crest shows a random value (0 = off),
// and how many times a second that value changes.
uniform float uScramble;
uniform float uScrambleRate;

float luma(vec3 c) {
  return dot(c, vec3(0.299, 0.587, 0.114));
}

vec3 toLinear(vec3 c) {
  vec3 lo = c / 12.92;
  vec3 hi = pow((c + 0.055) / 1.055, vec3(2.4));
  return mix(hi, lo, step(c, vec3(0.04045)));
}

vec2 coverUv(vec2 uv) {
  if (uMediaSize.x < 2.0 || uMediaSize.y < 2.0) return uv;
  float ra = uResolution.x / max(uResolution.y, 1.0);
  float ma = uMediaSize.x / uMediaSize.y;
  vec2 scale = ma > ra ? vec2(ra / ma, 1.0) : vec2(1.0, ma / ra);
  return (uv - 0.5) * scale + 0.5;
}

float mediaAt(vec2 uv) {
  if (uHasMedia < 0.5) return 0.0;
  return luma(texture(uMedia, coverUv(uv)).rgb);
}

float fluidSample(vec2 uv) {
  return clamp(texture(uFluid, uv).r, 0.0, 1.0);
}

float colorField(vec2 uv) {
  float proc = procedural(uv);
  float media = mediaAt(uv);
  float field = mix(proc, media, clamp(uMediaBlend, 0.0, 1.0) * uHasMedia);
  field += fluidSample(uv) * 0.72;
  return clamp(field, 0.0, 1.0);
}

vec3 gradient(float t) {
  if (t <= uStopPos[0]) return uStopColors[0];
  for (int i = 0; i < 9; i++) {
    float a = uStopPos[i];
    float b = uStopPos[i + 1];
    if (t <= b) {
      float k = clamp((t - a) / max(b - a, 1e-4), 0.0, 1.0);
      k = k * k * (3.0 - 2.0 * k);
      return mix(uStopColors[i], uStopColors[i + 1], k);
    }
  }
  return uStopColors[9];
}

vec3 oklabToSrgb(vec3 c) {
  float l_ = c.x + 0.3963377774 * c.y + 0.2158037573 * c.z;
  float m_ = c.x - 0.1055613458 * c.y - 0.0638541728 * c.z;
  float s_ = c.x - 0.0894841775 * c.y - 1.2914855480 * c.z;
  float l = l_ * l_ * l_;
  float m = m_ * m_ * m_;
  float s = s_ * s_ * s_;
  vec3 lin = vec3(
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s
  );
  lin = clamp(lin, 0.0, 1.0);
  return mix(lin * 12.92, 1.055 * pow(lin, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), lin));
}

float glyphAlpha(float index, vec2 uv01) {
  vec2 atlas = vec2((index + clamp(uv01.x, 0.0, 1.0)) / uSlotCount, clamp(uv01.y, 0.0, 1.0));
  return texture(uAtlas, atlas).a;
}

float colEdge(float col, float row) {
  float x = uOrigin.x + col * uTile;
  float y = uOrigin.y + (row + 0.5) * uTile;
  vec2 uv = vec2(x, y) / max(uResolution, vec2(1.0));
  // The outer frame stays put, so the mesh is anchored to the screen edge.
  float fx0 = uFrame.x * uResolution.x;
  float fx1 = uFrame.z * uResolution.x;
  float pin = smoothstep(0.0, uTile, x - fx0) * smoothstep(0.0, uTile, fx1 - x);
  float push = texture(uWarp, uv).r * uShift * uTile * 8.0 * pin;
  // Each edge may move up to 0.46 of a tile; two neighbours moving toward each other
  // still leave the cell 0.08 of a tile wide, so edges never cross.
  float cap = uTile * 0.46;
  return x + clamp(push, -cap, cap);
}

float rowEdge(float row, float col) {
  float y = uOrigin.y + row * uTile;
  float x = uOrigin.x + (col + 0.5) * uTile;
  vec2 uv = vec2(x, y) / max(uResolution, vec2(1.0));
  float fy0 = uFrame.y * uResolution.y;
  float fy1 = uFrame.w * uResolution.y;
  float pin = smoothstep(0.0, uTile, y - fy0) * smoothstep(0.0, uTile, fy1 - y);
  float push = texture(uWarp, uv).g * uShift * uTile * 8.0 * pin;
  float cap = uTile * 0.46;
  return y + clamp(push, -cap, cap);
}

/** Outside the frame: the surround, with a hairline edge. */
vec3 surroundAt(vec2 frag) {
  vec2 lo = uFrame.xy * uResolution;
  vec2 hi = uFrame.zw * uResolution;
  vec2 d2 = max(lo - frag, frag - hi);
  float d = length(max(d2, 0.0)) + min(max(d2.x, d2.y), 0.0);
  vec3 col = uSurround;
  float line = 1.0 - smoothstep(0.0, uPx, d);
  col = mix(col, vec3(1.0), 0.1 * uFramed * line);
  return col;
}

void main() {
  vec2 frag = gl_FragCoord.xy;
  {
    vec2 lo = uFrame.xy * uResolution;
    vec2 hi = uFrame.zw * uResolution;
    if (frag.x < lo.x || frag.y < lo.y || frag.x >= hi.x || frag.y >= hi.y) {
      // Written as is: the surround is specified in display colour (#16161b), unlike
      // the tile colours, which go through toLinear like they always have.
      fragColor = vec4(surroundAt(frag), 1.0);
      return;
    }
  }
  vec2 local = frag - uOrigin;
  if (local.x < 0.0 || local.y < 0.0 || local.x >= uGridSize.x || local.y >= uGridSize.y) {
    fragColor = vec4(toLinear(uBackground), 1.0);
    return;
  }

  vec2 id = floor(local / uTile);
  vec2 center = vec2(0.0);
  vec2 halfExt = vec2(0.0);
  float drive = 0.0;
  vec3 dye = vec3(0.0);
  vec2 hitId = vec2(0.0);
  bool hit = false;
  float best = 1e9;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 cid = id + vec2(float(i), float(j));
      ivec2 sb = ivec2(cid) * 2;
      if (sb.x < 0 || sb.y < 0 || sb.x + 1 >= uCellCount.x || sb.y + 1 >= uCellCount.y) continue;
      vec4 c00 = texelFetch(uCells, sb, 0);
      vec4 c10 = texelFetch(uCells, sb + ivec2(1, 0), 0);
      vec4 c01 = texelFetch(uCells, sb + ivec2(0, 1), 0);
      vec4 c11 = texelFetch(uCells, sb + ivec2(1, 1), 0);
      float lo = min(min(c00.r, c10.r), min(c01.r, c11.r));
      float hi = max(max(c00.r, c10.r), max(c01.r, c11.r));
      if (hi < 0.02) continue;
      float x0 = colEdge(cid.x, cid.y);
      float x1 = colEdge(cid.x + 1.0, cid.y);
      float y0 = rowEdge(cid.y, cid.x);
      float y1 = rowEdge(cid.y + 1.0, cid.x);
      // Inside a shape the tile draws whole. On a rim it splits once into four quarters
      // of its own deformed cell, each sized by its own paint, so the mesh stays joined.
      vec4 cell;
      vec2 bmin = vec2(x0, y0);
      vec2 bmax = vec2(x1, y1);
      if (lo >= uSplitAt) {
        cell = (c00 + c10 + c01 + c11) * 0.25;
      } else {
        float xm = (x0 + x1) * 0.5;
        float ym = (y0 + y1) * 0.5;
        bool right = frag.x >= xm;
        bool up = frag.y >= ym;
        cell = right ? (up ? c11 : c10) : (up ? c01 : c00);
        bmin = vec2(right ? xm : x0, up ? ym : y0);
        bmax = vec2(right ? x1 : xm, up ? y1 : ym);
      }
      float sc = cell.r;
      if (sc < 0.02) continue;
      // Half a pixel of hairline, plus half the chosen spacing, on each side.
      float pad = 0.51 + uGap * 0.5;
      float hw = max(bmax.x - bmin.x - pad * 2.0, 0.0) * 0.5 * sc;
      float hh = max(bmax.y - bmin.y - pad * 2.0, 0.0) * 0.5 * sc;
      if (hw < 0.2 || hh < 0.2) continue;
      vec2 moved = (bmin + bmax) * 0.5;
      vec2 ext = vec2(hw, hh);
      vec2 d = abs(frag - moved);
      if (d.x > ext.x || d.y > ext.y) continue;
      float dist2 = dot(frag - moved, frag - moved);
      if (!hit || dist2 < best) {
        best = dist2;
        center = moved;
        halfExt = ext;
        drive = 1.0;
        dye = cell.gba;
        hitId = cid;
        hit = true;
      }
    }
  }
  if (!hit) {
    fragColor = vec4(toLinear(uBackground), 1.0);
    return;
  }
  vec2 uv = center / uResolution;
  float field = drive;

  vec2 imin = center - halfExt;
  vec2 imax = center + halfExt;
  float edge = min(min(frag.x - imin.x, imax.x - frag.x), min(frag.y - imin.y, imax.y - frag.y));
  float mask = clamp(edge + 0.5, 0.0, 1.0);
  if (mask <= 0.0) {
    fragColor = vec4(toLinear(uBackground), 1.0);
    return;
  }

  // One flat colour per tile; the per-tile pass keeps it moving.
  vec3 fieldDye = dye;
  vec3 tileColor = oklabToSrgb(fieldDye);
  float micro = snoise(uv * uNoiseScale * 3.2 + uSeed + 4.2) * 0.5 + 0.5;
  float numField = clamp(fieldDye.x * 0.85 + micro * 0.15, 0.0, 1.0);
  if (uScramble > 0.0) {
    // As a ripple's crest passes, some tiles flicker through random values, then settle
    // back once the water is calm. Each tile keeps its own phase, so they never flip in step.
    float crest = smoothstep(0.012, 0.06, length(fluidGrad(uv)));
    float phase = fract(sin(dot(hitId, vec2(12.9898, 78.233))) * 43758.5453);
    float tick = floor(uTime * uScrambleRate + phase * 7.0);
    float pick = fract(sin(dot(hitId + tick * 1.618, vec2(39.3468, 11.135))) * 24634.6345);
    if (pick < crest * uScramble) {
      numField = fract(sin(dot(hitId + tick * 3.17, vec2(93.989, 67.345))) * 15731.743);
    }
  }

  vec2 tileSize = imax - imin;
  float gh = uScaleWithTile > 0.5 ? tileSize.y * uGlyphFrac : uGlyphPx;
  gh = min(gh, tileSize.y * 0.92);
  float alpha = 0.0;

  if (uContent > 0.5 && uContent < 1.5 && gh >= 3.0) {
    float n = clamp(floor(numField * 100.0), 0.0, 99.0);
    float tens = floor(n / 10.0);
    float ones = floor(n - tens * 10.0);
    float gw = gh;
    float overlap = gw * 0.2;
    float total = gw * 2.0 - overlap;
    float fit = min(1.0, (tileSize.x * 0.92) / max(total, 0.001));
    gw *= fit;
    gh *= fit;
    overlap *= fit;
    total = gw * 2.0 - overlap;
    float x0 = center.x - total * 0.5;
    float y0 = center.y - gh * 0.5;
    vec2 lp = frag - vec2(x0, y0);
    if (lp.y >= 0.0 && lp.y <= gh) {
      float uvy = lp.y / gh;
      if (lp.x >= 0.0 && lp.x <= gw) alpha = glyphAlpha(tens, vec2(lp.x / gw, uvy));
      else if (lp.x >= gw - overlap && lp.x <= total) {
        float lx = lp.x - (gw - overlap);
        alpha = glyphAlpha(ones, vec2(lx / gw, uvy));
      }
    }
  } else if (uContent > 3.5 && uTokenCount > 0.5 && gh >= 3.0) {
    // Same value the two-digit numbers show, taken modulo the list, so every box gets
    // used evenly and a tile's text still changes as its colour does.
    int ti = int(mod(floor(numField * 100.0), uTokenCount));
    vec2 tk = uTokens[ti];
    if (tk.y < 0.0 && tk.x >= 0.0) {
      // One character: centred, like a letter.
      float gw = gh;
      float fit = min(1.0, (tileSize.x * 0.9) / max(gw, 0.001));
      gw *= fit;
      gh *= fit;
      vec2 lp = frag - (center - vec2(gw, gh) * 0.5);
      if (lp.x >= 0.0 && lp.y >= 0.0 && lp.x <= gw && lp.y <= gh) {
        alpha = glyphAlpha(tk.x, vec2(lp.x / gw, lp.y / gh));
      }
    } else if (tk.x >= 0.0) {
      // Two characters, set like the two-digit numbers.
      float gw = gh;
      float overlap = gw * 0.2;
      float total = gw * 2.0 - overlap;
      float fit = min(1.0, (tileSize.x * 0.92) / max(total, 0.001));
      gw *= fit;
      gh *= fit;
      overlap *= fit;
      total = gw * 2.0 - overlap;
      vec2 lp = frag - vec2(center.x - total * 0.5, center.y - gh * 0.5);
      if (lp.y >= 0.0 && lp.y <= gh) {
        float uvy = lp.y / gh;
        if (lp.x >= 0.0 && lp.x <= gw) alpha = glyphAlpha(tk.x, vec2(lp.x / gw, uvy));
        else if (lp.x >= gw - overlap && lp.x <= total) {
          alpha = glyphAlpha(tk.y, vec2((lp.x - (gw - overlap)) / gw, uvy));
        }
      }
    }
  } else if (uContent > 1.5 && uContent < 2.5 && gh >= 3.0) {
    float index = 10.0 + clamp(floor(numField * 26.0), 0.0, 25.0);
    float gw = gh;
    float fit = min(1.0, (tileSize.x * 0.9) / max(gw, 0.001));
    gw *= fit;
    gh *= fit;
    vec2 lp = frag - (center - vec2(gw, gh) * 0.5);
    if (lp.x >= 0.0 && lp.y >= 0.0 && lp.x <= gw && lp.y <= gh) {
      alpha = glyphAlpha(index, vec2(lp.x / gw, lp.y / gh));
    }
  } else if (uContent > 2.5 && uContent < 3.5 && gh >= 3.0 && uSymbolCount > 0.5) {
    float index = uSymbolBase + clamp(floor(numField * uSymbolCount), 0.0, uSymbolCount - 1.0);
    float gw = gh;
    float fit = min(1.0, (tileSize.x * 0.9) / max(gw, 0.001));
    gw *= fit;
    gh *= fit;
    vec2 lp = frag - (center - vec2(gw, gh) * 0.5);
    if (lp.x >= 0.0 && lp.y >= 0.0 && lp.x <= gw && lp.y <= gh) {
      alpha = glyphAlpha(index, vec2(lp.x / gw, lp.y / gh));
    }
  }

  vec3 ink = vec3(1.0);
  vec3 col = mix(tileColor, ink, clamp(alpha, 0.0, 1.0));
  fragColor = vec4(toLinear(mix(uBackground, col, mask)), 1.0);
}
`

export const WARP_FRAG = /* glsl */ `
in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uState;
uniform sampler2D uFluid;
uniform float uDt;

vec2 liveGrad(vec2 uv) {
  float dx = 0.007;
  float dy = 0.007;
  float hx = texture(uFluid, uv + vec2(dx, 0.0)).r - texture(uFluid, uv - vec2(dx, 0.0)).r;
  float hy = texture(uFluid, uv + vec2(0.0, dy)).r - texture(uFluid, uv - vec2(0.0, dy)).r;
  vec2 g = vec2(hx, hy);
  g *= smoothstep(0.002, 0.012, length(g));
  return g;
}

void main() {
  vec2 prev = texture(uState, vUv).rg;
  vec2 target = liveGrad(vUv);
  vec2 s = prev;
  float rise = 1.0 - exp(-uDt / 0.16);
  float fall = 1.0 - exp(-uDt / 0.72);
  s.x = mix(prev.x, target.x, abs(target.x) > abs(prev.x) ? rise : fall);
  s.y = mix(prev.y, target.y, abs(target.y) > abs(prev.y) ? rise : fall);
  if (length(s) < 1e-5) s = vec2(0.0);
  fragColor = vec4(s, 0.0, 1.0);
}
`

/** One pixel: the share of the screen that is lit, sampled on a coarse grid. */
export const COVERAGE_FRAG = /* glsl */ `
out vec4 fragColor;
uniform sampler2D uPresence;
uniform vec4 uFrame;
void main() {
  float lit = 0.0;
  for (int y = 0; y < 18; y++) {
    for (int x = 0; x < 32; x++) {
      vec2 uv = mix(uFrame.xy, uFrame.zw, (vec2(float(x), float(y)) + 0.5) / vec2(32.0, 18.0));
      lit += smoothstep(0.06, 0.2, texture(uPresence, uv).r);
    }
  }
  fragColor = vec4(lit / (32.0 * 18.0), 0.0, 0.0, 1.0);
}
`

/**
 * Carries a state buffer across a resize. uScale and uOffset map a point of the new
 * canvas to the same point on screen in the old one, so the picture stays where it is:
 * nothing stretches, and space that was not on screen before starts empty.
 */
export const COPY_FRAG = /* glsl */ `
in vec2 vUv;
out vec4 fragColor;
uniform sampler2D uSrc;
uniform vec2 uScale;
uniform vec2 uOffset;
void main() {
  vec2 src = vUv * uScale + uOffset;
  if (src.x < 0.0 || src.y < 0.0 || src.x > 1.0 || src.y > 1.0) {
    fragColor = vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }
  fragColor = texture(uSrc, src);
}
`

/**
 * Effects, first pass: everything that reads the picture somewhere else (refraction,
 * chromatic aberration), the bloom glow and the trails. Writes the trail buffer, which
 * the finish pass then reads. Outside the frame the surround passes through untouched.
 */
export const FX_COMPOSE_FRAG = /* glsl */ `
in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uScene;
uniform sampler2D uFluid;
uniform sampler2D uBloom;
uniform sampler2D uPrev;
uniform vec4 uFrame;
uniform vec2 uResolution;
// One CSS pixel in canvas pixels, so offsets look the same at any export size.
uniform float uPx;
uniform float uRefract;
uniform float uAberrRipple;
uniform float uAberrLens;
uniform float uBloomAmount;
// Share of the previous frame kept this frame (0 = no trails).
uniform float uTrail;

vec2 waveGrad(vec2 uv) {
  float d = 0.006;
  vec2 lo = uFrame.xy + vec2(0.001);
  vec2 hi = uFrame.zw - vec2(0.001);
  float hx = texture(uFluid, clamp(uv + vec2(d, 0.0), lo, hi)).r - texture(uFluid, clamp(uv - vec2(d, 0.0), lo, hi)).r;
  float hy = texture(uFluid, clamp(uv + vec2(0.0, d), lo, hi)).r - texture(uFluid, clamp(uv - vec2(0.0, d), lo, hi)).r;
  return vec2(hx, hy);
}

vec3 scene(vec2 uv) {
  vec2 half_ = 0.5 / uResolution;
  return texture(uScene, clamp(uv, uFrame.xy + half_, uFrame.zw - half_)).rgb;
}

void main() {
  vec2 uv = vUv;
  if (any(lessThan(uv, uFrame.xy)) || any(greaterThan(uv, uFrame.zw))) {
    fragColor = vec4(texture(uScene, uv).rgb, 1.0);
    return;
  }
  vec2 px = uPx / uResolution;
  vec2 g = (uRefract > 0.0 || uAberrRipple > 0.0) ? waveGrad(uv) : vec2(0.0);
  // Gradient in roughly 0..0.3 on a strong ripple; soft-clip so a hard click never tears.
  vec2 gs = g / (1.0 + length(g) * 4.0);

  vec2 suv = uv - gs * uRefract * 70.0 * px;

  vec2 shift = gs * uAberrRipple * 34.0 * px;
  vec2 c = (uFrame.xy + uFrame.zw) * 0.5;
  vec2 hs = max((uFrame.zw - uFrame.xy) * 0.5, vec2(1e-4));
  vec2 rel = (uv - c) / hs;
  shift += rel * dot(rel, rel) * uAberrLens * 5.0 * px;

  vec3 col;
  if (dot(shift, shift) > 1e-12) {
    col = vec3(scene(suv + shift).r, scene(suv).g, scene(suv - shift).b);
  } else {
    col = scene(suv);
  }

  col += texture(uBloom, uv).rgb * uBloomAmount;

  if (uTrail > 0.0) {
    vec3 prev = texture(uPrev, uv).rgb * uTrail;
    col = max(col, prev);
  }
  fragColor = vec4(col, 1.0);
}
`

/** Effects, second pass: scanlines, vignette and grain, on top of everything else. */
export const FX_FINISH_FRAG = /* glsl */ `
in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uSrc;
uniform vec4 uFrame;
uniform vec2 uResolution;
uniform float uPx;
uniform float uTime;
uniform float uScan;
uniform float uScanPitch;
uniform float uVignette;
uniform float uVignetteSize;
uniform float uGrain;
uniform float uGrainSize;

float hash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

void main() {
  vec3 col = texture(uSrc, vUv).rgb;
  if (any(lessThan(vUv, uFrame.xy)) || any(greaterThan(vUv, uFrame.zw))) {
    fragColor = vec4(col, 1.0);
    return;
  }
  vec2 local = gl_FragCoord.xy - uFrame.xy * uResolution;

  if (uScan > 0.0) {
    float pitch = max(uScanPitch * uPx, 1.5);
    float line = 0.5 + 0.5 * cos(6.2831853 * local.y / pitch);
    col *= 1.0 - uScan * 0.55 * (1.0 - line);
  }

  if (uVignette > 0.0) {
    vec2 c = (uFrame.xy + uFrame.zw) * 0.5;
    vec2 hs = max((uFrame.zw - uFrame.xy) * 0.5, vec2(1e-4));
    vec2 q = (vUv - c) / hs;
    float d = length(q * vec2(0.92, 1.0));
    float inner = mix(0.15, 0.95, uVignetteSize);
    col *= 1.0 - uVignette * smoothstep(inner, inner + 0.85, d);
  }

  if (uGrain > 0.0) {
    // Seeded by the engine clock, so exports render the same grain every time.
    vec2 cell = floor(local / max(uGrainSize * uPx, 1.0));
    float n = hash(cell + fract(uTime * 7.31) * 917.0) - 0.5;
    n += hash(cell * 1.37 + fract(uTime * 3.17) * 613.0) - 0.5;
    // In a perceptual space, so grain shows evenly from the black to the pale tiles.
    vec3 p = sqrt(max(col, 0.0));
    p += n * uGrain * 0.11;
    col = p * p;
  }
  fragColor = vec4(col, 1.0);
}
`

/** Bloom, first step: the bright parts of the frame, at half size. */
export const BLOOM_PREFILTER_FRAG = /* glsl */ `
in vec2 vUv;
out vec4 fragColor;
uniform sampler2D uSrc;
uniform vec2 uTexel;
uniform vec4 uFrame;
uniform float uThreshold;
vec3 bright(vec2 uv) {
  if (any(lessThan(uv, uFrame.xy)) || any(greaterThan(uv, uFrame.zw))) return vec3(0.0);
  vec3 c = texture(uSrc, uv).rgb;
  float l = max(c.r, max(c.g, c.b));
  // Soft knee, so the glow fades in instead of switching on at the threshold.
  float knee = 0.18;
  float soft = clamp(l - uThreshold + knee, 0.0, 2.0 * knee);
  soft = soft * soft / (4.0 * knee + 1e-5);
  float w = max(soft, l - uThreshold) / max(l, 1e-5);
  return c * w;
}
void main() {
  vec2 o = uTexel * 0.5;
  vec3 c = bright(vUv + vec2(-o.x, -o.y)) + bright(vUv + vec2(o.x, -o.y)) + bright(vUv + vec2(-o.x, o.y)) + bright(vUv + vec2(o.x, o.y));
  fragColor = vec4(c * 0.25, 1.0);
}
`

/** Bloom, down a level (dual filter): a soft 5-tap blur that halves the size. */
export const BLOOM_DOWN_FRAG = /* glsl */ `
in vec2 vUv;
out vec4 fragColor;
uniform sampler2D uSrc;
uniform vec2 uTexel;
void main() {
  vec2 o = uTexel;
  vec3 c = texture(uSrc, vUv).rgb * 4.0;
  c += texture(uSrc, vUv + vec2(-o.x, -o.y)).rgb;
  c += texture(uSrc, vUv + vec2(o.x, -o.y)).rgb;
  c += texture(uSrc, vUv + vec2(-o.x, o.y)).rgb;
  c += texture(uSrc, vUv + vec2(o.x, o.y)).rgb;
  fragColor = vec4(c / 8.0, 1.0);
}
`

/** Bloom, up a level: a tent blur of the smaller level, added onto the larger one. */
export const BLOOM_UP_FRAG = /* glsl */ `
in vec2 vUv;
out vec4 fragColor;
uniform sampler2D uSrc;
uniform vec2 uTexel;
uniform float uWeight;
void main() {
  vec2 o = uTexel;
  vec3 c = texture(uSrc, vUv + vec2(-o.x * 2.0, 0.0)).rgb;
  c += texture(uSrc, vUv + vec2(-o.x, o.y)).rgb * 2.0;
  c += texture(uSrc, vUv + vec2(0.0, o.y * 2.0)).rgb;
  c += texture(uSrc, vUv + vec2(o.x, o.y)).rgb * 2.0;
  c += texture(uSrc, vUv + vec2(o.x * 2.0, 0.0)).rgb;
  c += texture(uSrc, vUv + vec2(o.x, -o.y)).rgb * 2.0;
  c += texture(uSrc, vUv + vec2(0.0, -o.y * 2.0)).rgb;
  c += texture(uSrc, vUv + vec2(-o.x, -o.y)).rgb * 2.0;
  fragColor = vec4(c / 12.0 * uWeight, 1.0);
}
`
