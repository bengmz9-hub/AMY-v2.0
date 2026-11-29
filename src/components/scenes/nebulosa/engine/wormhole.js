import * as THREE from './vendor/build/three.module.js';
import { buildD2bMosaicTargets, predecodeD2bImages } from './d2b-mosaic-sampler.js';

// Transición agujero de gusano (Mock F «Arena Fina» aprobado) integrada en la web real.
// Consume los granos vivos del motor real (0 KB extra) y revela la pantalla SETUP D2b completa en partículas a color con solidificación orgánica.

const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const smoothstep = (a, b, x) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

const PALETTE = {
  deep: '#0a1f6e',
  electric: '#1f6dff',
  cyan: '#46c4ff',
  ice: '#eaf7ff',
  accent: '#8f7bff',
};

const SOCIAL_ORDER = ['kick', 'twitch', 'youtube', 'starvios', 'instagram', 'tiktok'];
const COSMIC_C_PALETTE = ['a180c0', '649ca9', 'be9677', 'a2b9d7'].map(hex =>
  [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
);

const CAM_REST_Z = 8.2;
const CAM_REST_FOV = 50;
const TUNNEL_LEN = 170;
const TUBE_R = 3.2;
const WINDOW_T = 0.36;
const DIVE_MAX = 0.6;
const STRANDS = 7;
const TRAIL_DOTS = 8;

const TIMELINE_P = [0, 0.105, 0.215, 0.25, 0.50, 1];
const TIMELINE_Q = [0, 0.115, 0.285, 0.335, 0.60, 1];

export function remapTimeline(x) {
  const X = TIMELINE_P, Y = TIMELINE_Q;
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const slope = i => (Y[i + 1] - Y[i]) / (X[i + 1] - X[i]);
  const tangent = i => (i === 0 ? slope(0) : i === X.length - 1 ? slope(i - 1) : (slope(i - 1) + slope(i)) * 0.5);
  let i = 0;
  while (i < X.length - 2 && x > X[i + 1]) i++;
  const hSeg = X[i + 1] - X[i];
  const t = (x - X[i]) / hSeg;
  const t2 = t * t, t3 = t2 * t;
  return (2 * t3 - 3 * t2 + 1) * Y[i]
    + (t3 - 2 * t2 + t) * hSeg * tangent(i)
    + (-2 * t3 + 3 * t2) * Y[i + 1]
    + (t3 - t2) * hSeg * tangent(i + 1);
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function curvePointJS(t, target) {
  const bend = smoothstep(0.05, 0.32, t);
  const x = (Math.sin(t * 10.0531) * 6.0 + Math.sin(t * 19.4779 + 1.0) * 1.6) * bend;
  const y = ((Math.cos(t * 7.5398) - 1.0) * 3.2 + Math.sin(t * 16.9646) * 1.0) * bend;
  return target.set(x, y, -t * TUNNEL_LEN);
}

const GLSL_CURVE = /* glsl */ `
  vec3 curvePoint(float t) {
    float bend = smoothstep(0.05, 0.32, t);
    float x = (sin(t * 10.0531) * 6.0 + sin(t * 19.4779 + 1.0) * 1.6) * bend;
    float y = ((cos(t * 7.5398) - 1.0) * 3.2 + sin(t * 16.9646) * 1.0) * bend;
    return vec3(x, y, -t * ${TUNNEL_LEN.toFixed(1)});
  }
`;

const ABS = {
  front: 0.144,
  gamma: 0.82,
  frontR: { k: 0.82, min: 1.0, max: 1.55 },
  rag: 0.015,
  ragCells: 2.8,
  jitter: 0.026,
  jitterPow: 2.4,
  dur: 0.078,
  durR: 0.024,
  durVar: [0.68, 0.56],
  pullExp: [2.05, 0.85],
  rEnd: [0.012, 0.045],
  sink: 28,
  fade: [0.85, 1.0],
  spin: 1.26,
  spinCurve: 0.24,
  spinVarFil: 0.022,
  spinVarLoose: 0.09,
  streams: 15,
  streamPull: 0.96,
  streamLoose: 0.22,
  turb: 0.11,
  sizeGlow: 0.10,
  sizeNear: 1.24,
  glow: {
    peak: 0.052,
    end: 0.192,
    conc: [0.042, 0.155],
    coreR: 0.40,
    coreGain: 1.65,
  },
};

const frontRadius = (viewHalfH, aspect) => viewHalfH * clamp(ABS.frontR.k * Math.hypot(aspect, 1), ABS.frontR.min, ABS.frontR.max);
const frontAt = q => q / ABS.front;
const BIRTH = { alpha: [0.85, 1.32], size: [0.85, 1.54] };
const BEATS = {
  absorb: [0, 0.285],
  pulse: [0, ABS.glow.end],
  birth: [Number((BIRTH.alpha[0] * ABS.front).toFixed(3)), Number((BIRTH.size[1] * ABS.front).toFixed(3))],
};
const CAM = { approach: [0.174, 0.285], walls: [0.275, 0.375], inTunnel: [0.174, 0.320], fov: [0.174, 0.375] };
const Q_INSIDE = Math.max(CAM.approach[1], CAM.walls[1], CAM.inTunnel[1]);
const LINES_Q = { in: [Q_INSIDE, Q_INSIDE + 0.05], out: [0.58, 0.76] };
const f = v => v.toFixed(4);

const GLSL_ABSORB = /* glsl */ `
  uniform float uProgress;
  uniform float uTime;
  uniform float uViewHalfH;
  uniform float uFrontR;
  float gPulse;
  float gRand, gRand2;
  float gFly, gFade, gFil;

  float grainRand(vec2 p, float s) { return fract(sin(dot(p, vec2(127.1, 311.7)) + s * 61.7) * 43758.5453); }
  float latticeRand(vec2 i) { return fract(sin(dot(i, vec2(127.1, 311.7))) * 43758.5453); }
  float valueNoise(vec2 p) {
    vec2 i = floor(p), u = fract(p);
    u = u * u * (3.0 - 2.0 * u);
    return mix(mix(latticeRand(i), latticeRand(i + vec2(1.0, 0.0)), u.x), mix(latticeRand(i + vec2(0.0, 1.0)), latticeRand(i + vec2(1.0, 1.0)), u.x), u.y);
  }
  float fbmRag(vec2 p) {
    mat2 rot = mat2(0.8, -0.6, 0.6, 0.8);
    vec2 p1 = p + vec2(11.3, 11.3);
    vec2 p2 = rot * (p * 2.15) + vec2(47.1, 29.7);
    vec2 p3 = rot * (rot * (p * 4.65)) + vec2(91.3, 63.1);
    return 0.55 * valueNoise(p1) + 0.30 * valueNoise(p2) + 0.15 * valueNoise(p3);
  }
  float glowAt(float r, float rnd) {
    float env = smoothstep(0.0, ${f(ABS.glow.peak)}, uProgress) * (1.0 - smoothstep(${f(ABS.glow.peak)}, ${f(ABS.glow.end)}, uProgress));
    float conc = smoothstep(${f(ABS.glow.conc[0])}, ${f(ABS.glow.conc[1])}, uProgress);
    float rc = r / (uViewHalfH * ${f(ABS.glow.coreR)});
    return env * mix(1.0, ${f(ABS.glow.coreGain)} * exp(-rc * rc), conc) * (0.82 + 0.18 * rnd);
  }
  float spiralTurn(float r) {
    float L = log(uViewHalfH / max(r, 0.0001));
    float Lp = max(L, 0.0);
    return L + ${f(ABS.spinCurve)} * Lp * Lp;
  }
  vec3 absorb(vec3 rest, vec2 key, float seed, float spinMul, out float pull) {
    float r0 = max(length(rest.xy), 0.0001);
    float rN = clamp(length(key) / uFrontR, 0.0, 1.0);
    float ang = atan(rest.y, rest.x);
    gRand = grainRand(key, seed);
    gRand2 = grainRand(key.yx * 1.7 + 3.1, seed + 0.37);
    float h3 = grainRand(key * 2.3 + 7.7, seed + 0.71);
    float h4 = grainRand(key.yx * 0.9 - 5.3, seed + 0.13);
    float h5 = grainRand(key * 1.3 - 2.9, seed + 0.53);

    vec2 np = key * (${f(ABS.ragCells)} / uViewHalfH);
    float rag = fbmRag(np);
    float tRel = ${f(ABS.front)} * pow(rN, ${f(ABS.gamma)}) + ${f(ABS.rag)} * rag + ${f(ABS.jitter)} * pow(gRand, ${f(ABS.jitterPow)});
    float dur = (${f(ABS.dur)} + ${f(ABS.durR)} * rN) * (${f(ABS.durVar[0])} + ${f(ABS.durVar[1])} * h4);
    float s = clamp((uProgress - tRel) / dur, 0.0, 1.0);
    gFly = s;
    gFade = 1.0;
    float outer = smoothstep(0.32, 0.68, rN);
    float filCut = mix(0.36, 0.20, outer);
    gFil = step(filCut, h5);
    pull = 0.0;
    if (s <= 0.0) { gPulse = glowAt(r0, gRand); return rest; }

    pull = pow(s, ${f(ABS.pullExp[0])} + ${f(ABS.pullExp[1])} * h3);
    float rEnd = min(r0, uViewHalfH * (${f(ABS.rEnd[0])} + ${f(ABS.rEnd[1])} * gRand2));
    float r = mix(r0, rEnd, pull);

    float sv = mix(${f(ABS.spinVarLoose)}, mix(0.055, ${f(ABS.spinVarFil)}, outer), gFil);
    float spin = ${f(ABS.spin)} * spinMul * (1.0 - sv + 2.0 * sv * h4);
    float cells = (ang - spin * spiralTurn(r0)) * ${f(ABS.streams / (Math.PI * 2))};
    float ci = floor(cells);
    float baseThread = ci + 0.18 + 0.64 * latticeRand(vec2(mod(ci, ${ABS.streams.toFixed(1)}), 3.7));
    float subBraid = (step(0.5, h3) - 0.5) * mix(0.24, 0.10, outer) * (1.0 - 0.70 * s) * sin(s * 6.2831853 + h4 * 6.2831853);
    float thread = baseThread + subBraid;
    float pinch = mix(smoothstep(0.10, 0.75, s) * 0.56, smoothstep(0.05, 0.44, s), outer);
    float join = ${f(ABS.streamPull)} * pinch * mix(0.18, 1.0, gFil);
    float th = mix(cells, thread, join) * ${f((Math.PI * 2) / ABS.streams)} + spin * spiralTurn(r);
    float curlN = valueNoise(vec2(ang * 2.2 + pull * 3.0, log(r + 0.15) * 2.4 + h5 * 4.0)) - 0.5;
    th += ${f(ABS.turb)} * curlN * sin(s * 3.14159265) * mix(1.50, mix(0.75, 0.22, outer), gFil);

    gPulse = glowAt(r, gRand);
    gFade = 1.0 - smoothstep(${f(ABS.fade[0])}, ${f(ABS.fade[1])}, pull);
    float zLift = 0.40 * sin(s * 3.14159265) * (h4 - 0.5) * mix(1.2, 0.5, gFil);
    float sink = ${f(ABS.sink)} * pull * pull * pull * (0.62 + 0.76 * h5);
    return vec3(cos(th) * r, sin(th) * r, rest.z + zLift - sink);
  }
`;

const GLSL_GRAIN = /* glsl */ `
  float grainHalo(float r) { return 0.48 * pow(1.0 - r, 1.8); }
  float grainCore(float r) { return pow(1.0 - r, 6.8); }
`;

// Ola orgánica circular compartida entre REVEAL_VERT, TUNNEL_VERT y POST_FRAG:
// nace en el centro geométrico del viewport (0.5, 0.5) en espacio métrico (uAspect / uMaxRadius)
// con perturbación orgánica de baja frecuencia, sin anillo ni corte circular duro.
const GLSL_WAVE = /* glsl */ `
  uniform float uAspect;
  uniform float uMaxRadius;
  float wHash(vec2 i) { return fract(sin(dot(i, vec2(127.1, 311.7))) * 43758.5453); }
  float wNoise(vec2 p) {
    vec2 i = floor(p), u = fract(p);
    u = u * u * (3.0 - 2.0 * u);
    return mix(mix(wHash(i), wHash(i + vec2(1.0, 0.0)), u.x),
               mix(wHash(i + vec2(0.0, 1.0)), wHash(i + vec2(1.0, 1.0)), u.x), u.y);
  }
  float waveMetricR(vec2 uv) {
    vec2 d = vec2((uv.x - 0.5) * uAspect, uv.y - 0.5);
    return clamp(length(d) / max(uMaxRadius, 0.25), 0.0, 1.0);
  }
  float waveField(vec2 uv) {
    vec2 d = vec2((uv.x - 0.5) * uAspect, uv.y - 0.5);
    float rN = clamp(length(d) / max(uMaxRadius, 0.25), 0.0, 1.0);
    mat2 rot = mat2(0.8, -0.6, 0.6, 0.8);
    float n = 0.70 * wNoise(d * 3.8 + vec2(3.1, 7.4))
            + 0.30 * wNoise(rot * (d * 8.2) + vec2(19.2, 5.1));
    float organicAmp = mix(0.035, 0.17, smoothstep(0.0, 0.30, rN));
    return clamp(rN + (n - 0.5) * organicAmp, 0.0, 1.0);
  }
  float solidifyFromWR(float wR, float q, float microJitter) {
    float waveStart = 0.695 + wR * 0.215 + microJitter;
    return smoothstep(waveStart, waveStart + 0.068, q);
  }
  float solidifyAt(vec2 uv, float q, float microJitter) {
    return solidifyFromWR(waveField(uv), q, microJitter);
  }
  float flowAt(float q) {
    float fu = q <= 0.58 ? 0.0 : clamp((q - 0.58) / 0.32, 0.0, 1.0);
    float fp = q <= 0.58 ? q : 0.58 + 0.32 * (fu - 0.5 * fu * fu);
    return fp * 3.0;
  }
`;

const DUST_VERT = /* glsl */ `
  attribute vec4 aDust;
  attribute vec3 aTint;
  attribute float aBright;
  uniform float uDpr, uMobile, uPxToWorld, uRestDist;
  uniform vec2 uView, uParallax;
  uniform vec4 uProtected[6];
  uniform vec3 uColElectric, uColCyan;
  varying vec3 vTint;
  varying float vAlpha, vBright;
  ${GLSL_ABSORB}
  float ease(float x) { x = clamp(x, 0.0, 1.0); return x * x * (3.0 - 2.0 * x); }
  void main() {
    float depth = aDust.x, phase = aDust.y;
    vec2 xy = position.xy + vec2(sin(uTime * 0.045 + phase), cos(uTime * 0.035 + phase)) * 0.008 * (1.0 - depth);
    xy += uParallax * vec2(0.013, 0.009) * (1.0 - depth);
    vec2 face = (xy - vec2(0.5, 0.5)) / vec2(0.23, 0.40);
    float light = 0.07 + 0.93 * ease((dot(face, face) - 0.40) / 1.1);
    for (int i = 0; i < 6; i++) {
      vec2 delta = (xy - uProtected[i].xy) / uProtected[i].zw;
      if (abs(delta.x) < 1.8 && abs(delta.y) < 1.8) light *= 0.15 + 0.85 * ease((dot(delta, delta) - 0.40) / 1.3);
    }
    float size = aDust.w * mix(1.0, 0.85, uMobile);
    vec2 px = (xy + vec2(size * 0.5) / uView) * uView;
    vec3 rest = vec3((px.x - uView.x * 0.5) * uPxToWorld, (uView.y * 0.5 - px.y) * uPxToWorld, 0.0);
    float pull;
    vec2 key = vec2((position.x - 0.5) * uView.x, (0.5 - position.y) * uView.y) * uPxToWorld;
    vec3 pos = absorb(rest, key, fract(phase * 0.1591549 + depth), 0.9 + depth * 0.2, pull);
    float glow = gPulse;
    vec4 mv = modelViewMatrix * vec4(pos, 1.0);
    float dist = max(0.2, -mv.z);
    gl_Position = projectionMatrix * mv;
    float swallow = 1.0 - smoothstep(0.265, 0.325, uProgress);
    vAlpha = aDust.z * mix(light, 1.0, smoothstep(0.0, 0.3, gFly)) * (1.0 + sin(uTime * (0.24 + depth * 0.23) + phase) * 0.14) * swallow * gFade * smoothstep(0.25, 1.6, dist) * (1.0 + glow * (aBright > 0.5 ? 0.25 : 1.25));
    vTint = mix(mix(aTint, vec3(0.76, 0.88, 1.0), min(1.0, glow) * 0.78), mix(uColElectric, uColCyan, depth), smoothstep(0.28, 0.82, pull));
    vBright = aBright;
    gl_PointSize = clamp(size * mix(1.0, 8.0, aBright) * clamp(uRestDist / dist, 0.3, ${f(ABS.sizeNear)}) * uDpr, 1.0, 22.0 * uDpr);
  }
`;

const DUST_FRAG = /* glsl */ `
  varying vec3 vTint;
  varying float vAlpha, vBright;
  vec3 sceneRadiance(vec3 color) {
    color = clamp(color, 0.0, 0.95);
    vec3 m = mix(color / 12.92, pow((color + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), color));
    vec3 a = 2.51 - 2.43 * m, b = 0.03 - 0.59 * m;
    return (-b + sqrt(b * b + 4.0 * a * m * 0.14)) / (2.0 * a * 0.672);
  }
  void main() {
    float energy = 1.0;
    if (vBright > 0.5) {
      vec2 q = (gl_PointCoord - 0.5) * 2.0;
      float r = length(q);
      float glow = r < 0.15 ? mix(0.733333, 0.4, r / 0.15) : r < 0.45 ? mix(0.4, 0.094118, (r - 0.15) / 0.30) : mix(0.094118, 0.0, clamp((r - 0.45) / 0.55, 0.0, 1.0));
      float core = 1.0 - step(0.125, max(abs(q.x), abs(q.y)));
      float cross = (1.0 - step(0.038, abs(q.x))) * (1.0 - step(0.375, abs(q.y))) + (1.0 - step(0.038, abs(q.y))) * (1.0 - step(0.375, abs(q.x)));
      energy = core + 0.7 * glow + 0.22 * cross;
    }
    if (vAlpha * energy < 0.003) discard;
    gl_FragColor = vec4(sceneRadiance(vTint * vAlpha * energy), 1.0);
  }
`;

const PORTRAIT_VERT = /* glsl */ `
  #define PULSE_LO 0.31
  #define PULSE_HI 0.44
  #define GLOW_GAIN 0.98
  uniform vec3 uColAccent;
  attribute vec3 aColor;
  attribute vec4 aInfo;
  uniform float uOrthoK, uPortraitScale, uPointPixels, uPixelRatio, uRestDist;
  uniform vec2 uGroupPos, uGroupRot;
  uniform vec3 uColElectric, uColCyan, uColIce;
  varying vec3 vColor;
  varying float vEnergy, vDust;
  ${GLSL_ABSORB}
  void main() {
    float coverage = aInfo.x, seed = aInfo.z, dust = aInfo.w;
    float phase = seed * 6.2831853;
    float cy = cos(uGroupRot.y), sy = sin(uGroupRot.y), cx = cos(uGroupRot.x), sx = sin(uGroupRot.x);
    vec3 k = position * uPortraitScale;
    k = vec3(k.x * cy + k.z * sy, k.y, -k.x * sy + k.z * cy);
    k = vec3(k.x, k.y * cx - k.z * sx, k.y * sx + k.z * cx);
    vec2 key = (k.xy + uGroupPos) * uOrthoK;
    vec3 p = position;
    p += vec3(sin(uTime * 0.68 + p.y * 3.0), sin(uTime * 0.85 + p.y * 2.5 + p.x * 1.7), sin(uTime * 0.62 + phase)) * 0.004;
    p *= uPortraitScale;
    p = vec3(p.x * cy + p.z * sy, p.y, -p.x * sy + p.z * cy);
    p = vec3(p.x, p.y * cx - p.z * sx, p.y * sx + p.z * cx);
    p.xy += uGroupPos + vec2(sin(uTime * 0.43) * 0.004, sin(uTime * 0.8) * 0.008 + sin(uTime * 1.31) * 0.003);
    vec3 rest = vec3(p.xy * uOrthoK, p.z * uOrthoK * 0.3);

    float pull;
    vec3 pos = absorb(rest, key, seed, 1.0, pull);
    float glow = gPulse;
    float fly = gFly;
    vec4 mv = modelViewMatrix * vec4(pos, 1.0);
    float dist = max(0.2, -mv.z);
    gl_Position = projectionMatrix * mv;

    float g = min(1.0, glow);
    float px = max(0.8, aInfo.y * uPointPixels * uPortraitScale) * clamp(uRestDist / dist, 0.3, ${f(ABS.sizeNear)});
    gl_PointSize = clamp(px, 0.8, 7.0) * (1.0 + ${f(ABS.sizeGlow)} * g) * uPixelRatio;
    float farDim = clamp(px * px / 0.64, 0.10, 1.0);

    vec3 silver = vec3(0.84, 0.90, 0.99) * (0.32 + 0.52 * fract(seed * 13.7));
    vec3 col = mix(aColor, max(aColor, silver), smoothstep(0.0, 0.28, fly));
    vec3 pearl = mix(uColIce, uColCyan, 0.34);
    vec3 pulseTint = mix(pearl, mix(uColIce, uColAccent, 0.62), step(0.88, gRand2));
    vec3 pulseCol = pulseTint * (PULSE_LO + PULSE_HI * fract(gRand * 7.0 + gRand2));
    col = mix(col, max(col, pulseCol), g * 0.92);
    float lipGlint = 0.16 * sin(min(fly, 0.35) / 0.35 * 3.14159265) * g;
    vec3 quantum = mix(uColElectric, mix(uColCyan, uColIce, fract(seed * 7.3)), 0.58) * (0.36 + 0.44 * fract(seed * 29.1));
    vColor = mix(col, quantum, smoothstep(0.28, 0.82, pull));

    float twinkle = 1.0 + 0.045 * sin(uTime * 0.83 + phase);
    float energy = mix(coverage, max(coverage, 0.55), max(smoothstep(0.0, 0.28, fly) * 1.12, g)) * twinkle * (1.0 + glow * GLOW_GAIN + lipGlint);
    float swallow = 1.0 - smoothstep(0.265, 0.325, uProgress);
    vEnergy = energy * swallow * gFade * smoothstep(0.25, 1.6, dist) * farDim;
    vDust = dust * (1.0 - smoothstep(0.0, 0.28, fly)) * (1.0 - 0.6 * g);
  }
`;

const PORTRAIT_FRAG = /* glsl */ `
  varying vec3 vColor;
  varying float vEnergy, vDust;
  ${GLSL_GRAIN}
  void main() {
    float r = length((gl_PointCoord - 0.5) * 2.0);
    if (r > 1.0 || vEnergy <= 0.0) discard;
    float halo = grainHalo(r), core = grainCore(r);
    float dustHalo = exp(-3.3 * r * r) * (1.0 - smoothstep(0.72, 1.0, r));
    gl_FragColor = vec4(vColor * mix(halo + core * 1.85, dustHalo * 1.20, vDust) * mix(halo + core, dustHalo * 0.18, vDust) * vEnergy, 1.0);
  }
`;

const LOGO_VERT = /* glsl */ `
  #define GLOW_GAIN 0.50
  attribute vec3 aColor;
  attribute vec3 aInfo;
  uniform float uPixelRatio, uRestDist;
  uniform vec3 uColElectric, uColCyan, uColIce;
  varying vec3 vColor;
  varying float vAlpha, vFlight;
  ${GLSL_ABSORB}
  void main() {
    float seed = aInfo.x;
    float pull;
    vec3 pos = absorb(position, position.xy, seed, 1.0, pull);
    float glow = gPulse;
    float fly = gFly;
    vec4 mv = modelViewMatrix * vec4(pos, 1.0);
    float dist = max(0.2, -mv.z);
    gl_Position = projectionMatrix * mv;
    float px = aInfo.y * clamp(uRestDist / dist, 0.3, ${f(ABS.sizeNear)});
    float devPx = px * uPixelRatio;
    float g = min(1.0, glow);
    gl_PointSize = clamp(clamp(devPx, 1.0, 7.0 * uPixelRatio) * (1.0 + ${f(ABS.sizeGlow)} * g), 1.0, 22.0 * uPixelRatio);
    float farDim = clamp(devPx * devPx, 0.10, 1.0);
    float subPixel = mix(step(fract(seed * 61.7 + 0.19), devPx * devPx), 1.0, smoothstep(0.0, 0.14, fly));

    float restDesat = 0.34 * smoothstep(0.015, 0.08, uProgress);
    float desat = mix(restDesat, 1.0, smoothstep(0.0, 0.08, fly));
    vec3 silver = vec3(0.84, 0.91, 1.0) * (0.32 + 0.74 * aInfo.z);
    vec3 col = mix(aColor, silver, desat);
    vec3 breathTint = vec3(0.76, 0.87, 1.0) * (0.36 + 0.58 * aInfo.z);
    float filSheen = 0.16 * gFil * smoothstep(0.06, 0.32, fly) * (1.0 - smoothstep(0.60, 0.96, pull));
    col = mix(col, max(col, breathTint), g * 0.62) * (1.0 + glow * GLOW_GAIN + filSheen);
    vec3 quantum = mix(uColElectric, mix(uColCyan, uColIce, fract(seed * 7.3)), 0.60) * (0.38 + 0.44 * fract(seed * 29.1));
    vColor = mix(col, quantum, smoothstep(0.24, 0.78, pull));
    vFlight = smoothstep(0.0, 0.14, fly);
    float swallow = 1.0 - smoothstep(0.265, 0.325, uProgress);
    vAlpha = subPixel * swallow * gFade * smoothstep(0.25, 1.6, dist) * mix(1.0, farDim, vFlight);
  }
`;

const LOGO_FRAG = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha, vFlight;
  ${GLSL_GRAIN}
  void main() {
    if (vAlpha <= 0.003) discard;
    float r = length((gl_PointCoord - 0.5) * 2.0);
    float soft = r > 1.0 ? 0.0 : 0.28 * (1.0 - smoothstep(0.68, 1.0, r)) + grainCore(r) * 0.72;
    float shape = mix(1.0, soft, vFlight);
    if (shape <= 0.002) discard;
    gl_FragColor = vec4(vColor * shape * vAlpha, (1.0 - vFlight) * vAlpha * shape);
  }
`;

const TUNNEL_VERT = /* glsl */ `
  attribute vec4 aA;
  attribute vec4 aB;
  uniform float uTime, uProgress, uCamT, uFlow, uPixelRatio, uAlpha, uOpen, uFocalPx, uEntryT, uVel, uBirth, uInside, uGrow;
  uniform float uConv, uHasD2bTex;
  uniform sampler2D uD2bTex;
  uniform vec3 uColDeep, uColElectric, uColCyan, uColIce, uColAccent;
  varying vec3 vColor;
  varying float vAlpha, vKind, vSeed;
  ${GLSL_CURVE}
  ${GLSL_WAVE}
  void main() {
    float kind = aB.w, seed = aA.w;
    bool isStrand = kind < 0.5;
    bool isWall = kind > 0.5 && kind < 1.5;
    bool isPuff = kind > 1.5 && kind < 2.5;
    bool isFleck = kind > 2.5 && kind < 3.5;
    bool isRibbon = kind > 3.5 && kind < 4.5;
    bool isTrail = kind > 4.5;
    float soft = (isPuff || isRibbon) ? 1.0 : 0.0;
    float trail = isTrail ? fract(kind) * ${(16 / (TRAIL_DOTS - 1)).toFixed(6)} : 0.0;
    float trailLen = 0.05 + clamp(uVel * 2.0, 0.0, 0.9) * (0.55 + 0.45 * seed);

    float uRel = fract(aA.x - uFlow * aB.z);
    float tW = uCamT + pow(uRel, isTrail || isFleck ? 1.45 : 1.7) * ${WINDOW_T.toFixed(2)} + trail * trailLen / ${TUNNEL_LEN.toFixed(1)};

    vec3 c = curvePoint(tW);
    vec3 cNext = curvePoint(tW + 0.004);
    float bendGrow = uGrow * uGrow;
    c.xy *= bendGrow;
    cNext.xy *= bendGrow;
    vec3 tangent = normalize(cNext - c);
    vec3 side = normalize(cross(tangent, vec3(0.0, 1.0, 0.0)));
    vec3 normal = cross(side, tangent);

    float angle, radius, density = 1.0;
    if (isRibbon) {
      float strand = floor(aA.y);
      float j = fract(aA.y) - 0.5;
      float wob = sin(tW * 23.0 + strand * 2.3) * 0.34 + sin(tW * 57.0 - strand * 4.1) * 0.12;
      angle = strand * ${(Math.PI * 2 / STRANDS).toFixed(6)} + tW * 21.0 - uTime * 0.05 + wob + j * 0.55;
      radius = ${TUBE_R.toFixed(2)} * (0.96 + 0.11 * sin(tW * 31.0 + strand * 1.7)) + abs(aA.z) * 0.9;
      density = 0.25 + 0.75 * smoothstep(0.15, 0.80, 0.5 + 0.5 * sin(tW * 37.0 + strand * 2.1 + 1.7 * sin(tW * 11.0 + strand)));
    } else if (isStrand) {
      float strand = floor(aA.y);
      float j = fract(aA.y) - 0.5;
      float wob = sin(tW * 23.0 + strand * 2.3) * 0.34 + sin(tW * 57.0 - strand * 4.1) * 0.12;
      float spread = seed < 0.38 ? j * 0.9 : j * abs(j) * 1.1;
      angle = strand * ${(Math.PI * 2 / STRANDS).toFixed(6)} + tW * 21.0 - uTime * 0.05 + wob + spread;
      radius = ${TUBE_R.toFixed(2)} * (0.93 + 0.11 * sin(tW * 31.0 + strand * 1.7)) + aA.z * 0.42;
      density = 0.60 + 0.40 * sin(tW * 67.0 + strand * 3.3 + seed * 2.0);
    } else if (isWall || isPuff) {
      angle = aA.y + tW * 12.6;
      float n = 0.5 + 0.5 * sin(aA.y * 2.0 + tW * 27.0 + 1.3 * sin(aA.y * 3.0 - tW * 13.0));
      float n2 = 0.5 + 0.5 * sin(aA.y * 5.0 - tW * 44.0 + 2.1);
      density = 0.30 + 0.70 * smoothstep(0.22, 0.80, n * 0.7 + n2 * 0.3);
      radius = ${TUBE_R.toFixed(2)} * (1.0 + 0.16 * sin(angle * 3.0 + tW * 19.0) + 0.08 * sin(angle * 5.0 - tW * 41.0)) + abs(aA.z) * (isWall ? 1.5 : 2.4);
    } else {
      angle = aA.y + tW * (isTrail ? 3.0 : 5.0);
      radius = ${TUBE_R.toFixed(2)} * (isTrail ? 0.16 + 0.78 * abs(aA.z) : 0.06 + 0.88 * abs(aA.z));
    }

    float cone = mix(1.0 - 0.55 * smoothstep(0.08, 0.85, uRel), 1.0, smoothstep(0.32, 1.0, uGrow));
    radius *= mix(0.035, 1.0, uGrow) * cone;
    radius *= 1.0 + uOpen * (1.6 + seed * 1.4);

    vec3 worldPos = c + (side * cos(angle) + normal * sin(angle)) * radius;
    vec4 mv = modelViewMatrix * vec4(worldPos, 1.0);
    float dist = max(0.35, -mv.z);
    vec4 clip = projectionMatrix * mv;
    gl_Position = clip;

    float velBoost = (isStrand || isFleck) ? 1.0 + clamp(uVel * 0.7, 0.0, 0.35) : 1.0;
    float px = aB.x * uFocalPx / dist * velBoost * (1.0 - 0.55 * trail) * (soft > 0.5 ? mix(0.26, 1.0, uGrow) : 1.0);
    float maxPx = isRibbon ? 40.0 : (isPuff ? 120.0 : (isFleck ? 6.5 : 4.6));
    gl_PointSize = clamp(px, 1.0, maxPx) * uPixelRatio;
    float farDim = clamp(px, 0.30 + 0.42 * uBirth, 1.0);

    float nearDist = isRibbon ? 4.0 : (isPuff ? 7.0 : (isFleck || isTrail ? 1.3 : 2.2));
    float nearFade = smoothstep(0.0, 0.06, uRel) * smoothstep(isFleck || isTrail ? 0.3 : 0.5, nearDist, dist);
    float farFade = 1.0 - smoothstep(0.62, 1.0, uRel);
    float throatDim = mix(1.0, soft > 0.5 ? 0.48 : 0.40, smoothstep(0.36, 0.85, uRel));
    float entry = smoothstep(uEntryT, uEntryT + 0.07, tW);
    float base = isRibbon ? 0.034 : (isStrand ? 0.80 : (isWall ? 0.46 : (isPuff ? 0.030 : (isFleck ? 0.98 : 0.85))));
    float twinkle = isStrand || isFleck ? 0.75 + 0.25 * sin(uTime * (1.5 + seed * 2.5) + seed * 40.0) : 1.0;
    float trailFade = isTrail ? pow(1.0 - trail, 1.6) * (0.45 + 0.55 * clamp(uVel * 2.5, 0.0, 1.0)) * uInside : 1.0;
    float birthShell = (isWall || isRibbon || isPuff) ? mix(0.26, 1.0, smoothstep(0.22, 0.90, uGrow)) : mix(0.38, 1.0, smoothstep(0.10, 0.80, uGrow));
    vAlpha = nearFade * farFade * throatDim * entry * base * density * farDim * twinkle * trailFade * uAlpha * (1.0 + uBirth * 1.1) * birthShell;

    float tone = aB.y;
    vec3 col;
    if (isStrand || isFleck || isTrail) {
      col = mix(uColCyan, uColIce, smoothstep(0.15, 0.75, tone));
      col = mix(col, uColAccent, step(0.93, tone) * 0.7);
      col *= 0.75 + 0.9 * tone;
    } else {
      col = tone < 0.5 ? mix(uColDeep, uColElectric, tone / 0.5) : mix(uColElectric, uColCyan, (tone - 0.5) / 0.5);
      col = mix(col, uColAccent, smoothstep(0.82, 1.0, fract(seed * 5.3)) * 0.55);
      col *= isWall ? 0.9 : 0.8;
    }

    // Convergencia orgánica desde el centro del viewport hacia fuera (uProgress > 0.51):
    // los granos exteriores siguen girando en el vórtice hasta que la ola alcanza su zona,
    // fluyen hacia su píxel real de uD2bTex y ceden energía solo bajo el mosaico ya formado.
    if (uProgress > 0.51) {
      vec2 startNdc = clip.xy / max(clip.w, 0.35);
      float sLen = length(startNdc);
      if (sLen > 1.85) startNdc *= 1.85 / sLen;

      float baseAng = (isStrand || isRibbon)
        ? floor(aA.y) * ${(Math.PI * 2 / STRANDS).toFixed(6)} + (fract(aA.y) - 0.5) * 1.4
        : aA.y;
      float radF = sqrt(clamp(fract(seed * 7.13 + abs(aA.z) * 0.53), 0.005, 1.0));
      vec2 dir = vec2(cos(baseAng), -sin(baseAng));
      float maxBox = 0.5 / max(abs(dir.x), max(abs(dir.y), 0.001));
      vec2 scatter = vec2(fract(seed * 31.7) - 0.5, fract(tone * 43.3) - 0.5) * 0.06;
      vec2 destUv = clamp(vec2(0.5, 0.5) + dir * (maxBox * 0.98 * radF) + scatter, vec2(0.01), vec2(0.99));
      vec2 destNdc = vec2(destUv.x * 2.0 - 1.0, 1.0 - destUv.y * 2.0);

      float wR = waveField(destUv);
      float tRelT = 0.545 + wR * 0.215 + (seed - 0.5) * 0.036;
      float convDur = 0.115 + 0.025 * seed;
      float localConv = clamp((uProgress - tRelT) / convDur, 0.0, 1.0);
      float solid = solidifyFromWR(wR, uProgress, (seed - 0.5) * 0.016);

      if (uProgress > 0.65 && localConv < 0.25) {
        vec2 curUv = vec2(startNdc.x * 0.5 + 0.5, 0.5 - startNdc.y * 0.5);
        float curR = waveMetricR(curUv);
        float formedFront = clamp((uProgress - 0.66) / 0.215, 0.0, 1.2) - 0.10;
        float coreMask = smoothstep(formedFront - 0.08, formedFront + 0.06, curR);
        vAlpha *= mix(coreMask, 1.0, smoothstep(0.0, 0.25, localConv));
      }

      if (localConv > 0.0001) {
        float eC = 1.0 - pow(1.0 - localConv, 3.0);
        vec2 deltaNdc = destNdc - startNdc;
        vec2 perp = vec2(-deltaNdc.y / max(uAspect, 0.5), deltaNdc.x * min(uAspect, 2.0));
        vec2 swirl = perp * (0.16 + 0.18 * seed) * sin(eC * 3.14159265) * (1.0 - 0.55 * eC);
        vec2 ndc = mix(startNdc, destNdc, eC) + swirl;
        gl_Position = vec4(ndc, 0.0, 1.0);

        if (soft > 0.5) {
          gl_PointSize = max(1.0, gl_PointSize * mix(1.0, 0.16, eC));
          vAlpha *= 1.0 - smoothstep(0.12, 0.70, eC);
        } else {
          float targetPx = clamp(1.8 + 1.2 * seed, 1.4, 3.0) * uPixelRatio;
          gl_PointSize = mix(gl_PointSize, targetPx, eC);
          vec3 d2bSrgb = uHasD2bTex > 0.5 ? texture2D(uD2bTex, vec2(destUv.x, 1.0 - destUv.y)).rgb : uColCyan;
          vec3 d2bLin = pow(max(d2bSrgb, vec3(0.0)), vec3(2.2));
          col = mix(col, d2bLin * 0.48, smoothstep(0.22, 0.85, eC));
          float coverFade = 1.0 - smoothstep(0.0, 0.55, solid);
          vAlpha *= mix(1.0, 0.038, smoothstep(0.06, 0.78, eC)) * coverFade;
        }
      }
    }

    vColor = col;
    vKind = soft;
    vSeed = seed;
    if (vAlpha <= 0.0015) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  }
`;

const TUNNEL_FRAG = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha, vKind, vSeed;
  ${GLSL_GRAIN}
  void main() {
    if (vAlpha <= 0.0015) discard;
    float r = length((gl_PointCoord - 0.5) * 2.0);
    if (r > 1.0) discard;
    float shape;
    if (vKind > 0.5) {
      vec2 q = gl_PointCoord - 0.5;
      float wisp = sin(q.x * 9.0 + vSeed * 40.0) * sin(q.y * 11.0 + vSeed * 23.0);
      shape = exp(-r * r * 4.2) * (1.0 - smoothstep(0.6, 1.0, r)) * (0.62 + 0.38 * wisp);
    } else shape = grainHalo(r) + grainCore(r) * 1.85;
    gl_FragColor = vec4(vColor * shape, vAlpha);
  }
`;

const LINES_VERT = /* glsl */ `
  attribute vec4 aA;
  attribute vec4 aB;
  uniform float uCamT, uFlow, uAlpha, uOpen, uVelN, uPixelRatio, uEntryT, uTime;
  uniform vec2 uViewportPx;
  uniform vec3 uColElectric, uColCyan, uColIce;
  varying vec3 vColor;
  varying vec2 vLocal;
  varying float vAlpha, vLenPx, vRadPx;
  ${GLSL_CURVE}
  vec3 tubePoint(float tW, float angle, float radius) {
    vec3 c = curvePoint(tW);
    vec3 tangent = normalize(curvePoint(tW + 0.004) - c);
    vec3 side = normalize(cross(tangent, vec3(0.0, 1.0, 0.0)));
    vec3 normal = cross(side, tangent);
    return c + (side * cos(angle) + normal * sin(angle)) * radius;
  }
  void main() {
    float seed = aA.w, tone = aB.x;
    float uRel = fract(aA.x - uFlow * aB.y);
    float len = (0.45 + 0.55 * uVelN) * (1.7 + 2.8 * seed) * (0.55 + 0.9 * aA.z);
    float tHead = uCamT + pow(uRel, 1.3) * ${WINDOW_T.toFixed(2)};
    float angle = aA.y + tHead * 2.0;
    float radius = ${TUBE_R.toFixed(2)} * (0.30 + 1.0 * aA.z) * (1.0 + uOpen * (1.6 + seed * 1.4));
    vec4 c0 = projectionMatrix * modelViewMatrix * vec4(tubePoint(tHead, angle, radius), 1.0);
    vec4 c1 = projectionMatrix * modelViewMatrix * vec4(tubePoint(tHead + len / ${TUNNEL_LEN.toFixed(1)}, angle, radius), 1.0);
    vec2 p0 = (c0.xy / max(c0.w, 0.001) * 0.5 + 0.5) * uViewportPx;
    vec2 p1 = (c1.xy / max(c1.w, 0.001) * 0.5 + 0.5) * uViewportPx;
    vec2 d = p1 - p0;
    float L = length(d);
    vec2 dir = L > 0.001 ? d / L : vec2(1.0, 0.0);
    float rad = clamp(1.0 + 4.6 / max(c0.w, 1.0), 1.25, 3.0) * (0.85 + 0.4 * fract(seed * 17.3)) * uPixelRatio;
    float cap = aB.z < 0.5 ? -rad : rad;
    vec2 pos = mix(p0, p1, aB.z) + dir * cap + vec2(-dir.y, dir.x) * aB.w * rad;
    gl_Position = vec4(pos / uViewportPx * 2.0 - 1.0, 0.0, 1.0);
    vLocal = vec2(aB.z < 0.5 ? -rad : L + rad, aB.w * rad);
    vLenPx = L;
    vRadPx = rad;

    float nearFade = smoothstep(0.0, 0.05, uRel) * smoothstep(0.6, 2.4, c0.w);
    float farFade = 1.0 - smoothstep(0.50, 0.95, uRel);
    float entry = smoothstep(uEntryT, uEntryT + 0.07, tHead);
    float twinkle = 0.78 + 0.22 * sin(uTime * (1.6 + seed * 2.6) + seed * 50.0);
    vAlpha = uAlpha * (0.55 + 0.45 * fract(seed * 29.7)) * nearFade * farFade * entry * twinkle;
    vColor = tone < 0.55 ? mix(uColCyan, uColIce, tone / 0.55) : mix(uColIce, uColElectric, (tone - 0.55) / 0.45 * 0.6);
    if (vAlpha <= 0.002 || c0.w < 0.45 || c1.w < 0.45) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  }
`;

const LINES_FRAG = /* glsl */ `
  uniform float uVelN;
  varying vec3 vColor;
  varying vec2 vLocal;
  varying float vAlpha, vLenPx, vRadPx;
  void main() {
    float star = exp(-dot(vLocal, vLocal) / (vRadPx * vRadPx * 0.42));
    float x = clamp(vLocal.x, 0.0, vLenPx);
    float dist = length(vec2(vLocal.x - x, vLocal.y));
    float core = 1.0 - smoothstep(vRadPx * 0.10, vRadPx * 0.50, dist);
    float t = vLenPx > 0.5 ? x / vLenPx : 1.0;
    float streak = core * pow(1.0 - t, 1.25) * (0.42 + 0.20 * uVelN);
    float a = vAlpha * max(star, streak);
    if (a <= 0.003) discard;
    gl_FragColor = vec4(vColor * (1.0 + 0.5 * star), a);
  }
`;

// Llegada sobre D2b: mosaico completo a color (premultiplied sRGB) que nace en las 7 hélices del corredor
// y se solidifica orgánicamente sobre el DOM real sin salto ni fundido visible.
const REVEAL_VERT = /* glsl */ `
  attribute vec4 aTarget;
  attribute vec3 aTargetColor;
  attribute vec4 aTunnel;
  attribute vec3 aSeed;
  uniform float uProgress, uDpr, uTime, uCamT;
  uniform mat4 uTunnelProjView;
  varying vec3 vColor;
  varying float vAlpha, vSettled;
  ${GLSL_CURVE}
  ${GLSL_WAVE}
  vec3 srgbToLin(vec3 c) { return pow(max(c, vec3(0.0)), vec3(2.2)); }
  vec3 linToSrgb(vec3 c) { return pow(max(c, vec3(0.0)), vec3(1.0 / 2.2)); }
  void main() {
    float seed = aTunnel.w;
    float jitter = aSeed.x;
    float wR = waveField(aTarget.xy);
    float tRel = 0.555 + wR * 0.215 + (jitter - 0.5) * 0.032;
    float flyDur = 0.100 + 0.022 * seed;
    float fly = clamp((uProgress - tRel) / flyDur, 0.0, 1.0);
    float e = 1.0 - pow(1.0 - fly, 3.0);

    float qLaunch = min(uProgress, tRel);
    float uRel = fract(aTunnel.x - flowAt(qLaunch) * aSeed.y);
    float tW = uCamT + pow(clamp(uRel, 0.02, 1.0), 1.7) * ${WINDOW_T.toFixed(2)};

    vec3 c = curvePoint(tW);
    vec3 cNext = curvePoint(tW + 0.004);
    vec3 tangent = normalize(cNext - c);
    vec3 side = normalize(cross(tangent, vec3(0.0, 1.0, 0.0)));
    vec3 normal = cross(side, tangent);

    float strand = floor(aTunnel.y);
    float j = fract(aTunnel.y) - 0.5;
    float wob = sin(tW * 23.0 + strand * 2.3) * 0.34 + sin(tW * 57.0 - strand * 4.1) * 0.12;
    float spread = seed < 0.38 ? j * 0.9 : j * abs(j) * 1.1;
    float angle = strand * ${(Math.PI * 2 / STRANDS).toFixed(6)} + tW * 21.0 - uTime * 0.05 * (1.0 - fly) + wob + spread;
    float radius = ${TUBE_R.toFixed(2)} * (0.93 + 0.11 * sin(tW * 31.0 + strand * 1.7)) + aTunnel.z * 0.55;
    vec3 worldPos = c + (side * cos(angle) + normal * sin(angle)) * radius;

    vec4 clip = uTunnelProjView * vec4(worldPos, 1.0);
    vec2 startNdc = clip.xy / max(clip.w, 0.35);
    float sLen = length(startNdc);
    if (sLen > 1.65) startNdc *= 1.65 / sLen;

    vec2 targetNdc = vec2(aTarget.x * 2.0 - 1.0, 1.0 - aTarget.y * 2.0);
    vec2 deltaNdc = targetNdc - startNdc;
    vec2 perp = vec2(-deltaNdc.y / max(uAspect, 0.5), deltaNdc.x * min(uAspect, 2.0));
    vec2 swirl = perp * (0.14 + 0.16 * seed) * aSeed.z * sin(e * 3.14159265) * (1.0 - 0.55 * e);
    vec2 ndc = mix(startNdc, targetNdc, e) + swirl * (1.0 - step(0.9999, fly));

    // En vuelo: azul/cyan cuántico coherente con el túnel (tope <= 0.86 para evitar blancos);
    // al asentarse: color sRGB exacto del píxel D2b.
    vec3 flightSrgb = mix(vec3(0.14, 0.44, 0.86), mix(vec3(0.28, 0.74, 0.90), vec3(0.70, 0.82, 0.90), seed), 0.58);
    vec3 blended = linToSrgb(mix(srgbToLin(flightSrgb), srgbToLin(aTargetColor), smoothstep(0.16, 0.88, e)));
    vColor = mix(blended, aTargetColor, step(0.999, e));

    float solid = solidifyFromWR(wR, uProgress, (jitter - 0.5) * 0.016);
    float appear = smoothstep(tRel - 0.055, tRel + 0.015, uProgress);
    float coalesce = 1.0 + 0.30 * smoothstep(0.0, 0.50, solid);
    float keep = 1.0 - smoothstep(0.35, 1.0, solid);

    vAlpha = appear * keep;
    vSettled = e;
    gl_PointSize = clamp(mix(2.4, aTarget.z, e) * coalesce * uDpr, 1.15 * uDpr, 10.0 * uDpr);
    gl_Position = vAlpha <= 0.002 ? vec4(2.0, 2.0, 2.0, 1.0) : vec4(ndc, 0.0, 1.0);
  }
`;

const REVEAL_FRAG = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha, vSettled;
  void main() {
    if (vAlpha <= 0.002) discard;
    float r = length((gl_PointCoord - 0.5) * 2.0);
    if (r > 1.0) discard;
    float edge = mix(0.25, 0.58, vSettled);
    float shape = 1.0 - smoothstep(edge, 1.0, r);
    float a = shape * vAlpha;
    if (a <= 0.003) discard;
    gl_FragColor = vec4(vColor * a, a);
  }
`;

// Salida HDR -> ACES x 0.96 x uExposure -> sRGB, con máscara de solidificación por píxel en el tramo final.
const POST_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;
const POST_FRAG = /* glsl */ `
  varying vec2 vUv;
  uniform sampler2D tScene;
  uniform float uExposure;
  uniform float uProgress;
  uniform float uSolidifyOn;
  ${GLSL_WAVE}
  vec3 acesFilm(vec3 x) { return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }
  vec3 linearToSRGB(vec3 c) { return mix(1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, c * 12.92, vec3(lessThanEqual(c, vec3(0.0031308)))); }
  void main() {
    vec3 hdr = max(texture2D(tScene, vUv).rgb, 0.0);
    vec3 col = linearToSRGB(acesFilm(hdr * 0.96 * uExposure));
    if (uSolidifyOn < 0.5) {
      gl_FragColor = vec4(col, 1.0);
      return;
    }
    vec2 screenUv = vec2(vUv.x, 1.0 - vUv.y);
    float solid = solidifyAt(screenUv, uProgress, 0.0);
    float bgAlpha = 1.0 - smoothstep(0.0, 0.55, solid);
    float luma = max(col.r, max(col.g, col.b));
    float a = clamp(max(bgAlpha, luma * (1.0 - smoothstep(0.25, 0.85, solid))), 0.0, 1.0);
    gl_FragColor = vec4(col * a, a);
  }
`;

function realFrustum(w, h) {
  const aspect = w / h;
  let halfH = 1.08;
  let halfW = 1.08 * aspect;
  if (halfW < 1.08) { halfW = 1.08; halfH = halfW / aspect; }
  if (w < 900 && h >= w * 0.9) {
    halfH = h / Math.min(w * 0.90, h * 0.58);
    halfW = halfH * aspect;
  }
  const portraitScale = w < 700 ? 0.66 : 0.78;
  return { halfW, halfH, portraitScale, baseX: -0.18 * portraitScale, baseY: 0.067 * portraitScale };
}

function realGlyphLayout(w, h, frustum, glyphs) {
  const glyphPixels = Math.min(122, Math.max(51, 51 + (w - 320) * 0.23), h * 0.14);
  const photoHalf = frustum.portraitScale * w / (frustum.halfW * 2);
  const radiusX = photoHalf + glyphPixels * 0.65 + Math.min(100, Math.max(52, w * 0.065)) + 75;
  const orbit = [[-0.78, -0.58], [0.96, -0.72], [-1.08, -0.05], [1.06, 0.08], [-0.98, 0.62], [0.88, 0.76]];
  const narrow = w < 700 && h > w;
  const stagger = Math.max(0.3, Math.min(1, (h - 500) / 344));
  const upper = Math.max(124, h * 0.5 - photoHalf - glyphPixels * 0.5 - 65);
  const lower = Math.min(h - 140, h * 0.5 + photoHalf + glyphPixels * 0.5 + 45);
  const mobileX = [0.20, 0.54, 0.83, 0.16, 0.49, 0.81];
  const mobileY = [-38, -75, -22, 38, 72, 18];
  const out = glyphs.map((g, index) => {
    const sizePx = glyphPixels / Math.max(1, g.aspect);
    const b = g.bounds;
    const halfWidth = (b.right - b.left) * sizePx * 0.5;
    const halfHeight = (b.top - b.bottom) * sizePx * 0.5;
    const safeX = Math.max(58, halfWidth + 12);
    const x = Math.max(safeX, Math.min(w - safeX, narrow ? w * mobileX[index] : w * 0.5 + orbit[index][0] * radiusX));
    const y = Math.max(82 + halfHeight, Math.min(h - 64 - 30 - halfHeight, narrow ? (index < 3 ? upper : lower) + mobileY[index] * stagger : h * 0.5 - 15 + orbit[index][1] * h * 0.40));
    return { id: g.id, x, y, sizePx, width: halfWidth * 2, height: halfHeight * 2 };
  });
  if (!narrow) {
    for (const [left, right] of [[0, 1], [2, 3], [4, 5]]) {
      out[left].x = w - out[right].x;
      out[left].y = out[right].y;
    }
  }
  return out;
}

export function createWormhole({ canvas, destContainer, qualityScale = 1, onContextLost, onContextRestored } = {}) {
  let renderer = null;
  let scene = null;
  let camera = null;
  let sceneRT = null;
  let postScene = null;
  let postCamera = null;
  let postMat = null;
  let postGeo = null;
  let revealScene = null;

  let dust = null;
  let portrait = null;
  let logos = null;
  let tunnel = null;
  let lines = null;
  let reveal = null;
  let d2bTex = null;
  let hasVertexTexture = false;

  let logoRaw = null;
  let glyphsMeta = null;
  let portraitCount = 0;
  let logoCount = 0;
  let lineCount = 0;
  let lineAlpha = 0;
  let revealCount = 0;
  let revealMobileMode = false;
  let tunnelStats = null;
  let mosaicStats = null;
  let ready = false;
  let disposed = false;
  let contextLost = false;
  let wasDrawn = false;
  let targetsDirty = true;
  let targetsImageSignature = '';
  let drawCount = 0;
  let lastLowerScrollLeft = 0;
  let lastTargetW = 0;
  let lastTargetH = 0;

  let time = 0;
  let w = 1;
  let h = 1;
  let maxTargetRadius = 1;
  let lastQ = 0;
  let lastTunnelConv = 0;
  let entryRot = [0, 0];
  let livePose = null;
  let beatState = { q: 0, fase: 'reposo' };
  let cameraEntry = 0;
  let cameraInside = false;
  let wormholeState = { visible: false, alpha: 0, tamano: 0, absorbido: 0, conv: 0 };

  let disposeImageWatcher = null;
  let idleRefreshHandle = 0;
  let idleRefreshIsRic = false;
  let resizeRefreshTimer = 0;

  const camPos = new THREE.Vector3();
  const lookPos = new THREE.Vector3();
  const tunnelProjView = new THREE.Matrix4();
  const palColors = {
    deep: new THREE.Color(PALETTE.deep),
    electric: new THREE.Color(PALETTE.electric),
    cyan: new THREE.Color(PALETTE.cyan),
    ice: new THREE.Color(PALETTE.ice),
    accent: new THREE.Color(PALETTE.accent),
  };
  const palUniforms = {
    uColDeep: { value: palColors.deep },
    uColElectric: { value: palColors.electric },
    uColCyan: { value: palColors.cyan },
    uColIce: { value: palColors.ice },
    uColAccent: { value: palColors.accent },
  };
  const shared = {
    uProgress: { value: 0 },
    uTime: { value: 0 },
    uViewHalfH: { value: 1 },
    uFrontR: { value: 1 },
    uPixelRatio: { value: 1 },
    uRestDist: { value: CAM_REST_Z },
    uAspect: { value: 1 },
    uMaxRadius: { value: 1 },
  };

  const fullH = () => 2 * CAM_REST_Z * Math.tan((CAM_REST_FOV * Math.PI) / 360);
  const dpr = () => Math.min(window.devicePixelRatio || 1, 2);
  const isMobile = () => w <= 700;

  function makePoints(geometry, material, order) {
    const points = new THREE.Points(geometry, material);
    points.frustumCulled = false;
    points.renderOrder = order;
    scene.add(points);
    return { geometry, material, points };
  }

  function buildDust() {
    const count = isMobile() ? 5200 : 14500;
    const r = mulberry32(155921);
    const gaussian = () => Math.sqrt(-2 * Math.log(Math.max(1e-8, r()))) * Math.cos(6.283185 * r());
    const positions = new Float32Array(count * 3);
    const data = new Float32Array(count * 4);
    const colors = new Float32Array(count * 3);
    const bright = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      let x = r(), y = r(), alpha = 0.12 + r() * 0.48, size = 0.55 + r() * 1.25;
      const depth = (i % 3) / 3 + r() * 0.12, phase = r() * 6.283185, color = Math.floor(r() * 4);
      if (i > count * 0.08) {
        const bank = i % 3, center = [[0.20, 0.27], [0.77, 0.59], [0.34, 0.84]][bank], along = gaussian() * 0.24, cross = gaussian() * 0.085;
        x = center[0] + along;
        y = center[1] + along * 0.65 + cross + Math.sin(x * 10 + bank) * 0.045;
        alpha = 0.10 + r() * 0.46;
        size = 0.55 + r() * 1.15;
      }
      if (i < Math.floor(count * 0.006)) { bright[i] = 1; size = 1.7 + r() * 1.8; alpha = 0.50 + r() * 0.38; }
      positions.set([x, y, 0], i * 3);
      data.set([depth, phase, alpha, size], i * 4);
      colors.set(COSMIC_C_PALETTE[color], i * 3);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('aDust', new THREE.BufferAttribute(data, 4));
    geo.setAttribute('aTint', new THREE.BufferAttribute(colors, 3));
    geo.setAttribute('aBright', new THREE.BufferAttribute(bright, 1));
    const mat = new THREE.ShaderMaterial({
      vertexShader: DUST_VERT,
      fragmentShader: DUST_FRAG,
      uniforms: {
        ...shared,
        uColElectric: palUniforms.uColElectric,
        uColCyan: palUniforms.uColCyan,
        uDpr: shared.uPixelRatio,
        uMobile: { value: 0 },
        uPxToWorld: { value: 1 },
        uView: { value: new THREE.Vector2(1, 1) },
        uParallax: { value: new THREE.Vector2() },
        uProtected: { value: Array.from({ length: 6 }, () => new THREE.Vector4(-10, -10, 0.01, 0.01)) },
      },
      transparent: true,
      depthTest: false,
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneFactor,
    });
    return makePoints(geo, mat, 1);
  }

  function buildTunnel() {
    const scale = (isMobile() ? 0.5 : 1) * clamp(qualityScale, 0.25, 1);
    const counts = [
      Math.round(220000 * scale),
      Math.round(480000 * scale),
      Math.round(2200 * scale),
      Math.round(14000 * scale),
      Math.round(64000 * scale),
    ];
    const trails = Math.round(3200 * scale);
    const total = counts.reduce((a, b) => a + b, 0) + trails * TRAIL_DOTS;
    tunnelStats = { hebras: counts[0], pared: counts[1], nubes: counts[2], motas: counts[3], cintas: counts[4], estelas: trails, granosPorEstela: TRAIL_DOTS, total };
    const aA = new Float32Array(total * 4);
    const aB = new Float32Array(total * 4);
    const rand = mulberry32(0x53544152);
    const sym = () => rand() * 2 - 1;
    let i = 0;
    for (let kind = 0; kind < 5; kind++) {
      for (let n = 0; n < counts[kind]; n++, i++) {
        const theta = kind === 0 || kind === 4 ? (n % STRANDS) + rand() : rand() * Math.PI * 2;
        const rJit = kind === 0 ? sym() * Math.abs(sym()) : (kind === 3 ? rand() : rand() * rand());
        aA.set([rand(), theta, rJit, rand()], i * 4);
        const size = kind === 0 ? 0.030 + Math.pow(rand(), 2.2) * 0.040
          : kind === 1 ? 0.022 + rand() * 0.023
          : kind === 2 ? 0.9 + rand() * 1.1
          : kind === 4 ? 0.18 + rand() * 0.34
          : 0.025 + Math.pow(rand(), 2.0) * 0.040;
        const speed = kind === 2 ? 0.72 + rand() * 0.2 : kind === 3 ? 1.1 + rand() * 0.7 : 0.9 + rand() * 0.3;
        aB.set([size, rand(), speed, kind], i * 4);
      }
    }
    for (let n = 0; n < trails; n++) {
      const u0 = rand(), theta = rand() * Math.PI * 2, rFrac = rand(), seed = rand();
      const size = 0.030 + rand() * 0.028, tone = rand(), speed = 1.5 + rand() * 1.1;
      for (let k = 0; k < TRAIL_DOTS; k++, i++) {
        aA.set([u0, theta, rFrac, seed], i * 4);
        aB.set([size, tone, speed, 5 + k / 16], i * 4);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(total * 3), 3));
    geo.setAttribute('aA', new THREE.BufferAttribute(aA, 4));
    geo.setAttribute('aB', new THREE.BufferAttribute(aB, 4));
    const mat = new THREE.ShaderMaterial({
      vertexShader: TUNNEL_VERT,
      fragmentShader: TUNNEL_FRAG,
      uniforms: {
        uTime: shared.uTime,
        uProgress: shared.uProgress,
        uPixelRatio: shared.uPixelRatio,
        ...palUniforms,
        uCamT: { value: 0 },
        uFlow: { value: 0 },
        uAlpha: { value: 0 },
        uOpen: { value: 0 },
        uFocalPx: { value: 600 },
        uEntryT: { value: 0.22 },
        uVel: { value: 0 },
        uBirth: { value: 0 },
        uInside: { value: 0 },
        uGrow: { value: 0 },
        uConv: { value: 0 },
        uHasD2bTex: { value: 0 },
        uAspect: shared.uAspect,
        uMaxRadius: shared.uMaxRadius,
        uD2bTex: { value: null },
      },
      transparent: true,
      depthTest: false,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    return makePoints(geo, mat, 2);
  }

  function buildLines() {
    const count = isMobile() ? 340 : 640;
    lineCount = count;
    const aA = new Float32Array(count * 4 * 4);
    const aB = new Float32Array(count * 4 * 4);
    const index = new Uint16Array(count * 6);
    const rand = mulberry32(0x4c494e45);
    for (let n = 0; n < count; n++) {
      const u0 = rand(), theta = rand() * Math.PI * 2, rFrac = Math.pow(rand(), 0.8), seed = rand();
      const tone = rand(), speed = 1.6 + rand() * 1.3;
      for (let k = 0; k < 4; k++) {
        const v = n * 4 + k;
        aA.set([u0, theta, rFrac, seed], v * 4);
        aB.set([tone, speed, k < 2 ? 0 : 1, k % 2 === 0 ? -1 : 1], v * 4);
      }
      index.set([n * 4, n * 4 + 1, n * 4 + 2, n * 4 + 2, n * 4 + 1, n * 4 + 3], n * 6);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 4 * 3), 3));
    geo.setAttribute('aA', new THREE.BufferAttribute(aA, 4));
    geo.setAttribute('aB', new THREE.BufferAttribute(aB, 4));
    geo.setIndex(new THREE.BufferAttribute(index, 1));
    const mat = new THREE.ShaderMaterial({
      vertexShader: LINES_VERT,
      fragmentShader: LINES_FRAG,
      uniforms: {
        uPixelRatio: shared.uPixelRatio,
        uColElectric: palUniforms.uColElectric,
        uColCyan: palUniforms.uColCyan,
        uColIce: palUniforms.uColIce,
        uCamT: { value: 0 },
        uFlow: { value: 0 },
        uAlpha: { value: 0 },
        uOpen: { value: 0 },
        uVelN: { value: 0 },
        uEntryT: { value: 0.22 },
        uViewportPx: { value: new THREE.Vector2(1, 1) },
        uTime: shared.uTime,
      },
      transparent: true,
      depthTest: false,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = 3;
    scene.add(mesh);
    return { geometry: geo, material: mat, points: mesh };
  }

  function buildReveal() {
    revealMobileMode = isMobile();
    revealCount = Math.round((revealMobileMode ? 68000 : 165000) * clamp(qualityScale, 0.25, 1));
    const targets = new Float32Array(revealCount * 4);
    const targetColors = new Float32Array(revealCount * 3);
    const aTunnel = new Float32Array(revealCount * 4);
    const aSeed = new Float32Array(revealCount * 3);
    const rand = mulberry32(99117);
    const sym = () => rand() * 2 - 1;
    for (let i = 0; i < revealCount; i++) {
      targets.set([0.5, 0.5, 2.0, 0], i * 4);
      targetColors.set([0.04, 0.08, 0.16], i * 3);
      aTunnel.set([
        0.08 + rand() * 0.74,
        (i % STRANDS) + rand(),
        sym() * Math.abs(sym()),
        rand(),
      ], i * 4);
      aSeed.set([
        rand(),
        0.85 + rand() * 0.40,
        0.75 + rand() * 0.50,
      ], i * 3);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(revealCount * 3), 3));
    geo.setAttribute('aTarget', new THREE.BufferAttribute(targets, 4).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aTargetColor', new THREE.BufferAttribute(targetColors, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aTunnel', new THREE.BufferAttribute(aTunnel, 4));
    geo.setAttribute('aSeed', new THREE.BufferAttribute(aSeed, 3));
    const mat = new THREE.ShaderMaterial({
      vertexShader: REVEAL_VERT,
      fragmentShader: REVEAL_FRAG,
      uniforms: {
        uProgress: shared.uProgress,
        uTime: shared.uTime,
        uDpr: shared.uPixelRatio,
        uAspect: shared.uAspect,
        uMaxRadius: shared.uMaxRadius,
        uCamT: { value: 0 },
        uTunnelProjView: { value: new THREE.Matrix4() },
      },
      transparent: true,
      depthTest: false,
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
    });
    const points = new THREE.Points(geo, mat);
    points.frustumCulled = false;
    points.renderOrder = 6;
    revealScene.add(points);
    return { geometry: geo, material: mat, points };
  }

  function rebuildRevealIfNeeded() {
    if (!revealScene || !reveal || disposed) return;
    if (revealMobileMode === isMobile()) return;
    revealScene.remove(reveal.points);
    reveal.geometry.dispose();
    reveal.material.dispose();
    reveal = buildReveal();
    targetsDirty = true;
  }

  function cancelPendingRefreshes() {
    if (idleRefreshHandle) {
      if (idleRefreshIsRic && typeof cancelIdleCallback === 'function') cancelIdleCallback(idleRefreshHandle);
      else clearTimeout(idleRefreshHandle);
      idleRefreshHandle = 0;
    }
    if (resizeRefreshTimer) {
      clearTimeout(resizeRefreshTimer);
      resizeRefreshTimer = 0;
    }
  }

  function refreshTargets() {
    if (!destContainer || !reveal || disposed) return;
    rebuildRevealIfNeeded();
    const res = buildD2bMosaicTargets(destContainer, canvas, revealCount, { seed: 44211, mobile: isMobile() });
    if (!res) return;

    const targetAttr = reveal.geometry.attributes.aTarget;
    const colorAttr = reveal.geometry.attributes.aTargetColor;
    targetAttr.array.set(res.targets);
    colorAttr.array.set(res.colors);
    targetAttr.needsUpdate = true;
    colorAttr.needsUpdate = true;

    if (res.texCanvas && tunnel) {
      d2bTex?.dispose();
      d2bTex = new THREE.CanvasTexture(res.texCanvas);
      d2bTex.minFilter = THREE.LinearFilter;
      d2bTex.magFilter = THREE.LinearFilter;
      d2bTex.generateMipmaps = false;
      d2bTex.colorSpace = THREE.NoColorSpace;
      d2bTex.needsUpdate = true;
      tunnel.material.uniforms.uD2bTex.value = d2bTex;
      tunnel.material.uniforms.uHasD2bTex.value = hasVertexTexture ? 1 : 0;
    }

    const aspect = w / Math.max(1, h);
    let maxR = 0;
    for (let i = 0; i < revealCount; i++) {
      const dx = (res.targets[i * 4] - 0.5) * aspect;
      const dy = res.targets[i * 4 + 1] - 0.5;
      const d = Math.hypot(dx, dy);
      if (d > maxR) maxR = d;
    }
    maxTargetRadius = Math.max(0.25, maxR || 0.5 * Math.hypot(aspect, 1));
    shared.uAspect.value = aspect;
    shared.uMaxRadius.value = maxTargetRadius;

    const lower = destContainer.querySelector('.setup-lower');
    lastLowerScrollLeft = lower ? lower.scrollLeft : 0;
    lastTargetW = w;
    lastTargetH = h;
    targetsDirty = false;
    targetsImageSignature = destImageSignature();
    mosaicStats = res.stats;
  }

  function destImageSignature() {
    if (!destContainer) return '';
    return [...destContainer.querySelectorAll('.setup-hero__amy-img, .setup-stage__img--default, .hw-card__img')]
      .map(img => (img.complete && img.naturalWidth > 0 ? '1' : '0')).join('');
  }

  function scheduleIdleRefresh() {
    if (disposed || idleRefreshHandle) return;
    const run = () => {
      idleRefreshHandle = 0;
      if (!disposed && targetsDirty) refreshTargets();
    };
    if (typeof requestIdleCallback === 'function') {
      idleRefreshIsRic = true;
      idleRefreshHandle = requestIdleCallback(run, { timeout: 350 });
    } else {
      idleRefreshIsRic = false;
      idleRefreshHandle = setTimeout(run, 80);
    }
  }

  function scheduleDebouncedRefresh() {
    if (disposed) return;
    targetsDirty = true;
    if (lastQ > 0.45) {
      if (resizeRefreshTimer) { clearTimeout(resizeRefreshTimer); resizeRefreshTimer = 0; }
      refreshTargets();
      return;
    }
    if (resizeRefreshTimer) clearTimeout(resizeRefreshTimer);
    resizeRefreshTimer = setTimeout(() => {
      resizeRefreshTimer = 0;
      if (!disposed && targetsDirty) refreshTargets();
    }, 120);
  }

  function onReverseStart() {
    if (disposed || !destContainer || !reveal) return;
    const lower = destContainer.querySelector('.setup-lower');
    const scrollLeft = lower ? lower.scrollLeft : 0;
    if (targetsDirty || Math.abs(scrollLeft - lastLowerScrollLeft) > 2 || lastTargetW !== w || lastTargetH !== h) {
      refreshTargets();
    }
  }

  function jsWaveHash(ix, iy) {
    const s = Math.sin(ix * 127.1 + iy * 311.7) * 43758.5453;
    return s - Math.floor(s);
  }

  function jsWaveNoise(px, py) {
    const ix = Math.floor(px), iy = Math.floor(py);
    let ux = px - ix, uy = py - iy;
    ux = ux * ux * (3 - 2 * ux);
    uy = uy * uy * (3 - 2 * uy);
    const a = jsWaveHash(ix, iy);
    const b = jsWaveHash(ix + 1, iy);
    const c = jsWaveHash(ix, iy + 1);
    const d = jsWaveHash(ix + 1, iy + 1);
    return (a + (b - a) * ux) * (1 - uy) + (c + (d - c) * ux) * uy;
  }

  function computeSettledMetrics(q) {
    if (!reveal || !revealCount) {
      return { settledFraction: 0, meanDistPx: 0, p95DistPx: 0, maxDistPx: 0, solidifyMean: 0, rings: [] };
    }
    const tArr = reveal.geometry.attributes.aTarget.array;
    const tunArr = reveal.geometry.attributes.aTunnel.array;
    const sArr = reveal.geometry.attributes.aSeed.array;
    const aspect = w / Math.max(1, h);
    const maxR = Math.max(0.25, maxTargetRadius || 0.5 * Math.hypot(aspect, 1));
    const samples = Math.min(4096, revealCount);
    const step = Math.max(1, Math.floor(revealCount / samples));
    let settled = 0;
    let solidSum = 0;
    const dists = [];
    const ringBuckets = [
      { range: [0, 0.25], count: 0, settled: 0, solidSum: 0, distSum: 0 },
      { range: [0.25, 0.50], count: 0, settled: 0, solidSum: 0, distSum: 0 },
      { range: [0.50, 0.75], count: 0, settled: 0, solidSum: 0, distSum: 0 },
      { range: [0.75, 1.00], count: 0, settled: 0, solidSum: 0, distSum: 0 },
    ];
    for (let k = 0; k < samples; k++) {
      const i = (k * step) % revealCount;
      const tx = tArr[i * 4];
      const ty = tArr[i * 4 + 1];
      const seed = tunArr[i * 4 + 3];
      const jitter = sArr[i * 3];
      const dx = (tx - 0.5) * aspect;
      const dy = ty - 0.5;
      const rN = clamp(Math.hypot(dx, dy) / maxR, 0, 1);
      const n1 = jsWaveNoise(dx * 3.8 + 3.1, dy * 3.8 + 7.4);
      const rx = 0.8 * (dx * 8.2) + 0.6 * (dy * 8.2) + 19.2;
      const ry = -0.6 * (dx * 8.2) + 0.8 * (dy * 8.2) + 5.1;
      const n2 = jsWaveNoise(rx, ry);
      const n = 0.70 * n1 + 0.30 * n2;
      const organicAmp = 0.035 + (0.17 - 0.035) * smoothstep(0.0, 0.30, rN);
      const wR = clamp(rN + (n - 0.5) * organicAmp, 0, 1);
      const tRel = 0.555 + wR * 0.215 + (jitter - 0.5) * 0.032;
      const flyDur = 0.100 + 0.022 * seed;
      const fly = clamp((q - tRel) / flyDur, 0, 1);
      let dPx;
      const isSettled = fly >= 0.999;
      if (isSettled) {
        settled++;
        dPx = 0;
      } else {
        const e = 1 - Math.pow(1 - fly, 3);
        dPx = (1 - e) * Math.hypot(w, h) * 0.35;
      }
      dists.push(dPx);
      const waveStart = 0.695 + wR * 0.215 + (jitter - 0.5) * 0.016;
      const solid = smoothstep(waveStart, waveStart + 0.068, q);
      solidSum += solid;

      const rIdx = Math.min(3, Math.floor(rN * 4));
      const rb = ringBuckets[rIdx];
      rb.count++;
      if (isSettled) rb.settled++;
      rb.solidSum += solid;
      rb.distSum += dPx;
    }
    dists.sort((a, b) => a - b);
    const meanDistPx = dists.reduce((a, b) => a + b, 0) / Math.max(1, dists.length);
    const p95DistPx = dists[Math.min(dists.length - 1, Math.floor(dists.length * 0.95))] || 0;
    const maxDistPx = dists[dists.length - 1] || 0;
    return {
      settledFraction: Number((settled / samples).toFixed(4)),
      meanDistPx: Number(meanDistPx.toFixed(3)),
      p95DistPx: Number(p95DistPx.toFixed(3)),
      maxDistPx: Number(maxDistPx.toFixed(3)),
      solidifyMean: Number((solidSum / samples).toFixed(4)),
      rings: ringBuckets.map(rb => ({
        range: rb.range,
        count: rb.count,
        settledFraction: rb.count ? Number((rb.settled / rb.count).toFixed(4)) : 0,
        solidifyMean: rb.count ? Number((rb.solidSum / rb.count).toFixed(4)) : 0,
        meanDistPx: rb.count ? Number((rb.distSum / rb.count).toFixed(3)) : 0,
      })),
    };
  }

  function layoutLogos(frustum) {
    if (!logos || !glyphsMeta || !logoRaw) return null;
    const layout = realGlyphLayout(w, h, frustum, glyphsMeta);
    const pxToWorld = fullH() / h;
    const pos = logos.geometry.attributes.position.array;
    const info = logos.geometry.attributes.aInfo.array;
    let i = 0;
    glyphsMeta.forEach((g, gi) => {
      const L = layout[gi];
      const cs = Math.cos(g.uTilt), sn = Math.sin(g.uTilt);
      const bcx = (g.bounds.left + g.bounds.right) * 0.5, bcy = (g.bounds.bottom + g.bounds.top) * 0.5;
      const base = g.offsetFloats;
      for (let q = 0; q < g.count; q++, i++) {
        const cx = logoRaw[base + q * 5], cy = logoRaw[base + q * 5 + 1];
        const px = L.x + (cx * cs - cy * sn - bcx) * L.sizePx;
        const py = L.y - (cx * sn + cy * cs - bcy) * L.sizePx;
        pos[i * 3] = (px - w * 0.5) * pxToWorld;
        pos[i * 3 + 1] = (h * 0.5 - py) * pxToWorld;
        pos[i * 3 + 2] = 0.02;
        info[i * 3 + 1] = logoRaw[base + q * 5 + 2] * g.uGrainScale * L.sizePx;
      }
    });
    logos.geometry.attributes.position.needsUpdate = true;
    logos.geometry.attributes.aInfo.needsUpdate = true;
    return layout;
  }

  function currentFrustum() {
    if (livePose?.camera && Math.abs(w - window.innerWidth) <= 1 && Math.abs(h - window.innerHeight) <= 1) {
      return {
        halfW: (livePose.camera.right - livePose.camera.left) * 0.5,
        halfH: (livePose.camera.top - livePose.camera.bottom) * 0.5,
        portraitScale: livePose.portraitScale,
        baseX: livePose.baseX,
        baseY: livePose.baseY,
      };
    }
    return realFrustum(w, h);
  }

  function applyLayout() {
    const frustum = currentFrustum();
    const K = fullH() / (2 * frustum.halfH);
    shared.uViewHalfH.value = fullH() * 0.5;
    shared.uFrontR.value = frontRadius(fullH() * 0.5, w / h);
    shared.uPixelRatio.value = dpr();
    if (portrait) {
      const u = portrait.material.uniforms;
      u.uOrthoK.value = K;
      u.uPortraitScale.value = frustum.portraitScale;
      u.uPointPixels.value = h / (2 * frustum.halfH);
      u.uGroupPos.value.set(frustum.baseX, frustum.baseY);
    }
    if (dust) {
      const u = dust.material.uniforms;
      u.uView.value.set(w, h);
      u.uMobile.value = isMobile() ? 1 : 0;
      u.uPxToWorld.value = fullH() / h;
    }
    const aspect = w / Math.max(1, h);
    shared.uAspect.value = aspect;
    if (targetsDirty || !maxTargetRadius) {
      maxTargetRadius = Math.max(0.25, 0.5 * Math.hypot(aspect, 1));
      shared.uMaxRadius.value = maxTargetRadius;
    }
    const layout = layoutLogos(frustum);
    if (layout && dust) {
      for (let i = 0; i < 6; i++) {
        const a = layout[i];
        dust.material.uniforms.uProtected.value[i].set(a.x / w, a.y / h, (a.width / 2 + 24) / w, (a.height / 2 + 28) / h);
      }
    }
    return layout;
  }

  function warmUp() {
    if (!renderer || !sceneRT || contextLost) return;
    for (const layer of [dust, portrait, logos, tunnel, lines]) if (layer) layer.points.visible = true;
    if (reveal) reveal.points.visible = true;
    camera.updateMatrixWorld();
    if (reveal) {
      tunnelProjView.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      reveal.material.uniforms.uTunnelProjView.value.copy(tunnelProjView);
    }
    renderer.setRenderTarget(sceneRT);
    renderer.setClearColor(0x000000, 0);
    renderer.clear();
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);
    renderer.setClearColor(0x000000, 0);
    renderer.clear();
    renderer.render(postScene, postCamera);
    if (reveal) {
      renderer.autoClear = false;
      renderer.render(revealScene, postCamera);
      renderer.autoClear = true;
    }
    renderer.setClearColor(0x000000, 0);
    renderer.clear();
  }

  function handleContextLost(event) {
    event.preventDefault();
    contextLost = true;
    onContextLost?.();
  }

  function handleContextRestored() {
    contextLost = false;
    onContextRestored?.();
  }

  function initRenderer() {
    const preserveDrawingBuffer = new URLSearchParams(window.location.search).has('preserveDrawingBuffer')
      || window.__AMY_PRESERVE_DRAWING_BUFFER__ === true;
    renderer = new THREE.WebGLRenderer({
      canvas,
      alpha: true,
      premultipliedAlpha: true,
      antialias: false,
      powerPreference: 'high-performance',
      preserveDrawingBuffer,
    });
    renderer.setClearColor(0x000000, 0);
    renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    hasVertexTexture = (renderer.capabilities?.maxVertexTextures || 0) > 0;
    canvas.addEventListener('webglcontextlost', handleContextLost, false);
    canvas.addEventListener('webglcontextrestored', handleContextRestored, false);

    scene = new THREE.Scene();
    revealScene = new THREE.Scene();
    camera = new THREE.PerspectiveCamera(CAM_REST_FOV, 1, 0.1, 260);
    sceneRT = new THREE.WebGLRenderTarget(2, 2, {
      type: THREE.HalfFloatType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false,
    });
    postScene = new THREE.Scene();
    postCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    postGeo = new THREE.PlaneGeometry(2, 2);
    postMat = new THREE.ShaderMaterial({
      vertexShader: POST_VERT,
      fragmentShader: POST_FRAG,
      uniforms: {
        tScene: { value: sceneRT.texture },
        uExposure: { value: 0.7 },
        uProgress: shared.uProgress,
        uSolidifyOn: { value: 0.0 },
        uAspect: shared.uAspect,
        uMaxRadius: shared.uMaxRadius,
      },
      transparent: false,
      blending: THREE.NoBlending,
      depthTest: false,
      depthWrite: false,
    });
    postScene.add(new THREE.Mesh(postGeo, postMat));
  }

  function watchDestImages() {
    disposeImageWatcher?.();
    disposeImageWatcher = predecodeD2bImages(destContainer, () => {
      // Skip a rebuild when the targets were already sampled with these images loaded.
      if (!disposed && destImageSignature() !== targetsImageSignature) {
        targetsDirty = true;
        scheduleDebouncedRefresh();
      }
    });
  }

  function initFromGrains(grains) {
    if (disposed || !grains?.portrait?.data || !grains?.logos?.data) {
      throw new Error('Granos reales no disponibles para el wormhole.');
    }
    w = Math.max(1, canvas.clientWidth || window.innerWidth);
    h = Math.max(1, canvas.clientHeight || window.innerHeight);
    initRenderer();
    livePose = grains.pose || null;
    if (livePose) {
      time = livePose.time || 0;
      entryRot = [livePose.rotX || 0, livePose.rotY || 0];
      postMat.uniforms.uExposure.value = livePose.exposure ?? 0.7;
    }

    tunnel = buildTunnel();
    lines = buildLines();
    dust = buildDust();
    reveal = buildReveal();

    const raw = grains.portrait.data;
    const stride = grains.portrait.stride;
    const count = grains.portrait.count;
    portraitCount = count;
    const position = new Float32Array(count * 3);
    const color = new Float32Array(count * 3);
    const info = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) {
      const o = i * stride;
      position[i * 3] = raw[o];
      position[i * 3 + 1] = raw[o + 1];
      position[i * 3 + 2] = raw[o + 2];
      color[i * 3] = raw[o + 3];
      color[i * 3 + 1] = raw[o + 4];
      color[i * 3 + 2] = raw[o + 5];
      info[i * 4] = raw[o + 6];
      info[i * 4 + 1] = raw[o + 7];
      info[i * 4 + 2] = raw[o + 8];
      info[i * 4 + 3] = raw[o + 9];
    }
    const pGeo = new THREE.BufferGeometry();
    pGeo.setAttribute('position', new THREE.BufferAttribute(position, 3));
    pGeo.setAttribute('aColor', new THREE.BufferAttribute(color, 3));
    pGeo.setAttribute('aInfo', new THREE.BufferAttribute(info, 4));
    const pMat = new THREE.ShaderMaterial({
      vertexShader: PORTRAIT_VERT,
      fragmentShader: PORTRAIT_FRAG,
      uniforms: {
        ...shared,
        uColElectric: palUniforms.uColElectric,
        uColCyan: palUniforms.uColCyan,
        uColIce: palUniforms.uColIce,
        uColAccent: palUniforms.uColAccent,
        uOrthoK: { value: 1 },
        uPortraitScale: { value: 0.78 },
        uPointPixels: { value: 1 },
        uGroupPos: { value: new THREE.Vector2() },
        uGroupRot: { value: new THREE.Vector2(entryRot[0], entryRot[1]) },
      },
      transparent: true,
      depthTest: false,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    portrait = makePoints(pGeo, pMat, 4);

    glyphsMeta = SOCIAL_ORDER.map(id => grains.logos.glyphs.find(g => g.id === id)).filter(Boolean);
    logoRaw = grains.logos.data;
    const total = glyphsMeta.reduce((a, g) => a + g.count, 0);
    logoCount = total;
    const lPos = new Float32Array(total * 3);
    const lCol = new Float32Array(total * 3);
    const lInfo = new Float32Array(total * 3);
    const neutral = [0.76, 0.79, 0.85];
    let idx = 0;
    for (const g of glyphsMeta) {
      const tint = neutral.map((nv, c) => nv + (g.brand[c] - nv) * 0.72);
      for (let q = 0; q < g.count; q++, idx++) {
        const energy = logoRaw[g.offsetFloats + q * 5 + 3];
        lCol[idx * 3] = tint[0] * energy;
        lCol[idx * 3 + 1] = tint[1] * energy;
        lCol[idx * 3 + 2] = tint[2] * energy;
        lInfo[idx * 3] = logoRaw[g.offsetFloats + q * 5 + 4];
        lInfo[idx * 3 + 1] = 1;
        lInfo[idx * 3 + 2] = energy;
      }
    }
    const lGeo = new THREE.BufferGeometry();
    lGeo.setAttribute('position', new THREE.BufferAttribute(lPos, 3));
    lGeo.setAttribute('aColor', new THREE.BufferAttribute(lCol, 3));
    lGeo.setAttribute('aInfo', new THREE.BufferAttribute(lInfo, 3));
    const lMat = new THREE.ShaderMaterial({
      vertexShader: LOGO_VERT,
      fragmentShader: LOGO_FRAG,
      uniforms: {
        ...shared,
        uColElectric: palUniforms.uColElectric,
        uColCyan: palUniforms.uColCyan,
        uColIce: palUniforms.uColIce,
      },
      transparent: true,
      depthTest: false,
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
    });
    logos = makePoints(lGeo, lMat, 5);

    resize(w, h);
    watchDestImages();
    scheduleIdleRefresh();
    warmUp();
    ready = true;
  }

  function syncPose(pose) {
    if (!pose) return;
    livePose = pose;
    time = pose.time ?? time;
    entryRot = [pose.rotX ?? 0, pose.rotY ?? 0];
    if (postMat) postMat.uniforms.uExposure.value = pose.exposure ?? 0.7;
    applyLayout();
  }

  function resize(width, height) {
    w = Math.max(1, width);
    h = Math.max(1, height);
    if (!renderer || !camera || contextLost) return;
    const ratio = dpr();
    renderer.setPixelRatio(ratio);
    renderer.setSize(w, h, false);
    sceneRT.setSize(Math.round(w * ratio), Math.round(h * ratio));
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    rebuildRevealIfNeeded();
    applyLayout();
    if (ready) scheduleDebouncedRefresh();
  }

  function setIdle(settledClosing) {
    if (typeof settledClosing === 'number' && Number.isFinite(settledClosing)) {
      const q = settledClosing >= 1 ? 1 : settledClosing <= 0 ? 0 : remapTimeline(settledClosing);
      lastQ = q;
      beatState = {
        q: Number(q.toFixed(4)),
        fase: q <= 0 ? 'reposo' : q >= 0.80 ? 'solidificacion' : beatState.fase,
      };
    }
    if (!renderer || contextLost || !wasDrawn) return;
    wasDrawn = false;
    renderer.setRenderTarget(null);
    renderer.setClearColor(0x000000, 0);
    renderer.clear();
  }

  function getDestOpacity(pScroll) {
    const q = remapTimeline(pScroll);
    return smoothstep(0.60, 0.67, q);
  }

  function getCanvasOpacity(pScroll) {
    const q = remapTimeline(pScroll);
    return 1 - smoothstep(0.985, 1.0, q);
  }

  function update(pScroll, velocity = 0, dt = 0.016, pointer = { x: 0, y: 0 }) {
    if (!ready || !renderer || contextLost || disposed) return;
    const p = remapTimeline(pScroll);
    lastQ = p;
    if (targetsDirty && p > 0.45) {
      refreshTargets();
    }
    cameraEntry = Math.min(
      smoothstep(CAM.approach[0], CAM.approach[1], p),
      smoothstep(CAM.walls[0], CAM.walls[1], p),
      smoothstep(CAM.inTunnel[0], CAM.inTunnel[1], p)
    );
    cameraInside = cameraEntry >= 1;
    beatState = {
      q: Number(p.toFixed(4)),
      fase: p <= 0 ? 'reposo' : p < BEATS.absorb[1] ? 'absorcion' : !cameraInside ? 'entrando' : p < 0.60 ? 'corredor' : p < 0.80 ? 'convergencia' : 'solidificacion',
    };
    time += Math.min(Math.max(dt, 0), 0.05);

    const layerOpacity = 1 - smoothstep(0.985, 1.0, p);
    if (layerOpacity <= 0.002) {
      setIdle();
      return;
    }

    shared.uProgress.value = p;
    shared.uTime.value = time;

    if (portrait) {
      const rotKeep = 1 - smoothstep(0.0, 0.055, p);
      portrait.material.uniforms.uGroupRot.value.set(entryRot[0] * rotKeep, entryRot[1] * rotKeep);
    }

    const aspect = w / Math.max(1, h);
    shared.uAspect.value = aspect;
    const approach = smoothstep(CAM.approach[0], CAM.approach[1], p);
    const diveT = smoothstep(CAM.approach[0], 0.90, p) * DIVE_MAX;
    const inTunnel = smoothstep(CAM.inTunnel[0], CAM.inTunnel[1], p) * (1 - smoothstep(0.72, 0.94, p));
    const walls = smoothstep(CAM.walls[0], CAM.walls[1], p);
    const tunnelFov = clamp((2 * Math.atan(Math.tan((31 * Math.PI) / 180) / Math.min(1, aspect)) * 180) / Math.PI, 72, 98);
    camera.fov = CAM_REST_FOV + (tunnelFov - CAM_REST_FOV) * smoothstep(CAM.fov[0], CAM.fov[1], p) * (1 - smoothstep(0.68, 0.94, p))
      + clamp(velocity * 14, 0, 7) * inTunnel;
    if (diveT <= 0.0001) {
      camera.position.set(pointer.x * 0.2 * approach, -pointer.y * 0.15 * approach, CAM_REST_Z * (1 - approach));
      camera.up.set(0, 1, 0);
      camera.lookAt(camera.position.x * 0.5, camera.position.y * 0.5, -24);
    } else {
      curvePointJS(diveT, camPos);
      curvePointJS(diveT + 0.055, lookPos);
      const settle = 1 - smoothstep(CAM.approach[0], CAM.approach[1], p);
      camera.position.set(camPos.x + pointer.x * 0.45, camPos.y - pointer.y * 0.34, camPos.z + CAM_REST_Z * (1 - approach) * settle);
      camera.up.set(0, 1, 0);
      camera.lookAt(lookPos);
      const rollIn = smoothstep(Q_INSIDE, Q_INSIDE + 0.10, p) * (1 - smoothstep(0.72, 0.94, p));
      camera.rotateZ((Math.sin(p * Math.PI * 2.2) * 0.14 + pointer.x * 0.05) * rollIn);
    }
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();

    const restVisible = p < 0.39;
    if (dust) {
      dust.points.visible = restVisible;
      dust.material.uniforms.uParallax.value.set(pointer.x * 0.6 * (1 - approach), -pointer.y * 0.6 * (1 - approach));
    }
    if (portrait) portrait.points.visible = restVisible;
    if (logos) logos.points.visible = restVisible;

    const absorbed = frontAt(p);
    const rawBirthAlpha = smoothstep(BIRTH.alpha[0], BIRTH.alpha[1], absorbed);
    const tunnelConv = smoothstep(0.545, 0.89, p);
    lastTunnelConv = tunnelConv;
    // Cada grano del túnel converge al llegar la ola a su zona y cede bajo el mosaico ya formado;
    // el envolvente global solo cierra el resto final cuando las esquinas completan la solidificación (0.92 -> 0.975).
    const tunnelAlpha = Math.pow(rawBirthAlpha, 1.25) * (1 - smoothstep(0.92, 0.975, p));
    const tunnelGrow = smoothstep(BIRTH.size[0], BIRTH.size[1], absorbed);
    const flowU = p <= 0.58 ? 0 : clamp((p - 0.58) / 0.32, 0, 1);
    const flowP = p <= 0.58 ? p : 0.58 + 0.32 * (flowU - 0.5 * flowU * flowU);
    const flowVal = flowP * 3.0 + time * 0.05 * (1 - smoothstep(0.58, 0.90, p));

    tunnel.points.visible = tunnelAlpha > 0.002;
    wormholeState = {
      visible: tunnel.points.visible,
      alpha: Number(tunnelAlpha.toFixed(3)),
      tamano: Number(tunnelGrow.toFixed(3)),
      absorbido: Number(absorbed.toFixed(3)),
      conv: Number(tunnelConv.toFixed(3)),
    };
    if (tunnel.points.visible) {
      const u = tunnel.material.uniforms;
      u.uCamT.value = diveT;
      u.uFlow.value = flowVal;
      u.uAlpha.value = tunnelAlpha;
      u.uBirth.value = smoothstep(BIRTH.alpha[0], BIRTH.alpha[0] + 0.32, absorbed) * (1 - smoothstep(0.18, 0.285, p));
      u.uGrow.value = tunnelGrow;
      u.uVel.value = clamp(velocity, 0, 1);
      u.uOpen.value = 0;
      u.uConv.value = tunnelConv;
      u.uEntryT.value = 0.13 * (1 - smoothstep(0.08, 0.285, p)) - 0.08 * walls;
      u.uInside.value = cameraInside ? smoothstep(LINES_Q.in[0], LINES_Q.in[1], p) : 0;
      u.uFocalPx.value = camera.projectionMatrix.elements[5] * h * 0.5;
    }

    const velN = smoothstep(0.03, 0.40, velocity);
    const lineGate = smoothstep(0.02, 0.14, velocity);
    const lineEnvelope = cameraInside
      ? smoothstep(LINES_Q.in[0], LINES_Q.in[1], p) * (1 - smoothstep(LINES_Q.out[0], LINES_Q.out[1], p)) * lineGate
      : 0;
    lineAlpha = lineEnvelope;
    lines.points.visible = lineEnvelope > 0.002;
    if (lines.points.visible) {
      const u = lines.material.uniforms;
      const t = tunnel.material.uniforms;
      u.uCamT.value = diveT;
      u.uFlow.value = flowVal;
      u.uAlpha.value = lineEnvelope;
      u.uOpen.value = 0;
      u.uEntryT.value = t.uEntryT.value;
      u.uVelN.value = velN;
      u.uViewportPx.value.set(w * dpr(), h * dpr());
    }

    const revealVisible = Boolean(reveal && p > 0.48 && p < 0.992);
    if (reveal) {
      reveal.points.visible = revealVisible;
      if (revealVisible) {
        tunnelProjView.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
        const ru = reveal.material.uniforms;
        ru.uCamT.value = diveT;
        ru.uTunnelProjView.value.copy(tunnelProjView);
      }
    }

    postMat.uniforms.uSolidifyOn.value = p >= 0.67 ? 1.0 : 0.0;

    renderer.setRenderTarget(sceneRT);
    renderer.setClearColor(0x000000, 0);
    renderer.clear();
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);
    renderer.setClearColor(0x000000, 0);
    renderer.clear();
    renderer.render(postScene, postCamera);
    if (revealVisible) {
      renderer.autoClear = false;
      renderer.render(revealScene, postCamera);
      renderer.autoClear = true;
    }
    wasDrawn = true;
    drawCount++;
  }

  // Startup: wait for the SETUP images, then build the mosaic targets once.
  async function prepareTargets() {
    if (!destContainer || disposed) return false;
    const imgs = [...destContainer.querySelectorAll('.setup-hero__amy-img, .setup-stage__img--default, .hw-card__img')];
    await Promise.allSettled(imgs.map(img => (img.decode ? img.decode() : Promise.resolve())));
    if (disposed || contextLost) return false;
    refreshTargets();
    return !targetsDirty;
  }

  function dispose() {
    disposed = true;
    ready = false;
    cancelPendingRefreshes();
    disposeImageWatcher?.();
    disposeImageWatcher = null;
    canvas?.removeEventListener('webglcontextlost', handleContextLost, false);
    canvas?.removeEventListener('webglcontextrestored', handleContextRestored, false);
    for (const layer of [dust, portrait, logos, tunnel, lines, reveal]) {
      if (!layer) continue;
      layer.geometry.dispose();
      layer.material.dispose();
    }
    dust = portrait = logos = tunnel = lines = reveal = null;
    d2bTex?.dispose();
    d2bTex = null;
    sceneRT?.dispose();
    postGeo?.dispose();
    postMat?.dispose();
    renderer?.dispose();
    sceneRT = postGeo = postMat = postScene = postCamera = revealScene = null;
    renderer = scene = camera = null;
    logoRaw = glyphsMeta = livePose = mosaicStats = null;
  }

  function isReady() {
    return ready && !contextLost && !disposed;
  }

  function getStats() {
    const settled = computeSettledMetrics(lastQ);
    return {
      mode: 'wormhole',
      ready: isReady(),
      prepared: isReady() && !targetsDirty,
      progress: Number(lastQ.toFixed(4)),
      visible: wasDrawn,
      render: { calls: drawCount },
      contextLost,
      qualityScale,
      tiempo: beatState,
      camara: { entrada: Number(cameraEntry.toFixed(3)), dentro: cameraInside, qDentro: Q_INSIDE },
      wormhole: wormholeState,
      tunnel: tunnelStats,
      tunnelConv: Number(lastTunnelConv.toFixed(3)),
      hasVertexTexture,
      lineas: lineCount,
      lineasAlpha: Number(lineAlpha.toFixed(3)),
      portrait: portraitCount,
      logos: logoCount,
      reveal: {
        count: revealCount,
        visible: Boolean(reveal?.points.visible),
        targetsReady: !targetsDirty,
        ...settled,
        mosaic: mosaicStats,
      },
      reform: revealCount,
      mobile: isMobile(),
      q: Number(lastQ.toFixed(4)),
    };
  }

  return {
    initFromGrains,
    syncPose,
    update,
    resize,
    refreshTargets,
    prepareTargets,
    onReverseStart,
    setIdle,
    getDestOpacity,
    getCanvasOpacity,
    isReady,
    getStats,
    dispose,
  };
}
