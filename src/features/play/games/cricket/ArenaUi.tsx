import { useEffect, useRef, useState } from "react";
import { FORMATS, MAX_OVERS, MIN_OVERS, clampOvers, figures, wicketsFor, type ArenaMode, type Coin, type Format, type Scorecard, type Toss, type TossChoice } from "./arena";
import { BOWLER_LABEL, LENGTH_LABEL, LENGTHS, type Aim, type BowlerType, type Difficulty, type Length } from "./timing";
import type { Team } from "./teams";
import { ConfirmNewMatch, TeamCrest, TeamPicker } from "./ArenaSetup";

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

/** The three ways to play, as the menu shows them. */
const MODE_CHOICES: ReadonlyArray<[ArenaMode, string, string]> = [
  ["bat", "🏏 Batting", "You bat one innings"],
  ["bowl", "🎯 Bowling", "You bowl one innings"],
  ["match", "🪙 Both", "Bat and bowl: the toss decides"],
];

/** A saved match left half-played, as the menu offers to resume it. */
export interface ResumeOffer {
  /** "HYD 24/1 (1.2 ov) v DEL". */
  line: string;
  onResume: () => void;
  onDiscard: () => void;
}

/** A challenge from a link (challenge.ts), as the menu offers it. */
export interface ChallengeOffer {
  /** "Chase 155 in 5 overs on Normal". */
  line: string;
  onTake: () => void;
  onDismiss: () => void;
}

