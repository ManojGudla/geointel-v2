import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  FloatType,
  Mesh,
  MeshStandardMaterial,
  OrthographicCamera,
  PlaneGeometry,
  Points,
  PointsMaterial,
  Scene,
  Vector3,
  WebGLRenderTarget,
  type Texture,
  type WebGLRenderer,
  PMREMGenerator,
} from "three";
import { Sky } from "three/examples/jsm/objects/Sky.js";
import { seeded } from "./textures";

/**
 * The sky: three.js's physically based sky (the Preetham model of how
 * sunlight scatters in the air, with its drifting clouds), set for the
 * real sun over the place at the time shown, with stars after dark.
 *
 * It is drawn in high dynamic range: the sun's disc is thousands of times
 * brighter than the shade, as it is. From the same sky (without the sun's
 * disc, which the sunlight already is) an environment map is made, the
 * HDRI that lights everything and that glass and water reflect: so the
 * reflections in the towers are this sky, and at sunset the city is lit
 * orange by it.
 *
 * The clouds follow the weather reported at the place now (the same
 * service as the weather panel), where there is a report: a clear day has
 * a few, an overcast one is grey.
 */

export interface SkyLook {
  /** Direction towards the sun (local frame, y up). */
  sun: Vector3;
  /** 0 to 1. */
  cloudCover: number;
  /** More is hazier: 2 is a clear day, 10 a smoggy one. */
  turbidity: number;
}

/** Clouds and haze for a WMO weather code (Open-Meteo's), or a fair day when there is no report. */
export function lookForWeather(code: number | undefined): { cloudCover: number; turbidity: number; rayleigh: number } {
  if (code === undefined) return { cloudCover: 0.32, turbidity: 3.2, rayleigh: 1.2 };
  if (code === 0) return { cloudCover: 0.08, turbidity: 2.4, rayleigh: 1.1 };
  if (code === 1) return { cloudCover: 0.28, turbidity: 3, rayleigh: 1.2 };
  if (code === 2) return { cloudCover: 0.52, turbidity: 4, rayleigh: 1.4 };
  if (code === 3) return { cloudCover: 0.86, turbidity: 6, rayleigh: 1.9 };
  if (code === 45 || code === 48) return { cloudCover: 0.7, turbidity: 12, rayleigh: 3 };
  // Rain, snow, storms: low, thick cloud.
  return { cloudCover: 0.95, turbidity: 9, rayleigh: 2.6 };
}

type SkyUniforms = Record<
  "turbidity" | "rayleigh" | "mieCoefficient" | "mieDirectionalG" | "sunPosition" | "cloudScale" | "cloudSpeed" | "cloudCoverage" | "cloudDensity" | "cloudElevation" | "showSunDisc" | "time",
  { value: number | Vector3 }
>;

function setSky(sky: Sky, look: SkyLook, weather: ReturnType<typeof lookForWeather>, time: number, showSun: boolean) {
  const u = sky.material.uniforms as unknown as SkyUniforms;
  (u.sunPosition.value as Vector3).copy(look.sun);
  u.turbidity.value = weather.turbidity;
  u.rayleigh.value = weather.rayleigh;
  u.mieCoefficient.value = 0.005;
  u.mieDirectionalG.value = 0.8;
  u.cloudCoverage.value = weather.cloudCover;
  u.cloudDensity.value = 0.35 + weather.cloudCover * 0.45;
  u.cloudElevation.value = 0.55;
  u.cloudScale.value = 0.00022;
  u.cloudSpeed.value = 0.00003;
  u.showSunDisc.value = showSun ? 1 : 0;
  u.time.value = time;
}

/** Stars on a dome, drawn only after dusk and only above the horizon. */
function makeStars(): Points {
  const rnd = seeded(71);
  const count = 1400;
  const positions = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const y = 0.02 + rnd() * 0.98;
    const r = Math.sqrt(1 - y * y);
    const a = rnd() * Math.PI * 2;
    positions.set([Math.cos(a) * r, y, Math.sin(a) * r], i * 3);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(positions, 3));
  const material = new PointsMaterial({ color: 0xffffff, size: 1.6, sizeAttenuation: false, transparent: true, opacity: 0, depthWrite: false, blending: AdditiveBlending });
  const stars = new Points(geometry, material);
  stars.frustumCulled = false;
  stars.renderOrder = -9;
  stars.name = "stars";
  return stars;
}

