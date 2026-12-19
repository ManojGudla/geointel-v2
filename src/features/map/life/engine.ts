import type { Map as MapLibreMap } from "maplibre-gl";
import { FLIGHTS, PLANE_SIZE, SHIPS, SHIP_NAMES, planeSvg, shipSvg, type ShipKind, type ShipModel } from "./sprites";

/**
 * Ships & planes (for fun). Asked for on 18 December 2026: "add ships in
 * water, flights just they are flying ... not real data ... need to look
 * realistic and while ship moving ripples need to come ... more engaging".
 *
 * Ships are launched only where the map is water, with room round them for
 * their size (so a lake gets sailboats and speedboats, the sea gets
 * container ships too), and steer away from land before they reach it,
 * slowing in the turn. Each pushes the water at its stern as it goes, so on
 * a computer the water ripples behind it as real wakes do (waterBus.ts,
 * WaterRipples.tsx); everywhere it trails white foam. They are anchored to
 * the map: pan or zoom and they stay on their water, drawn at their real
 * length where that is visible and never smaller than a readable ship.
 *
 * Planes cross high above with a shadow on the ground, offset by their
 * height, and two contrails that fade. Tap a ship and it toots, with a ring
 * of ripples; tap a plane and it waggles its wings. The bubbles say what
 * this is: decoration, never a real vessel or flight.
 */

export interface LifeDeps {
  /** Water at a point (true), land (false), or not known yet (null or undefined: treated as land). */
  water: (lat: number, lon: number) => boolean | null | undefined;
  /** Pushes the water at a screen point (map-container pixels). */
  disturbWater: (x: number, y: number, strength: number) => void;
  requestFrame: (cb: () => void) => number;
  cancelFrame: (id: number) => void;
  now: () => number;
  random: () => number;
  /** Told when what is needed to see ships changes: zoom in, or find some water, or all set. */
  onStatus?: (status: LifeStatus) => void;
}

/** "zoom-in": too far out for ships; "find-water": no water in view; "ok": ships can sail here. */
export type LifeStatus = "ok" | "zoom-in" | "find-water";

interface Point {
  x: number;
  y: number;
}

export interface Ship {
  id: number;
  model: ShipModel;
  name: string;
  lng: number;
  lat: number;
  /** Radians on screen: 0 east, growing clockwise (screen y points down). */
  heading: number;
  target: number;
  el: HTMLElement;
  /** Pixels sailed since the last push of the water. */
  sinceWake: number;
  sinceFoam: number;
  foam: Array<{ lng: number; lat: number; t: number }>;
  nextLook: number;
  bornAt: number;
  lifeMs: number;
  offscreenSince: number | null;
  /** Set while the hull is blocked: it turns in place harder. */
  blocked: boolean;
}

export interface Plane {
  id: number;
  x: number;
  y: number;
  heading: number;
  speed: number;
  /** 0 to 1: the higher, the further its shadow falls and the bigger it looks. */
  altitude: number;
  name: string;
  el: HTMLElement;
  shadow: HTMLElement;
  trail: Array<{ a: Point; b: Point; t: number }>;
  sinceTrail: number;
}

export interface MapLife {
  stop(): void;
  /** For tests. */
  ships(): readonly Ship[];
  planes(): readonly Plane[];
  /** Runs one frame now (tests). */
  step(): void;
}

/** At most this many ships on screen at once, and only from this zoom in: a whole ocean of tiny hulls is noise. */
export const MAX_SHIPS = 6;
export const SHIP_MIN_ZOOM = 8;
/** One push of the water for every this many pixels a ship sails: rings close enough to read as one wake. */
export const WAKE_SPACING_PX = 14;
const FOAM_SPACING_PX = 5;
const FOAM_LIFE_MS = 3500;
const TRAIL_LIFE_MS = 2600;
const SPAWN_EVERY_MS = 450;
/** Points sampled per check for how much of the view is water. Lookups are cached pixels: cheap. */
const SHARE_SAMPLES = 24;
/** Places tried per launch. The later tries accept a tighter spot, for a small boat on a small lake. */
const LAUNCH_TRIES = 40;
const ROOMY_TRIES = 24;
const LOOK_EVERY_MS = 140;

/** Metres a screen pixel covers at this zoom and latitude (MapLibre's 512 px tiles). */
export function metresPerPixel(zoom: number, lat: number): number {
  return (40075016.686 * Math.cos((lat * Math.PI) / 180)) / (512 * 2 ** zoom);
}

