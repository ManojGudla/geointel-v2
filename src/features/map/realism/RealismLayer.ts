import type { CustomLayerInterface, Map as MapLibreMap } from "maplibre-gl";
import {
  Color,
  DirectionalLight,
  FramebufferTexture,
  Mesh,
  Object3D,
  PCFShadowMap,
  PerspectiveCamera,
  Scene,
  Vector3,
  WebGLRenderer,
  type MeshStandardMaterial,
} from "three";
import { getActiveLife } from "../life/lifeRegistry";
import { buildBuildingGeometry, buildingMaterials, setNightLights, type BuildingSource } from "./buildings";
import { applyLocalCamera, localCamera, makeAnchor, mercatorPerMetre, projectLocal, rayToHeight, readMapCamera, REANCHOR_METRES, toLocal, type Anchor } from "./frame";
import { makeGround, MAP_KEY, NOON_LIGHT } from "./ground";

/** The ground's share of the sky's light (ground.ts's envMapIntensity). */
const GROUND_SKY = 0.75;
import { Life3D } from "./life3d";
import { GRADES, PostChain, type GradePreset } from "./post";
import { autoTier, FrameGovernor, lowerTier, resolveTier, TIERS, type DeviceInfo, type QualitySetting, type Tier } from "./quality";
import type { RealismStatus } from "./realismStore";
import { SkyDome } from "./sky";
import { nightFactor, sunDirection, sunForTime, type TimeOfDay } from "./sun";
import { foamTexture, softDotTexture } from "./textures";
import { makeWaterMaterial, makeWaterMesh, PlanarReflection, WATER_LEVEL } from "./water";
import { WaterMosaic, type TileSource } from "./waterMosaic";

/**
 * The realistic view, drawn inside the map (2 January 2027: "HDRI sky,
 * water shader, planar reflection, texture, soft shadow, ambient occlusion,
 * particles, volumetric light, path tracing and colour grade, and ships and
 * flights more realistic").
 *
 * A MapLibre custom layer: MapLibre draws the map, then hands this layer
 * its drawing context at the buildings' place in the layer order. The layer
 * copies the map drawn so far (that becomes the ground), draws the scene
 * with three.js through a camera that sees exactly what MapLibre's does
 * (frame.ts, checked against MapLibre's own matrices in the tests), runs
 * the passes after it and puts the graded picture back. Everything MapLibre
 * draws after it (the route, markers, the position dot) stays on top and
 * sharp, as before.
 *
 * Only on WebGL 2 (three.js needs it); where the browser gives MapLibre
 * WebGL 1 it says so instead.
 */

export const REALISM_LAYER_ID = "geointel-realism";

export interface RealismInputs {
  buildings: ReadonlyArray<BuildingSource> | null;
  weatherCode: number | undefined;
  quality: QualitySetting;
  grade: GradePreset;
  time: TimeOfDay;
}

export interface RealismDebug {
  frames: number;
  tier: Tier | null;
  buildings: number;
  /** Buildings the map view handed over (before any were left out). */
  buildingsIn: number;
  water: boolean;
  ships: number;
  planes: number;
  /** Worst gap, in pixels, between where this layer and MapLibre put the same ground points. */
  alignmentPx: () => number;
  /** The average colour and alpha (0 to 255) of the map under the scene, as the layer received it. */
  baseAverage: () => Promise<[number, number, number, number]>;
}

declare global {
  interface Window {
    __realismDebug?: RealismDebug;
  }
}

function deviceInfo(gl: WebGL2RenderingContext): DeviceInfo {
  let gpu: string | undefined;
  try {
    const ext = gl.getExtension("WEBGL_debug_renderer_info");
    if (ext) gpu = String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL));
  } catch {
    gpu = undefined;
  }
  const nav = navigator as Navigator & { deviceMemory?: number };
  return {
    coarsePointer: typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches,
    cores: nav.hardwareConcurrency || 4,
    memoryGb: nav.deviceMemory,
    pixelRatio: window.devicePixelRatio || 1,
    width: window.innerWidth,
    height: window.innerHeight,
    gpu,
  };
}

