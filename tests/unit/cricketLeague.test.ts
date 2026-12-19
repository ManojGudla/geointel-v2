import { describe, expect, it } from "vitest";
import {
  DEFAULT_TEAM,
  LEAGUE_NAME,
  LEAGUE_TEAMS,
  NATIONAL_TEAMS,
  TEAMS,
  battingKit,
  fieldingKit,
  jerseyOf,
  teamByCode,
} from "@/features/play/games/cricket/teams";

/*
  The game's own T20 league (19 December 2026: "it should look like a ipl
  teams and real Jersey"). The IPL's team names, badges, kits and sponsors
  are trademarks we have no licence for, so the league is our own: city
  sides with names, badges and patterned kits of their own. These tests
  keep it that way.
*/

// Names of real franchises (current and former), which the league must not use.
const REAL_FRANCHISES = [
  "Mumbai Indians",
  "Chennai Super Kings",
  "Royal Challengers",
  "Kolkata Knight Riders",
  "Delhi Capitals",
  "Delhi Daredevils",
  "Sunrisers",
  "Rajasthan Royals",
  "Punjab Kings",
  "Kings XI",
  "Lucknow Super Giants",
  "Gujarat Titans",
  "Gujarat Lions",
  "Deccan Chargers",
  "Kochi Tuskers",
  "Pune Warriors",
  "Rising Pune",
];
const REAL_WORDS = ["Indians", "Super Kings", "Knight Riders", "Royals", "Capitals", "Daredevils", "Titans", "Giants", "Chargers", "Challengers", "Sunrisers"];

describe("the maNOWj T20 League", () => {
  it("has eight city sides with codes of their own", () => {
    expect(LEAGUE_TEAMS).toHaveLength(8);
    const codes = TEAMS.map((t) => t.code);
    expect(new Set(codes).size).toBe(codes.length);
    for (const t of LEAGUE_TEAMS) expect(t.league).toBe(true);
    for (const t of NATIONAL_TEAMS) expect(t.league).toBeFalsy();
  });

  it("borrows no real franchise's name, nor the IPL's", () => {
    expect(LEAGUE_NAME).not.toMatch(/\bIPL\b|Indian Premier League/i);
    for (const t of LEAGUE_TEAMS) {
      for (const real of REAL_FRANCHISES) expect(t.name.toLowerCase()).not.toContain(real.toLowerCase());
      for (const word of REAL_WORDS) expect(t.name).not.toContain(word);
      expect(`${t.name} ${t.wordmark}`).not.toMatch(/\bIPL\b/);
    }
  });

  it("starts a new player as the home side, Hyderabad", () => {
    expect(DEFAULT_TEAM).toBe("HYD");
    expect(teamByCode(DEFAULT_TEAM).name).toBe("Hyderabad Pearls");
    expect(teamByCode(DEFAULT_TEAM).league).toBe(true);
  });

  it("gives every league side a kit of its own: pattern, chest word and badge, all different", () => {
    const patterns = new Set<string>();
    const badges = new Set<string>();
    for (const t of LEAGUE_TEAMS) {
      expect(t.shirt).toMatch(/^#[0-9a-f]{6}$/i);
      expect(t.shirtDark).toMatch(/^#[0-9a-f]{6}$/i);
      expect(t.trim).toMatch(/^#[0-9a-f]{6}$/i);
      expect(t.wordmark).toBeTruthy();
      expect(t.name.toUpperCase()).toContain(t.wordmark!);
      patterns.add(t.pattern!);
      badges.add(t.badge!);
    }
    expect(patterns.size).toBe(LEAGUE_TEAMS.length);
    expect(badges.size).toBe(LEAGUE_TEAMS.length);
  });

  it("dresses both sides in their jerseys, and countries in a plain one with their name across the chest", () => {
    const hyd = teamByCode("HYD");
    expect(battingKit(hyd).jersey).toEqual({ pattern: "pinstripe", wordmark: "PEARLS", badge: "pearl", code: "HYD" });
    expect(fieldingKit(teamByCode("VIZ")).jersey).toMatchObject({ pattern: "waves", wordmark: "TIDES", code: "VIZ" });
    expect(jerseyOf(teamByCode("IND"))).toEqual({ pattern: "gradient", wordmark: "INDIA", badge: "star", code: "IND" });
  });
});
