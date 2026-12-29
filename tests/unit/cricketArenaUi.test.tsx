import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { SettingsDialog } from "@/features/play/games/cricket/ArenaSetup";
import { DEFAULT_PREFS } from "@/features/play/games/cricket/prefs";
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
    // The green zone drawn on the bar (40% to 60%) is 95% accuracy or better, and less outside it.
    for (let t = 0; t < METER_PERIOD_MS; t += 7) {
      const pos = meterPosition(t);
      if (pos >= 0.4 && pos <= 0.6) expect(meterAccuracy(t)).toBeGreaterThanOrEqual(0.95 - 1e-9);
      else expect(meterAccuracy(t)).toBeLessThan(0.95 + 1e-9);
    }
    // The green lasts about an eighth of a second each time the needle crosses it.
    let inGreen = 0;
    for (let t = 0; t < METER_PERIOD_MS / 2; t += 1) if (Math.abs(meterPosition(t) - 0.5) <= 0.1) inGreen++;
    expect(inGreen).toBeGreaterThan(115);
  });
});

const TEAM = { code: "HYD", name: "Hyderabad Pearls", shirt: "#0d6e66" };
const OPP = { code: "DEL", name: "Delhi Comets", shirt: "#1d1a6e" };

describe("the Cricket Arena screens", () => {
  const menu = (over: Partial<Parameters<typeof ArenaMenu>[0]> = {}) => (
    <ArenaMenu
      team={TEAM}
      opponent={OPP}
      mode="match"
      onMode={() => undefined}
      chase={true}
      onChase={() => undefined}
      par={15}
      format={2}
      difficulty="easy"
      difficulties={["easy", "normal", "hard"]}
      difficultyLabel={{ easy: "Easy", normal: "Normal", hard: "Hard" }}
      onFormat={() => undefined}
      onDifficulty={() => undefined}
      onTeam={() => undefined}
      onOpponent={() => undefined}
      conditions="☀️ Day · any pitch · any sky"
      onSettings={() => undefined}
      onRecords={() => undefined}
      onPlay={() => undefined}
      onGuide={() => undefined}
      {...over}
    />
  );

  it("the menu: three ways to play, batting with or without a target, and 2 to 20 overs", () => {
    const onMode = vi.fn();
    const onChase = vi.fn();
    const onFormat = vi.fn();
    const onPlay = vi.fn();
    const { rerender } = render(menu({ onMode, onChase, onFormat, onPlay }));
    const modes = screen.getByRole("radiogroup", { name: "How to play" });
    expect([...modes.querySelectorAll("b")].map((b) => b.textContent)).toEqual(["🏏 Batting", "🎯 Bowling", "🪙 Both"]);
    expect(screen.getByRole("radio", { name: /Both/ }).getAttribute("aria-checked")).toBe("true");
    // Only batting asks about a target.
    expect(screen.queryByRole("group", { name: "Target" })).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: /Batting/ }));
    expect(onMode).toHaveBeenCalledWith("bat");
    expect(screen.getByRole("button", { name: "▶ Play: toss the coin" })).toBeTruthy();
    rerender(menu({ mode: "bat", chase: false, onMode, onChase, onFormat, onPlay }));
    expect(screen.getByRole("group", { name: "Target" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "With a target" }));
    expect(onChase).toHaveBeenCalledWith(true);
    // With no target, par is the mark.
    expect(screen.getByText(/Par for 2 overs on Easy: 15/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "▶ Play: set a score" }));
    expect(onPlay).toHaveBeenCalled();
    // Overs: a stepper from 2 to 20, and quick picks.
    expect((screen.getByRole("button", { name: "One over fewer" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "One over more" }));
    expect(onFormat).toHaveBeenCalledWith(3);
    const formats = screen.getByRole("group", { name: "Match format" });
    expect([...formats.querySelectorAll(".cp-overs__quick button")].map((b) => b.textContent)).toEqual(["2", "5", "10", "20"]);
    fireEvent.click(screen.getByRole("button", { name: "20" }));
    expect(onFormat).toHaveBeenCalledWith(20);
    rerender(menu({ mode: "bowl", format: 20, onFormat }));
    expect((screen.getByRole("button", { name: "One over more" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole("button", { name: "▶ Play: bowl" })).toBeTruthy();
    expect(screen.getByText(/10 wickets/)).toBeTruthy();
  });

  it("settings hold the ground and the picture; a device without 3D gets no picture choice", () => {
    // The menu itself keeps no settings: its ⚙ link and the conditions line open the dialog.
    const onSettings = vi.fn();
    const { unmount } = render(menu({ onSettings }));
    expect(screen.queryByRole("group", { name: "Ground" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "⚙ Settings" }));
    fireEvent.click(screen.getByRole("button", { name: /Conditions/ }));
    expect(onSettings).toHaveBeenCalledTimes(2);
    unmount();
    const onNight = vi.fn();
    const onPicture = vi.fn();
    const onConditions = vi.fn();
    const onPrefs = vi.fn();
    const dialog = (over: Partial<Parameters<typeof SettingsDialog>[0]> = {}) => (
      <SettingsDialog
        inMatch={false}
        prefs={DEFAULT_PREFS}
        onPrefs={onPrefs}
        soundOn={true}
        onSound={() => undefined}
        commentary={false}
        commentaryOk={true}
        onCommentary={() => undefined}
        night={false}
        onNight={onNight}
        conditions={{ pitch: "random", weather: "random" }}
        onConditions={onConditions}
        picture="auto"
        pictureOk={true}
        onPicture={onPicture}
        onClose={() => undefined}
        {...over}
      />
    );
    const { rerender } = render(dialog());
    expect(screen.getByRole("dialog", { name: "Settings" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "🌙 Night, under lights" }));
    expect(onNight).toHaveBeenCalledWith(true);
    fireEvent.click(screen.getByRole("button", { name: "Dusty" }));
    expect(onConditions).toHaveBeenCalledWith({ pitch: "dusty", weather: "random" });
    // The stadium (21 December 2026): any, or one of three of our own.
    expect([...screen.getByRole("group", { name: "Stadium" }).querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Any", "Pearl Bowl", "Harbour Oval", "Fort Ground"]);
    fireEvent.click(screen.getByRole("button", { name: "Harbour Oval" }));
    expect(onConditions).toHaveBeenCalledWith({ pitch: "random", weather: "random", ground: "oval" });
    fireEvent.click(screen.getByRole("tab", { name: "Graphics" }));
    fireEvent.click(screen.getByRole("button", { name: "2D" }));
    expect(onPicture).toHaveBeenCalledWith("2d");
    fireEvent.click(screen.getByRole("tab", { name: "Controls" }));
    fireEvent.click(screen.getByRole("switch", { name: "Timing bar" }));
    expect(onPrefs).toHaveBeenCalledWith({ ...DEFAULT_PREFS, meter: false });
    rerender(dialog({ night: true, picture: "2d", pictureOk: false }));
    fireEvent.click(screen.getByRole("tab", { name: "Graphics" }));
    expect(screen.queryByRole("group", { name: "Picture" })).toBeNull();
    expect(screen.getByText(/can't draw the 3D ground/)).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: "Match" }));
    expect(screen.getByRole("button", { name: "🌙 Night, under lights" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("a half-played match is offered first: resume it, or start a new one", () => {
    const onResume = vi.fn();
    const onDiscard = vi.fn();
    const onPlay = vi.fn();
    render(menu({ resume: { line: "HYD 24/1 (1.2 ov) · 2 overs", onResume, onDiscard }, onPlay }));
    expect(screen.getByText("HYD 24/1 (1.2 ov) · 2 overs")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "▶ Resume match" }));
    expect(onResume).toHaveBeenCalledTimes(1);
    // A new match asks first, because it replaces the saved one.
    fireEvent.click(screen.getByRole("button", { name: "▶ New match: toss the coin" }));
    expect(onPlay).not.toHaveBeenCalled();
    const ask = screen.getByRole("alertdialog", { name: "Start a new match?" });
    expect(ask.textContent).toContain("HYD 24/1 (1.2 ov) · 2 overs");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "▶ New match: toss the coin" }));
    fireEvent.click(screen.getByRole("button", { name: "▶ Resume that match" }));
    expect(onResume).toHaveBeenCalledTimes(2);
    expect(onPlay).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "▶ New match: toss the coin" }));
    expect(onDiscard).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Start the new match" }));
    // The saved match goes, then the new one starts.
    expect(onDiscard).toHaveBeenCalledTimes(1);
    expect(onPlay).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Discard it" }));
    expect(onDiscard).toHaveBeenCalledTimes(2);
  });

  it("a challenge from a link: take it, or set it aside", () => {
    const onTake = vi.fn();
    const onDismiss = vi.fn();
    const onPlay = vi.fn();
    render(menu({ challenge: { line: "Chase 155 in 5 overs on Normal", onTake, onDismiss }, onPlay }));
    const offer = screen.getByRole("group", { name: "A challenge" });
    expect(offer.textContent).toContain("Chase 155 in 5 overs on Normal");
    fireEvent.click(screen.getByRole("button", { name: "▶ Take the challenge" }));
    expect(onTake).toHaveBeenCalledTimes(1);
    expect(onPlay).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("a challenge taken while a match is half-played asks first, like any new match", () => {
    const onTake = vi.fn();
    const onDiscard = vi.fn();
    const onPlay = vi.fn();
    render(menu({ challenge: { line: "Chase 155 in 5 overs on Normal", onTake, onDismiss: () => undefined }, resume: { line: "HYD 24/1 (1.2 ov) · 2 overs", onResume: () => undefined, onDiscard }, onPlay }));
    fireEvent.click(screen.getByRole("button", { name: "▶ Take the challenge" }));
    expect(onTake).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Start the new match" }));
    // The saved match goes, then the challenge starts (not the menu's own match).
    expect(onDiscard).toHaveBeenCalledTimes(1);
    expect(onTake).toHaveBeenCalledTimes(1);
    expect(onPlay).not.toHaveBeenCalled();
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
