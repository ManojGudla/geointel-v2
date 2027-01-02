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
  sinceFoam: number;
  foam: Array<{ lng: number; lat: number; t: number }>;
  nextLook: number;
  bornAt: number;
  lifeMs: number;
  offscreenSince: number | null;
  /** Set while the hull is blocked: it turns in place harder. */
  blocked: boolean;
  /** When the bow first found no water ahead it could move into (null while sailing freely). */
  stuckSince: number | null;
  /** When it began to fade away: stuck, or no longer fitting its water after a zoom. */
  leavingAt: number | null;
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

/** At most this many ships on screen at once. */
export const MAX_SHIPS = 6;
/**
 * Ships only from this zoom level in (19 December 2026: "after specific zoom
 * level boats should not be visible"). A ship is never drawn smaller than a
 * readable size, so further out it is far bigger than the water it is on:
 * zooming out past this level, every ship fades away; zooming back in, they
 * come again. Planes fly at any zoom.
 */
export const SHIP_MIN_ZOOM = 12;
/** Pixels of sailing between points of the wake's track. */
const FOAM_SPACING_PX = 4;
export const FOAM_LIFE_MS = 4200;
/** A ship that cannot move for this long fades away (a new one comes where there is water). */
const STUCK_MS = 1500;
const LEAVE_MS = 700;
const ARRIVE_MS = 500;
/** After the map stops, how long ships are checked against the new view's water. */
const FIT_CHECK_MS = 3000;

/** How solid a ship is drawn: fading in as it arrives, out as it leaves. */
function shipOpacity(ship: Ship, now: number): number {
  const arrive = Math.min(1, Math.max(0, (now - ship.bornAt) / ARRIVE_MS));
  const leave = ship.leavingAt === null ? 1 : Math.max(0, 1 - (now - ship.leavingAt) / LEAVE_MS);
  return arrive * leave;
}

/** Kelvin's angle: a ship's wake spreads about 19.5 degrees either side of its track, at any speed. */
export const KELVIN = Math.tan((19.47 * Math.PI) / 180);

export interface WakePoint {
  x: number;
  y: number;
  /** Distance back along the track from the stern, pixels. */
  d: number;
  /** Unit normal to the track. */
  nx: number;
  ny: number;
}

/** The track behind a ship, stern first: each point with its distance back along the track and the track's normal. */
export function wakeTrack(points: readonly Point[]): WakePoint[] {
  const out: WakePoint[] = [];
  let d = 0;
  for (let i = 0; i < points.length; i++) {
    const p = points[i]!;
    if (i > 0) d += Math.hypot(p.x - points[i - 1]!.x, p.y - points[i - 1]!.y);
    const a = points[Math.max(0, i - 1)]!;
    const b = points[Math.min(points.length - 1, i + 1)]!;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const l = Math.hypot(dx, dy) || 1;
    out.push({ x: p.x, y: p.y, d, nx: -dy / l, ny: dx / l });
  }
  return out;
}

