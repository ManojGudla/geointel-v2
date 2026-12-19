import { useEffect, useRef } from "react";
import { FORMATS, figures, type Coin, type Format, type Scorecard, type Toss, type TossChoice } from "./arena";
import { BOWLER_LABEL, LENGTH_LABEL, LENGTHS, type Aim, type BowlerType, type Difficulty, type Length } from "./timing";
import { LEAGUE_NAME, LEAGUE_TEAMS, NATIONAL_TEAMS } from "./teams";

/**
 * Cricket Arena's screens around the ball-by-ball game (CricketPro.tsx): the
 * menu, the toss, the bowling controls with their accuracy meter, the
 * batters and bowler under the score, the innings break and the controls
 * guide. Presentational: CricketPro owns the match.
 */

interface TeamLike {
  code: string;
  name: string;
  shirt: string;
}

const DIFFICULTY_NOTE: Record<Difficulty, string> = {
  easy: "Slower bowling and a wide timing window; their batters miss more.",
  normal: "Real pace. Play the shot the ball deserves; their batters punish a loose ball.",
  hard: "Express pace, no timing ring, and batters who seldom miss.",
};

export function ArenaMenu(props: {
  team: TeamLike;
  opponent: TeamLike;
  format: Format;
  difficulty: Difficulty;
  difficulties: readonly Difficulty[];
  difficultyLabel: Record<Difficulty, string>;
  onFormat: (f: Format) => void;
  onDifficulty: (d: Difficulty) => void;
  onTeam: (code: string) => void;
  night: boolean;
  onNight: (night: boolean) => void;
  /** The picture: the 3D view's quality, or the simple 2D view. */
  picture: "auto" | "high" | "low" | "2d";
  /** False when the device has no 3D: only 2D is offered. */
  pictureOk: boolean;
  onPicture: (p: "auto" | "high" | "low" | "2d") => void;
  onPlay: () => void;
  onGuide: () => void;
}) {
  const { team, opponent, format } = props;
  return (
    <div className="cp-prompt cp-prompt--start cp-arena" onPointerDown={(e) => e.stopPropagation()}>
      <p className="cp-arena__title">
        CRICKET <span>ARENA</span>
      </p>
      <p className="cp-prompt__vs">
        {team.name} v {opponent.name}
      </p>
      <div className="cp-arena__row" role="group" aria-label="Match format">
        <span className="cp-arena__label">Overs</span>
        <div className="play-segmented play-segmented--small">
          {FORMATS.map((f) => (
            <button key={f} type="button" className={format === f ? "active" : ""} aria-pressed={format === f} onClick={() => props.onFormat(f)}>
              {f}
            </button>
          ))}
        </div>
      </div>
      <div className="cp-arena__row" role="group" aria-label="Difficulty">
        <span className="cp-arena__label">Level</span>
        <div className="play-segmented play-segmented--small">
          {props.difficulties.map((d) => (
            <button key={d} type="button" className={props.difficulty === d ? "active" : ""} aria-pressed={props.difficulty === d} onClick={() => props.onDifficulty(d)}>
              {props.difficultyLabel[d]}
            </button>
          ))}
        </div>
      </div>
      <div className="cp-arena__row" role="group" aria-label="Stadium">
        <span className="cp-arena__label">Ground</span>
        <div className="play-segmented play-segmented--small">
          {([false, true] as const).map((n) => (
            <button key={String(n)} type="button" className={props.night === n ? "active" : ""} aria-pressed={props.night === n} onClick={() => props.onNight(n)}>
              {n ? "🌙 Night, under lights" : "☀️ Day"}
            </button>
          ))}
        </div>
      </div>
      {props.pictureOk && (
        <div className="cp-arena__row" role="group" aria-label="Picture quality">
          <span className="cp-arena__label">Picture</span>
          <div className="play-segmented play-segmented--small">
            {(
              [
                ["auto", "Auto"],
                ["high", "High"],
                ["low", "Low"],
                ["2d", "2D"],
              ] as const
            ).map(([q, label]) => (
              <button key={q} type="button" className={props.picture === q ? "active" : ""} aria-pressed={props.picture === q} onClick={() => props.onPicture(q)}>
                {label}
              </button>
            ))}
          </div>
        </div>
      )}
      <label className="cp-pick__team">
        <span>Your team</span>
        <select value={team.code} onChange={(e) => props.onTeam(e.target.value)} aria-label="Your team">
          <optgroup label={LEAGUE_NAME}>
            {LEAGUE_TEAMS.map((t) => (
              <option key={t.code} value={t.code}>
                {t.name}
              </option>
            ))}
          </optgroup>
          <optgroup label="Countries">
            {NATIONAL_TEAMS.map((t) => (
              <option key={t.code} value={t.code}>
                {t.name}
              </option>
            ))}
          </optgroup>
        </select>
      </label>
      <p className="cp-prompt__note">{DIFFICULTY_NOTE[props.difficulty]}</p>
      <button type="button" className="cp-start" onClick={props.onPlay}>
        ▶ Play match
      </button>
      <button type="button" className="cp-arena__link" onClick={props.onGuide}>
        How to play
      </button>
    </div>
  );
}

