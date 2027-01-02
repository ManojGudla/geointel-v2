import {
  AddEquation,
  CustomBlending,
  DepthTexture,
  HalfFloatType,
  LinearFilter,
  Matrix3,
  Matrix4,
  NearestFilter,
  NoBlending,
  OneFactor,
  PerspectiveCamera,
  ShaderMaterial,
  UnsignedByteType,
  UnsignedIntType,
  Vector2,
  Vector3,
  WebGLRenderTarget,
  type Texture,
  type WebGLRenderer,
} from "three";
import { FullScreenQuad } from "three/examples/jsm/postprocessing/Pass.js";
import type { TierSettings } from "./quality";

/**
 * The passes after the scene is drawn, and the colour grade.
 *
 *  - Ambient occlusion: from the depth of every pixel, how much of the sky
 *    a point can see; corners, alleys and the foot of a wall see less and
 *    are darker (a screen-space estimate, the way games do it: 12 samples a
 *    pixel at half size, blurred without crossing edges).
 *  - Volumetric light: shafts of sunlight between the buildings when the
 *    sun is low and in view (light from the bright sky smeared towards the
 *    sun, GPU Gems 3's method), and the haze of distance, coloured by the
 *    sky in that direction, brighter towards the sun.
 *  - Bloom: the glare round the sun, its glitter on water and lit windows.
 *  - The grade: exposure, a tone curve that keeps the map's colours (the
 *    Khronos PBR Neutral curve) or a filmic one, then saturation, contrast,
 *    warmth, split toning, a vignette and fine grain.
 */

import type { GradePreset } from "./looks";
export { GRADE_PRESETS, type GradePreset } from "./looks";

export interface Grade {
  /** 0: the neutral curve (keeps colours), 1: filmic (ACES). */
  curve: 0 | 1;
  exposure: number;
  saturation: number;
  contrast: number;
  /** White balance multipliers. */
  balance: [number, number, number];
  lift: [number, number, number];
  gain: [number, number, number];
  shadowsTint: [number, number, number];
  highlightsTint: [number, number, number];
  vignette: number;
  grain: number;
  mono: boolean;
}

export const GRADES: Record<GradePreset, Grade> = {
  natural: { curve: 0, exposure: 1, saturation: 1.04, contrast: 1.02, balance: [1, 1, 1], lift: [0, 0, 0], gain: [1, 1, 1], shadowsTint: [0, 0, 0], highlightsTint: [0, 0, 0], vignette: 0.12, grain: 0, mono: false },
  cinematic: { curve: 1, exposure: 1.05, saturation: 0.94, contrast: 1.08, balance: [1.02, 1, 0.98], lift: [0.0, 0.01, 0.02], gain: [1.02, 1, 0.97], shadowsTint: [-0.02, 0.01, 0.035], highlightsTint: [0.035, 0.012, -0.03], vignette: 0.32, grain: 0.018, mono: false },
  golden: { curve: 1, exposure: 1.08, saturation: 1.1, contrast: 1.04, balance: [1.1, 1.0, 0.84], lift: [0.015, 0.008, 0], gain: [1.04, 1, 0.92], shadowsTint: [0.01, 0, -0.015], highlightsTint: [0.04, 0.02, -0.03], vignette: 0.24, grain: 0.01, mono: false },
  vivid: { curve: 0, exposure: 1.02, saturation: 1.3, contrast: 1.1, balance: [1, 1, 1.02], lift: [0, 0, 0], gain: [1.02, 1.02, 1.02], shadowsTint: [0, 0, 0.01], highlightsTint: [0.01, 0.005, 0], vignette: 0.16, grain: 0, mono: false },
  mono: { curve: 1, exposure: 1.06, saturation: 0, contrast: 1.18, balance: [1, 1, 1], lift: [0.01, 0.01, 0.01], gain: [1, 1, 1], shadowsTint: [0, 0, 0], highlightsTint: [0, 0, 0], vignette: 0.36, grain: 0.035, mono: true },
};

const VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4( position.xy, 0.0, 1.0 );
}`;

const VIEW_POS = /* glsl */ `
uniform sampler2D tDepth;
uniform mat4 projInv;
vec3 viewPos( vec2 uv ) {
  float d = texture( tDepth, uv ).r;
  vec4 v = projInv * vec4( uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0 );
  return v.xyz / v.w;
}`;

const AO_FRAG = /* glsl */ `
${VIEW_POS}
uniform mat4 proj;
uniform vec2 depthSize;
uniform float radius;
uniform float intensity;
uniform float fadeStart;
uniform float fadeEnd;
varying vec2 vUv;
void main() {
  float d = texture( tDepth, vUv ).r;
  if ( d >= 0.99999 ) { gl_FragColor = vec4( 1.0 ); return; }
  vec3 P = viewPos( vUv );
  vec2 texel = 1.0 / depthSize;
  vec3 pr = viewPos( vUv + vec2( texel.x, 0.0 ) );
  vec3 pl = viewPos( vUv - vec2( texel.x, 0.0 ) );
  vec3 pu = viewPos( vUv + vec2( 0.0, texel.y ) );
  vec3 pd = viewPos( vUv - vec2( 0.0, texel.y ) );
  vec3 dx = abs( pr.z - P.z ) < abs( P.z - pl.z ) ? pr - P : P - pl;
  vec3 dy = abs( pu.z - P.z ) < abs( P.z - pd.z ) ? pu - P : P - pd;
  vec3 N = normalize( cross( dx, dy ) );
  vec3 T = normalize( abs( N.y ) < 0.99 ? cross( N, vec3( 0.0, 1.0, 0.0 ) ) : cross( N, vec3( 1.0, 0.0, 0.0 ) ) );
  vec3 B = cross( N, T );
  float noise = fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) );
  float occlusion = 0.0;
  const int SAMPLES = 12;
  for ( int i = 0; i < SAMPLES; i ++ ) {
    float fi = float( i ) + noise;
    float r = sqrt( fi / float( SAMPLES ) );
    float a = fi * 2.399963;
    float h = sqrt( max( 0.0, 1.0 - r * r ) );
    vec3 dir = T * ( cos( a ) * r ) + B * ( sin( a ) * r ) + N * h;
    float scale = mix( 0.2, 1.0, fi / float( SAMPLES ) );
    vec3 S = P + dir * radius * scale;
    vec4 clip = proj * vec4( S, 1.0 );
    vec2 suv = clip.xy / clip.w * 0.5 + 0.5;
    if ( suv.x < 0.0 || suv.x > 1.0 || suv.y < 0.0 || suv.y > 1.0 ) continue;
    float sceneZ = viewPos( suv ).z;
    float range = smoothstep( 0.0, 1.0, radius / max( abs( P.z - sceneZ ), 1e-3 ) );
    occlusion += ( sceneZ >= S.z + 0.04 * radius ? 1.0 : 0.0 ) * range;
  }
  float ao = 1.0 - intensity * occlusion / float( SAMPLES );
  ao = mix( ao, 1.0, smoothstep( fadeStart, fadeEnd, -P.z ) );
  gl_FragColor = vec4( vec3( clamp( ao, 0.0, 1.0 ) ), 1.0 );
}`;

const BLUR_FRAG = /* glsl */ `
${VIEW_POS}
uniform sampler2D tAo;
uniform vec2 dir;
uniform vec2 size;
varying vec2 vUv;
void main() {
  float z0 = viewPos( vUv ).z;
  float sum = 0.0;
  float weights = 0.0;
  for ( int i = -4; i <= 4; i ++ ) {
    vec2 uv = vUv + dir * float( i ) / size;
    float z = viewPos( uv ).z;
    float w = exp( -float( i * i ) / 8.0 ) * exp( -abs( z - z0 ) * 8.0 / max( abs( z0 ), 1.0 ) );
    sum += texture( tAo, uv ).r * w;
    weights += w;
  }
  gl_FragColor = vec4( vec3( sum / max( weights, 1e-4 ) ), 1.0 );
}`;

const RAYS_MASK_FRAG = /* glsl */ `
uniform sampler2D tColor;
uniform sampler2D tDepth;
uniform vec2 sunUv;
uniform float aspect;
varying vec2 vUv;
void main() {
  float d = texture( tDepth, vUv ).r;
  vec3 c = d >= 0.99999 ? texture( tColor, vUv ).rgb : vec3( 0.0 );
  vec2 off = ( vUv - sunUv ) * vec2( aspect, 1.0 );
  c *= exp( -dot( off, off ) * 5.0 );
  gl_FragColor = vec4( min( c, vec3( 6.0 ) ), 1.0 );
}`;

const RAYS_FRAG = /* glsl */ `
uniform sampler2D tMask;
uniform vec2 sunUv;
uniform float decay;
varying vec2 vUv;
void main() {
  const int SAMPLES = 40;
  vec2 delta = ( vUv - sunUv ) * 0.92 / float( SAMPLES );
  vec2 uv = vUv;
  float illum = 1.0;
  vec3 sum = vec3( 0.0 );
  for ( int i = 0; i < SAMPLES; i ++ ) {
    uv -= delta;
    sum += texture( tMask, uv ).rgb * illum;
    illum *= decay;
  }
  gl_FragColor = vec4( sum / float( SAMPLES ), 1.0 );
}`;

const BRIGHT_FRAG = /* glsl */ `
uniform sampler2D tColor;
uniform float threshold;
varying vec2 vUv;
void main() {
  vec3 c = texture( tColor, vUv ).rgb;
  float l = max( c.r, max( c.g, c.b ) );
  float k = max( 0.0, l - threshold ) / max( l, 1e-4 );
  gl_FragColor = vec4( min( c * k, vec3( 40.0 ) ), 1.0 );
}`;

const DOWN_FRAG = /* glsl */ `
uniform sampler2D tSrc;
uniform vec2 srcSize;
varying vec2 vUv;
void main() {
  vec2 t = 1.0 / srcSize;
  vec3 c = texture( tSrc, vUv + vec2( -t.x, -t.y ) ).rgb + texture( tSrc, vUv + vec2( t.x, -t.y ) ).rgb
    + texture( tSrc, vUv + vec2( -t.x, t.y ) ).rgb + texture( tSrc, vUv + vec2( t.x, t.y ) ).rgb;
  gl_FragColor = vec4( c * 0.25, 1.0 );
}`;

const UP_FRAG = /* glsl */ `
uniform sampler2D tSrc;
uniform vec2 srcSize;
uniform float strength;
varying vec2 vUv;
void main() {
  vec2 t = 1.0 / srcSize;
  vec3 c = texture( tSrc, vUv ).rgb * 4.0
    + ( texture( tSrc, vUv + vec2( t.x, 0.0 ) ).rgb + texture( tSrc, vUv - vec2( t.x, 0.0 ) ).rgb
      + texture( tSrc, vUv + vec2( 0.0, t.y ) ).rgb + texture( tSrc, vUv - vec2( 0.0, t.y ) ).rgb ) * 2.0
    + texture( tSrc, vUv + t ).rgb + texture( tSrc, vUv - t ).rgb
    + texture( tSrc, vUv + vec2( t.x, -t.y ) ).rgb + texture( tSrc, vUv + vec2( -t.x, t.y ) ).rgb;
  gl_FragColor = vec4( c / 16.0 * strength, 1.0 );
}`;

const COMPOSITE_FRAG = /* glsl */ `
${VIEW_POS}
uniform sampler2D tColor;
uniform sampler2D tAo;
uniform sampler2D tRays;
uniform sampler2D tBloom;
uniform samplerCube tEnv;
uniform float envOn;
uniform float envLod;
uniform mat3 viewToWorld;
uniform vec3 sunDir;
uniform vec3 sunColor;
uniform float aoOn;
uniform float raysOn;
uniform float raysStrength;
uniform float bloomOn;
uniform float bloomStrength;
uniform float hazeDensity;
uniform float exposure;
uniform int curve;
uniform float saturation;
uniform float contrast;
uniform vec3 balance;
uniform vec3 lift;
uniform vec3 gain;
uniform vec3 shadowsTint;
uniform vec3 highlightsTint;
uniform float vignette;
uniform float grain;
uniform float mono;
uniform float time;
uniform vec2 outSize;
uniform vec3 cityGlow;
varying vec2 vUv;

