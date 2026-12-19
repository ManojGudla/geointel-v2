import { afterEach, describe, expect, it, vi } from "vitest";
import { Color, InstancedMesh, Mesh, MeshStandardMaterial, Texture, Vector3 } from "three";
import { newSkeleton } from "@/features/play/games/cricket/three/body3d";
import { FACE_KINDS, JERSEY_W, paintBadge, paintFace, paintJersey, squadPrints } from "@/features/play/games/cricket/three/kit3d";
import { People, lookFromKit } from "@/features/play/games/cricket/three/people3d";
import { batterPose, newSpecBuf, type BatPose } from "@/features/play/games/cricket/three/poses3d";
import { g2t } from "@/features/play/games/cricket/three/math3d";
import { LEAGUE_TEAMS, battingKit, jerseyOf, teamByCode } from "@/features/play/games/cricket/teams";
import type { JerseyStyle } from "@/features/play/games/cricket/human";

/*
  The players' kits and faces (19 December 2026: "players like a real human
  ... real Jersey"). The painters draw on a 2D canvas; here a recording
  stand-in for the canvas (a mock, no real drawing) shows what is drawn
  where: the sponsor and the team's word across the chest, the badge on the
  left breast, the name and number on the back, wrapped across the seam.
*/

interface Call {
  op: string;
  args: unknown[];
  fillStyle: unknown;
  font: string;
}

function recorder() {
  const calls: Call[] = [];
  const state: Record<string, unknown> = { fillStyle: "#000", strokeStyle: "#000", font: "10px sans-serif" };
  const ctx = new Proxy(state, {
    get(target, prop: string) {
      if (prop in target) return target[prop];
      if (prop === "createLinearGradient") return () => ({ addColorStop: () => undefined });
      return (...args: unknown[]) => {
        calls.push({ op: prop, args, fillStyle: target.fillStyle, font: String(target.font) });
      };
    },
    set(target, prop: string, value) {
      target[prop] = value;
      return true;
    },
  });
  return { ctx: ctx as unknown as CanvasRenderingContext2D, calls };
}

const COLOURS = { shirt: "#0f8b8d", shirtDark: "#0a5e60", trim: "#f2c14e" };
const texts = (calls: Call[]) => calls.filter((c) => c.op === "fillText").map((c) => ({ text: String(c.args[0]), x: c.args[1] as number, y: c.args[2] as number }));

describe("jersey painter", () => {
  it("puts the sponsor and the team's word across the chest, the middle of the front", () => {
    const { ctx, calls } = recorder();
    paintJersey(ctx, COLOURS, jerseyOf(teamByCode("HYD")), { name: "RAO", number: 7 });
    const t = texts(calls);
    const sponsor = t.find((c) => c.text === "maNOWj");
    const word = t.find((c) => c.text === "PEARLS");
    expect(sponsor?.x).toBe(JERSEY_W / 2);
    expect(word?.x).toBe(JERSEY_W / 2);
    // The sponsor above the team's word.
    expect(sponsor!.y).toBeLessThan(word!.y);
  });

  it("prints the surname above a big number on the back, drawn both sides of the seam so it wraps round", () => {
    const { ctx, calls } = recorder();
    paintJersey(ctx, COLOURS, jerseyOf(teamByCode("HYD")), { name: "RAO", number: 7 });
    const t = texts(calls);
    expect(t.filter((c) => c.text === "RAO").map((c) => c.x)).toEqual([0, JERSEY_W]);
    expect(t.filter((c) => c.text === "7").map((c) => c.x)).toEqual([0, JERSEY_W]);
    const nameY = t.find((c) => c.text === "RAO")!.y;
    const numberY = t.find((c) => c.text === "7")!.y;
    expect(nameY).toBeLessThan(numberY);
    // The number is the biggest thing on the shirt.
    const numberFont = calls.find((c) => c.op === "fillText" && c.args[0] === "7")!.font;
    expect(Number(/(\d+)px/.exec(numberFont)![1])).toBeGreaterThanOrEqual(80);
  });

  it("leaves the back plain when there is no name to print", () => {
    const { ctx, calls } = recorder();
    paintJersey(ctx, COLOURS, jerseyOf(teamByCode("HYD")), null);
    expect(texts(calls).map((c) => c.text).sort()).toEqual(["PEARLS", "maNOWj"].sort());
  });

  it("puts the badge on the wearer's left breast: just off the middle of the front, towards the left side", () => {
    const { ctx, calls } = recorder();
    paintJersey(ctx, COLOURS, jerseyOf(teamByCode("HYD")), null);
    const moves = calls.filter((c) => c.op === "translate").map((c) => c.args as number[]);
    // The front's middle is at half the width; the wearer's left side at three quarters.
    expect(moves.some(([x, y]) => x! > JERSEY_W / 2 + 20 && x! < JERSEY_W * 0.75 && y! < 80)).toBe(true);
  });

  it("paints every league side's pattern and badge, and the plain kit, without a hitch", () => {
    const styles: JerseyStyle[] = [...LEAGUE_TEAMS.map(jerseyOf), jerseyOf(teamByCode("IND"))];
    for (const style of styles) {
      const { ctx, calls } = recorder();
      expect(() => paintJersey(ctx, COLOURS, style, { name: "NAIR", number: 23 })).not.toThrow();
      expect(calls.length).toBeGreaterThan(20);
    }
    for (const badge of ["pearl", "wave", "drop", "comet", "chip", "cyclone", "kite", "gem", "star"] as const) {
      const { ctx } = recorder();
      expect(() => paintBadge(ctx, badge, 10, 10, 12, COLOURS)).not.toThrow();
    }
  });
});