export function TossPanel(props: { team: TeamLike; opponent: TeamLike; toss: Toss | null; onCall: (c: Coin) => void; onChoose: (c: TossChoice) => void; onContinue: () => void }) {
  const { toss, team, opponent } = props;
  if (!toss) {
    return (
      <div className="cp-prompt cp-prompt--start cp-arena" onPointerDown={(e) => e.stopPropagation()}>
        <p className="cp-arena__title">The toss</p>
        <p className="cp-prompt__vs">You call. Heads or tails?</p>
        <div className="cp-arena__choices">
          <button type="button" className="cp-start" onClick={() => props.onCall("heads")}>
            Heads
          </button>
          <button type="button" className="cp-start" onClick={() => props.onCall("tails")}>
            Tails
          </button>
        </div>
      </div>
    );
  }
  const won = toss.winner === "user";
  return (
    <div className="cp-prompt cp-prompt--start cp-arena" onPointerDown={(e) => e.stopPropagation()}>
      <p className="cp-arena__coin" aria-hidden="true">
        {toss.landed === "heads" ? "H" : "T"}
      </p>
      <p className="cp-arena__title">{won ? "You won the toss" : `${opponent.name} won the toss`}</p>
      <p className="cp-prompt__vs">
        It's {toss.landed}. {won ? "Bat or bowl?" : `${opponent.code} chose to ${toss.choice} first.`}
      </p>
      {won ? (
        <div className="cp-arena__choices">
          <button type="button" className="cp-start" onClick={() => props.onChoose("bat")}>
            🏏 Bat first
          </button>
          <button type="button" className="cp-start" onClick={() => props.onChoose("bowl")}>
            🎯 Bowl first
          </button>
        </div>
      ) : (
        <button type="button" className="cp-start" onClick={props.onContinue}>
          ▶ {toss.choice === "bat" ? `Bowl at ${opponent.code}` : `${team.code} bat first`}
        </button>
      )}
    </div>
  );
}

/** The accuracy needle: back and forth across the bar; the middle is a perfect ball. */
export const METER_PERIOD_MS = 1400;

/** Where the needle is, 0 to 1, a time after it started. */
export function meterPosition(elapsedMs: number): number {
  return (1 - Math.cos((2 * Math.PI * elapsedMs) / METER_PERIOD_MS)) / 2;
}

/** How accurate a ball released at that moment is: 1 in the middle, 0 at either end. */
export function meterAccuracy(elapsedMs: number): number {
  return 1 - Math.abs(meterPosition(elapsedMs) - 0.5) * 2;
}

function MeterNeedle({ startedAt }: { startedAt: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    let id = 0;
    const tick = () => {
      if (ref.current) ref.current.style.left = `${meterPosition(performance.now() - startedAt) * 100}%`;
      id = requestAnimationFrame(tick);
    };
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  }, [startedAt]);
  return <span ref={ref} className="cp-acc__needle" />;
}

export interface BowlPlan {
  bowler: BowlerType;
  length: Length;
  aim: Aim;
}

/** Left to right as the broadcast camera shows a right-hander: the off side on the left, as on the batting pad. */
const AIM_CHOICES: Array<[Aim, string]> = [
  ["off", "Off"],
  ["straight", "Stumps"],
  ["leg", "Leg"],
];

const BOWLER_SHORT: Record<BowlerType, string> = { pace: "Pace", medium: "Medium", spin: "Spin" };

/**
 * Bowling: the kind of bowler, the line and the length, then BOWL starts the
 * accuracy needle and a second press lets the ball go. Keys: ← → line,
 * ↑ ↓ length, 1 2 3 the bowler, Space twice to bowl.
 */
export function BowlingControls(props: { plan: BowlPlan; onPlan: (p: BowlPlan) => void; meterAt: number | null; onBowl: () => void; busy: boolean; lastAccuracy: number | null }) {
  const { plan, meterAt, busy } = props;
  return (
    <div className="cp-controls cp-controls--bowl" onPointerDown={(e) => e.stopPropagation()}>
      <div className="cp-bowlpick" role="radiogroup" aria-label="Bowler">
        {(["pace", "medium", "spin"] as BowlerType[]).map((b, i) => (
          <button key={b} type="button" role="radio" aria-checked={plan.bowler === b} title={BOWLER_LABEL[b]} className={plan.bowler === b ? "is-on" : ""} disabled={busy} onClick={() => props.onPlan({ ...plan, bowler: b })}>
            <small>{i + 1}</small> {BOWLER_SHORT[b]}
          </button>
        ))}
      </div>
      <div className="cp-bowlpick" role="radiogroup" aria-label="Line">
        {AIM_CHOICES.map(([a, label]) => (
          <button key={a} type="button" role="radio" aria-checked={plan.aim === a} className={plan.aim === a ? "is-on" : ""} disabled={busy} onClick={() => props.onPlan({ ...plan, aim: a })}>
            {label}
          </button>
        ))}
      </div>
      <div className="cp-bowlpick cp-bowlpick--length" role="radiogroup" aria-label="Length">
        {LENGTHS.map((l) => (
          <button key={l} type="button" role="radio" aria-checked={plan.length === l} className={plan.length === l ? "is-on" : ""} disabled={busy} onClick={() => props.onPlan({ ...plan, length: l })}>
            {LENGTH_LABEL[l]}
          </button>
        ))}
      </div>
      <div className="cp-acc" aria-hidden={meterAt === null}>
        <span className="cp-acc__bar">
          <span className="cp-acc__zone" />
          {meterAt !== null && <MeterNeedle startedAt={meterAt} />}
        </span>
      </div>
      <button type="button" className={`cp-shot cp-shot--bowl${meterAt !== null ? " is-live" : ""}`} disabled={busy} onClick={props.onBowl}>
        {meterAt === null ? "BOWL" : "RELEASE"}
      </button>
      <p className="cp-acc__note" aria-live="polite">
        {meterAt !== null
          ? "Press again as the needle crosses the green."
          : props.lastAccuracy !== null
            ? `Last ball: ${Math.round(props.lastAccuracy * 100)}% accurate.`
            : "Pick the bowler, line and length, then BOWL."}
      </p>
    </div>
  );
}