export function ArenaMenu(props: {
  team: Team;
  opponent: Team;
  mode: ArenaMode;
  onMode: (m: ArenaMode) => void;
  /** Batting only: chase a target the computer set, or set a score with none. */
  chase: boolean;
  onChase: (chase: boolean) => void;
  /** What a side should make at this level: shown when you bat with no target. */
  par: number;
  format: Format;
  difficulty: Difficulty;
  difficulties: readonly Difficulty[];
  difficultyLabel: Record<Difficulty, string>;
  onFormat: (f: Format) => void;
  onDifficulty: (d: Difficulty) => void;
  onTeam: (code: string) => void;
  /** Another side to play. */
  onOpponent: () => void;
  /** "☀️ Day · Flat pitch · Clear", with the settings that change it. */
  conditions: string;
  onSettings: () => void;
  onRecords: () => void;
  /** A match left half-played, to pick up where it stopped. */
  resume?: ResumeOffer | null;
  /** A challenge someone sent as a link, waiting to be taken. */
  challenge?: ChallengeOffer | null;
  onPlay: () => void;
  onGuide: () => void;
}) {
  const { team, opponent, format, mode } = props;
  /** A new match asked for while one is half-played: what to start once the old one is set aside. */
  const [confirming, setConfirming] = useState<null | (() => void)>(null);
  const overs = clampOvers(format);
  const play =
    mode === "match" ? "Play: toss the coin" : mode === "bowl" ? "Play: bowl" : props.chase ? "Play: chase the target" : "Play: set a score";
  const begin = (startIt: () => void) => (props.resume ? setConfirming(() => startIt) : startIt());
  const start = () => begin(props.onPlay);
  return (
    <div className="cp-setup" role="region" aria-label="Cricket Arena: match setup" onPointerDown={(e) => e.stopPropagation()}>
      <header className="cp-setup__head">
        <p className="cp-arena__title">
          CRICKET <span>ARENA</span>
        </p>
        <div className="cp-matchup" aria-label={`${team.name} v ${opponent.name}`}>
          <span className="cp-matchup__side">
            <TeamCrest team={team} size={34} />
            <span className="cp-matchup__name">{team.name}</span>
          </span>
          <span className="cp-matchup__v" aria-hidden="true">
            v
          </span>
          <span className="cp-matchup__side">
            <TeamCrest team={opponent} size={34} />
            <span className="cp-matchup__name">{opponent.name}</span>
          </span>
          <button type="button" className="cp-matchup__swap" onClick={props.onOpponent} aria-label={`Play someone else instead of ${opponent.name}`} title="Another opponent">
            ↻
          </button>
        </div>
      </header>

      {props.challenge && (
        <div className="cp-resume cp-challenge" role="group" aria-label="A challenge">
          <span className="cp-resume__badge cp-challenge__badge">Challenge</span>
          <span className="cp-resume__line">{props.challenge.line}</span>
          <button type="button" className="cp-start cp-start--resume cp-start--challenge" onClick={() => begin(props.challenge!.onTake)}>
            ▶ Take the challenge
          </button>
          <button type="button" className="cp-arena__link" onClick={props.challenge.onDismiss}>
            Not now
          </button>
        </div>
      )}

      {props.resume && (
        <div className="cp-resume" role="group" aria-label="Match in progress">
          <span className="cp-resume__badge">Match in progress</span>
          <span className="cp-resume__line">{props.resume.line}</span>
          <button type="button" className="cp-start cp-start--resume" onClick={props.resume.onResume}>
            ▶ Resume match
          </button>
          <button type="button" className="cp-arena__link" onClick={props.resume.onDiscard}>
            Discard it
          </button>
        </div>
      )}

      <div className="cp-setup__grid">
        <section className="cp-setup__col" aria-label="How to play">
          <div className="cp-modes" role="radiogroup" aria-label="How to play">
            {MODE_CHOICES.map(([m, label, note]) => (
              <button key={m} type="button" role="radio" aria-checked={mode === m} className={`cp-mode${mode === m ? " is-on" : ""}`} onClick={() => props.onMode(m)}>
                <b>{label}</b>
                <small>{note}</small>
              </button>
            ))}
          </div>
          {/* Opens and closes smoothly as the mode changes (20 December 2026: "smooth transitions"). */}
          <div className={`cp-reveal${mode === "bat" ? " is-open" : ""}`} aria-hidden={mode !== "bat"}>
            <div className="cp-reveal__inner">
              <div className="cp-arena__row" role="group" aria-label="Target">
                <span className="cp-arena__label">Target</span>
                <div className="play-segmented play-segmented--small">
                  <button type="button" tabIndex={mode === "bat" ? 0 : -1} className={props.chase ? "active" : ""} aria-pressed={props.chase} onClick={() => props.onChase(true)}>
                    With a target
                  </button>
                  <button type="button" tabIndex={mode === "bat" ? 0 : -1} className={!props.chase ? "active" : ""} aria-pressed={!props.chase} onClick={() => props.onChase(false)}>
                    No target
                  </button>
                </div>
              </div>
            </div>
          </div>
          <div className="cp-arena__row" role="group" aria-label="Match format">
            <span className="cp-arena__label">Overs</span>
            <div className="cp-overs">
              <button type="button" className="cp-overs__step" aria-label="One over fewer" disabled={overs <= MIN_OVERS} onClick={() => props.onFormat(overs - 1)}>
                −
              </button>
              <output className="cp-overs__value" aria-live="polite" aria-label={`${overs} overs`}>
                {overs}
              </output>
              <button type="button" className="cp-overs__step" aria-label="One over more" disabled={overs >= MAX_OVERS} onClick={() => props.onFormat(overs + 1)}>
                +
              </button>
              <span className="cp-overs__quick">
                {FORMATS.map((f) => (
                  <button key={f} type="button" className={overs === f ? "is-on" : ""} aria-pressed={overs === f} onClick={() => props.onFormat(f)}>
                    {f}
                  </button>
                ))}
              </span>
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
          <p className="cp-prompt__note">
            {mode === "bat" && !props.chase ? `Par for ${overs} overs on ${props.difficultyLabel[props.difficulty]}: ${props.par}. ` : ""}
            {wicketsFor(overs)} wickets. {DIFFICULTY_NOTE[props.difficulty]}
          </p>
        </section>

        <section className="cp-setup__col" aria-label="Your team and the conditions">
          <TeamPicker team={team} onTeam={props.onTeam} />
          <button type="button" className="cp-conditions" onClick={props.onSettings} title="Change the ground, the pitch and the weather">
            <span className="cp-conditions__label">Conditions</span>
            <span className="cp-conditions__value">{props.conditions}</span>
            <span className="cp-conditions__edit" aria-hidden="true">
              Change
            </span>
          </button>
          <button type="button" className="cp-start cp-setup__play" onClick={start}>
            <span key={play} className="cp-setup__playword">
              ▶ {props.resume ? `New match: ${play.replace(/^Play: /, "")}` : play}
            </span>
          </button>
          <div className="cp-arena__choices cp-arena__choices--small">
            <button type="button" className="cp-arena__link" onClick={props.onSettings}>
              ⚙ Settings
            </button>
            <button type="button" className="cp-arena__link" onClick={props.onRecords}>
              🏆 Records
            </button>
            <button type="button" className="cp-arena__link" onClick={props.onGuide}>
              How to play
            </button>
          </div>
        </section>
      </div>

      {confirming && props.resume && (
        <ConfirmNewMatch
          line={props.resume.line}
          onResume={() => {
            setConfirming(null);
            props.resume?.onResume();
          }}
          onNew={() => {
            const startIt = confirming;
            setConfirming(null);
            props.resume?.onDiscard();
            startIt();
          }}
          onCancel={() => setConfirming(null)}
        />
      )}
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

/**
 * The accuracy needle: back and forth across the bar; the middle is a
 * perfect ball. Slower than it was (1.4 s a round trip, which left about a
 * tenth of a second in the green: "need more accuracy", 19 December 2026),
 * now 2 s, so the green is about an eighth of a second wide.
 */
export const METER_PERIOD_MS = 2000;
/** The green zone drawn on the bar: from 40% to 60%. */
export const METER_GREEN = 0.1;

/** Where the needle is, 0 to 1, a time after it started. */
export function meterPosition(elapsedMs: number): number {
  return (1 - Math.cos((2 * Math.PI * elapsedMs) / METER_PERIOD_MS)) / 2;
}

/**
 * How accurate a ball released at that moment is: anywhere in the green is
 * 95% or better (the ball does what you planned), falling away to 0 at
 * either end.
 */
export function meterAccuracy(elapsedMs: number): number {
  const d = Math.abs(meterPosition(elapsedMs) - 0.5);
  if (d <= METER_GREEN) return 1 - d * 0.5;
  return Math.max(0, 0.95 - ((d - METER_GREEN) / (0.5 - METER_GREEN)) * 0.95);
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
export function BowlingControls(props: {
  plan: BowlPlan;
  onPlan: (p: BowlPlan) => void;
  meterAt: number | null;
  onBowl: () => void;
  busy: boolean;
  lastAccuracy: number | null;
  /** Who is bowling this over, and his own style (each over starts on it). */
  bowler?: { name: string; style?: BowlerType } | null;
}) {
  const { plan, meterAt, busy } = props;
  const own = props.bowler?.style;
  return (
    <div className="cp-controls cp-controls--bowl" onPointerDown={(e) => e.stopPropagation()}>
      {props.bowler && (
        <p className="cp-bowlby">
          Bowling: <b>{props.bowler.name}</b>
          {own ? <span className="cp-bowlby__style"> · {BOWLER_LABEL[own]}</span> : null}
        </p>
      )}
      <div className="cp-bowlpick" role="radiogroup" aria-label="Bowler">
        {(["pace", "medium", "spin"] as BowlerType[]).map((b, i) => (
          <button
            key={b}
            type="button"
            role="radio"
            aria-checked={plan.bowler === b}
            title={own === b ? `${BOWLER_LABEL[b]}: his own style` : BOWLER_LABEL[b]}
            className={`${plan.bowler === b ? "is-on" : ""}${own === b ? " is-own" : ""}`}
            disabled={busy}
            onClick={() => props.onPlan({ ...plan, bowler: b })}
          >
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

export function InningsBreak(props: { line: string; detail: string; action: string; onStart: () => void; title?: string }) {
  return (
    <div className="cp-prompt cp-prompt--start cp-arena" onPointerDown={(e) => e.stopPropagation()}>
      <p className="cp-arena__title">{props.title ?? "Innings break"}</p>
      <p className="cp-prompt__vs">{props.line}</p>
      <p className="cp-arena__detail">{props.detail}</p>
      <button type="button" className="cp-start" onClick={props.onStart}>
        ▶ {props.action}
      </button>
    </div>
  );
}

/** Paused, between balls: back to the match, the guide, a fresh start, or the other games. */
export function PausePanel(props: { line: string; onResume: () => void; onGuide: () => void; onRestart: () => void; onQuit: () => void; onScorecard?: () => void; onSettings?: () => void }) {
  return (
    <div className="cp-prompt cp-prompt--start cp-arena" role="dialog" aria-label="Paused" onPointerDown={(e) => e.stopPropagation()}>
      <p className="cp-arena__title">Paused</p>
      <p className="cp-prompt__vs">{props.line}</p>
      <button type="button" className="cp-start" onClick={props.onResume}>
        ▶ Resume
      </button>
      {props.onScorecard && (
        <button type="button" className="cp-start cp-start--ghost" onClick={props.onScorecard}>
          📋 Scorecard and squads
        </button>
      )}
      <div className="cp-arena__choices cp-arena__choices--small">
        {props.onSettings && (
          <button type="button" className="cp-arena__link" onClick={props.onSettings}>
            ⚙ Settings
          </button>
        )}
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

/**
 * A milestone (asked 19 December 2026: "after 50, 100, 150, 200
 * celebrations need to be there"): a batter's fifty, hundred, 150 or double
 * hundred, or the side's 50, 100, 150 or 200. A banner across the pitch,
 * confetti falling through it, the crowd on its feet; the batter raises his
 * bat in the 3D view.
 */
export interface Milestone {
  /** "FIFTY!", "HUNDRED!", "150!", "DOUBLE HUNDRED!", or "50 UP" for the side. */
  big: string;
  /** "DESAI 52* (31)" or "HYD 100/2 in 9.3 overs". */
  line: string;
  /** A batter's milestone is the bigger party; the side's is a smaller graphic. */
  kind: "batter" | "team";
  /** Your side's, or theirs (when you bowl, the crowd still cheers their man). */
  ours: boolean;
  /** The batter, for a batter's milestone. */
  name?: string;
}

const CONFETTI = ["#f5c518", "#ef4444", "#22c55e", "#3b82f6", "#ffffff", "#f97316", "#a855f7"];

export function MilestoneBanner({ milestone }: { milestone: Milestone }) {
  const pieces = milestone.kind === "batter" ? 46 : 22;
  return (
    <div className={`cp-milestone cp-milestone--${milestone.kind}${milestone.ours ? " is-ours" : ""}`} role="status" aria-live="assertive">
      <div className="cp-milestone__confetti" aria-hidden="true">
        {Array.from({ length: pieces }, (_, i) => (
          <i
            key={i}
            style={{
              left: `${(i * 37) % 100}%`,
              background: CONFETTI[i % CONFETTI.length],
              animationDelay: `${((i * 53) % 90) / 100}s`,
              animationDuration: `${1.6 + ((i * 29) % 70) / 100}s`,
              transform: `rotate(${(i * 47) % 360}deg)`,
            }}
          />
        ))}
      </div>
      <p className="cp-milestone__big">{milestone.big}</p>
      <p className="cp-milestone__line">{milestone.line}</p>
    </div>
  );
}
