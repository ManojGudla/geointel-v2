import { afterEach, describe, expect, it } from "vitest";
import {
  MAX_RUNS_PER_OVER,
  challengeAfter,
  challengeFromAddress,
  challengeLink,
  challengeResult,
  challengeWords,
  forgetChallengeInAddress,
  isChallenge,
  parseChallenge,
  type Challenge,
} from "../../src/features/play/games/cricket/challenge";
import { CRICKET_URL } from "../../src/features/play/playLinks";
import { MAX_OVERS, MIN_OVERS } from "../../src/features/play/games/cricket/arena";
import { buildShareText, PLAY_URL } from "../../src/features/play/share";
import { clearMatch, loadMatch, saveMatch, type SavedMatch } from "../../src/features/play/games/cricket/savedMatch";

/*
  "Challenge a friend" (29 December 2026). A shared cricket result linked to
  the map's home page, so a friend who tapped it never reached the game. Now
  a finished innings becomes a link with the chase in it, and the link opens
  Cricket Arena with that chase on the menu. These tests hold the link to
  what it says: the numbers that go in come back out, nothing that doesn't
  add up is offered, and the line asking someone to play says what happened.
*/

const C: Challenge = { target: 155, overs: 5, level: "normal" };

describe("reading a challenge from a link", () => {
  it("reads the chase, the overs and the level", () => {
    expect(parseChallenge("?chase=155&overs=5&level=normal")).toEqual(C);
    expect(parseChallenge("chase=31&overs=2&level=Easy")).toEqual({ target: 31, overs: 2, level: "easy" });
  });

  it("keeps the player's own level when the link has none, or one that isn't a level", () => {
    expect(parseChallenge("?chase=155&overs=5")).toEqual({ target: 155, overs: 5 });
    expect(parseChallenge("?chase=155&overs=5&level=pro")).toEqual({ target: 155, overs: 5 });
  });

  it("turns away overs this game doesn't play", () => {
    expect(parseChallenge(`?chase=10&overs=${MIN_OVERS - 1}`)).toBeNull();
    expect(parseChallenge(`?chase=10&overs=${MAX_OVERS + 1}`)).toBeNull();
    expect(parseChallenge(`?chase=10&overs=${MIN_OVERS}`)).not.toBeNull();
    expect(parseChallenge(`?chase=10&overs=${MAX_OVERS}`)).not.toBeNull();
  });

  it("turns away a target nobody could chase, and anything that isn't a whole number", () => {
    expect(parseChallenge(`?chase=${2 * MAX_RUNS_PER_OVER}&overs=2`)).not.toBeNull();
    expect(parseChallenge(`?chase=${2 * MAX_RUNS_PER_OVER + 1}&overs=2`)).toBeNull();
    for (const bad of ["0", "-5", "15.5", "15a", "", "99999", "1e3"]) expect(parseChallenge(`?chase=${bad}&overs=5`), bad).toBeNull();
    expect(parseChallenge("?overs=5")).toBeNull();
    expect(parseChallenge("?chase=155")).toBeNull();
    expect(parseChallenge("")).toBeNull();
  });

  it("only on Cricket Arena's own page", () => {
    const search = "?chase=155&overs=5&level=normal";
    expect(challengeFromAddress({ pathname: "/play/cricket", search })).toEqual(C);
    expect(challengeFromAddress({ pathname: "/play/cricket/", search })).toEqual(C);
    expect(challengeFromAddress({ pathname: "/", search })).toBeNull();
    expect(challengeFromAddress({ pathname: "/play", search })).toBeNull();
  });

  it("holds a saved challenge to the same rules", () => {
    expect(isChallenge(C)).toBe(true);
    expect(isChallenge({ target: 155, overs: 5 })).toBe(true);
    expect(isChallenge({ target: 155, overs: 5, level: "pro" })).toBe(false);
    expect(isChallenge({ target: 155.5, overs: 5 })).toBe(false);
    expect(isChallenge({ target: 155, overs: 30 })).toBe(false);
    expect(isChallenge(null)).toBe(false);
  });
});

describe("the link a challenge travels in", () => {
  it("opens Cricket Arena's page, and reads back as the same challenge", () => {
    const link = challengeLink(C);
    expect(link).toBe(`${CRICKET_URL}?chase=155&overs=5&level=normal`);
    const url = new URL(link);
    expect(url.pathname).toBe("/play/cricket");
    expect(parseChallenge(url.search)).toEqual(C);
  });

  it("leaves the level out when it has none", () => {
    expect(challengeLink({ target: 40, overs: 2 })).toBe(`${CRICKET_URL}?chase=40&overs=2`);
  });

  it("is put in words the same way everywhere", () => {
    expect(challengeWords(C)).toBe("155 in 5 overs on Normal");
    expect(challengeWords({ target: 40, overs: 2 })).toBe("40 in 2 overs");
  });

  it("goes after the invitation, at the end of the shared text", () => {
    const text = buildShareText({ gameTitle: "Cricket Arena", headline: "HYD 154/3 in 5 overs", score: 154, invite: "Can you beat my 154? Chase 155 in 5 overs on Normal.", url: challengeLink(C) });
    const lines = text.split("\n");
    expect(lines.at(-2)).toBe("Can you beat my 154? Chase 155 in 5 overs on Normal.");
    expect(lines.at(-1)).toBe(challengeLink(C));
    // Every other game's text is as it was: the site's address, last.
    expect(buildShareText({ gameTitle: "Quiz", headline: "8 of 10", score: 800 }).split("\n").at(-1)).toBe(PLAY_URL);
  });
});

