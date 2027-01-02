import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  NormalBlending,
  Points,
  ShaderMaterial,
  type Texture,
} from "three";

/**
 * Particles: spray off a fast boat's bow, the contrails behind a plane's
 * engines, and the navigation lights of ships and planes at night. A fixed
 * pool (the quality level says how big), updated on the main thread and
 * drawn in one call per kind; when the pool is full the oldest is reused.
 *
 * Lit particles (spray, contrails) take the scene's light, so they are
 * white at noon, pink at sunset and grey at night; glowing ones (lights)
 * are brighter than white, so the bloom gives them a halo.
 */

export interface ParticleSpawn {
  x: number;
  y: number;
  z: number;
  vx?: number;
  vy?: number;
  vz?: number;
  /** Size in metres at birth and at death. */
  size0: number;
  size1: number;
  /** Seconds. */
  life: number;
  alpha: number;
  color?: Color;
  gravity?: number;
  drag?: number;
}

const VERT = /* glsl */ `
attribute float aSize;
attribute float aAlpha;
attribute vec3 aColor;
uniform float uScale;
uniform float uMinPx;
varying float vAlpha;
varying vec3 vColor;
void main() {
  vec4 mv = modelViewMatrix * vec4( position, 1.0 );
  gl_Position = projectionMatrix * mv;
  gl_PointSize = clamp( aSize * uScale / max( -mv.z, 0.001 ), uMinPx, 256.0 );
  vAlpha = aAlpha;
  vColor = aColor;
}`;

const FRAG = /* glsl */ `
uniform sampler2D uTex;
uniform vec3 uLight;
varying float vAlpha;
varying vec3 vColor;
void main() {
  float a = texture( uTex, gl_PointCoord ).a * vAlpha;
  if ( a < 0.003 ) discard;
  gl_FragColor = vec4( vColor * uLight * a, a );
}`;

export class Particles {
  readonly points: Points;
  private readonly max: number;
  private readonly pos: Float32Array;
  private readonly vel: Float32Array;
  private readonly size: Float32Array;
  private readonly alpha: Float32Array;
  private readonly color: Float32Array;
  private readonly born: Float32Array;
  private readonly life: Float32Array;
  private readonly size0: Float32Array;
  private readonly size1: Float32Array;
  private readonly alpha0: Float32Array;
  private readonly gravity: Float32Array;
  private readonly drag: Float32Array;
  private next = 0;
  private time = 0;
  private readonly material: ShaderMaterial;
  /** How many of the pool may be alive (the quality level's share). */
  limit: number;