/** Sunlight's colour and strength after the air it came through (Kasten and Young's air mass). */
export function sunlight(elevationDeg: number, turbidity: number, cloudCover: number): { color: Color; intensity: number } {
  if (elevationDeg <= -1.5) return { color: new Color(0, 0, 0), intensity: 0 };
  const el = Math.max(0.2, elevationDeg);
  const airMass = 1 / (Math.sin((el * Math.PI) / 180) + 0.50572 * Math.pow(el + 6.07995, -1.6364));
  const haze = Math.pow(Math.max(1, turbidity) / 3, 0.6);
  const k = [0.045, 0.1, 0.24].map((v) => v * haze);
  const c = k.map((v) => Math.exp(-v * (airMass - 1)));
  const top = Math.max(c[0]!, c[1]!, c[2]!);
  const color = new Color(c[0]! / top, c[1]! / top, c[2]! / top);
  const rise = Math.min(1, Math.max(0, (elevationDeg + 1.5) / 7));
  const intensity = Math.PI * 0.95 * rise * Math.min(1, 0.35 + 0.65 * Math.exp(-0.2 * (airMass - 1))) * (1 - cloudCover * 0.62);
  return { color, intensity };
}

export class RealismEngine implements CustomLayerInterface {
  readonly id = REALISM_LAYER_ID;
  readonly type = "custom" as const;
  readonly renderingMode = "3d" as const;

  private map: MapLibreMap | null = null;
  private renderer: WebGLRenderer | null = null;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera();
  private readonly sky = new SkyDome();
  private readonly ground = makeGround();
  private readonly water = makeWaterMaterial();
  private readonly waterMesh = makeWaterMesh(this.water.material);
  private reflection: PlanarReflection | null = null;
  private readonly sun = new DirectionalLight(0xffffff, 3);
  private readonly sunTarget = new Object3D();
  private buildings: Mesh | null = null;
  private readonly buildingMats: MeshStandardMaterial[] = buildingMaterials();
  private buildingCount = 0;
  private lastBuildings: ReadonlyArray<BuildingSource> | null = null;
  private readonly life = new Life3D(foamTexture(41), softDotTexture(), 1500);
  private readonly post = new PostChain();
  private baseTex: FramebufferTexture | null = null;
  private readonly mosaic: WaterMosaic;
  private anchor: Anchor | null = null;
  private readonly governor = new FrameGovernor();
  private autoTierNow: Tier = "medium";
  private lowered = false;
  private tier: Tier = "medium";
  private device: DeviceInfo | null = null;
  private startedAt = 0;
  private lastAt = 0;
  private lastMosaicAt = -Infinity;
  private lastBuildAt = -Infinity;
  private lastStatusAt = -Infinity;
  private timer: number | null = null;
  private frames = 0;
  private failed = false;
  private shadowSize = 0;
  /** The reference day's light on a white surface, measured on the first frame (see sky.ts, calibrate). */
  private noonLight: number | null = null;
  private exposure = 1;
  private night = 0;
  private readonly noonLightColor = new Vector3(1, 1, 1);
  private readonly captures: Array<(image: { data: Uint8Array; width: number; height: number }) => void> = [];

  constructor(
    private readonly inputs: () => RealismInputs,
    private readonly onStatus: (s: RealismStatus) => void,
    tileSource: TileSource
  ) {
    this.mosaic = new WaterMosaic(tileSource);
    this.scene.add(this.sky.sky, this.sky.stars, this.ground.mesh, this.waterMesh, this.life.group, this.sun, this.sunTarget);
    this.sun.target = this.sunTarget;
    this.sun.castShadow = true;
    this.sun.shadow.bias = -0.0003;
    this.sun.shadow.normalBias = 0.3;
    // The ground and the water are not in their own reflection (camera layer 1 only).
    this.ground.mesh.layers.set(1);
    this.waterMesh.layers.set(1);
    this.camera.layers.enableAll();
  }