/** One arm of the V: beside the track, spreading at Kelvin's angle from the hull's sides. */
export function wakeArm(track: readonly WakePoint[], side: -1 | 1, beam: number): Point[] {
  return track.map((k) => {
    const off = side * (beam / 2 + k.d * KELVIN);
    return { x: k.x + k.nx * off, y: k.y + k.ny * off };
  });
}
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
  /** Until when ships are checked against the water of a new view (after a zoom out a lake can be too small). */
  let fitUntil = 0;
  let nextFit = 0;
  const onMoveStart = () => {
    moving = true;
  };
  const onMoveEnd = () => {
    moving = false;
    const t = deps.now();
    // Give the new view's tiles a moment before launching anything.
    nextSpawnAt = Math.max(nextSpawnAt, t + 600);
    fitUntil = t + FIT_CHECK_MS;
    nextFit = t + 150;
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
          sinceFoam: 0,
          foam: [],
          nextLook: 0,
          bornAt: deps.now(),
          lifeMs: 240_000 + deps.random() * 180_000,
          offscreenSince: null,
          blocked: false,
          stuckSince: null,
          leavingAt: null,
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

  /**
   * Whether a ship still fits the water it is on. Zoomed out, a lake shrinks
   * to a few pixels while a ship is never drawn smaller than a readable size:
   * it would sit on land (19 December 2026, a container ship on dry land after
   * zooming out). Only land known for certain counts; a tile still loading is
   * given the benefit of the doubt.
   */
  function fits(ship: Ship, zoom: number): boolean {
    const p = project(ship.lng, ship.lat);
    const len = shipLengthPx(ship.model, zoom, ship.lat);
    const beam = (len * ship.model.h) / ship.model.w;
    const c = Math.cos(ship.heading);
    const sn = Math.sin(ship.heading);
    const probes: Point[] = [
      { x: p.x + c * len * 0.5, y: p.y + sn * len * 0.5 },
      { x: p.x - c * len * 0.5, y: p.y - sn * len * 0.5 },
      { x: p.x - sn * beam * 0.7, y: p.y + c * beam * 0.7 },
      { x: p.x + sn * beam * 0.7, y: p.y - c * beam * 0.7 },
    ];
    for (const q of probes) {
      const at = map.unproject([q.x, q.y]);
      if (deps.water(at.lat, at.lng) === false) return false;
    }
    return true;
  }

  function removeShip(ship: Ship) {
    ship.el.remove();
    ships.splice(ships.indexOf(ship), 1);
  }

  function sailShip(ship: Ship, dt: number, now: number, zoom: number) {
    if (ship.leavingAt !== null) return;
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
    if (!wetAt(bow)) {
      // Boxed in: rather than turn on the spot for ever, fade away and let one come where there is water.
      ship.stuckSince ??= now;
      if (now - ship.stuckSince > STUCK_MS) ship.leavingAt = now;
      return;
    }
    ship.stuckSince = null;
    const at = map.unproject([next.x, next.y]);
    ship.lng = at.lng;
    ship.lat = at.lat;
    const moved = speed * dt;
    const stern = { x: next.x - Math.cos(ship.heading) * len * 0.45, y: next.y - Math.sin(ship.heading) * len * 0.45 };
    // The wake is drawn (draw below), not dropped into the water as rings: rings behind a hull
    // looked like nothing a ship leaves (19 December 2026: "while ships are moving waves are also
    // not accurate and realistic").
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
      // The wake, as a ship really leaves one: churned white water straight behind the stern, the
      // two arms of the V spreading at Kelvin's angle with feathered crests, faint waves across the V,
      // and the bow wave. Each part is one stroke with the fade as a gradient along it: cheap.
      for (const ship of ships) {
        ship.foam = ship.foam.filter((f) => now - f.t < FOAM_LIFE_MS);
        const shown = shipOpacity(ship, now);
        const len = shipLengthPx(ship.model, zoom, ship.lat);
        const beam = (len * ship.model.h) / ship.model.w;
        const p = project(ship.lng, ship.lat);
        const c = Math.cos(ship.heading);
        const sn = Math.sin(ship.heading);
        if (shown <= 0.02) continue;
        if (ship.foam.length >= 2) {
          const pts: Point[] = [{ x: p.x - c * len * 0.45, y: p.y - sn * len * 0.45 }];
          for (let i = ship.foam.length - 1; i >= 0; i--) pts.push(project(ship.foam[i]!.lng, ship.foam[i]!.lat));
          const track = wakeTrack(pts);
          const maxD = len * 6 + 70;
          let n = track.length;
          while (n > 2 && track[n - 1]!.d > maxD) n--;
          const tail = track[n - 1]!;
          const head = track[0]!;
          const fade = (a: number, x0: number, y0: number, x1: number, y1: number, rgb: string) => {
            const g = ctx.createLinearGradient(x0, y0, x1, y1);
            g.addColorStop(0, `rgba(${rgb},${(a * shown).toFixed(3)})`);
            g.addColorStop(0.55, `rgba(${rgb},${(a * 0.4 * shown).toFixed(3)})`);
            g.addColorStop(1, `rgba(${rgb},0)`);
            return g;
          };
          // Churned water straight behind.
          let churnEnd = 1;
          while (churnEnd < n - 1 && track[churnEnd]!.d < maxD * 0.45) churnEnd++;
          ctx.beginPath();
          ctx.moveTo(head.x, head.y);
          for (let i = 1; i <= churnEnd; i++) ctx.lineTo(track[i]!.x, track[i]!.y);
          ctx.strokeStyle = fade(0.5, head.x, head.y, track[churnEnd]!.x, track[churnEnd]!.y, "255,255,255");
          ctx.lineWidth = Math.max(2, beam * 0.9);
          ctx.stroke();
          // The V: a soft shadow under a white crest on each arm, and feathers slanting back to the track.
          for (const side of [-1, 1] as const) {
            const arm = wakeArm(track.slice(0, n), side, beam);
            const a0 = arm[0]!;
            const a1 = arm[arm.length - 1]!;
            ctx.beginPath();
            ctx.moveTo(a0.x + head.nx * side, a0.y + head.ny * side);
            for (let i = 1; i < arm.length; i++) ctx.lineTo(arm[i]!.x + track[i]!.nx * side, arm[i]!.y + track[i]!.ny * side);
            ctx.strokeStyle = fade(0.22, a0.x, a0.y, a1.x, a1.y, "16,48,80");
            ctx.lineWidth = 2.6;
            ctx.stroke();
            ctx.beginPath();
            ctx.moveTo(a0.x, a0.y);
            for (let i = 1; i < arm.length; i++) ctx.lineTo(arm[i]!.x, arm[i]!.y);
            for (let i = 3; i < arm.length; i += 3) {
              const k = track[i]!;
              const prev = track[i - 1]!;
              const bx = k.x - prev.x;
              const by = k.y - prev.y;
              const bl = Math.hypot(bx, by) || 1;
              const crest = 3 + Math.min(5, k.d * 0.04);
              ctx.moveTo(arm[i]!.x, arm[i]!.y);
              ctx.lineTo(arm[i]!.x - k.nx * side * crest + (bx / bl) * crest * 0.8, arm[i]!.y - k.ny * side * crest + (by / bl) * crest * 0.8);
            }
            ctx.strokeStyle = fade(0.62, a0.x, a0.y, a1.x, a1.y, "255,255,255");
            ctx.lineWidth = 1.2;
            ctx.stroke();
          }
          // Faint waves across the V, bowed back.
          ctx.beginPath();
          for (let i = 5; i < n; i += 5) {
            const k = track[i]!;
            if (k.d < len * 0.6 || k.d > maxD * 0.7) continue;
            const off = beam / 2 + k.d * KELVIN;
            const prev = track[i - 1]!;
            const bx = k.x - prev.x;
            const by = k.y - prev.y;
            const bl = Math.hypot(bx, by) || 1;
            ctx.moveTo(k.x + k.nx * off, k.y + k.ny * off);
            ctx.quadraticCurveTo(k.x + (bx / bl) * off * 0.35, k.y + (by / bl) * off * 0.35, k.x - k.nx * off, k.y - k.ny * off);
          }
          ctx.strokeStyle = fade(0.2, head.x, head.y, tail.x, tail.y, "255,255,255");
          ctx.lineWidth = 1;
          ctx.stroke();
        }
        // Bow wave: two short white strokes from the stem, swept back.
        const bowX = p.x + c * len * 0.5;
        const bowY = p.y + sn * len * 0.5;
        ctx.beginPath();
        for (const side of [-1, 1]) {
          const a = ship.heading + Math.PI + side * 0.42;
          ctx.moveTo(bowX, bowY);
          ctx.lineTo(bowX + Math.cos(a) * len * 0.3, bowY + Math.sin(a) * len * 0.3);
        }
        ctx.strokeStyle = `rgba(255,255,255,${(0.55 * shown).toFixed(3)})`;
        ctx.lineWidth = 1.4;
        ctx.stroke();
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
      ship.el.style.opacity = shipOpacity(ship, now).toFixed(3);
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
      // Zoomed out too far for any ship, it asks nothing about the water: every question is a
      // download of a map picture, and with ships on by default that would be every visitor's view.
      if (zoom >= SHIP_MIN_ZOOM) {
        let wet = 0;
        for (let k = 0; k < SHARE_SAMPLES; k++) if (wetAt({ x: deps.random() * w, y: deps.random() * h })) wet++;
        waterShare = waterShare * 0.7 + (wet / SHARE_SAMPLES) * 0.3;
        if (wet > 0) lastWetAt = now;
      }
      const someWater = now - lastWetAt < 4000;
      const want = zoom >= SHIP_MIN_ZOOM && someWater ? Math.min(MAX_SHIPS, Math.max(1, Math.round(waterShare * 8))) : 0;
      if (ships.length < want) launchShip();
      const next: LifeStatus = zoom < SHIP_MIN_ZOOM ? "zoom-in" : someWater || ships.length > 0 || now - startedAt < 2500 ? "ok" : "find-water";
      if (next !== status) {
        status = next;
        deps.onStatus?.(next);
      }
    }
    // Zoomed out past the ships' level: they all fade away, even mid-zoom.
    if (zoom < SHIP_MIN_ZOOM) for (const ship of ships) ship.leavingAt ??= now;

    // After a zoom or a pan: does each ship still fit its water? (Checked for a few seconds, as tiles arrive.)
    const checkFit = !moving && now < fitUntil && now >= nextFit;
    if (checkFit) nextFit = now + 300;
    for (const ship of [...ships]) {
      if (!moving) sailShip(ship, dt, now, zoom);
      if (checkFit && ship.leavingAt === null && !fits(ship, zoom)) ship.leavingAt = now;
      const p = project(ship.lng, ship.lat);
      const out = p.x < -150 || p.y < -150 || p.x > w + 150 || p.y > h + 150;
      ship.offscreenSince = out ? (ship.offscreenSince ?? now) : null;
      if ((ship.offscreenSince !== null && now - ship.offscreenSince > 4000) || now - ship.bornAt > ship.lifeMs) removeShip(ship);
      else if (ship.leavingAt !== null && now - ship.leavingAt >= LEAVE_MS) removeShip(ship);
      else if (ship.leavingAt === null && now - ship.bornAt > ship.lifeMs - LEAVE_MS) ship.leavingAt = now;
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