  constructor(max: number, texture: Texture, glowing = false) {
    this.max = max;
    this.limit = max;
    this.pos = new Float32Array(max * 3);
    this.vel = new Float32Array(max * 3);
    this.size = new Float32Array(max);
    this.alpha = new Float32Array(max);
    this.color = new Float32Array(max * 3).fill(1);
    this.born = new Float32Array(max).fill(-1e9);
    this.life = new Float32Array(max).fill(1);
    this.size0 = new Float32Array(max);
    this.size1 = new Float32Array(max);
    this.alpha0 = new Float32Array(max);
    this.gravity = new Float32Array(max);
    this.drag = new Float32Array(max);
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new BufferAttribute(this.pos, 3));
    geometry.setAttribute("aSize", new BufferAttribute(this.size, 1));
    geometry.setAttribute("aAlpha", new BufferAttribute(this.alpha, 1));
    geometry.setAttribute("aColor", new BufferAttribute(this.color, 3));
    this.material = new ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: { uTex: { value: texture }, uLight: { value: new Color(1, 1, 1) }, uScale: { value: 800 }, uMinPx: { value: glowing ? 2.5 : 0.5 } },
      transparent: true,
      depthWrite: false,
      // Premultiplied: the colour is already multiplied by the alpha in the shader.
      blending: glowing ? AdditiveBlending : NormalBlending,
      premultipliedAlpha: true,
    });
    this.points = new Points(geometry, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = glowing ? 30 : 20;
  }

  spawn(s: ParticleSpawn): void {
    if (this.limit <= 0) return;
    const i = this.next;
    this.next = (this.next + 1) % Math.min(this.max, this.limit);
    this.pos.set([s.x, s.y, s.z], i * 3);
    this.vel.set([s.vx ?? 0, s.vy ?? 0, s.vz ?? 0], i * 3);
    this.born[i] = this.time;
    this.life[i] = s.life;
    this.size0[i] = s.size0;
    this.size1[i] = s.size1;
    this.alpha0[i] = s.alpha;
    this.gravity[i] = s.gravity ?? 0;
    this.drag[i] = s.drag ?? 0;
    const c = s.color;
    this.color.set(c ? [c.r, c.g, c.b] : [1, 1, 1], i * 3);
  }

  /** Moves and ages everything by dt seconds. */
  update(dt: number): void {
    this.time += dt;
    for (let i = 0; i < this.max; i++) {
      const age = (this.time - this.born[i]!) / this.life[i]!;
      if (age >= 1 || age < 0) {
        this.alpha[i] = 0;
        this.size[i] = 0;
        continue;
      }
      const k = Math.max(0, 1 - this.drag[i]! * dt);
      this.vel[i * 3] = this.vel[i * 3]! * k;
      this.vel[i * 3 + 1] = (this.vel[i * 3 + 1]! - this.gravity[i]! * dt) * k;
      this.vel[i * 3 + 2] = this.vel[i * 3 + 2]! * k;
      this.pos[i * 3] = this.pos[i * 3]! + this.vel[i * 3]! * dt;
      this.pos[i * 3 + 1] = this.pos[i * 3 + 1]! + this.vel[i * 3 + 1]! * dt;
      this.pos[i * 3 + 2] = this.pos[i * 3 + 2]! + this.vel[i * 3 + 2]! * dt;
      this.size[i] = this.size0[i]! + (this.size1[i]! - this.size0[i]!) * Math.sqrt(age);
      // In quickly, out slowly.
      this.alpha[i] = this.alpha0[i]! * Math.min(1, age * 8) * (1 - age) ** 1.4;
    }
    const g = this.points.geometry;
    g.getAttribute("position").needsUpdate = true;
    g.getAttribute("aSize").needsUpdate = true;
    g.getAttribute("aAlpha").needsUpdate = true;
    g.getAttribute("aColor").needsUpdate = true;
  }

  /** Lights one frame's glowing points at fixed positions (the pool is refilled each frame). */
  setStatic(points: ReadonlyArray<{ x: number; y: number; z: number; size: number; alpha: number; color: Color }>): void {
    const n = Math.min(points.length, this.max);
    for (let i = 0; i < this.max; i++) {
      if (i < n) {
        const p = points[i]!;
        this.pos.set([p.x, p.y, p.z], i * 3);
        this.size[i] = p.size;
        this.alpha[i] = p.alpha;
        this.color.set([p.color.r, p.color.g, p.color.b], i * 3);
      } else {
        this.alpha[i] = 0;
        this.size[i] = 0;
      }
    }
    const g = this.points.geometry;
    g.getAttribute("position").needsUpdate = true;
    g.getAttribute("aSize").needsUpdate = true;
    g.getAttribute("aAlpha").needsUpdate = true;
    g.getAttribute("aColor").needsUpdate = true;
  }

  /** The scene's light (lit particles) and the pixels a metre covers a metre away (the projection's scale). */
  setView(light: Color, pixelScale: number): void {
    (this.material.uniforms.uLight!.value as Color).copy(light);
    this.material.uniforms.uScale!.value = pixelScale;
  }

  /** For tests: how many are alive. */
  alive(): number {
    let n = 0;
    for (let i = 0; i < this.max; i++) if (this.alpha[i]! > 0) n++;
    return n;
  }

  dispose(): void {
    this.points.geometry.dispose();
    this.material.dispose();
  }
}