vec3 neutralCurve( vec3 color ) {
  const float startCompression = 0.8 - 0.04;
  const float desaturation = 0.15;
  float x = min( color.r, min( color.g, color.b ) );
  float offset = x < 0.08 ? x - 6.25 * x * x : 0.04;
  color -= offset;
  float peak = max( color.r, max( color.g, color.b ) );
  if ( peak < startCompression ) return color;
  const float d = 1.0 - startCompression;
  float newPeak = 1.0 - d * d / ( peak + d - startCompression );
  color *= newPeak / peak;
  float g = 1.0 - 1.0 / ( desaturation * ( peak - newPeak ) + 1.0 );
  return mix( color, vec3( newPeak ), g );
}
vec3 rrtOdt( vec3 v ) {
  vec3 a = v * ( v + 0.0245786 ) - 0.000090537;
  vec3 b = v * ( 0.983729 * v + 0.4329510 ) + 0.238081;
  return a / b;
}
vec3 filmicCurve( vec3 color ) {
  const mat3 inputMat = mat3( vec3( 0.59719, 0.07600, 0.02840 ), vec3( 0.35458, 0.90834, 0.13383 ), vec3( 0.04823, 0.01566, 0.83777 ) );
  const mat3 outputMat = mat3( vec3( 1.60475, -0.10208, -0.00327 ), vec3( -0.53108, 1.10813, -0.07276 ), vec3( -0.07367, -0.00605, 1.07602 ) );
  color = inputMat * ( color / 0.6 );
  color = rrtOdt( color );
  return clamp( outputMat * color, 0.0, 1.0 );
}
vec3 toSrgb( vec3 c ) {
  return mix( c * 12.92, 1.055 * pow( c, vec3( 1.0 / 2.4 ) ) - 0.055, step( 0.0031308, c ) );
}
float hash( vec2 p ) {
  return fract( sin( dot( p, vec2( 12.9898, 78.233 ) ) ) * 43758.5453 );
}
void main() {
  vec4 c4 = texture( tColor, vUv );
  vec3 c = c4.rgb;
  // The ground (the map itself) writes an alpha of 0.5 (ground.ts): it keeps the map's colours,
  // with only its light changed, rather than going through the tone curve.
  float groundness = 1.0 - smoothstep( 0.6, 0.95, c4.a );
  float d = texture( tDepth, vUv ).r;
  vec3 vp = viewPos( vUv );
  vec3 rayWorld = normalize( viewToWorld * normalize( vp ) );
  if ( d < 0.99999 ) {
    float ao = aoOn > 0.5 ? texture( tAo, vUv ).r : 1.0;
    c *= mix( 1.0, ao, 0.9 );
    // The haze of distance: the sky's own colour in that direction, lit towards the sun.
    float dist = length( vp );
    float fog = 1.0 - exp( -dist * hazeDensity );
    vec3 horizon = envOn > 0.5 ? textureLod( tEnv, normalize( vec3( rayWorld.x, max( rayWorld.y, 0.04 ), rayWorld.z ) ), envLod ).rgb : vec3( 0.55, 0.62, 0.7 );
    horizon += sunColor * pow( max( dot( rayWorld, sunDir ), 0.0 ), 8.0 ) * 0.2;
    c = mix( c, horizon, fog );
  } else {
    c += cityGlow * pow( 1.0 - clamp( rayWorld.y, 0.0, 1.0 ), 6.0 );
  }
  if ( raysOn > 0.5 ) c += texture( tRays, vUv ).rgb * raysStrength;
  if ( bloomOn > 0.5 ) c += texture( tBloom, vUv ).rgb * bloomStrength;
  c *= exposure * balance;
  vec3 straight = clamp( c, 0.0, 1.0 );
  c = curve == 1 ? filmicCurve( c ) : clamp( neutralCurve( c ), 0.0, 1.0 );
  c = mix( c, straight, groundness * ( curve == 1 ? 0.6 : 1.0 ) );
  c = max( c * gain + lift * ( 1.0 - c ), 0.0 );
  float l = dot( c, vec3( 0.2126, 0.7152, 0.0722 ) );
  c = mix( vec3( l ), c, saturation );
  c = ( c - 0.5 ) * contrast + 0.5;
  c += shadowsTint * ( 1.0 - l ) + highlightsTint * l;
  if ( mono > 0.5 ) c = vec3( dot( c, vec3( 0.2126, 0.7152, 0.0722 ) ) );
  vec2 q = vUv - 0.5;
  c *= 1.0 - vignette * dot( q, q ) * 2.2;
  vec3 srgb = toSrgb( clamp( c, 0.0, 1.0 ) );
  float n = hash( vUv * outSize + fract( time ) * 91.0 );
  srgb += ( n - 0.5 ) * ( grain + 1.0 / 255.0 );
  gl_FragColor = vec4( clamp( srgb, 0.0, 1.0 ), 1.0 );
}`;

function target(w: number, h: number, half = true, depth = false, samples = 0): WebGLRenderTarget {
  const t = new WebGLRenderTarget(Math.max(1, w), Math.max(1, h), {
    type: half ? HalfFloatType : UnsignedByteType,
    magFilter: LinearFilter,
    minFilter: LinearFilter,
    depthBuffer: depth,
    samples,
  });
  if (depth) {
    const dt = new DepthTexture(Math.max(1, w), Math.max(1, h), UnsignedIntType);
    dt.magFilter = NearestFilter;
    dt.minFilter = NearestFilter;
    t.depthTexture = dt;
  }
  return t;
}

const material = (fragmentShader: string, uniforms: Record<string, { value: unknown }>) =>
  new ShaderMaterial({ vertexShader: VERT, fragmentShader, uniforms, depthTest: false, depthWrite: false, blending: NoBlending });

export interface PostFrame {
  camera: PerspectiveCamera;
  tier: TierSettings;
  grade: Grade;
  sunDir: Vector3;
  sunColor: Vector3;
  env: Texture | null;
  /** 1 by day, less in twilight, 0 at night: how strong the light shafts are. */
  raysStrength: number;
  hazeDensity: number;
  exposure: number;
  time: number;
  /** The drawing buffer's size (the screen). */
  outWidth: number;
  outHeight: number;
  /** Brighter than this (before exposure) glows. */
  bloomThreshold: number;
  /** A city's night sky: the glow of its lights on the haze, strongest at the horizon. */
  cityGlow: Vector3;
}

export class PostChain {
  scene: WebGLRenderTarget;
  private ao: WebGLRenderTarget;
  private aoBlur: WebGLRenderTarget;
  private raysMask: WebGLRenderTarget;
  private rays: WebGLRenderTarget;
  private bright: WebGLRenderTarget;
  private mips: WebGLRenderTarget[] = [];
  private quad = new FullScreenQuad();
  private w = 0;
  private h = 0;
  private samples = -1;
  private readonly m = {
    ao: material(AO_FRAG, { tDepth: { value: null }, projInv: { value: new Matrix4() }, proj: { value: new Matrix4() }, depthSize: { value: new Vector2() }, radius: { value: 4 }, intensity: { value: 1.1 }, fadeStart: { value: 1000 }, fadeEnd: { value: 3000 } }),
    blur: material(BLUR_FRAG, { tDepth: { value: null }, projInv: { value: new Matrix4() }, tAo: { value: null }, dir: { value: new Vector2() }, size: { value: new Vector2() } }),
    raysMask: material(RAYS_MASK_FRAG, { tColor: { value: null }, tDepth: { value: null }, sunUv: { value: new Vector2() }, aspect: { value: 1 } }),
    rays: material(RAYS_FRAG, { tMask: { value: null }, sunUv: { value: new Vector2() }, decay: { value: 0.965 } }),
    bright: material(BRIGHT_FRAG, { tColor: { value: null }, threshold: { value: 1.4 } }),
    down: material(DOWN_FRAG, { tSrc: { value: null }, srcSize: { value: new Vector2() } }),
    up: material(UP_FRAG, { tSrc: { value: null }, srcSize: { value: new Vector2() }, strength: { value: 1 } }),
    composite: material(COMPOSITE_FRAG, {
      tColor: { value: null },
      tDepth: { value: null },
      projInv: { value: new Matrix4() },
      tAo: { value: null },
      tRays: { value: null },
      tBloom: { value: null },
      tEnv: { value: null },
      envOn: { value: 0 },
      envLod: { value: 3 },
      viewToWorld: { value: new Matrix3() },
      sunDir: { value: new Vector3() },
      sunColor: { value: new Vector3() },
      aoOn: { value: 0 },
      raysOn: { value: 0 },
      raysStrength: { value: 0.6 },
      bloomOn: { value: 0 },
      bloomStrength: { value: 0.35 },
      hazeDensity: { value: 0.0001 },
      exposure: { value: 1 },
      curve: { value: 0 },
      saturation: { value: 1 },
      contrast: { value: 1 },
      balance: { value: new Vector3(1, 1, 1) },
      lift: { value: new Vector3() },
      gain: { value: new Vector3(1, 1, 1) },
      shadowsTint: { value: new Vector3() },
      highlightsTint: { value: new Vector3() },
      vignette: { value: 0.1 },
      grain: { value: 0 },
      mono: { value: 0 },
      time: { value: 0 },
      outSize: { value: new Vector2() },
      cityGlow: { value: new Vector3() },
    }),
  };

  constructor() {
    this.scene = target(1, 1, true, true);
    this.ao = target(1, 1, false);
    this.aoBlur = target(1, 1, false);
    this.raysMask = target(1, 1);
    this.rays = target(1, 1);
    this.bright = target(1, 1);
  }

  /** Sizes everything for the scene's size (the screen times the level's render scale). */
  setSize(width: number, height: number, tier: TierSettings): void {
    const w = Math.max(1, Math.round(width));
    const h = Math.max(1, Math.round(height));
    if (w === this.w && h === this.h && tier.msaa === this.samples) return;
    this.w = w;
    this.h = h;
    this.samples = tier.msaa;
    this.scene.dispose();
    this.scene = target(w, h, true, true, tier.msaa);
    const hw = Math.max(1, w >> 1);
    const hh = Math.max(1, h >> 1);
    for (const t of [this.ao, this.aoBlur, this.raysMask, this.rays, this.bright]) t.setSize(hw, hh);
    for (const t of this.mips) t.dispose();
    this.mips = [];
    let mw = hw;
    let mh = hh;
    for (let i = 0; i < 4; i++) {
      mw = Math.max(1, mw >> 1);
      mh = Math.max(1, mh >> 1);
      this.mips.push(target(mw, mh));
    }
  }

  private pass(renderer: WebGLRenderer, m: ShaderMaterial, out: WebGLRenderTarget | null, blend = false) {
    m.blending = blend ? CustomBlending : NoBlending;
    if (blend) {
      m.blendEquation = AddEquation;
      m.blendSrc = OneFactor;
      m.blendDst = OneFactor;
    }
    this.quad.material = m;
    renderer.setRenderTarget(out);
    this.quad.render(renderer);
  }

  /** Runs the passes and draws the graded picture to the screen (the current viewport is reset to it). */
  render(renderer: WebGLRenderer, f: PostFrame): void {
    const { camera, tier, grade } = f;
    const depth = this.scene.depthTexture;
    const projInv = camera.projectionMatrixInverse;
    // Ambient occlusion, at half size, then blurred across and down without crossing edges.
    if (tier.ambientOcclusion) {
      // A few metres: the foot of a wall, a gap between blocks. Wider from higher up, where a pixel is bigger.
      const radius = Math.max(1.5, Math.min(12, camera.position.y * 0.004));
      const u = this.m.ao.uniforms;
      u.tDepth!.value = depth;
      (u.projInv!.value as Matrix4).copy(projInv);
      (u.proj!.value as Matrix4).copy(camera.projectionMatrix);
      (u.depthSize!.value as Vector2).set(this.w, this.h);
      u.radius!.value = radius;
      u.fadeStart!.value = camera.position.y * 3;
      u.fadeEnd!.value = camera.position.y * 8;
      this.pass(renderer, this.m.ao, this.ao);
      const b = this.m.blur.uniforms;
      b.tDepth!.value = depth;
      (b.projInv!.value as Matrix4).copy(projInv);
      (b.size!.value as Vector2).set(this.ao.width, this.ao.height);
      b.tAo!.value = this.ao.texture;
      (b.dir!.value as Vector2).set(1, 0);
      this.pass(renderer, this.m.blur, this.aoBlur);
      b.tAo!.value = this.aoBlur.texture;
      (b.dir!.value as Vector2).set(0, 1);
      this.pass(renderer, this.m.blur, this.ao);
    }
    // Light shafts, only when the sun is in front of the camera.
    const sunWorld = camera.position.clone().addScaledVector(f.sunDir, camera.far * 0.5);
    const clip = sunWorld.clone().applyMatrix4(camera.matrixWorldInverse);
    const behind = clip.z > 0;
    const ndc = sunWorld.clone().project(camera);
    const sunUv = new Vector2(ndc.x * 0.5 + 0.5, ndc.y * 0.5 + 0.5);
    const offScreen = Math.max(0, Math.abs(sunUv.x - 0.5) - 0.5, Math.abs(sunUv.y - 0.5) - 0.5);
    const raysOn = tier.godRays && !behind && f.raysStrength > 0.01 && offScreen < 0.6;
    if (raysOn) {
      const mk = this.m.raysMask.uniforms;
      mk.tColor!.value = this.scene.texture;
      mk.tDepth!.value = depth;
      (mk.sunUv!.value as Vector2).copy(sunUv);
      mk.aspect!.value = this.w / this.h;
      this.pass(renderer, this.m.raysMask, this.raysMask);
      const r = this.m.rays.uniforms;
      r.tMask!.value = this.raysMask.texture;
      (r.sunUv!.value as Vector2).copy(sunUv);
      this.pass(renderer, this.m.rays, this.rays);
    }
    // Bloom: the bright parts, blurred down a chain and added back up it.
    if (tier.bloom) {
      this.m.bright.uniforms.tColor!.value = this.scene.texture;
      this.m.bright.uniforms.threshold!.value = f.bloomThreshold;
      this.pass(renderer, this.m.bright, this.bright);
      let src = this.bright;
      for (const mip of this.mips) {
        this.m.down.uniforms.tSrc!.value = src.texture;
        (this.m.down.uniforms.srcSize!.value as Vector2).set(src.width, src.height);
        this.pass(renderer, this.m.down, mip);
        src = mip;
      }
      for (let i = this.mips.length - 1; i > 0; i--) {
        this.m.up.uniforms.tSrc!.value = this.mips[i]!.texture;
        (this.m.up.uniforms.srcSize!.value as Vector2).set(this.mips[i]!.width, this.mips[i]!.height);
        this.m.up.uniforms.strength!.value = 1;
        this.pass(renderer, this.m.up, this.mips[i - 1]!, true);
      }
      this.m.up.uniforms.tSrc!.value = this.mips[0]!.texture;
      (this.m.up.uniforms.srcSize!.value as Vector2).set(this.mips[0]!.width, this.mips[0]!.height);
      this.m.up.uniforms.strength!.value = 1;
      this.pass(renderer, this.m.up, this.bright, true);
    }
    // The final picture, graded, onto the screen.
    const c = this.m.composite.uniforms;
    c.tColor!.value = this.scene.texture;
    c.tDepth!.value = depth;
    (c.projInv!.value as Matrix4).copy(projInv);
    c.tAo!.value = this.ao.texture;
    c.aoOn!.value = tier.ambientOcclusion ? 1 : 0;
    c.tRays!.value = this.rays.texture;
    c.raysOn!.value = raysOn ? 1 : 0;
    c.raysStrength!.value = 0.9 * f.raysStrength * (1 - Math.min(1, offScreen / 0.6));
    c.tBloom!.value = this.bright.texture;
    c.bloomOn!.value = tier.bloom ? 1 : 0;
    c.tEnv!.value = f.env;
    c.envOn!.value = f.env ? 1 : 0;
    c.envLod!.value = 3.5;
    (c.viewToWorld!.value as Matrix3).setFromMatrix4(camera.matrixWorld);
    (c.sunDir!.value as Vector3).copy(f.sunDir);
    (c.sunColor!.value as Vector3).copy(f.sunColor);
    c.hazeDensity!.value = f.hazeDensity;
    c.exposure!.value = f.exposure * grade.exposure;
    c.curve!.value = grade.curve;
    c.saturation!.value = grade.saturation;
    c.contrast!.value = grade.contrast;
    (c.balance!.value as Vector3).fromArray(grade.balance);
    (c.lift!.value as Vector3).fromArray(grade.lift);
    (c.gain!.value as Vector3).fromArray(grade.gain);
    (c.shadowsTint!.value as Vector3).fromArray(grade.shadowsTint);
    (c.highlightsTint!.value as Vector3).fromArray(grade.highlightsTint);
    c.vignette!.value = grade.vignette;
    c.grain!.value = grade.grain;
    c.mono!.value = grade.mono ? 1 : 0;
    c.time!.value = f.time;
    (c.outSize!.value as Vector2).set(f.outWidth, f.outHeight);
    (c.cityGlow!.value as Vector3).copy(f.cityGlow);
    this.quad.material = this.m.composite;
    renderer.setRenderTarget(null);
    renderer.setViewport(0, 0, f.outWidth, f.outHeight);
    this.quad.render(renderer);
  }

  dispose(): void {
    for (const t of [this.scene, this.ao, this.aoBlur, this.raysMask, this.rays, this.bright, ...this.mips]) t.dispose();
    for (const m of Object.values(this.m)) m.dispose();
    this.quad.dispose();
  }
}
