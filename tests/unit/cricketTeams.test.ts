import { describe, expect, it } from "vitest";
import { DEFAULT_TEAM, LEAGUE_TEAMS, NATIONAL_TEAMS, TEAMS, battingKit, fieldingKit, opponentFor, teamByCode } from "../../src/features/play/games/cricket/teams";
import { readableOn } from "../../src/features/play/games/cricket/CricketPro";

describe("cricket teams (17 December 2026: 'feel like real game')", () => {
  it("never puts you up against your own side, and varies the opponent within its group", () => {
    // 19 December 2026: league sides play league sides, countries play countries.
    for (const team of TEAMS) {
      const group = team.league ? LEAGUE_TEAMS : NATIONAL_TEAMS;
      const seen = new Set<string>();
      for (let seed = 0; seed < 40; seed++) {
        const opponent = opponentFor(team.code, seed);
        expect(opponent.code).not.toBe(team.code);
        expect(group.map((t) => t.code)).toContain(opponent.code);
        seen.add(opponent.code);
      }
      expect(seen.size).toBe(group.length - 1);
    }
  });

  it("dresses each side in its own colours", () => {
    const india = teamByCode("IND");
    expect(battingKit(india)).toMatchObject({ shirt: india.shirt, head: "helmet", pads: true });
    expect(fieldingKit(teamByCode("AUS"))).toMatchObject({ shirt: "#f2c200", head: "cap" });
    // An unknown code falls back to the home side, Hyderabad, the default for a new player.
    expect(teamByCode("XYZ").code).toBe(DEFAULT_TEAM);
    expect(DEFAULT_TEAM).toBe("HYD");
  });

  it("writes the team code in black or white, whichever reads on the colour", () => {
    expect(readableOn("#f2c200")).toBe("#0b0b14");
    expect(readableOn("#1b1b1f")).toBe("#ffffff");
    for (const team of TEAMS) {
      const text = readableOn(team.shirt);
      expect(["#0b0b14", "#ffffff"]).toContain(text);
    }
  });
});