  onAdd(map: MapLibreMap, gl: WebGLRenderingContext | WebGL2RenderingContext): void {
    this.map = map;
    if (typeof WebGL2RenderingContext === "undefined" || !(gl instanceof WebGL2RenderingContext)) {
      this.failed = true;
      this.onStatus({ phase: "unsupported", message: "This browser gives the map WebGL 1 only, and the realistic look needs WebGL 2." });
      return;
    }
    try {
      const renderer = new WebGLRenderer({ canvas: map.getCanvas(), context: gl, antialias: false, alpha: true });
      renderer.autoClear = false;
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = PCFShadowMap;
      renderer.shadowMap.autoUpdate = false;
      this.renderer = renderer;
      this.device = deviceInfo(gl);
      this.autoTierNow = autoTier(this.device);
      this.startedAt = performance.now() / 1000;
      this.lastAt = this.startedAt;
      window.__realismDebug = this.debug();
      this.onStatus({ phase: "loading" });
    } catch (error) {
      this.failed = true;
      this.onStatus({ phase: "error", message: error instanceof Error ? error.message : "The 3D renderer could not start." });
    }
  }

  onRemove(): void {
    if (this.timer !== null) window.clearTimeout(this.timer);
    this.timer = null;
    this.buildings?.geometry.dispose();
    for (const m of this.buildingMats) {
      m.map?.dispose();
      m.roughnessMap?.dispose();
      m.emissiveMap?.dispose();
      m.dispose();
    }
    this.ground.material.dispose();
    this.ground.mesh.geometry.dispose();
    this.water.material.dispose();
    this.water.uniforms.uNormal.value.dispose();
    this.water.uniforms.uFoam.value.dispose();
    this.waterMesh.geometry.dispose();
    this.reflection?.dispose();
    this.sky.dispose();
    this.life.dispose();
    this.post.dispose();
    this.baseTex?.dispose();
    this.mosaic.dispose();
    this.sun.shadow.map?.dispose();
    // The context is MapLibre's: leave it alone, only let three.js forget it.
    this.renderer?.dispose();
    this.renderer = null;
    if (window.__realismDebug) delete window.__realismDebug;
    this.map = null;
  }

  private debug(): RealismDebug {
    const self = this;
    return {
      get frames() {
        return self.frames;
      },
      get tier() {
        return self.renderer ? self.tier : null;
      },
      get buildings() {
        return self.buildingCount;
      },
      get buildingsIn() {
        return self.inputs().buildings?.length ?? 0;
      },
      get water() {
        return self.mosaic.hasWater;
      },
      get ships() {
        return self.life.counts().ships;
      },
      get planes() {
        return self.life.counts().planes;
      },
      alignmentPx: () => self.alignment(),
      baseAverage: async () => {
        const { data } = await self.captureBase();
        const sum: [number, number, number, number] = [0, 0, 0, 0];
        const step = 97;
        let n = 0;
        for (let i = 0; i < data.length; i += 4 * step, n++) for (let k = 0; k < 4; k++) sum[k as 0 | 1 | 2 | 3] += data[i + k]!;
        return sum.map((v) => Math.round(v / Math.max(1, n))) as [number, number, number, number];
      },
    };
  }

  /** The worst distance between this layer's and MapLibre's screen position for a spread of ground points. */
  private alignment(): number {
    const map = this.map;
    if (!map || !this.anchor) return Number.NaN;
    const state = readMapCamera(map as unknown as Parameters<typeof readMapCamera>[0]);
    const cam = applyLocalCamera(new PerspectiveCamera(), localCamera(state, this.anchor));
    let worst = 0;
    for (const fx of [0.2, 0.5, 0.8]) {
      for (const fy of [0.35, 0.6, 0.9]) {
        const lngLat = map.unproject([state.width * fx, state.height * fy]);
        const p = projectLocal(cam, toLocal(this.anchor, lngLat.lng, lngLat.lat), state.width, state.height);
        const q = map.project(lngLat);
        if (!p) return Number.POSITIVE_INFINITY;
        worst = Math.max(worst, Math.hypot(p.x - q.x, p.y - q.y));
      }
    }
    return worst;
  }

  private schedule(): void {
    if (this.timer !== null || !this.map) return;
    const gap = 1000 / TIERS[this.tier].maxFps;
    const wait = Math.max(0, gap - (performance.now() - this.lastAt * 1000));
    this.timer = window.setTimeout(() => {
      this.timer = null;
      this.map?.triggerRepaint();
    }, wait);
  }