describe("taking the challenge out of the address", () => {
  afterEach(() => window.history.replaceState(null, "", "/"));

  it("removes the chase and keeps anything else in the query", () => {
    window.history.replaceState(null, "", "/play/cricket?chase=155&overs=5&level=normal&utm_source=linkedin");
    forgetChallengeInAddress();
    expect(window.location.pathname).toBe("/play/cricket");
    expect(window.location.search).toBe("?utm_source=linkedin");
  });

  it("changes nothing when there is no challenge in it", () => {
    window.history.replaceState(null, "", "/play/cricket?utm_source=linkedin");
    forgetChallengeInAddress();
    expect(window.location.search).toBe("?utm_source=linkedin");
  });
});

describe("what a finished match passes on", () => {
  const base = { overs: 5, level: "normal" as const, superOver: false };

  it("your innings with no target: one more than your score", () => {
    const pass = challengeAfter({ ...base, mode: "bat", outcome: "won", setScore: 154 });
    expect(pass?.challenge).toEqual(C);
    expect(pass?.invite).toBe("Can you beat my 154? Chase 155 in 5 overs on Normal.");
  });

  it("a chase: the target you faced, with what happened", () => {
    const first = { batting: "ai" as const, runs: 154 };
    expect(challengeAfter({ ...base, mode: "bat", outcome: "won", firstInnings: first })).toEqual({ challenge: C, invite: "I chased 155 in 5 overs on Normal. Can you?" });
    expect(challengeAfter({ ...base, mode: "match", outcome: "lost", firstInnings: first })?.invite).toBe("I couldn't chase 155 in 5 overs on Normal. Can you?");
    expect(challengeAfter({ ...base, mode: "bat", outcome: "tied", firstInnings: first })?.invite).toBe("I tied chasing 155 in 5 overs on Normal. Can you win it?");
  });

  it("a match where you batted first: one more than your score, whoever won", () => {
    for (const outcome of ["won", "lost", "tied"] as const) {
      expect(challengeAfter({ ...base, mode: "match", outcome, firstInnings: { batting: "user", runs: 154 } })).toEqual({ challenge: C, invite: "Can you beat my 154? Chase 155 in 5 overs on Normal." });
    }
  });

  it("nothing from a bowling innings: the score you bowled at wasn't your batting", () => {
    expect(challengeAfter({ ...base, mode: "bowl", outcome: "won", firstInnings: { batting: "user", runs: 154 } })).toBeNull();
  });

  it("nothing from a Super Over", () => {
    expect(challengeAfter({ ...base, superOver: true, mode: "match", outcome: "won", firstInnings: { batting: "ai", runs: 154 } })).toBeNull();
  });

  it("a challenge you played: the same one, passed on", () => {
    const own: Challenge = { target: 60, overs: 2 };
    expect(challengeAfter({ ...base, mode: "bat", outcome: "lost", challenge: own })).toEqual({ challenge: own, invite: "I couldn't chase 60 in 2 overs. Can you?" });
  });
});

describe("how a challenge went", () => {
  const innings = { totalBalls: 30, maxWickets: 3 };

  it("won: by the wickets left, with the balls to spare", () => {
    expect(challengeResult(C, { ...innings, runs: 156, wickets: 1, ballsBowled: 28 })).toEqual({ outcome: "won", headline: "Challenge won by 2 wickets, with 2 balls to spare" });
    expect(challengeResult(C, { ...innings, runs: 155, wickets: 2, ballsBowled: 29 }).headline).toBe("Challenge won by 1 wicket, with 1 ball to spare");
    expect(challengeResult(C, { ...innings, runs: 158, wickets: 0, ballsBowled: 30 }).headline).toBe("Challenge won by 3 wickets, off the last ball");
  });

  it("level on the score it set: tied", () => {
    expect(challengeResult(C, { ...innings, runs: 154, wickets: 3, ballsBowled: 24 })).toEqual({ outcome: "tied", headline: "Challenge tied on 154" });
  });

  it("short: lost by the runs between", () => {
    expect(challengeResult(C, { ...innings, runs: 140, wickets: 3, ballsBowled: 22 })).toEqual({ outcome: "lost", headline: "Challenge lost by 14 runs" });
    expect(challengeResult(C, { ...innings, runs: 153, wickets: 1, ballsBowled: 30 }).headline).toBe("Challenge lost by 1 run");
  });
});

describe("a challenge left half-played", () => {
  afterEach(() => clearMatch());

  const match = (challenge?: unknown): Omit<SavedMatch, "v" | "savedAt"> => ({
    mode: "bat",
    chase: true,
    format: 5,
    difficulty: "normal",
    teamCode: "HYD",
    matchSeed: 1,
    innings: 0,
    userBats: true,
    state: { runs: 24, wickets: 1, ballsBowled: 8, totalBalls: 30, maxWickets: 3, target: 155, history: [] },
    cards: [null],
    firstInnings: null,
    toss: null,
    ...(challenge === undefined ? {} : { challenge: challenge as Challenge }),
  });

  it("is resumed with its target", () => {
    saveMatch(match(C));
    const back = loadMatch();
    expect(back?.challenge).toEqual(C);
    expect(back?.state.target).toBe(155);
  });

  it("is not resumed with a challenge that no longer adds up", () => {
    saveMatch(match({ target: 155, overs: 99 }));
    expect(loadMatch()).toBeNull();
  });

  it("leaves a match that was never a challenge as it was", () => {
    saveMatch(match());
    const back = loadMatch();
    expect(back).not.toBeNull();
    expect(back?.challenge).toBeUndefined();
  });
});