/**
 * The sky model's brightness against the sun's. Sky.js is drawn for its own
 * examples, where the sky is a backdrop; here the sun (about pi, the units
 * three.js lights use) lights the map, and a clear sky gives a fifth to a
 * quarter of a sunlit white wall's brightness, as it does outdoors. So the
 * sky is scaled down, everywhere it is drawn: seen, reflected, and as the
 * light it gives.
 */
export const SKY_SCALE = 0.12;

/** Sky.js's sun strength for a sun elevation (its sunIntensity), as a share of the strength at 50 degrees. */
export function skyStrength(elevationDeg: number): number {
  const zenith = Math.PI / 2 - (elevationDeg * Math.PI) / 180;
  const at = (z: number) => 1000 * Math.max(0, 1 - Math.exp(-(1.6110731556870734 - z) / 1.5));
  return at(zenith) / at(Math.PI / 2 - (50 * Math.PI) / 180);
}

/** Sky.js's material with its output scaled by SKY_SCALE. */
export function scaledSky(): Sky {
  const sky = new Sky();
  sky.material.uniforms.skyScale = { value: SKY_SCALE };
  sky.material.fragmentShader = sky.material.fragmentShader
    .replace("uniform float time;", "uniform float time;\nuniform float skyScale;")
    .replace("gl_FragColor = vec4( texColor, 1.0 );", "gl_FragColor = vec4( texColor * skyScale, 1.0 );");
  return sky;
}

export class SkyDome {
  /** The sky drawn around the camera, behind everything. */
  readonly sky = scaledSky();
  readonly stars = makeStars();
  /** The sky for the environment map, without the sun's disc. */
  private readonly envSky = scaledSky();
  private readonly envScene = new Scene();
  private pmrem: PMREMGenerator | null = null;
  private envTarget: WebGLRenderTarget | null = null;
  private lastEnvSun = new Vector3(0, -2, 0);
  private lastEnvCover = -1;
  private lastEnvAt = -Infinity;
  private weather = lookForWeather(undefined);
  /** A white, flat, rough patch lit by the environment alone: how much light the sky gives (see probe). */
  private readonly probeScene = new Scene();
  private readonly probeCamera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
  private probeTarget: WebGLRenderTarget | null = null;
  /** The sky's light on a white horizontal surface now, as the renderer really lights it (and its colour). */
  skyLight = 0.2;
  readonly skyLightColor = new Vector3(0.2, 0.2, 0.2);
  /** The same for the reference sky (sun 55 degrees up, a fair day), measured once. */
  referenceSkyLight: Vector3 | null = null;