  private rebuildBuildings(list: ReadonlyArray<BuildingSource> | null): void {
    if (this.buildings) {
      this.scene.remove(this.buildings);
      this.buildings.geometry.dispose();
      this.buildings = null;
    }
    this.buildingCount = 0;
    if (!list || !this.anchor || list.length === 0) return;
    const { geometry, count } = buildBuildingGeometry(list, this.anchor);
    const mesh = new Mesh(geometry, this.buildingMats);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.name = "buildings";
    this.scene.add(mesh);
    this.buildings = mesh;
    this.buildingCount = count;
  }

  /** The ground the camera sees, as a Mercator box, no further than `reach` metres from the map centre. */
  private viewArea(width: number, height: number, reach: number) {
    const anchor = this.anchor!;
    const target = this.camera.position.clone();
    const centre = rayToHeight(this.camera, width / 2, height / 2, width, height, 0) ?? target.setY(0);
    let x0 = Infinity;
    let z0 = Infinity;
    let x1 = -Infinity;
    let z1 = -Infinity;
    for (const [fx, fy] of [
      [0, 0],
      [1, 0],
      [0, 1],
      [1, 1],
      [0.5, 0],
      [0, 0.5],
      [1, 0.5],
    ] as const) {
      let p = rayToHeight(this.camera, fx * width, fy * height, width, height, 0);
      if (!p || p.distanceTo(centre) > reach) {
        // Above the horizon or too far: the point `reach` away towards it.
        const dir = new Vector3((fx - 0.5) * 2, 0, -1).applyQuaternion(this.camera.quaternion).setY(0).normalize();
        p = centre.clone().addScaledVector(dir, reach);
      }
      x0 = Math.min(x0, p.x);
      z0 = Math.min(z0, p.z);
      x1 = Math.max(x1, p.x);
      z1 = Math.max(z1, p.z);
    }
    return { x0: anchor.mx + x0 * anchor.scale, y0: anchor.my + z0 * anchor.scale, x1: anchor.mx + x1 * anchor.scale, y1: anchor.my + z1 * anchor.scale };
  }

  render(gl: WebGLRenderingContext | WebGL2RenderingContext): void {
    const renderer = this.renderer;
    const map = this.map;
    if (!renderer || !map || this.failed) return;
    try {
      this.draw(renderer, map, gl as WebGL2RenderingContext);
    } catch (error) {
      this.failed = true;
      this.onStatus({ phase: "error", message: error instanceof Error ? error.message : "The realistic look stopped with an error." });
    }
  }

