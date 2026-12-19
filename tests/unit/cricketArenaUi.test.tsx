import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ArenaMenu, BowlingControls, InningsBreak, METER_PERIOD_MS, PausePanel, ScoreStrip, TossPanel, meterAccuracy, meterPosition, type BowlPlan } from "@/features/play/games/cricket/ArenaUi";
import { loadProgress, readWithProgress, setLoadProgress, subscribeLoadProgress } from "@/features/play/games/cricket/loadProgress";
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
  it("the menu offers the five formats, the levels, day or night, the picture and Play", () => {
    const onFormat = vi.fn();
    const onPlay = vi.fn();
    const onNight = vi.fn();
    const onPicture = vi.fn();
    const { rerender } = render(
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
        night={false}
        onNight={onNight}
        picture="auto"
        pictureOk={true}
        onPicture={onPicture}
        onPlay={onPlay}
        onGuide={() => undefined}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: "🌙 Night, under lights" }));
    expect(onNight).toHaveBeenCalledWith(true);
    expect(screen.getByRole("button", { name: "☀️ Day" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "2D" }));
    expect(onPicture).toHaveBeenCalledWith("2d");
    const formats = screen.getByRole("group", { name: "Match format" });
    expect([...formats.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["1", "2", "5", "10", "20"]);
    expect(screen.getByRole("button", { name: "2" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "20" }));
    expect(onFormat).toHaveBeenCalledWith(20);
    fireEvent.click(screen.getByRole("button", { name: "▶ Play match" }));
    expect(onPlay).toHaveBeenCalled();

    // A device without 3D isn't offered a picture quality it can't have.
    rerender(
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
        night={true}
        onNight={onNight}
        picture="2d"
        pictureOk={false}
        onPicture={onPicture}
        onPlay={onPlay}
        onGuide={() => undefined}
      />
    );
    expect(screen.queryByRole("group", { name: "Picture quality" })).toBeNull();
    expect(screen.getByRole("button", { name: "🌙 Night, under lights" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("paused: resume, the guide, a fresh start or the other games", () => {
    const calls: string[] = [];
    render(<PausePanel line="HYD 24/1 in 1.2 overs." onResume={() => calls.push("resume")} onGuide={() => calls.push("guide")} onRestart={() => calls.push("restart")} onQuit={() => calls.push("quit")} />);
    expect(screen.getByRole("dialog", { name: "Paused" })).toBeTruthy();
    expect(screen.getByText("HYD 24/1 in 1.2 overs.")).toBeTruthy();
    for (const name of ["▶ Resume", "How to play", "Restart the match", "Back to all games"]) fireEvent.click(screen.getByRole("button", { name }));
    expect(calls).toEqual(["resume", "guide", "restart", "quit"]);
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

describe("loading the players", () => {
  it("reports the share read, and puts a body together that came in pieces", async () => {
    const bytes = new Uint8Array(1000).map((_, i) => i % 251);
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let i = 0; i < 1000; i += 300) controller.enqueue(bytes.slice(i, i + 300));
        controller.close();
      },
    });
    const shares: number[] = [];
    const buf = await readWithProgress(new Response(stream, { headers: { "content-length": "1000" } }), (s) => shares.push(s));
    expect(new Uint8Array(buf)).toEqual(bytes);
    expect(shares.slice(0, -1).every((s, i, all) => s < 1 && (i === 0 || s >= all[i - 1]!))).toBe(true);
    expect(shares.at(-1)).toBe(1);
  });

  it("copes with a wrong length (a compressed answer)", async () => {
    const bytes = new Uint8Array(500).fill(7);
    const buf = await readWithProgress(new Response(bytes, { headers: { "content-length": "200" } }), () => undefined);
    expect(new Uint8Array(buf)).toEqual(bytes);
  });

  it("tells the game how far it has got", () => {
    const seen: Array<number | null> = [];
    const off = subscribeLoadProgress((p) => seen.push(p));
    setLoadProgress(0.5);
    setLoadProgress(2);
    setLoadProgress(null);
    off();
    setLoadProgress(0.3);
    expect(seen).toEqual([0.5, 1, null]);
    expect(loadProgress()).toBe(0.3);
  });
});

describe("loading the players, odd answers", () => {
  it("a body shorter than its length header gives just the bytes that came", async () => {
    const bytes = new Uint8Array(120).fill(3);
    const buf = await readWithProgress(new Response(bytes, { headers: { "content-length": "400" } }), () => undefined);
    expect(buf.byteLength).toBe(120);
  });

  it("an overflow after a chunk that fit keeps the order", async () => {
    const bytes = new Uint8Array(900).map((_, i) => i % 199);
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes.slice(0, 300));
        controller.enqueue(bytes.slice(300, 700));
        controller.enqueue(bytes.slice(700));
        controller.close();
      },
    });
    const buf = await readWithProgress(new Response(stream, { headers: { "content-length": "500" } }), () => undefined);
    expect(new Uint8Array(buf)).toEqual(bytes);
  });
});
