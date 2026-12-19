import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ArenaMenu, BowlingControls, InningsBreak, METER_PERIOD_MS, ScoreStrip, TossPanel, meterAccuracy, meterPosition, type BowlPlan } from "@/features/play/games/cricket/ArenaUi";
import { newScorecard, recordBall } from "@/features/play/games/cricket/arena";
import { squadPrints } from "@/features/play/games/cricket/squad";

afterEach(cleanup);

describe("the bowling accuracy needle", () => {
  it("starts at the left end, crosses the middle a quarter of the way through, and comes back", () => {
    expect(meterPosition(0)).toBeCloseTo(0, 6);
    expect(meterPosition(METER_PERIOD_MS / 4)).toBeCloseTo(0.5, 6);
    expect(meterPosition(METER_PERIOD_MS / 2)).toBeCloseTo(1, 6);
    expect(meterPosition((3 * METER_PERIOD_MS) / 4)).toBeCloseTo(0.5, 6);
    expect(meterPosition(METER_PERIOD_MS)).toBeCloseTo(0, 6);
  });

  it("is a perfect ball in the middle and a wild one at either end", () => {
    expect(meterAccuracy(METER_PERIOD_MS / 4)).toBeCloseTo(1, 6);
    expect(meterAccuracy(0)).toBeCloseTo(0, 6);
    expect(meterAccuracy(METER_PERIOD_MS / 2)).toBeCloseTo(0, 6);
    // The green zone drawn on the bar (40% to 60%) is 80% accuracy or better.
    for (let t = 0; t < METER_PERIOD_MS; t += 7) {
      const pos = meterPosition(t);
      if (pos >= 0.4 && pos <= 0.6) expect(meterAccuracy(t)).toBeGreaterThanOrEqual(0.8 - 1e-9);
      else expect(meterAccuracy(t)).toBeLessThan(0.8 + 1e-9);
    }
  });
});

const TEAM = { code: "HYD", name: "Hyderabad Pearls", shirt: "#0d6e66" };
const OPP = { code: "DEL", name: "Delhi Comets", shirt: "#1d1a6e" };

describe("the Cricket Arena screens", () => {
  it("the menu offers the five formats, the levels and Play", () => {
    const onFormat = vi.fn();
    const onPlay = vi.fn();
    render(
      <ArenaMenu
        team={TEAM}
        opponent={OPP}
        format={2}
        difficulty="easy"
        difficulties={["easy", "normal", "hard"]}
        difficultyLabel={{ easy: "Easy", normal: "Normal", hard: "Hard" }}
        onFormat={onFormat}
        onDifficulty={() => undefined}
        onTeam={() => undefined}
        onPlay={onPlay}
        onGuide={() => undefined}
      />
    );
    const formats = screen.getByRole("group", { name: "Match format" });
    expect([...formats.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["1", "2", "5", "10", "20"]);
    expect(screen.getByRole("button", { name: "2" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "20" }));
    expect(onFormat).toHaveBeenCalledWith(20);
    fireEvent.click(screen.getByRole("button", { name: "▶ Play match" }));
    expect(onPlay).toHaveBeenCalled();
  });

  it("the toss: call it, then choose if you won, or go on with their choice if you lost", () => {
    const onCall = vi.fn();
    const { rerender } = render(<TossPanel team={TEAM} opponent={OPP} toss={null} onCall={onCall} onChoose={() => undefined} onContinue={() => undefined} />);
    fireEvent.click(screen.getByRole("button", { name: "Tails" }));
    expect(onCall).toHaveBeenCalledWith("tails");

    const onChoose = vi.fn();
    rerender(<TossPanel team={TEAM} opponent={OPP} toss={{ call: "tails", landed: "tails", winner: "user", choice: "bat" }} onCall={onCall} onChoose={onChoose} onContinue={() => undefined} />);
    expect(screen.getByText("You won the toss")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "🎯 Bowl first" }));
    expect(onChoose).toHaveBeenCalledWith("bowl");

    const onContinue = vi.fn();
    rerender(<TossPanel team={TEAM} opponent={OPP} toss={{ call: "heads", landed: "tails", winner: "ai", choice: "bat" }} onCall={onCall} onChoose={onChoose} onContinue={onContinue} />);
    expect(screen.getByText("Delhi Comets won the toss")).toBeTruthy();
    expect(screen.getByText(/DEL chose to bat first/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "▶ Bowl at DEL" }));
    expect(onContinue).toHaveBeenCalled();
  });

  it("bowling: the bowler, the line (off side on the left) and the length, then BOWL and RELEASE", () => {
    const plan: BowlPlan = { bowler: "pace", length: "good", aim: "off" };
    const onPlan = vi.fn();
    const onBowl = vi.fn();
    const { rerender } = render(<BowlingControls plan={plan} onPlan={onPlan} meterAt={null} onBowl={onBowl} busy={false} lastAccuracy={null} />);
    const line = screen.getByRole("radiogroup", { name: "Line" });
    expect([...line.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Off", "Stumps", "Leg"]);
    fireEvent.click(screen.getByRole("radio", { name: "Yorker" }));
    expect(onPlan).toHaveBeenCalledWith({ ...plan, length: "yorker" });
    fireEvent.click(screen.getByRole("radio", { name: /Spin/ }));
    expect(onPlan).toHaveBeenCalledWith({ ...plan, bowler: "spin" });
    fireEvent.click(screen.getByRole("button", { name: "BOWL" }));
    expect(onBowl).toHaveBeenCalledTimes(1);

    rerender(<BowlingControls plan={plan} onPlan={onPlan} meterAt={1000} onBowl={onBowl} busy={false} lastAccuracy={null} />);
    expect(screen.getByRole("button", { name: "RELEASE" })).toBeTruthy();
    expect(screen.getByText("Press again as the needle crosses the green.")).toBeTruthy();

    rerender(<BowlingControls plan={plan} onPlan={onPlan} meterAt={null} onBowl={onBowl} busy={true} lastAccuracy={0.83} />);
    expect((screen.getByRole("button", { name: "BOWL" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("Last ball: 83% accurate.")).toBeTruthy();
  });

  it("under the score: the striker, the other batter and the bowler's figures", () => {
    let card = newScorecard(squadPrints("HYD", 11), squadPrints("DEL", 11));
    card = recordBall(card, { runs: 4, kind: "legal", wicket: false }, 1);
    card = recordBall(card, { runs: 1, kind: "legal", wicket: false }, 2);
    render(<ScoreStrip card={card} />);
    const strip = screen.getByLabelText("Batters and bowler");
    const opener = card.batters[0]!.name;
    const other = card.batters[1]!.name;
    // After the single the other opener is on strike.
    expect(strip.querySelector(".cp-strip__bat.is-on")!.textContent).toContain(`${other}*`);
    expect(strip.textContent).toContain(`${opener} 5 (2)`);
    expect(strip.querySelector(".cp-strip__bowl")!.textContent).toBe(`${card.bowlers[0]!.name} 0.2-0-5-0`);
  });

  it("the innings break says what the chase needs", () => {
    const onStart = vi.fn();
    render(<InningsBreak line="Hyderabad Pearls 13/1 in 1.0 overs." detail="Delhi Comets need 14 to win off 6 balls." action="Bowl at DEL" onStart={onStart} />);
    expect(screen.getByText("Delhi Comets need 14 to win off 6 balls.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "▶ Bowl at DEL" }));
    expect(onStart).toHaveBeenCalled();
  });
});