  private draw(renderer: WebGLRenderer, map: MapLibreMap, gl: WebGL2RenderingContext): void {
    const inputs = this.inputs();
    const now = performance.now() / 1000;
    const dt = Math.min(0.1, Math.max(0, now - this.lastAt));
    this.lastAt = now;
    renderer.resetState();

    // The level: the person's choice, or the device's, lowered while the frames are slow.
    const wanted = inputs.quality === "auto" ? this.autoTierNow : resolveTier(inputs.quality, this.device!);
    this.tier = wanted;
    const tier = TIERS[this.tier];
    this.life.setParticleBudget(tier.particles);

    // The camera, in a frame anchored near the centre (rebuilt when the map has moved far).
    const state = readMapCamera(map as unknown as Parameters<typeof readMapCamera>[0]);
    const centre = map.getCenter();
    if (!this.anchor || Math.abs(toLocal(this.anchor, centre.lng, centre.lat).x) > REANCHOR_METRES || Math.abs(toLocal(this.anchor, centre.lng, centre.lat).z) > REANCHOR_METRES) {
      this.anchor = makeAnchor(centre.lng, centre.lat);
      this.lastBuildings = null;
      this.lastMosaicAt = -Infinity;
    }
    const anchor = this.anchor;
    const local = localCamera(state, anchor);
    applyLocalCamera(this.camera, local);

    const W = gl.drawingBufferWidth;
    const H = gl.drawingBufferHeight;
    const sw = Math.max(1, Math.round(W * tier.renderScale));
    const sh = Math.max(1, Math.round(H * tier.renderScale));
    this.post.setSize(sw, sh, tier);

    // The map drawn so far becomes the ground.
    renderer.setRenderTarget(null);
    if (!this.baseTex || this.baseTex.image.width !== W || this.baseTex.image.height !== H) {
      this.baseTex?.dispose();
      this.baseTex = new FramebufferTexture(W, H);
    }
    renderer.copyFramebufferToTexture(this.baseTex);
    // The path-traced photo asked for the map as it is: read it back once (a short stall, once).
    if (this.captures.length) {
      const pixels = new Uint8Array(W * H * 4);
      gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      for (const resolve of this.captures.splice(0)) resolve({ data: pixels, width: W, height: H });
    }

    // The sun, for the setting's moment over the map centre.
    const { sun } = sunForTime(inputs.time, new Date(), centre.lat, centre.lng);
    const sunDir = new Vector3(...sunDirection(sun));
    const night = nightFactor(sun.elevation);
    this.sky.setWeather(inputs.weatherCode);
    const cloud = this.sky.cloudCover;
    const turbidity = inputs.weatherCode === undefined ? 3.2 : [0, 1].includes(inputs.weatherCode) ? 2.6 : 5;
    const light = sunlight(sun.elevation, turbidity, cloud);
    this.sun.color.copy(light.color);
    this.sun.intensity = light.intensity;
    this.sun.visible = light.intensity > 0.001;
    this.sun.castShadow = tier.shadowMapSize > 0 && light.intensity > 0.05;

    // The environment map (the HDR sky's light), and how much light the sky really gives (read back from the GPU).
    const look = { sun: sunDir, cloudCover: cloud, turbidity };
    if (this.noonLight === null) {
      const refSky = this.sky.calibrate(renderer);
      const refSun = sunlight(55, 3, 0.3);
      const k = (refSun.intensity * Math.sin((55 * Math.PI) / 180)) / Math.PI;
      this.noonLightColor.set(refSun.color.r * k, refSun.color.g * k, refSun.color.b * k).addScaledVector(refSky, GROUND_SKY);
      const c = this.noonLightColor;
      this.noonLight = 0.2126 * c.x + 0.7152 * c.y + 0.0722 * c.z;
    }
    const noonLight = this.noonLight;
    const env = this.sky.environment(renderer, look, now);
    this.scene.environment = env;
    this.scene.environmentIntensity = 1;
    // The eye (and a camera) adapts: at sunset and at night the picture is brightened, partly, as a
    // photograph would be, so a dusk still looks like dusk. On the reference day nothing changes.
    const sunOnGround = (light.intensity * Math.max(0, sunDir.y)) / Math.PI;
    const lightNow = sunOnGround + this.sky.skyLight * GROUND_SKY + 0.0004;
    const exposure = Math.max(1, Math.min(12, Math.pow(noonLight / lightNow, 0.72)));
    this.exposure = exposure;
    this.night = night;

    // The sky around the camera and the environment map from it.
    this.sky.update(look, this.camera.position, Math.max(1000, local.distance * 20), now - this.startedAt, night, exposure);

    // Ground: a disc to the horizon under the camera.
    const reach = Math.max(4000, local.distance * 7);
    this.ground.mesh.position.set(local.target.x, 0, local.target.z);
    this.ground.mesh.scale.setScalar(Math.min(this.camera.far * 0.9, Math.max(20_000, local.distance * 120)));
    this.ground.uniforms.uBase.value = this.baseTex;
    this.ground.uniforms.uResolution.value.set(sw, sh);
    this.ground.uniforms.uMoonlight.value = (0.05 + night * 0.13) / exposure;
    this.ground.uniforms.uNoonLight.value.copy(this.noonLightColor);
    // The far map fades into the horizon before it ends, rather than stopping at a line.
    this.ground.uniforms.uFade.value.set(local.distance * 2.6, local.distance * 6);

    // Buildings, when the list changed or the anchor moved: at most a few times a second while the
    // cells of a view arrive one after another (each rebuild is tens of milliseconds for a city).
    if (inputs.buildings !== this.lastBuildings && (now - this.lastBuildAt > 0.4 || this.lastBuildings === null)) {
      this.lastBuildings = inputs.buildings;
      this.lastBuildAt = now;
      this.rebuildBuildings(inputs.buildings);
    }
    setNightLights(this.buildingMats, night, exposure);

    // Water, from the map tiles in view (at most twice a second).
    if (now - this.lastMosaicAt > 0.5) {
      this.lastMosaicAt = now;
      this.mosaic.update(this.viewArea(state.width, state.height, reach), map.getZoom());
    }
    const rect = this.mosaic.mercatorRect();
    this.waterMesh.visible = !!rect && this.mosaic.hasWater && !!this.mosaic.texture;
    if (rect && this.waterMesh.visible) {
      const x0 = (rect.x0 - anchor.mx) / anchor.scale;
      const z0 = (rect.y0 - anchor.my) / anchor.scale;
      const sx = (rect.x1 - rect.x0) / anchor.scale;
      const sz = (rect.y1 - rect.y0) / anchor.scale;
      this.waterMesh.position.set(x0 + sx / 2, WATER_LEVEL, z0 + sz / 2);
      this.waterMesh.scale.set(sx, 1, sz);
      const u = this.water.uniforms;
      u.uMask.value = this.mosaic.texture;
      u.uMaskOrigin.value.set(x0, z0);
      u.uMaskSize.value.set(sx, sz);
      u.uTime.value = now - this.startedAt;
      u.uBase.value = this.baseTex;
      u.uResolution.value.set(sw, sh);
      u.uCamera.value.copy(this.camera.position);
      u.uNight.value = night;
    }

    // Ships and planes from the Ships & planes engine.
    // The light on a white horizontal surface, as the map's lighting has it (exposure comes later, in the grade).
    const lightOnWhite = new Color()
      .copy(light.color)
      .multiplyScalar(sunOnGround)
      .add(new Color(0.8, 0.88, 1).multiplyScalar(this.sky.skyLight + 0.0006))
      .multiplyScalar(1 / noonLight);
    this.life.update({
      life: getActiveLife(),
      camera: this.camera,
      anchor,
      width: state.width,
      height: state.height,
      zoom: map.getZoom(),
      now,
      dt,
      night,
      light: lightOnWhite,
      glowScale: Math.min(exposure, 3) / exposure,
    });

    // Shadows: fitted round the ground in view, snapped to the shadow map's texels so they do not shimmer.
    if (this.sun.castShadow) {
      if (this.shadowSize !== tier.shadowMapSize) {
        this.shadowSize = tier.shadowMapSize;
        this.sun.shadow.mapSize.set(tier.shadowMapSize, tier.shadowMapSize);
        this.sun.shadow.map?.dispose();
        this.sun.shadow.map = null;
      }
      const half = Math.max(150, Math.min(2600, local.distance * (0.9 + Math.sin((state.pitchDeg * Math.PI) / 180))));
      const forward = new Vector3().subVectors(local.target, this.camera.position).setY(0);
      const focus = local.target.clone().addScaledVector(forward.lengthSq() > 1 ? forward.normalize() : forward, half * 0.35);
      const texel = (2 * half) / tier.shadowMapSize;
      focus.x = Math.round(focus.x / texel) * texel;
      focus.z = Math.round(focus.z / texel) * texel;
      const lift = Math.max(half * 2, local.height * 1.5);
      this.sunTarget.position.copy(focus);
      this.sun.position.copy(focus).addScaledVector(sunDir, lift);
      const sc = this.sun.shadow.camera;
      sc.left = -half;
      sc.right = half;
      sc.top = half;
      sc.bottom = -half;
      sc.near = 1;
      sc.far = lift * 2.2;
      sc.updateProjectionMatrix();
      this.sun.shadow.radius = tier.shadowRadius;
      this.sun.shadow.normalBias = Math.max(0.1, texel * 0.5);
      this.sunTarget.updateMatrixWorld();
      renderer.shadowMap.needsUpdate = true;
    }

    // The mirror under the water.
    const u = this.water.uniforms;
    if (tier.reflectionScale > 0 && this.waterMesh.visible) {
      this.reflection ??= new PlanarReflection(1, 1);
      this.reflection.setSize(Math.max(1, Math.round(sw * tier.reflectionScale)), Math.max(1, Math.round(sh * tier.reflectionScale)));
      this.reflection.update(this.camera);
      this.reflection.camera.layers.set(0);
      renderer.setRenderTarget(this.reflection.target);
      renderer.setClearColor(0x000000, 0);
      renderer.clear(true, true, false);
      renderer.render(this.scene, this.reflection.camera);
      u.uReflection.value = this.reflection.target.texture;
      u.uTexMatrix.value.copy(this.reflection.textureMatrix);
      u.uReflectionOn.value = 1;
    } else {
      u.uReflectionOn.value = 0;
    }

    // The scene, into the post chain's target.
    renderer.setRenderTarget(this.post.scene);
    renderer.setClearColor(0x000000, 0);
    renderer.clear(true, true, false);
    renderer.render(this.scene, this.camera);

    // The passes and the grade, onto the map.
    const grade = GRADES[inputs.grade];
    this.post.render(renderer, {
      camera: this.camera,
      tier,
      grade,
      sunDir,
      sunColor: new Vector3(light.color.r, light.color.g, light.color.b).multiplyScalar(light.intensity),
      env,
      raysStrength: Math.max(0, Math.min(1, (25 - sun.elevation) / 20)) * (light.intensity / Math.PI) * (1 - cloud * 0.7),
      hazeDensity: ((0.4 + turbidity * 0.22) / 20_000) * (1 + cloud * 0.6),
      exposure,
      time: now,
      outWidth: W,
      outHeight: H,
      bloomThreshold: 1.4 / exposure,
      cityGlow: new Vector3(0.012, 0.0072, 0.0036).multiplyScalar(night * (0.6 + cloud * 0.8)),
    });

    this.frames++;
    if (inputs.quality === "auto" && this.governor.frame(now * 1000)) {
      const down = lowerTier(this.autoTierNow);
      if (down) {
        this.autoTierNow = down;
        this.lowered = true;
        this.governor.changed(now * 1000);
      }
    }
    if (now - this.lastStatusAt > 1) {
      this.lastStatusAt = now;
      this.onStatus({
        phase: "on",
        tier: this.tier,
        fps: Math.round(this.governor.fps()),
        lowered: this.lowered && inputs.quality === "auto",
        buildings: this.buildingCount,
        water: this.mosaic.hasWater,
      });
    }
    // Keep drawing: the water moves and the ships sail.
    this.schedule();
  }