/** A ship's length on screen: its real length where that is visible, never smaller than its smallest readable size. */
export function shipLengthPx(model: ShipModel, zoom: number, lat: number): number {
  return Math.max(model.minPx, Math.min(model.maxPx, model.lengthM / metresPerPixel(zoom, lat)));
}

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

export function startMapLife(map: MapLibreMap, layer: HTMLElement, canvas: HTMLCanvasElement, deps: LifeDeps): MapLife {
  const ctx = canvas.getContext("2d");
  const ships: Ship[] = [];
  const planes: Plane[] = [];
  const bubbles: Array<{ el: HTMLElement; follow: () => Point | null; until: number }> = [];
  let frame = 0;
  let nextId = 1;
  let last = deps.now();
  let nextSpawnAt = 0;
  let nextPlaneAt = deps.now() + 2500;
  let waterShare = 0;
  let lastWetAt = -Infinity;
  /** Map tiles take a moment to arrive: no "find some water" hint before then. */
  const startedAt = deps.now();
  let status: LifeStatus | null = null;
  let stopped = false;
  /**
   * While the map is being moved or zoomed, ships hold still (they stay on
   * their water as the map moves under them) and nothing asks about water:
   * every zoom level on the way would mean a new set of tile downloads.
   */
  let moving = false;
  const onMoveStart = () => {
    moving = true;
  };
  const onMoveEnd = () => {
    moving = false;
    // Give the new view's tiles a moment before launching anything.
    nextSpawnAt = Math.max(nextSpawnAt, deps.now() + 600);
  };
  map.on?.("movestart", onMoveStart);
  map.on?.("moveend", onMoveEnd);

  const size = () => {
    const c = map.getContainer();
    return { w: c?.clientWidth || layer.clientWidth || 1, h: c?.clientHeight || layer.clientHeight || 1 };
  };
  const wetAt = (p: Point) => {
    const at = map.unproject([p.x, p.y]);
    return deps.water(at.lat, at.lng) === true;
  };
  const project = (lng: number, lat: number): Point => {
    const p = map.project([lng, lat]);
    return { x: p.x, y: p.y };
  };

  function bubble(text: string, sub: string, follow: () => Point | null) {
    const el = document.createElement("div");
    el.className = "life-bubble";
    el.setAttribute("aria-hidden", "true");
    const strong = document.createElement("strong");
    strong.textContent = text;
    const small = document.createElement("span");
    small.textContent = sub;
    el.append(strong, small);
    layer.appendChild(el);
    bubbles.push({ el, follow, until: deps.now() + 2800 });
  }

  function launchShip(): boolean {
    const zoom = map.getZoom();
    if (zoom < SHIP_MIN_ZOOM) return false;
    const { w, h } = size();
    for (let attempt = 0; attempt < LAUNCH_TRIES; attempt++) {
      const p = { x: 40 + deps.random() * (w - 80), y: 40 + deps.random() * (h - 80) };
      if (!wetAt(p)) continue;
      const at = map.unproject([p.x, p.y]);
      // Bigger ships only where there is room for them: container ships only where most of the view is
      // water (the sea, a great reservoir), never in a city lake, which gets ferries, sailboats and speedboats.
      // After the roomy tries, a small boat may take a tighter spot: a lake that is only a sliver of the
      // view (Hussain Sagar with the whole city round it) still gets a boat.
      const tight = attempt >= ROOMY_TRIES;
      const kinds: ShipKind[] = (tight ? (["speed", "sail"] as ShipKind[]) : (["cargo", "ferry", "speed", "sail"] as ShipKind[])).filter(
        (k) => k !== "cargo" || (waterShare > 0.5 && deps.random() < 0.6)
      );
      for (const kind of kinds) {
        const model = SHIPS[kind];
        const len = shipLengthPx(model, zoom, at.lat);
        const room = tight ? len / 2 + 6 : (len * model.room) / 2 + 12;
        const dirs = Array.from({ length: 8 }, (_, i) => (i * Math.PI) / 4);
        if (!dirs.every((a) => wetAt({ x: p.x + Math.cos(a) * room, y: p.y + Math.sin(a) * room }))) continue;
        const open = dirs.filter((a) => wetAt({ x: p.x + Math.cos(a) * room * 2.2, y: p.y + Math.sin(a) * room * 2.2 }));
        const heading = (open.length ? open[Math.floor(deps.random() * open.length)]! : 0) + (deps.random() - 0.5) * 0.6;
        const el = document.createElement("div");
        el.className = `life-ship life-ship--${kind}`;
        el.setAttribute("aria-hidden", "true");
        el.innerHTML = shipSvg(kind, nextId);
        const ship: Ship = {
          id: nextId++,
          model,
          name: SHIP_NAMES[Math.floor(deps.random() * SHIP_NAMES.length)]!,
          lng: at.lng,
          lat: at.lat,
          heading,
          target: heading,
          el,
          sinceWake: 0,
          sinceFoam: 0,
          foam: [],
          nextLook: 0,
          bornAt: deps.now(),
          lifeMs: 240_000 + deps.random() * 180_000,
          offscreenSince: null,
          blocked: false,
        };
        el.addEventListener("click", (e) => {
          e.stopPropagation();
          const here = project(ship.lng, ship.lat);
          deps.disturbWater(here.x, here.y, 2.6);
          el.classList.remove("life-ship--toot");
          void el.offsetWidth;
          el.classList.add("life-ship--toot");
          bubble(`Toot! ${ship.name}`, "Just for fun: not a real ship", () => (ships.includes(ship) ? project(ship.lng, ship.lat) : null));
        });
        layer.appendChild(el);
        ships.push(ship);
        return true;
      }
    }
    return false;
  }

  function launchPlane() {
    const { w, h } = size();
    const heading = deps.random() * Math.PI * 2;
    const reach = Math.hypot(w, h) / 2 + 90;
    const side = (deps.random() - 0.5) * Math.min(w, h) * 0.6;
    const cx = w / 2 - Math.cos(heading) * reach - Math.sin(heading) * side;
    const cy = h / 2 - Math.sin(heading) * reach + Math.cos(heading) * side;
    const make = (cls: string, svg: string) => {
      const el = document.createElement("div");
      el.className = cls;
      el.setAttribute("aria-hidden", "true");
      el.innerHTML = svg;
      layer.appendChild(el);
      return el;
    };
    const shadow = make("life-plane-shadow", planeSvg(true));
    const el = make("life-plane", planeSvg(false));
    const plane: Plane = {
      id: nextId++,
      x: cx,
      y: cy,
      heading,
      speed: 95 + deps.random() * 60,
      altitude: 0.45 + deps.random() * 0.55,
      name: FLIGHTS[Math.floor(deps.random() * FLIGHTS.length)]!,
      el,
      shadow,
      trail: [],
      sinceTrail: 0,
    };
    el.addEventListener("click", (e) => {
      e.stopPropagation();
      el.classList.remove("life-plane--waggle");
      void el.offsetWidth;
      el.classList.add("life-plane--waggle");
      bubble(`maNOWj Air ${plane.name}`, "Just for fun: not a real flight", () => (planes.includes(plane) ? { x: plane.x, y: plane.y } : null));
    });
    planes.push(plane);
  }

  function removeShip(ship: Ship) {
    ship.el.remove();
    ships.splice(ships.indexOf(ship), 1);
  }

  function sailShip(ship: Ship, dt: number, now: number, zoom: number) {
    const p = project(ship.lng, ship.lat);
    const len = shipLengthPx(ship.model, zoom, ship.lat);
    const ahead = len * 0.55 + 20 + ship.model.speed * 0.8;
    const wetAhead = (angle: number, dist = ahead) => wetAt({ x: p.x + Math.cos(angle) * dist, y: p.y + Math.sin(angle) * dist });
    if (now >= ship.nextLook) {
      ship.nextLook = now + LOOK_EVERY_MS;
      if (!wetAhead(ship.heading)) {
        const left = wetAhead(ship.heading - 0.75);
        const right = wetAhead(ship.heading + 0.75);
        ship.target =
          left && !right
            ? ship.heading - 1
            : right && !left
              ? ship.heading + 1
              : left && right
                ? ship.heading + (deps.random() < 0.5 ? -1 : 1)
                : ship.heading + Math.PI;
        ship.blocked = true;
      } else {
        ship.blocked = false;
        // A lazy change of course now and then, as a helmsman would.
        if (deps.random() < 0.015) ship.target = ship.heading + (deps.random() - 0.5) * 0.9;
      }
    }
    const diff = wrap(ship.target - ship.heading);
    const maxTurn = ship.model.turn * dt * (ship.blocked ? 2.4 : 1);
    ship.heading = wrap(ship.heading + Math.max(-maxTurn, Math.min(maxTurn, diff)));
    // Slow in a hard turn; hold still rather than put the bow on land.
    const speed = ship.model.speed * (Math.abs(diff) > 0.9 ? 0.4 : 1);
    const next = { x: p.x + Math.cos(ship.heading) * speed * dt, y: p.y + Math.sin(ship.heading) * speed * dt };
    const bow = { x: next.x + Math.cos(ship.heading) * len * 0.5, y: next.y + Math.sin(ship.heading) * len * 0.5 };
    if (!wetAt(bow)) return;
    const at = map.unproject([next.x, next.y]);
    ship.lng = at.lng;
    ship.lat = at.lat;
    const moved = speed * dt;
    const stern = { x: next.x - Math.cos(ship.heading) * len * 0.45, y: next.y - Math.sin(ship.heading) * len * 0.45 };
    ship.sinceWake += moved;
    while (ship.sinceWake >= WAKE_SPACING_PX) {
      ship.sinceWake -= WAKE_SPACING_PX;
      deps.disturbWater(stern.x, stern.y, ship.model.wake * Math.max(0.6, Math.min(1.4, len / 40)));
    }
    ship.sinceFoam += moved;
    if (ship.sinceFoam >= FOAM_SPACING_PX) {
      ship.sinceFoam = 0;
      const s = map.unproject([stern.x, stern.y]);
      ship.foam.push({ lng: s.lng, lat: s.lat, t: now });
    }
  }

  function flyPlane(plane: Plane, dt: number, now: number) {
    plane.x += Math.cos(plane.heading) * plane.speed * dt;
    plane.y += Math.sin(plane.heading) * plane.speed * dt;
    plane.sinceTrail += plane.speed * dt;
    if (plane.sinceTrail >= 6) {
      plane.sinceTrail = 0;
      const span = 22 * (0.8 + 0.35 * plane.altitude);
      const back = { x: plane.x - Math.cos(plane.heading) * span * 0.1, y: plane.y - Math.sin(plane.heading) * span * 0.1 };
      const nx = -Math.sin(plane.heading);
      const ny = Math.cos(plane.heading);
      plane.trail.push({ a: { x: back.x + nx * span * 0.5, y: back.y + ny * span * 0.5 }, b: { x: back.x - nx * span * 0.5, y: back.y - ny * span * 0.5 }, t: now });
    }
  }

  function draw(now: number, zoom: number) {
    const { w, h } = size();
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    if (ctx) {
      ctx.clearRect(0, 0, w, h);
      ctx.lineCap = "round";
      // Foam: a churned line straight behind each ship, spreading and fading, with the white edges of its V.
      for (const ship of ships) {
        ship.foam = ship.foam.filter((f) => now - f.t < FOAM_LIFE_MS);
        const len = shipLengthPx(ship.model, zoom, ship.lat);
        const scale = Math.max(0.5, Math.min(1.6, len / 40));
        let prev: Point | null = null;
        for (const f of ship.foam) {
          const q = project(f.lng, f.lat);
          const age = (now - f.t) / FOAM_LIFE_MS;
          if (prev) {
            ctx.strokeStyle = `rgba(255,255,255,${(0.55 * (1 - age)).toFixed(3)})`;
            ctx.lineWidth = (1.5 + age * 5) * scale;
            ctx.beginPath();
            ctx.moveTo(prev.x, prev.y);
            ctx.lineTo(q.x, q.y);
            ctx.stroke();
            const dx = q.x - prev.x;
            const dy = q.y - prev.y;
            const d = Math.hypot(dx, dy) || 1;
            const spread = (3 + age * 16) * scale;
            ctx.fillStyle = `rgba(255,255,255,${(0.35 * (1 - age)).toFixed(3)})`;
            for (const side of [-1, 1]) {
              ctx.beginPath();
              ctx.arc(q.x + (-dy / d) * spread * side, q.y + (dx / d) * spread * side, 0.9 * scale, 0, Math.PI * 2);
              ctx.fill();
            }
          }
          prev = q;
        }
      }
      // Contrails: two lines from the engines, widening and fading.
      for (const plane of planes) {
        plane.trail = plane.trail.filter((t) => now - t.t < TRAIL_LIFE_MS);
        for (const key of ["a", "b"] as const) {
          for (let i = 1; i < plane.trail.length; i++) {
            const age = (now - plane.trail[i]!.t) / TRAIL_LIFE_MS;
            ctx.strokeStyle = `rgba(255,255,255,${(0.5 * (1 - age)).toFixed(3)})`;
            ctx.lineWidth = 1.4 + age * 2.6;
            ctx.beginPath();
            ctx.moveTo(plane.trail[i - 1]![key].x, plane.trail[i - 1]![key].y);
            ctx.lineTo(plane.trail[i]![key].x, plane.trail[i]![key].y);
            ctx.stroke();
          }
        }
      }
    }
    for (const ship of ships) {
      const p = project(ship.lng, ship.lat);
      const len = shipLengthPx(ship.model, zoom, ship.lat);
      ship.el.style.width = `${len}px`;
      ship.el.style.height = `${(len * ship.model.h) / ship.model.w}px`;
      ship.el.style.transform = `translate(${p.x}px, ${p.y}px) rotate(${ship.heading}rad) translate(-50%, -50%)`;
    }
    for (const plane of planes) {
      const span = PLANE_SIZE * (0.62 + 0.3 * plane.altitude);
      const off = 14 + 34 * plane.altitude;
      for (const [el, dx, dy] of [
        [plane.shadow, off, off * 1.1],
        [plane.el, 0, 0],
      ] as const) {
        el.style.width = `${span}px`;
        el.style.height = `${span}px`;
        el.style.transform = `translate(${plane.x + dx}px, ${plane.y + dy}px) rotate(${plane.heading}rad) translate(-50%, -50%)`;
      }
    }
    for (const b of [...bubbles]) {
      const at = b.follow();
      if (!at || now > b.until) {
        b.el.remove();
        bubbles.splice(bubbles.indexOf(b), 1);
        continue;
      }
      b.el.style.transform = `translate(${at.x}px, ${at.y - 26}px) translate(-50%, -100%)`;
    }
  }

  function tick() {
    if (stopped) return;
    const now = deps.now();
    const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
    last = now;
    const zoom = map.getZoom();
    const { w, h } = size();

    if (!moving && now >= nextSpawnAt) {
      nextSpawnAt = now + SPAWN_EVERY_MS;
      // How much of the view is water, from samples, smoothed. Any water seen lately is enough for one
      // boat: a lake that is a few per cent of the view used to get none (18 December 2026: "ships not coming").
      let wet = 0;
      for (let k = 0; k < SHARE_SAMPLES; k++) if (wetAt({ x: deps.random() * w, y: deps.random() * h })) wet++;
      waterShare = waterShare * 0.7 + (wet / SHARE_SAMPLES) * 0.3;
      if (wet > 0) lastWetAt = now;
      const someWater = now - lastWetAt < 4000;
      const want = zoom >= SHIP_MIN_ZOOM && someWater ? Math.min(MAX_SHIPS, Math.max(1, Math.round(waterShare * 8))) : 0;
      if (ships.length < want) launchShip();
      const next: LifeStatus = zoom < SHIP_MIN_ZOOM ? "zoom-in" : someWater || ships.length > 0 || now - startedAt < 2500 ? "ok" : "find-water";
      if (next !== status) {
        status = next;
        deps.onStatus?.(next);
      }
    }
    if (zoom < SHIP_MIN_ZOOM - 1) for (const ship of [...ships]) removeShip(ship);

    for (const ship of [...ships]) {
      if (!moving) sailShip(ship, dt, now, zoom);
      const p = project(ship.lng, ship.lat);
      const out = p.x < -150 || p.y < -150 || p.x > w + 150 || p.y > h + 150;
      ship.offscreenSince = out ? (ship.offscreenSince ?? now) : null;
      if ((ship.offscreenSince !== null && now - ship.offscreenSince > 4000) || now - ship.bornAt > ship.lifeMs) removeShip(ship);
    }

    const wantPlanes = w * h > 500_000 ? 2 : 1;
    if (planes.length < wantPlanes && now >= nextPlaneAt) {
      launchPlane();
      nextPlaneAt = now + 7000 + deps.random() * 9000;
    }
    for (const plane of [...planes]) {
      flyPlane(plane, dt, now);
      const away = Math.hypot(plane.x - w / 2, plane.y - h / 2) > Math.hypot(w, h) / 2 + 240;
      const leaving = Math.cos(plane.heading) * (plane.x - w / 2) + Math.sin(plane.heading) * (plane.y - h / 2) > 0;
      if (away && leaving) {
        plane.el.remove();
        plane.shadow.remove();
        planes.splice(planes.indexOf(plane), 1);
      }
    }

    draw(now, zoom);
  }

  const loop = () => {
    tick();
    if (!stopped) frame = deps.requestFrame(loop);
  };
  frame = deps.requestFrame(loop);

  return {
    stop() {
      stopped = true;
      deps.cancelFrame(frame);
      map.off?.("movestart", onMoveStart);
      map.off?.("moveend", onMoveEnd);
      for (const ship of [...ships]) removeShip(ship);
      for (const plane of planes) {
        plane.el.remove();
        plane.shadow.remove();
      }
      planes.length = 0;
      for (const b of bubbles) b.el.remove();
      bubbles.length = 0;
      ctx?.clearRect(0, 0, canvas.width, canvas.height);
    },
    ships: () => ships,
    planes: () => planes,
    step: tick,
  };
}