  constructor() {
    const patch = new Mesh(new PlaneGeometry(2, 2), new MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0 }));
    patch.rotation.x = -Math.PI / 2;
    this.probeScene.add(patch);
    this.probeCamera.position.set(0, 5, 0);
    this.probeCamera.up.set(0, 0, -1);
    this.probeCamera.lookAt(0, 0, 0);
    this.sky.renderOrder = -10;
    this.sky.frustumCulled = false;
    this.sky.name = "sky";
    this.envSky.scale.setScalar(1000);
    this.envScene.add(this.envSky);
  }

  setWeather(code: number | undefined): void {
    this.weather = lookForWeather(code);
  }

  get cloudCover(): number {
    return this.weather.cloudCover;
  }

  /** Each frame: around the camera, for the sun, with the clouds drifting. */
  update(look: SkyLook, cameraPosition: Vector3, size: number, timeSeconds: number, night: number, exposure = 1): void {
    this.sky.position.copy(cameraPosition);
    this.sky.scale.setScalar(size);
    this.stars.position.copy(cameraPosition);
    this.stars.scale.setScalar(size * 0.45);
    // As bright on screen whatever the exposure the night needs.
    (this.stars.material as PointsMaterial).opacity = Math.min(1, (night * (1 - this.weather.cloudCover * 0.85) * 0.85) / exposure);
    this.stars.visible = night > 0.02;
    setSky(this.sky, look, this.weather, timeSeconds, true);
  }

  /**
   * The light an environment gives a white, flat, rough surface, read back
   * from the GPU (one pixel, once each time the environment is remade):
   * the exposure and the map's brightness follow what the renderer really
   * does, not an estimate of it.
   */
  private probe(renderer: WebGLRenderer, env: Texture): Vector3 {
    this.probeTarget ??= new WebGLRenderTarget(1, 1, { type: FloatType });
    this.probeScene.environment = env;
    const previous = renderer.getRenderTarget();
    renderer.setRenderTarget(this.probeTarget);
    renderer.setClearColor(0x000000, 1);
    renderer.clear(true, true, false);
    renderer.render(this.probeScene, this.probeCamera);
    const px = new Float32Array(4);
    renderer.readRenderTargetPixels(this.probeTarget, 0, 0, 1, 1, px);
    renderer.setRenderTarget(previous);
    const ok = [px[0]!, px[1]!, px[2]!].every((v) => Number.isFinite(v) && v >= 0);
    return ok ? new Vector3(px[0]!, px[1]!, px[2]!) : new Vector3(0.2, 0.2, 0.2);
  }

  /** Measures the reference sky once (sun 55 degrees up, a fair day). */
  calibrate(renderer: WebGLRenderer): Vector3 {
    if (this.referenceSkyLight !== null) return this.referenceSkyLight;
    this.pmrem ??= new PMREMGenerator(renderer);
    const el = (55 * Math.PI) / 180;
    setSky(this.envSky, { sun: new Vector3(0, Math.sin(el), Math.cos(el)), cloudCover: 0.3, turbidity: 3 }, lookForWeather(1), 0, false);
    const target = this.pmrem.fromScene(this.envScene, 0, 0.1, 5000);
    this.referenceSkyLight = this.probe(renderer, target.texture);
    target.dispose();
    // The next environment() call must remake the real one.
    this.lastEnvSun.set(0, -2, 0);
    return this.referenceSkyLight;
  }

  /**
   * The environment map (re)made when the sun has moved a little or the
   * clouds changed: a few milliseconds, so not every frame.
   */
  environment(renderer: WebGLRenderer, look: SkyLook, now: number): Texture | null {
    const moved = this.lastEnvSun.angleTo(look.sun) > 0.004;
    const cloudy = Math.abs(this.lastEnvCover - this.weather.cloudCover) > 0.01;
    // `now` is in seconds: at most every second and a half.
    if (this.envTarget && !((moved || cloudy) && now - this.lastEnvAt > 1.5)) return this.envTarget.texture;
    this.pmrem ??= new PMREMGenerator(renderer);
    setSky(this.envSky, look, this.weather, 0, false);
    const next = this.pmrem.fromScene(this.envScene, 0, 0.1, 5000);
    this.envTarget?.dispose();
    this.envTarget = next;
    this.skyLightColor.copy(this.probe(renderer, next.texture));
    const c = this.skyLightColor;
    this.skyLight = 0.2126 * c.x + 0.7152 * c.y + 0.0722 * c.z;
    this.lastEnvSun.copy(look.sun);
    this.lastEnvCover = this.weather.cloudCover;
    this.lastEnvAt = now;
    return next.texture;
  }

  /** The environment map's top level, for the haze of distance in the final picture. */
  get environmentTexture(): Texture | null {
    return this.envTarget?.texture ?? null;
  }

  dispose(): void {
    this.sky.geometry.dispose();
    this.sky.material.dispose();
    this.envSky.geometry.dispose();
    this.envSky.material.dispose();
    this.stars.geometry.dispose();
    (this.stars.material as PointsMaterial).dispose();
    this.envTarget?.dispose();
    this.pmrem?.dispose();
    this.probeTarget?.dispose();
  }
}