describe("faces", () => {
  it("draws four different faces: clean-shaven, stubble, a beard, a moustache", () => {
    const counts = Array.from({ length: FACE_KINDS }, (_, kind) => {
      const { ctx, calls } = recorder();
      paintFace(ctx, kind);
      return calls.length;
    });
    expect(FACE_KINDS).toBe(4);
    // Each kind of facial hair adds its own strokes to the same features.
    expect(new Set(counts).size).toBe(FACE_KINDS);
  });
});

describe("squad names and numbers", () => {
  it("gives eleven players different surnames and numbers, the same for a team every time", () => {
    const a = squadPrints("HYD", 11);
    expect(a).toHaveLength(11);
    expect(new Set(a.map((p) => p.name)).size).toBe(11);
    expect(new Set(a.map((p) => p.number)).size).toBe(11);
    for (const p of a) {
      expect(p.number).toBeGreaterThanOrEqual(1);
      expect(p.number).toBeLessThanOrEqual(99);
    }
    expect(squadPrints("HYD", 11)).toEqual(a);
    expect(squadPrints("VIZ", 11)).not.toEqual(a);
  });
});

describe("3D players", () => {
  afterEach(() => vi.restoreAllMocks());

  const posedBatter = () => {
    const sk = newSkeleton();
    const bat: BatPose = { grip: new Vector3(), dir: new Vector3(), face: new Vector3() };
    batterPose({ backlift: 0, stroke: null, leave: 0, look: g2t(0, 1, 10) }, newSpecBuf(), sk, bat);
    return sk;
  };

  it("wears his own shirt texture on his torso, and a plain shirt in the team colour without one", () => {
    // No real canvas in the test browser: the face, grille and pad pictures are simply left off.
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    const people = new People(4);
    const sk = posedBatter();
    const kit = battingKit(teamByCode("HYD"));
    const shirt = new Texture();
    const withShirt = { ...lookFromKit(kit), jersey: shirt };
    const plain = lookFromKit(kit);
    people.begin();
    people.add(sk, withShirt);
    people.add(sk, plain);
    people.end();
    const torsos = people.group.children.filter((c): c is Mesh => c instanceof Mesh && !(c instanceof InstancedMesh));
    expect(torsos).toHaveLength(2);
    const [a, b] = torsos.map((t) => t.material as MeshStandardMaterial);
    expect(a!.map).toBe(shirt);
    expect(a!.color.getHex()).toBe(0xffffff);
    expect(b!.map).toBeNull();
    expect(b!.color.getHex()).toBe(new Color(kit.shirt).getHex());

    // Next frame, one player fewer: the spare torso is hidden, not left standing.
    people.begin();
    people.add(sk, plain);
    people.end();
    expect(torsos.filter((t) => t.visible)).toHaveLength(1);
    people.dispose();
  });

  it("maps the shirt by height up the body, so the collar is at the shoulders and the hem at the waist", () => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    const people = new People(1);
    people.begin();
    people.add(posedBatter(), lookFromKit(battingKit(teamByCode("HYD"))));
    people.end();
    const torso = people.group.children.find((c): c is Mesh => c instanceof Mesh && !(c instanceof InstancedMesh))!;
    const pos = torso.geometry.getAttribute("position");
    const uv = torso.geometry.getAttribute("uv");
    for (let i = 0; i < pos.count; i++) expect(uv.getY(i)).toBeCloseTo(Math.min(1, pos.getY(i)), 6);
    people.dispose();
  });

  it("gives each player the face he was given, one head each", () => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    const people = new People(4);
    const heads = (people as unknown as { heads: Array<{ mesh: InstancedMesh }> }).heads;
    expect(heads).toHaveLength(FACE_KINDS);
    const look = lookFromKit(battingKit(teamByCode("HYD")));
    people.begin();
    people.add(posedBatter(), { ...look, face: 2 });
    people.add(posedBatter(), { ...look, face: 2 });
    people.add(posedBatter(), { ...look, face: 0, hairStyle: "bald" });
    people.end();
    expect(heads.map((h) => h.mesh.count)).toEqual([1, 0, 2, 0]);
    people.dispose();
  });
});