  /** The map under the 3D scene, as drawn at the next frame (rows from the bottom, as WebGL reads them). */
  captureBase(): Promise<{ data: Uint8Array; width: number; height: number }> {
    return new Promise((resolve) => {
      this.captures.push(resolve);
      this.map?.triggerRepaint();
    });
  }

  /** What the path-traced photo needs: the scene's pieces and the camera as they are now. */
  snapshot(): {
    camera: PerspectiveCamera;
    buildings: Mesh | null;
    life: Object3D[];
    sunDir: Vector3;
    sunColor: Color;
    sunIntensity: number;
    base: FramebufferTexture | null;
    renderer: WebGLRenderer | null;
    mosaic: WaterMosaic;
    anchor: Anchor | null;
    sky: SkyDome;
    grade: GradePreset;
    /** What the map's colours are divided by, times MAP_KEY: the ground's albedo scale. */
    groundScale: number;
    exposure: number;
    night: number;
  } {
    const inputs = this.inputs();
    const centre = this.map?.getCenter() ?? { lat: 0, lng: 0 };
    const { sun } = sunForTime(inputs.time, new Date(), centre.lat, centre.lng);
    const light = sunlight(sun.elevation, 3, this.sky.cloudCover);
    return {
      camera: this.camera.clone(),
      buildings: this.buildings,
      life: this.life.objects(),
      sunDir: new Vector3(...sunDirection(sun)),
      sunColor: light.color,
      sunIntensity: light.intensity,
      base: this.baseTex,
      renderer: this.renderer,
      mosaic: this.mosaic,
      anchor: this.anchor,
      sky: this.sky,
      grade: inputs.grade,
      groundScale: MAP_KEY / (this.noonLight ?? NOON_LIGHT),
      exposure: this.exposure,
      night: this.night,
    };
  }
}

/** Metres a Mercator unit spans at a latitude (for callers that size things on the map). */
export const metresPerMercator = (lat: number) => 1 / mercatorPerMetre(lat);
