import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { CHEER_RANK, FanCam, cheerCaption, fansOf, type Cheer } from "@/features/play/games/cricket/ArenaFans";
import { cheeringHop, cheeringPose } from "@/features/play/games/cricket/broadcast";
import { DEFAULT_PREFS } from "@/features/play/games/cricket/prefs";
import { teamByCode } from "@/features/play/games/cricket/teams";
import type { Pose } from "@/features/play/games/cricket/human";

/*
  20 December 2026: "fans celebrations and payer celebartions". The fan cam
  (the side's fans, for a moment, after a four, a six, a wicket or a
  milestone), and the fielding side's arms up after a wicket.
*/

const HYD = teamByCode("HYD");
const AUS = teamByCode("AUS");

describe("the fan cam", () => {
  it("names the fans: a league side by its shirt's word, a country by its name", () => {
    expect(fansOf(HYD)).toBe("Pearls");
    expect(fansOf(AUS)).toBe("Australia");
  });

  it("says what happened", () => {
    expect(cheerCaption({ kind: "four", team: HYD })).toBe("Pearls fans love that one");
    expect(cheerCaption({ kind: "six", team: AUS })).toBe("Australia fans are on their feet!");
    expect(cheerCaption({ kind: "wicket", team: HYD })).toBe("Pearls fans go wild!");
    expect(cheerCaption({ kind: "fifty", team: HYD, batter: "RAO" })).toBe("Standing ovation for RAO");
    expect(cheerCaption({ kind: "hundred", team: HYD, batter: "RAO" })).toBe("A hundred for RAO! The ground is up");
    expect(cheerCaption({ kind: "hundred", team: HYD, batter: "RAO", placard: "150" })).toBe("150 for RAO! The ground is up");
  });

  it("a milestone beats the boundary that brought it up", () => {
    expect(CHEER_RANK.fifty).toBeGreaterThan(CHEER_RANK.four);
    expect(CHEER_RANK.hundred).toBeGreaterThan(CHEER_RANK.six);
  });

  it("draws the side's fans with placards that say it, and a caption for screen readers", () => {
    const cheer: Cheer = { kind: "six", team: HYD, id: 1 };
    const { container } = render(<FanCam cheer={cheer} />);
    expect(screen.getByRole("img", { name: "Fan cam: Pearls fans are on their feet!" })).toBeTruthy();
    const placards = [...container.querySelectorAll(".cp-fan__card text")].map((t) => t.textContent);
    expect(placards.length).toBeGreaterThan(0);
    expect(new Set(placards)).toEqual(new Set(["6"]));
    // In the side's colours.
    expect([...container.querySelectorAll(".cp-fan rect")].some((r) => r.getAttribute("fill") === HYD.shirt)).toBe(true);
    expect(container.querySelectorAll(".cp-fan__flag").length).toBeGreaterThan(0);
  });

  it("can be turned off in the settings, and is on at first", () => {
    expect(DEFAULT_PREFS.fanCam).toBe(true);
  });
});

describe("the fielding side celebrates a wicket (2D)", () => {
  const READY: Pose = { lThigh: 0.25, lKnee: 0.45, rThigh: 0.25, rKnee: 0.45, lArm: -0.25, lElbow: 0.7, rArm: 0.25, rElbow: -0.7, lean: 0, crouch: 0.15, facing: 1 };

  it("stands up with both arms in the air", () => {
    const p = cheeringPose(READY, 1.2, 3);
    expect(p.crouch).toBe(0);
    // Arms from straight down: past 140 degrees is above the shoulders.
    expect(Math.abs(p.lArm)).toBeGreaterThan(2.4);
    expect(Math.abs(p.rArm)).toBeGreaterThan(2.4);
    expect(p.lArm).toBeLessThan(0);
    expect(p.rArm).toBeGreaterThan(0);
    expect(p.facing).toBe(READY.facing);
  });

  it("jumps a little now and then, never more than 15 cm, each man on his own beat", () => {
    const hops = Array.from({ length: 200 }, (_, k) => cheeringHop(k * 0.02, 0));
    expect(Math.max(...hops)).toBeLessThanOrEqual(0.15);
    expect(Math.min(...hops)).toBe(0);
    // Two men over the same second: not in step.
    const a = Array.from({ length: 50 }, (_, k) => cheeringHop(k * 0.02, 0));
    const b = Array.from({ length: 50 }, (_, k) => cheeringHop(k * 0.02, 4));
    expect(a.some((h, k) => Math.abs(h - b[k]!) > 0.02)).toBe(true);
  });
});