/** Under the score: who's in, with their runs and balls, and the bowler's figures. */
export function ScoreStrip({ card }: { card: Scorecard | undefined }) {
  if (!card) return null;
  const s = card.batters[card.striker];
  const n = card.batters[card.nonStriker];
  const b = card.bowlers[card.bowler];
  return (
    <div className="cp-strip" aria-label="Batters and bowler">
      {s && (
        <span className="cp-strip__bat is-on">
          {s.name}* <b>{s.runs}</b> <small>({s.balls})</small>
        </span>
      )}
      {n && (
        <span className="cp-strip__bat">
          {n.name} <b>{n.runs}</b> <small>({n.balls})</small>
        </span>
      )}
      {b && (
        <span className="cp-strip__bowl">
          {b.name} <b>{figures(b)}</b>
        </span>
      )}
    </div>
  );
}

export function InningsBreak(props: { line: string; detail: string; action: string; onStart: () => void }) {
  return (
    <div className="cp-prompt cp-prompt--start cp-arena" onPointerDown={(e) => e.stopPropagation()}>
      <p className="cp-arena__title">Innings break</p>
      <p className="cp-prompt__vs">{props.line}</p>
      <p className="cp-arena__detail">{props.detail}</p>
      <button type="button" className="cp-start" onClick={props.onStart}>
        ▶ {props.action}
      </button>
    </div>
  );
}

/** Paused, between balls: back to the match, the guide, a fresh start, or the other games. */
export function PausePanel(props: { line: string; onResume: () => void; onGuide: () => void; onRestart: () => void; onQuit: () => void }) {
  return (
    <div className="cp-prompt cp-prompt--start cp-arena" role="dialog" aria-label="Paused" onPointerDown={(e) => e.stopPropagation()}>
      <p className="cp-arena__title">Paused</p>
      <p className="cp-prompt__vs">{props.line}</p>
      <button type="button" className="cp-start" onClick={props.onResume}>
        ▶ Resume
      </button>
      <div className="cp-arena__choices cp-arena__choices--small">
        <button type="button" className="cp-arena__link" onClick={props.onGuide}>
          How to play
        </button>
        <button type="button" className="cp-arena__link" onClick={props.onRestart}>
          Restart the match
        </button>
        <button type="button" className="cp-arena__link" onClick={props.onQuit}>
          Back to all games
        </button>
      </div>
      <p className="cp-prompt__note">Keys: P or Esc pauses and resumes.</p>
    </div>
  );
}

export function ControlsGuide({ onClose }: { onClose: () => void }) {
  return (
    <div className="cp-prompt cp-prompt--start cp-arena cp-guide" role="dialog" aria-label="How to play" onPointerDown={(e) => e.stopPropagation()}>
      <p className="cp-arena__title">How to play</p>
      <div className="cp-guide__cols">
        <div>
          <b>Batting</b>
          <ol className="cp-howto">
            <li>
              <b>◀ ▲ ▶</b> pick where to hit (or swipe the shot on the pitch)
            </li>
            <li>
              <b>STROKE</b> or tap the pitch as the yellow ring meets the white one
            </li>
            <li>
              <b>LOFT</b> for six, <b>DEFEND</b> to stay in
            </li>
            <li>Keys: ← ↑ → stroke, Shift lofts, ↓ defends</li>
          </ol>
        </div>
        <div>
          <b>Bowling</b>
          <ol className="cp-howto">
            <li>Pick the bowler: pace, medium or spin (keys 1 2 3)</li>
            <li>Pick the line and length (← → line, ↑ ↓ length)</li>
            <li>
              <b>BOWL</b>, then <b>RELEASE</b> as the needle crosses the green (Space twice)
            </li>
            <li>Yorkers and good lengths are hard to hit; a loose ball goes for runs</li>
          </ol>
        </div>
      </div>
      <button type="button" className="cp-start" onClick={onClose}>
        Got it
      </button>
    </div>
  );
}
