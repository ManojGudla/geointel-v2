import { useCallback, useEffect, useRef, useState } from "react";
import {
  AIMS,
  BALLS_PER_OVER,
  BOWLER_LABEL,
  CONTACT_WINDOWS,
  INPUT_ALLOWANCE_MS,
  REVIEWS_PER_INNINGS,
  applyBall,
  averageTimingError,
  boundaryStreak,
  chaseState,
  commentary,
  createMatch,
  createSuperOver,
  formatOvers,
  isOver,
  makeDelivery,
  nextPlannedDelivery,
  outcomeOf,
  resultOf,
  type Delivery,
  type Difficulty,
  type InputKind,
  type MatchState,
} from "./timing";
import {
  DEFAULT_FORMAT,
  clampOvers,
  parScore,
  simulateInnings,
  aiShot,
  arenaResult,
  battingFirst,
  bowledBall,
  chooseBowler,
  figures,
  inningsSummary,
  newScorecard,
  recordBall,
  roleAt,
  runRate,
  styleAt,
  tossFor,
  wicketsFor,
  type ArenaMode,
  type Coin,
  type Format,
  type InningsSummary,
  type Scorecard,
  type Toss,
  type TossChoice,
} from "./arena";
import { ArenaMenu, BowlingControls, ControlsGuide, InningsBreak, MilestoneBanner, PausePanel, ScoreStrip, TossPanel, meterAccuracy, type BowlPlan, type Milestone } from "./ArenaUi";
import { LiveScorecard, ScorecardTable, WinCelebration } from "./ArenaScorecard";
import { SettingsDialog, StadiumLoader } from "./ArenaSetup";
import { ALL_UNLOCKED, AchievementToast, RecordsDialog } from "./ArenaRecords";
import { LONGEST_KEY, endsWithSecretKey, unlockEverything } from "../../secretKey";
import { CHEER_RANK, FAN_CAM_MS, FanCam, type Cheer, type CheerKind } from "./ArenaFans";
import { ballCall } from "./calls";
import { PITCH_COLOURS, WEATHER_WASH, conditionedDelivery, inPowerplay, powerplayJustEnded, withPowerplay } from "./conditions";
import { addAppearance, addInnings, addMatch, ballAchievements, loadRecords, matchAchievements, playerOfMatch, saveRecords, unlock, type AchievementId, type Records } from "./records";
import { GROUND_LABEL, PITCH_LABEL, WEATHER_LABEL, prefs as currentPrefs, saveConditions, savedConditions, setPrefs as storePrefs, settleConditions, type Conditions, type CricketPrefs } from "./prefs";
import { clearMatch, loadMatch, saveMatch, type SavedMatch } from "./savedMatch";
import { squadPrints } from "./squad";
import { runningAndKeeping, specialBig } from "./running";
import { loadProgress, subscribeLoadProgress } from "./loadProgress";
import { PAD_Z, computeTrajectory, reviewLbw, settleReview, umpireDecision, wicketsVerdict, type Decision, type ReviewOutcome, type ReviewResult, type Trajectory } from "./drs";
import { DrsReview } from "./DrsReview";
import { aimForShot, applyNoBall, applyWide, isNoBall, isWide, protectFromDismissal, resolveShot, shotFromKey, shotFromSwipe, type Shot, type ShotDir, type ShotKind, type ShotResult } from "./shots";
import { PITCH_LENGTH, batAngleFor, drawAerial, drawBroadcast, drawRadar, drawTimingRing, makeCamera, throwIn, type BallDraw, type Flight, type SceneFrame } from "./broadcast";
import type { Rng } from "../../lib/random";
import { RoundSummary } from "../../components/RoundSummary";
import { usePlayStore } from "../../progress/playStore";
import type { AppliedRound } from "../../progress/applyRound";
import { sfx as playSfx, startCrowdAmbience, startMenuMusic } from "../../sfx";
import { canSpeak, commentaryOn, primeSpeech, setCommentaryOn, speak, stopSpeaking } from "./voice";
import { DEFAULT_TEAM, battingKit, fieldingKit, opponentFor, saveDifficulty, saveFormat, saveGraphics, saveMode, saveNight, saveQuality, saveTeam, savedDifficulty, savedGraphics, savedMode, savedNight, savedOvers, savedQuality, savedTeam, teamByCode, type Graphics } from "./teams";
import type { Cricket3D } from "./three/scene3d";
import { REPLAY_LEAD_MS, REPLAY_SPEED, replayFrameAt, replayLength, replaySpan, type Replay } from "./replay";
import { challengeAfter, challengeFromAddress, challengeLink, challengeResult, challengeWords, forgetChallengeInAddress, type Challenge } from "./challenge";
import { CRICKET_URL } from "../../playLinks";
import { track } from "@/services/analytics";
import "./CricketPro.css";

const DIFFICULTY_LABEL: Record<Difficulty, string> = { easy: "Easy", normal: "Normal", hard: "Hard" };

/** How far the striker's bat is raised, `start` ms ago: up in under half a second, held, then down by 3.5 s. */
/** A batter's milestone caption: "Bose 53* (34 balls, 7 fours, 1 six)", each word singular for one. */
export function milestoneLine(b: { name: string; runs: number; balls: number; fours: number; sixes: number }): string {
  const n = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;
  return `${b.name} ${b.runs}* (${n(b.balls, "ball", "balls")}, ${n(b.fours, "four", "fours")}, ${n(b.sixes, "six", "sixes")})`;
}

export function celebrateLevel(start: number | null, now: number): number {
  if (start === null) return 0;
  const t = (now - start) / 1000;
  if (t < 0 || t > 3.5) return 0;
  return t < 0.45 ? t / 0.45 : t < 3 ? 1 : 1 - (t - 3) / 0.5;
}
/**
 * The match after the secret second life: exactly as it was before the ball
 * that got your batter out, so that ball is bowled again and counts for
 * nothing (20 December 2026: not a dot ball, "playing again for that ball").
 */
export function secondLifeState(before: MatchState): MatchState {
  return { ...before, history: [...before.history] };
}

/**
 * The moments worth a replay in 3D (20 December 2026: "dynamic camera angles
 * for important moments"): a four, a six, and a wicket the camera saw, side-on
 * and slowed down. Not a run-out (the running has its own pictures), and not
 * an LBW against you that you can still review (the review has its own).
 */
export function replayWorthy(r: ShotResult | null | undefined, userBats: boolean): boolean {
  if (!r) return false;
  if (r.outcome === 4 || r.outcome === 6) return !r.extra;
  if (r.outcome !== "out") return false;
  if (r.howOut === "run-out") return false;
  return !(r.howOut === "lbw" && userBats);
}

/**
 * Whether a pause asked for during a ball can start now: only when the ball is
 * dead both in React's copy of the phase and in the game's own (`live`), which
 * is ahead of it. Reading React's copy alone, the panel could open as the next
 * ball began, and that ball was then bowled behind "Paused" with no way to play
 * it (seen in the browser tests on a slow phone screen, 20 December 2026: a
 * wicket fell while paused).
 */
export function pauseCanStart(shownPhase: string, livePhase: string): boolean {
  const dead = (p: string) => p === "result" || p === "idle";
  return dead(shownPhase) && dead(livePhase);
}

/**
 * Whether the umpire's LBW card (Review / Accept) is on the screen. Not while
 * the match is paused: the card and the pause panel share the middle of the
 * pitch, and the card, drawn later, sat on top of "Resume", so a pause after
 * an LBW appeal could not be resumed from its own button (found by the browser
 * tests, 20 December 2026). The appeal waits and comes back on Resume.
 */
export function reviewCardShown(s: { shout: unknown; replaying: unknown; paused: boolean }): boolean {
  return s.shout != null && s.replaying == null && !s.paused;
}
const DIFFICULTIES: readonly Difficulty[] = ["easy", "normal", "hard"];
/** A challenge link's arrival is counted once a page load (challenge.ts). */
let challengeCounted = false;
const RUNUP_MS = 1500;
/** Pause before the next ball bowls itself. A tap bowls it sooner. */
const NEXT_BALL_MS = 2000;
/** Frames of the ball's tail. */
const TRAIL_FRAMES = 7;
/**
 * How long the ball waits at the bat while a touch is still being read as a
 * tap or a swipe. The shot is timed from the moment the finger landed, so
 * the wait changes nothing about the result; it only keeps the picture
 * honest, with the bat meeting the ball instead of the ball slipping past
 * and jumping back.
 */
const GESTURE_HOLD_MS = 250;

/**
 * When an input actually happened, on the same clock as performance.now().
 *
 * The shot used to be timed when the handler ran, and a tap on the pitch
 * only when the finger LIFTED, typically 80 to 150 ms after it landed. Every
 * tap was scored late by that much, and no amount of practice could fix it
 * because the delay was in the game, not the player. Every current browser
 * stamps events on the page's own clock; anything that does not look like
 * that clock falls back to "now".
 */
function eventTime(e: { timeStamp: number }): number {
  const now = performance.now();
  const t = e.timeStamp;
  return Number.isFinite(t) && t > 0 && t <= now + 5 && now - t < 1000 ? t : now;
}

function inputKindOf(pointerType: string): InputKind {
  return pointerType === "touch" ? "touch" : pointerType === "pen" ? "pen" : "mouse";
}

/** A one-off sound, when the game's sound effects are on (Settings › Sound). */
function sfx(name: Parameters<typeof playSfx>[0]) {
  if (currentPrefs().effects) playSfx(name);
}

/** A short buzz on phones that support it, with the game's sound switch and Settings › Controls as the off switches. */
function buzz(pattern: number | number[]) {
  try {
    if (!usePlayStore.getState().soundEnabled || !currentPrefs().vibration) return;
    if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") navigator.vibrate(pattern);
  } catch {
    /* vibration is a nicety; never let it interrupt the game */
  }
}
const RELEASE = { x: -0.25, y: 2.25, z: PITCH_LENGTH - 0.6 };

type Phase = "idle" | "runup" | "delivery" | "after" | "flight" | "result" | "done";

interface Live {
  phase: Phase;
  phaseAt: number;
  delivery: Delivery | null;
  traj: Trajectory | null;
  wide: boolean;
  releaseAt: number;
  contactAt: number;
  shot: Shot | null;
  shotAt: number | null;
  result: ShotResult | null;
  stumpsAt: number | null;
  bouncePlayed: boolean;
  steps: number;
  flight: Flight | null;
  excite: number;
  /** What happens if no shot is played - decided as the ball is bowled so the ball can be drawn going there. */
  noShot: ShotResult | null;
  /** The bowler overstepped: this ball cannot get you out and the next is a free hit. */
  noBall: boolean;
  /** This ball is a free hit. */
  freeHit: boolean;
  /** The ball's last few positions, for its tail. */
  trail: BallDraw[];
  /** A finger is down and not yet read as a tap or a swipe: when it landed. */
  gestureAt: number | null;
  /** How the shot was played, for the haptic buzz. */
  input: InputKind | null;
  /**
   * When the director cut to the close-up of the batter for a milestone or the
   * winning runs (28 December 2026): from then until the next ball the live
   * view stays on him, not on the ball in the field.
   */
  closeUpAt: number | null;
}

interface Shout {
  trajectory: Trajectory;
  playedShot: boolean;
  onField: Decision;
  state: MatchState;
}

interface PlayingReview {
  shout: Shout;
  result: ReviewResult;
  outcome: ReviewOutcome;
}

interface Splash {
  timing: string;
  big: string;
  tone: "six" | "four" | "out" | "runs" | "dot" | "wide";
}

interface Swipe {
  x: number;
  y: number;
  id: number;
  done: boolean;
  /** When the finger landed: the moment the shot is timed from. */
  at: number;
  input: InputKind;
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** Black or white text, whichever reads on a team colour (WCAG relative luminance). */
export function readableOn(hex: string): string {
  const n = parseInt(hex.replace("#", ""), 16);
  const lin = (c: number) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  const L = 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
  return (L + 0.05) / 0.05 >= 1.05 / (L + 0.05) ? "#0b0b14" : "#ffffff";
}

/**
 * The speed-gun figure. The ball is deliberately slower on screen than in a
 * real match (no one can react to a true 145 km/h on a phone), so the gun
 * shows what that delivery represents: the bowler's type, scaled by how quick
 * this ball is relative to the others of its type.
 */
export function speedGun(d: Delivery): number {
  const [lo, hi] = d.bowler === "pace" ? [136, 152] : d.bowler === "medium" ? [118, 134] : [78, 96];
  const quickness = Math.max(0, Math.min(1, (2400 - d.travelMs) / 1600));
  return Math.round(lo + (hi - lo) * quickness);
}

/** Where the ball is, p = 0 at release and 1 at the pads. Past 1 it carries on to the stumps and the keeper. */
function ballAt(t: Trajectory, p: number, bowler: Delivery["bowler"], wide: boolean, after: "keeper" | "stumps" | "pad") {
  const pitchX = wide ? 1.05 : t.pitch.x;
  const total = RELEASE.z - PAD_Z;
  const f = Math.max(0.05, Math.min(0.97, (RELEASE.z - t.pitch.z) / total));
  if (p <= f) {
    const u = p / f;
    const loop = bowler === "spin" ? 1.25 : bowler === "medium" ? 0.45 : 0.25;
    // The bend in the air: the day's swing when the path has one (the quicks' drift on an older path).
    const swing = t.swing ?? (bowler === "pace" ? t.deviation * 9 : 0);
    return {
      x: lerp(RELEASE.x, pitchX, u) + swing * u * (1 - u),
      y: lerp(RELEASE.y, 0.036, u) + loop * u * (1 - u),
      z: lerp(RELEASE.z, t.pitch.z, u),
    };
  }
  const impactX = wide ? pitchX + 0.1 : t.impact.x;
  const impactY = Math.max(0.05, t.impact.y);
  if (p <= 1) {
    const v = (p - f) / (1 - f);
    return { x: lerp(pitchX, impactX, v), y: lerp(0.036, impactY, v) + 0.12 * v * (1 - v), z: lerp(t.pitch.z, PAD_Z, v) };
  }
  // Past the bat: on to the stumps (bowled), dropping off the pad (LBW), or through to the keeper.
  const w = (p - 1) / 0.35;
  if (after === "pad") return { x: impactX + 0.15 * w, y: Math.max(0.036, impactY - 1.2 * w), z: PAD_Z + 0.6 * w };
  const towardStumps = after === "stumps";
  const endX = towardStumps ? 0 : wide ? impactX + 0.2 : t.stumps.x;
  const endY = towardStumps ? 0.35 : Math.max(0.2, t.stumps.y);
  const endZ = towardStumps ? 0 : -2.0;
  return { x: lerp(impactX, endX, Math.min(1, w)), y: lerp(impactY, endY, Math.min(1, w)), z: lerp(PAD_Z, endZ, Math.min(1, w)) };
}

/** After contact, the ball leaves the bat in the broadcast view before the camera cuts to the aerial view. */
function ballOffBat(r: ShotResult, t: Trajectory, k: number) {
  const a = ((r.landing?.angle ?? 0) * Math.PI) / 180;
  const speed = r.landing && r.landing.distance > 0.5 ? 34 : 12;
  const up = r.landing?.airborne ? 9 : 0.8;
  return {
    x: t.impact.x + Math.sin(a) * speed * k,
    y: Math.max(0.04, t.impact.y + up * k - 4.9 * k * k),
    z: PAD_Z + Math.cos(a) * speed * k,
  };
}

/**
 * Cricket, in the broadcast view.
 *
 * The bowler runs in from behind the camera, the pitch marker shows where the
 * ball will land, and you play the shot as it arrives: swipe (or arrow keys)
 * for direction, down to defend, LOFT for the big shot. Timing still decides
 * everything - measured against the wall clock, never against frames - and
 * the ball then flies into an aerial view of the ground so you see where it
 * went, who chased it and whether it cleared the rope.
 */
export function CricketPro({ onBackToHub }: { onBackToHub: () => void }) {
  /*
    A first match starts on Easy, then the game remembers the last choice
    (17 December 2026: "cricket game people unable to play"). Normal's real
    pace, with the shot direction mattering, lost most first-timers on the
    first over.
  */
  const [difficulty, setDifficulty] = useState<Difficulty>(() => savedDifficulty(DIFFICULTIES) ?? "easy");
  const [teamCode, setTeamCode] = useState<string>(() => savedTeam() ?? DEFAULT_TEAM);
  const [matchSeed, setMatchSeed] = useState(() => Date.now());
  const team = teamByCode(teamCode);
  const opponent = opponentFor(team.code, matchSeed);
  /*
    Cricket Arena (19 December 2026): a whole match. The number of overs, the
    toss, two innings (you bat one and bowl one), each side's scorecard and
    the result. `stage` is where the match is; the ball-by-ball `phase`
    below is unchanged.
  */
  const [format, setFormat] = useState<Format>(() => savedOvers() ?? DEFAULT_FORMAT);
  /** Batting (with or without a target), bowling, or both after the toss. */
  const [mode, setMode] = useState<ArenaMode>(() => savedMode().mode);
  const [withTarget, setWithTarget] = useState<boolean>(() => savedMode().chase);
  /** One innings, yours, with no target: the match is that innings. */
  const singleInnings = mode === "bat" && !withTarget;
  const singleRef = useRef(singleInnings);
  singleRef.current = singleInnings;
  /*
    A challenge from a link (challenge.ts, 29 December 2026). `offer` waits
    on the menu until it is taken or set aside; `challenge` is the one being
    chased. A challenge is one innings with a target, so, as when you bat
    with no target, that innings is the whole match.
  */
  const [offer, setOffer] = useState<Challenge | null>(() => challengeFromAddress());
  const [challenge, setChallenge] = useState<Challenge | null>(null);
  const oneInnings = singleInnings || challenge !== null;
  useEffect(() => {
    // Once for the link the page was opened with, however often the game is opened and closed.
    if (!offer || challengeCounted) return;
    challengeCounted = true;
    track("challenge_opened", { game: "cricket", overs: String(offer.overs), level: offer.level ?? "own" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  /** "target": the score to chase or defend, before a one-innings game starts. */
  const [stage, setStage] = useState<"menu" | "toss" | "target" | "play">("menu");
  /** A half-played match from before, offered on the menu. */
  const [saved, setSaved] = useState<SavedMatch | null>(() => loadMatch());
  /** A fifty, a hundred, 50 up...: on screen for a few seconds. */
  const [milestone, setMilestone] = useState<Milestone | null>(null);
  const milestoneTimer = useRef<number | null>(null);
  const [toss, setToss] = useState<Toss | null>(null);
  const [innings, setInnings] = useState<0 | 1>(0);
  const [userBats, setUserBats] = useState(true);
  const userBatsRef = useRef(true);
  userBatsRef.current = userBats;
  const [firstInnings, setFirstInnings] = useState<InningsSummary | null>(null);
  const [cards, setCards] = useState<Array<Scorecard | undefined>>([]);
  const cardsRef = useRef<Array<Scorecard | undefined>>([]);
  const inningsRef = useRef<0 | 1>(0);
  inningsRef.current = innings;
  const [plan, setPlan] = useState<BowlPlan>({ bowler: "pace", length: "good", aim: "off" });
  const planRef = useRef(plan);
  planRef.current = plan;
  const [meterAt, setMeterAt] = useState<number | null>(null);
  const meterRef = useRef<number | null>(null);
  const accuracyRef = useRef(0.6);
  const [lastAccuracy, setLastAccuracy] = useState<number | null>(null);
  const [guide, setGuide] = useState(false);
  const aiTimer = useRef<number | null>(null);
  /** A night match under the floodlights (the 3D view). */
  const [night, setNight] = useState<boolean>(() => savedNight());
  /** The 3D picture: Auto (steps down on a slow device), High or Low; 2D is the graphics switch. */
  const [quality, setQuality] = useState<"auto" | "high" | "low">(() => savedQuality());
  /** How far the 3D players have loaded, for the bar. */
  const [loadShare, setLoadShare] = useState<number | null>(() => loadProgress());
  useEffect(() => subscribeLoadProgress(setLoadShare), []);
  /*
    Pause: as in a real match, only when the ball is dead. Asked for during a
    delivery, it waits for the ball to finish; then nothing is bowled until
    Resume. Leaving the tab asks for it too.
  */
  const [paused, setPaused] = useState(false);
  const [pauseWanted, setPauseWanted] = useState(false);
  const pausedRef = useRef(false);
  pausedRef.current = paused || pauseWanted;
  const matchStageRef = useRef(stage);
  matchStageRef.current = stage;
  const [state, setState] = useState<MatchState | null>(null);
  const battingTeam = userBats ? team : opponent;
  const fieldingTeam = userBats ? opponent : team;
  /** The scorecard being written: the first innings, the second, or (slot 2) a Super Over. */
  const card = cards[state?.superOver ? 2 : innings];
  // When you bowl, each over starts on the style of the man bowling it (you can still change it ball by ball).
  const overBowler = card?.bowler;
  const overStyle = card?.bowlers[card.bowler]?.style;
  useEffect(() => {
    if (userBats || !overStyle) return;
    setPlan((p) => (p.bowler === overStyle ? p : { ...p, bowler: overStyle }));
  }, [overBowler, overStyle, userBats]);
  const names = card
    ? {
        striker: card.batters[card.striker] ?? card.batters[0]!,
        nonStriker: card.batters[card.nonStriker] ?? card.batters[1]!,
        bowler: card.bowlers[card.bowler] ?? card.bowlers[0]!,
      }
    : undefined;
  const kitsRef = useRef({ batting: battingKit(battingTeam), fielding: fieldingKit(fieldingTeam), names });
  kitsRef.current = { batting: battingKit(battingTeam), fielding: fieldingKit(fieldingTeam), names };
  /** The direction picked on the pad (left thumb); the shot buttons (right thumb) play it. */
  const [dir, setDir] = useState<ShotDir>("straight");
  const [hudDelivery, setHudDelivery] = useState<Delivery | null>(null);
  const [splash, setSplash] = useState<Splash | null>(null);
  const [callOut, setCallOut] = useState("");
  // Spoken commentary: its own switch (the microphone), and only where the browser can speak.
  const [voiceOn, setVoiceOn] = useState<boolean>(() => commentaryOn());
  const [speechOk, setSpeechOk] = useState(false);
  const [phase, setPhase] = useState<Phase>("idle");
  const [applied, setApplied] = useState<AppliedRound | null>(null);
  const [timingMeter, setTimingMeter] = useState<number | null>(null);
  const [reviewsLeft, setReviewsLeft] = useState(REVIEWS_PER_INNINGS);
  const [shout, setShout] = useState<Shout | null>(null);
  const [playing, setPlaying] = useState<PlayingReview | null>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [summaryReady, setSummaryReady] = useState(false);
  /** The live scorecard over the paused match (the Scorecard button, or C). */
  const [cardView, setCardView] = useState(false);
  /** Settings › Match, Sound, Graphics, Controls (20 December 2026). */
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [recordsOpen, setRecordsOpen] = useState(false);
  const [records, setRecords] = useState<Records>(() => loadRecords());
  const recordsRef = useRef(records);
  recordsRef.current = records;
  // Achievements just won, shown one at a time (and the secret key's one for everything).
  const [toasts, setToasts] = useState<string[]>([]);
  /** Keeps the records and shows each newly unlocked achievement in turn. */
  const keepRecords = useCallback((next: Records, fresh: readonly AchievementId[] = []) => {
    recordsRef.current = next;
    setRecords(next);
    saveRecords(next);
    if (fresh.length) setToasts((q) => [...q, ...fresh]);
  }, []);
  /** After the secret key: the records as it saved them. */
  const reloadRecords = useCallback(() => {
    const next = loadRecords();
    recordsRef.current = next;
    setRecords(next);
  }, []);
  // The secret key typed anywhere in the game (a box for it is in Records, for phones).
  const typedKey = useRef("");
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.length !== 1 || !/[a-z]/i.test(e.key)) return;
      const target = e.target instanceof Element ? e.target : null;
      if (target?.closest("input, textarea, select")) return;
      typedKey.current = (typedKey.current + e.key).slice(-LONGEST_KEY);
      if (!endsWithSecretKey(typedKey.current)) return;
      typedKey.current = "";
      unlockEverything();
      reloadRecords();
      setToasts((q) => [...q, ALL_UNLOCKED]);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [reloadRecords]);
  const [gamePrefs, setGamePrefs] = useState<CricketPrefs>(() => currentPrefs());
  const changePrefs = (next: CricketPrefs) => {
    storePrefs(next);
    setGamePrefs(next);
    // The crowd stops at once when switched off, and comes back with the next ball.
    if (!next.crowd) {
      ambienceStop.current?.();
      ambienceStop.current = null;
    }
  };
  const [conditionsPick, setConditionsPick] = useState<Conditions>(() => savedConditions());
  const changeConditions = (c: Conditions) => {
    saveConditions(c);
    setConditionsPick(c);
  };
  const [matchConditions, setMatchConditions] = useState(() => settleConditions(savedConditions(), Date.now()));
  const conditionsRef = useRef(matchConditions);
  conditionsRef.current = matchConditions;
  const soundOn = usePlayStore((st) => st.soundEnabled);
  const setSoundOn = usePlayStore((st) => st.setSoundEnabled);
  /*
    The 3D view (18 December 2026: "cricket game ... need more realistic ...
    more interactive"). It loads after the game has started drawing in 2D,
    so the match is never held up by it, and a device without WebGL 2 simply
    keeps the 2D view. "2d" is also a choice, for slow phones.
  */
  const [graphics, setGraphics] = useState<Graphics>(() => savedGraphics());
  const [view3d, setView3d] = useState<"off" | "loading" | "on" | "unsupported">("off");
  const [replaying, setReplaying] = useState(false);
  const replayRef = useRef<Replay>({ frames: [], contactAt: 0, state: "done", startAt: 0 });

  const recordRound = usePlayStore((s) => s.recordRound);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const glCanvasRef = useRef<HTMLCanvasElement>(null);
  const view3dRef = useRef<Cricket3D | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const shellRef = useRef<HTMLDivElement>(null);
  const rngRef = useRef<Rng | null>(null);
  const stateRef = useRef<MatchState | null>(null);
  const dirRef = useRef<ShotDir>("straight");
  dirRef.current = dir;
  const recordedRef = useRef(false);
  /** Set while a saved match is put back, so the overs and level it brings don't start a new one. */
  const resumingRef = useRef(false);
  /** The striker raising his bat: when it started (performance.now()), for the 3D view. */
  const celebrateAt = useRef<number | null>(null);
  /** The state before the ball that got your batter out: what the secret second life goes back to. */
  const lastOut = useRef<MatchState | null>(null);
  const secretTaps = useRef<number[]>([]);
  const secretKeys = useRef("");
  const ambienceStop = useRef<(() => void) | null>(null);
  const speechPrimed = useRef(false);
  const swipeRef = useRef<Swipe | null>(null);
  const autoNext = useRef<number | null>(null);
  const live = useRef<Live>({
    phase: "idle",
    phaseAt: 0,
    delivery: null,
    traj: null,
    wide: false,
    releaseAt: 0,
    contactAt: 0,
    shot: null,
    shotAt: null,
    result: null,
    stumpsAt: null,
    bouncePlayed: false,
    steps: 0,
    flight: null,
    excite: 0,
    noShot: null,
    noBall: false,
    freeHit: false,
    trail: [],
    gestureAt: null,
    input: null,
    closeUpAt: null,
  });

  // Test hook, development builds only: lets an automated check play a
  // perfectly timed shot. Stripped from production by Vite.
  if (import.meta.env.DEV && typeof window !== "undefined") (window as unknown as { __cricketLive?: unknown }).__cricketLive = live;

  const goPhase = (p: Phase) => {
    live.current.phase = p;
    live.current.phaseAt = performance.now();
    setPhase(p);
  };

  /** Starts an innings: the batting side, and the target (none in the first). */
  const startInnings = useCallback(
    // `overs`: a challenge's, when it starts in the same moment as its overs are set.
    (index: 0 | 1, userBatsNow: boolean, target: number, overs: Format = format) => {
      const totalBalls = overs * BALLS_PER_OVER;
      const fresh: MatchState = { runs: 0, wickets: 0, ballsBowled: 0, totalBalls, maxWickets: wicketsFor(overs), target, history: [] };
      stateRef.current = fresh;
      setState(fresh);
      setInnings(index);
      inningsRef.current = index;
      setUserBats(userBatsNow);
      userBatsRef.current = userBatsNow;
      const bat = userBatsNow ? team : opponent;
      const field = userBatsNow ? opponent : team;
      cardsRef.current = [...cardsRef.current];
      cardsRef.current[index] = newScorecard(squadPrints(bat.code, 11), squadPrints(field.code, 11));
      setCards(cardsRef.current);
      recordedRef.current = false;
      setApplied(null);
      setSplash(null);
      setHudDelivery(null);
      setTimingMeter(null);
      setReviewsLeft(REVIEWS_PER_INNINGS);
      setShout(null);
      setPlaying(null);
      meterRef.current = null;
      setMeterAt(null);
      setCallOut(
        Number.isFinite(target)
          ? `${bat.name} need ${target} to win off ${totalBalls} balls.`
          : `${bat.name} bat. ${overs} overs, ${wicketsFor(overs)} wickets.`
      );
      live.current = { ...live.current, phase: "idle", result: null, shot: null, shotAt: null, flight: null, stumpsAt: null, delivery: null, traj: null };
      setPhase("idle");
      setStage("play");
    },
    [format, team, opponent]
  );

  const newMatch = useCallback((level: Difficulty, freshOpponent = true) => {
    const seed = Date.now();
    // A change of overs or level in the menu keeps the side you were about to play.
    if (freshOpponent) setMatchSeed(seed);
    const m = createMatch(seed, level);
    rngRef.current = m.rng;
    // The menu's backdrop: an empty first innings, until the toss decides who bats.
    m.state = { ...m.state, target: Number.POSITIVE_INFINITY, totalBalls: format * BALLS_PER_OVER, maxWickets: wicketsFor(format) };
    stateRef.current = m.state;
    setStage("menu");
    setChallenge(null);
    setToss(null);
    setInnings(0);
    inningsRef.current = 0;
    setUserBats(true);
    userBatsRef.current = true;
    setFirstInnings(null);
    cardsRef.current = [];
    setCards([]);
    recordedRef.current = false;
    setState(m.state);
    setApplied(null);
    setSplash(null);
    setCallOut("");
    setHudDelivery(null);
    setTimingMeter(null);
    setReviewsLeft(REVIEWS_PER_INNINGS);
    setShout(null);
    setPlaying(null);
    meterRef.current = null;
    setMeterAt(null);
    setLastAccuracy(null);
    setPaused(false);
    setPauseWanted(false);
    setMilestone(null);
    if (aiTimer.current) window.clearTimeout(aiTimer.current);
    live.current = { ...live.current, phase: "idle", result: null, shot: null, shotAt: null, flight: null, stumpsAt: null, delivery: null, traj: null };
    setPhase("idle");
  }, [format]);

  /** Play from the menu: the toss for a match; straight in (or to the target) for batting or bowling alone. */
  const playFromMenu = () => {
    clearMatch();
    setSaved(null);
    if (mode === "match") {
      setToss(null);
      setStage("toss");
      return;
    }
    if (singleInnings) {
      startInnings(0, true, Number.POSITIVE_INFINITY);
      return;
    }
    // The other side's innings, played out without the pictures: a real score with real figures.
    const rng = rngRef.current;
    if (!rng) return;
    const userBatsNow = mode === "bat";
    const first = userBatsNow ? opponent : team;
    const second = userBatsNow ? team : opponent;
    const sim = simulateInnings(format, difficulty, squadPrints(first.code, 11), squadPrints(second.code, 11), rng, userBatsNow ? "ai" : "user");
    setFirstInnings(sim.summary);
    cardsRef.current = [sim.card];
    setCards(cardsRef.current);
    setUserBats(userBatsNow);
    userBatsRef.current = userBatsNow;
    setStage("target");
  };
  const startTarget = () => {
    if (!firstInnings) return;
    startInnings(1, mode === "bat", firstInnings.runs + 1);
  };
  const pickMode = (m: ArenaMode, chaseNow = withTarget) => {
    saveMode(m, chaseNow);
    setMode(m);
    setWithTarget(chaseNow);
  };

  /** A challenge from a link, taken: its overs and its level, then straight into the chase. */
  const takeChallenge = (c: Challenge) => {
    forgetChallengeInAddress();
    setOffer(null);
    clearMatch();
    setSaved(null);
    const level = c.level ?? difficulty;
    // For this match only, not saved as the player's own choices. Changing the overs or the level
    // starts a fresh match (the effect below); here the chase starts at once instead, so that is skipped.
    resumingRef.current = clampOvers(c.overs) !== format || level !== difficulty;
    setFormat(clampOvers(c.overs));
    setDifficulty(level);
    setMode("bat");
    setWithTarget(true);
    setToss(null);
    setFirstInnings(null);
    cardsRef.current = [];
    setChallenge(c);
    startInnings(0, true, c.target, clampOvers(c.overs));
    track("challenge_accepted", { game: "cricket", overs: String(c.overs), level });
  };
  const dismissChallenge = () => {
    forgetChallengeInAddress();
    setOffer(null);
  };

  /** Picks a saved match up where it stopped: the score, both scorecards, whose innings, the toss. */
  const resumeSaved = () => {
    const m = saved;
    if (!m) return;
    setSaved(null);
    setMode(m.mode);
    setWithTarget(m.chase);
    setChallenge(m.challenge ?? null);
    setFormat(clampOvers(m.format));
    setDifficulty(m.difficulty);
    setTeamCode(m.teamCode);
    setMatchSeed(m.matchSeed);
    if (m.conditions) setMatchConditions({ ...m.conditions, ground: m.conditions.ground ?? settleConditions({ pitch: m.conditions.pitch, weather: m.conditions.weather }, m.matchSeed).ground });
    setToss(m.toss);
    setFirstInnings(m.firstInnings);
    cardsRef.current = m.cards.map((c) => c ?? undefined);
    setCards(cardsRef.current);
    setInnings(m.innings);
    inningsRef.current = m.innings;
    setUserBats(m.userBats);
    userBatsRef.current = m.userBats;
    stateRef.current = m.state;
    setState(m.state);
    recordedRef.current = false;
    resumingRef.current = clampOvers(m.format) !== format || m.difficulty !== difficulty;
    setCallOut(`Welcome back. ${m.userBats ? "You're batting" : "You're bowling"}: ${m.state.runs}/${m.state.wickets} after ${formatOvers(m.state.ballsBowled)} overs.`);
    // An innings that had just ended goes back to its break.
    const ended = isOver(m.state);
    live.current = { ...live.current, phase: ended ? "done" : "idle", result: null, shot: null, shotAt: null, flight: null, stumpsAt: null, delivery: null, traj: null };
    setPhase(ended ? "done" : "idle");
    setStage("play");
  };

  useEffect(() => {
    if (resumingRef.current) {
      resumingRef.current = false;
      return;
    }
    newMatch(difficulty, false);
    // A new format is a new match too; the latest format is read inside.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [difficulty, format]);

  const pickDifficulty = (level: Difficulty) => {
    saveDifficulty(level);
    setDifficulty(level);
  };
  const pickTeam = (code: string) => {
    saveTeam(code);
    setTeamCode(code);
  };
  const pickFormat = (f: Format) => {
    saveFormat(f);
    setFormat(f);
  };
  const callToss = (call: Coin) => {
    const rng = rngRef.current;
    if (!rng) return;
    const t = tossFor(call, rng, format);
    setToss(t);
    if (t.winner === "ai") setCallOut(`${opponent.name} won the toss and chose to ${t.choice} first.`);
    else setCallOut("You won the toss.");
  };
  const chooseAtToss = (choice: TossChoice) => {
    if (!toss) return;
    const t = { ...toss, choice };
    setToss(t);
    startInnings(0, battingFirst(t) === "user", Number.POSITIVE_INFINITY);
  };
  const continueFromToss = () => {
    if (toss) startInnings(0, battingFirst(toss) === "user", Number.POSITIVE_INFINITY);
  };

  useEffect(
    () => () => {
      ambienceStop.current?.();
      if (autoNext.current) window.clearTimeout(autoNext.current);
      stopSpeaking();
    },
    []
  );

  // The commentator reads out each new line; turning the game's sound off silences him at once.
  useEffect(() => {
    setSpeechOk(canSpeak());
    return usePlayStore.subscribe((s) => {
      if (!s.soundEnabled) stopSpeaking();
    });
  }, []);
  useEffect(() => {
    if (callOut) speak(callOut);
  }, [callOut]);
  const toggleCommentary = () => {
    const next = !voiceOn;
    setVoiceOn(next);
    setCommentaryOn(next);
    if (next) {
      primeSpeech();
      speak("Commentary on.");
    }
  };

  useEffect(() => {
    const onChange = () => setFullscreen(document.fullscreenElement === shellRef.current);
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  const togglePauseRef = useRef<() => void>(() => undefined);
  // Functions the bowling and the frame loop call that are defined further down, or change with the match.
  const playShotRef = useRef<((shot: Shot, at: number, input: InputKind) => void) | null>(null);
  const recordOnCardRef = useRef<(r: ShotResult | null, kind: "legal" | "wide" | "no-ball", after: MatchState, runsBefore?: number) => void>(() => undefined);
  /** A milestone on screen: the banner, the crowd, the batter's raised bat. */
  const celebrateRef = useRef<(m: Milestone) => void>(() => undefined);
  // The fan cam: one picture at a time; a milestone beats the boundary that brought it up.
  const [cheer, setCheer] = useState<Cheer | null>(null);
  const cheerHeld = useRef<{ rank: number; at: number } | null>(null);
  const cheerTimer = useRef<number | null>(null);
  const cheerSeq = useRef(0);
  const fanCamRef = useRef<(kind: CheerKind, side: "batting" | "fielding", more?: { batter?: string; placard?: string }) => void>(() => undefined);
  /** The scorecard as it was before the last ball, for a review that overturns it. */
  const cardBeforeBall = useRef<{ slot: number; card: Scorecard } | null>(null);

  const bowl = useCallback(() => {
    const rng = rngRef.current;
    const current = stateRef.current;
    if (!rng || !current || isOver(current) || pausedRef.current) return;
    const L = live.current;
    if (L.phase === "runup" || L.phase === "delivery" || L.phase === "after" || L.phase === "flight") return;
    if (autoNext.current) window.clearTimeout(autoNext.current);
    if (!ambienceStop.current && currentPrefs().crowd) ambienceStop.current = startCrowdAmbience();
    // The first ball is always bowled by a tap: the moment a phone lets the page start speaking.
    if (!speechPrimed.current) {
      speechPrimed.current = true;
      primeSpeech();
    }

    let delivery: Delivery;
    let lineAim: (typeof AIMS)[number];
    let wide: boolean;
    let noBall: boolean;
    const userBowling = !userBatsRef.current;
    if (userBowling) {
      // Your ball: what you planned, as well as you bowled it.
      const p = planRef.current;
      const actual = bowledBall({ ...p, accuracy: accuracyRef.current }, rng);
      delivery = makeDelivery(difficulty, p.bowler, actual.length, rng);
      lineAim = actual.aim;
      wide = actual.wide;
      noBall = actual.noBall;
    } else {
      // The man bowling this over bowls his own style every ball of it.
      const slot = current.superOver ? 2 : inningsRef.current;
      const onCard = cardsRef.current[slot];
      const style = onCard?.bowlers[onCard.bowler]?.style;
      delivery = nextPlannedDelivery(difficulty, current, rng, style).delivery;
      lineAim = rng.pick(AIMS);
      wide = isWide(delivery, rng);
      noBall = !wide && isNoBall(delivery, rng);
    }
    // The pitch and the sky: a green top quickens the seamers, a dusty one turns for the spinners...
    delivery = conditionedDelivery(delivery, conditionsRef.current);
    // The pitch and sky move the ball too: bounce, seam, turn and swing (the review reads the same path).
    const traj = computeTrajectory(delivery, lineAim, rng, conditionsRef.current);
    const freeHit = Boolean(current.freeHit);
    let noShot = resolveShot(null, delivery, null, traj.pitch.x, rng);
    if (noShot.outcome === "out") {
      const outright = wicketsVerdict(traj) === "hitting" && traj.impact.y < 0.25;
      noShot = outright ? { ...noShot, howOut: "bowled" } : { ...noShot, howOut: "lbw", detail: "No shot, struck on the pad. LBW" };
    }
    // A leave that beats the keeper too: byes.
    noShot = runningAndKeeping(noShot, delivery, traj.pitch.x, rng);
    if (noBall) noShot = protectFromDismissal(noShot, "no-ball");
    else if (freeHit) noShot = protectFromDismissal(noShot, "free-hit");
    const now = performance.now();
    live.current = {
      ...L,
      delivery,
      traj,
      wide,
      releaseAt: now + RUNUP_MS,
      contactAt: now + RUNUP_MS + delivery.travelMs,
      shot: null,
      shotAt: null,
      result: null,
      stumpsAt: null,
      bouncePlayed: false,
      steps: 0,
      flight: null,
      excite: 0,
      noShot,
      noBall,
      freeHit,
      trail: [],
      gestureAt: null,
      input: null,
      closeUpAt: null,
    };
    replayRef.current = { frames: [], contactAt: now + RUNUP_MS + delivery.travelMs, state: "recording", startAt: 0 };
    // The computer's batter: his answer to your ball, played at the moment he times it.
    if (aiTimer.current) window.clearTimeout(aiTimer.current);
    if (userBowling && !wide) {
      const situation = {
        runsNeeded: Number.isFinite(current.target) ? current.target - current.runs : null,
        ballsLeft: current.totalBalls - current.ballsBowled,
        wicketsLeft: current.maxWickets - current.wickets,
      };
      const ai = aiShot(delivery, traj.pitch.x, situation, difficulty, accuracyRef.current, rng);
      if (ai.shot) {
        const shot = ai.shot;
        const fireAt = now + RUNUP_MS + delivery.travelMs + ai.offsetMs + INPUT_ALLOWANCE_MS.key;
        aiTimer.current = window.setTimeout(() => playShotRef.current?.(shot, performance.now(), "key"), Math.max(0, fireAt - performance.now()));
      }
    }
    setReplaying(false);
    setHudDelivery(delivery);
    setSplash(null);
    setTimingMeter(null);
    setShout(null);
    goPhase("runup");
  }, [difficulty]);

  /** One ball on the innings' scorecard: the batter's and bowler's figures, and a new bowler at the end of an over. */
  const recordOnCard = useCallback(
    (r: ShotResult | null, kind: "legal" | "wide" | "no-ball", after: MatchState, runsBefore?: number) => {
      const i = after.superOver ? 2 : inningsRef.current;
      const before = cardsRef.current[i];
      if (!before) return;
      cardBeforeBall.current = { slot: i, card: before };
      const runs = r ? (typeof r.outcome === "number" ? r.outcome : (r.runsBeforeOut ?? 0)) : 0;
      const wicket = !!r && r.outcome === "out";
      const bowlerName = before.bowlers[before.bowler]?.name ?? "the bowler";
      const fielding = squadPrints((userBatsRef.current ? opponent : team).code, 11);
      const keeper = fielding[1]?.name ?? "the keeper";
      // A catch in the deep goes to one of the other nine fielders, the same one for the same ball.
      const catchers = fielding.filter((f, k) => k !== 1 && f.name !== bowlerName);
      const catcher = catchers[(after.ballsBowled * 7 + after.runs) % Math.max(1, catchers.length)]?.name ?? "a fielder";
      const how = r?.howOut;
      const howOut = !wicket
        ? undefined
        : how === "lbw"
          ? `lbw b ${bowlerName}`
          : how === "caught-behind"
            ? `c †${keeper} b ${bowlerName}`
            : how === "caught"
              ? `c ${catcher} b ${bowlerName}`
              : how === "run-out"
                ? `run out (${catcher})`
                : how === "stumped"
                  ? `st †${keeper} b ${bowlerName}`
                  : how === "hit-wicket"
                    ? `hit wicket b ${bowlerName}`
                    : `b ${bowlerName}`;
      let next = recordBall(before, { runs, kind, wicket, howOut, extra: r?.extra, runOut: how === "run-out", nonStrikerOut: how === "run-out" && !!r?.nonStrikerOut }, after.ballsBowled);
      const overEnded = kind === "legal" && after.ballsBowled % BALLS_PER_OVER === 0 && !isOver(after);
      if (overEnded) next = { ...next, bowler: chooseBowler(next, format) };
      cardsRef.current = [...cardsRef.current];
      cardsRef.current[i] = next;
      setCards(cardsRef.current);
      {
        const got = ballAchievements({ userBats: userBatsRef.current, state: after, card: next, overEnded, bowlerBefore: before.bowlers[before.bowler], bowlerAfter: next.bowlers[before.bowler] });
        if (got.length) {
          const u = unlock(recordsRef.current, got);
          if (u.fresh.length) keepRecords(u.records, u.fresh);
        }
      }
      // 50, 100, 150, 200: the batter's first, then the side's.
      const faced = before.batters[before.striker];
      const now = faced ? next.batters[before.striker] : undefined;
      const mark = (a: number, b: number) => [50, 100, 150, 200].find((m) => a < m && b >= m);
      const batterMark = faced && now ? mark(faced.runs, now.runs) : undefined;
      const sideMark = runsBefore === undefined ? undefined : mark(runsBefore, after.runs);
      const ours = userBatsRef.current;
      const side = (ours ? team : opponent).code;
      if (batterMark && now) {
        celebrateRef.current({
          big: batterMark === 50 ? "FIFTY!" : batterMark === 100 ? "HUNDRED!" : batterMark === 150 ? "150!" : "DOUBLE HUNDRED!",
          line: milestoneLine(now),
          kind: "batter",
          ours,
          name: now.name,
        });
      } else if (sideMark) {
        celebrateRef.current({ big: `${sideMark} UP`, line: `${side} ${after.runs}/${after.wickets} in ${formatOvers(after.ballsBowled)} overs`, kind: "team", ours });
      }
    },
    [format, team, opponent, keepRecords]
  );

  recordOnCardRef.current = recordOnCard;

  /** Applies a finished ball to the match and shows what happened. */
  const settle = useCallback((r: ShotResult) => {
    const rng = rngRef.current;
    const current = stateRef.current;
    const L = live.current;
    if (!rng || !current || !L.delivery) return;
    const next = L.noBall ? applyNoBall(current, r) : applyBall(current, L.delivery, aimForShot(L.shot), r);
    stateRef.current = next;
    setState(next);
    // Hit wicket: the batter broke them himself, playing the shot.
    if (r.howOut === "hit-wicket" && L.stumpsAt === null) {
      L.stumpsAt = performance.now();
      sfx("stumps");
    }
    recordOnCardRef.current(r, L.noBall ? "no-ball" : "legal", next, current.runs);
    // The winning runs off your bat: he raises it, and the camera goes in close.
    if (userBatsRef.current && Number.isFinite(next.target) && next.runs >= next.target) {
      celebrateAt.current = performance.now();
      L.closeUpAt = celebrateAt.current;
    }
    // Your batter out: the secret second life can put the ball back as a dot.
    lastOut.current = r.outcome === "out" && userBatsRef.current && !current.superOver ? current : null;
    if (L.noBall) {
      const runs = typeof r.outcome === "number" ? r.outcome : 0;
      setCallOut(
        next.runs >= next.target
          ? "No-ball, and that wins it!"
          : `No-ball! ${runs > 0 ? `${runs} off the bat and one for the no-ball. ` : "A run for the no-ball. "}The next ball is a FREE HIT.`
      );
    } else if (L.freeHit && r.outcome !== "out" && typeof r.outcome === "number" && r.outcome >= 4) {
      setCallOut(r.outcome === 6 ? "Free hit, and it goes all the way. SIX!" : "Free hit, cashed in. Four!");
    } else {
      const line = commentary(current, next, r, rng, userBatsRef.current ? "you" : "they");
      // Byes, a run-out, a stumping: say what happened first (byes are not the batter's four).
      if (specialBig(r)) setCallOut(r.extra ? `${r.detail}.${next.runs >= next.target ? " And that wins it!" : ""}` : `${r.detail}! ${line.replace(/^Wicket! /, "")}`);
      else {
        // The commentator's words for the ball first ("Driven through the covers!"), then the score.
        const call = ballCall(r, { ...L.delivery, movement: L.traj?.deviation }, next.history.length);
        const said = call ? `${call} ${r.outcome === "out" ? line.replace(/^Wicket! /, "") : line}` : line;
        setCallOut(powerplayJustEnded(current, next) && !isOver(next) ? `${said} That's the end of the powerplay: ${next.runs}/${next.wickets}.` : said);
      }
    }

    // LBW shouts can be reviewed (when you bat); a clean bowled cannot.
    if (r.outcome === "out" && r.howOut === "lbw" && L.traj && userBatsRef.current) {
      const onField = umpireDecision(L.traj, L.shot !== null, rng);
      setShout({ trajectory: L.traj, playedShot: L.shot !== null, onField, state: current });
      setCallOut(onField === "out" ? "Big appeal for LBW... and the finger goes up. Review it?" : "Big appeal for LBW... not out says the umpire. You can still review.");
    }

    const tone: Splash["tone"] = r.outcome === "out" ? "out" : r.outcome === 6 ? "six" : r.outcome === 4 ? "four" : r.outcome === 0 ? "dot" : "runs";
    const big =
      specialBig(r) ??
      (r.outcome === "out"
        ? r.howOut === "lbw"
          ? "LBW!"
          : r.howOut === "caught" || r.howOut === "caught-behind"
            ? "CAUGHT!"
            : "BOWLED!"
        : r.outcome === 6
          ? "SIX!"
          : r.outcome === 4
            ? "FOUR!"
            : r.outcome === 0
              ? "DOT BALL"
              : `${r.outcome} RUN${r.outcome === 1 ? "" : "S"}`);
    const timing =
      r.shot === null
        ? "No shot"
        : r.contact === "perfect"
          ? "PERFECT TIMING"
          : r.contact === "great"
            ? "GREAT TIMING"
            : r.contact === "miss"
              ? "MISSED"
              : r.offsetMs < 0
                ? "EARLY"
                : "LATE";
    setSplash({
      timing: L.noBall ? `NO-BALL · FREE HIT NEXT${r.shot ? ` · ${timing}` : ""}` : `${timing}${r.shot ? ` · ${r.shotName}` : ""}`,
      big: L.noBall && typeof r.outcome === "number" && r.outcome < 4 ? "NO BALL" : big,
      tone: L.noBall && tone === "dot" ? "wide" : tone,
    });

    // The fan cam: the batting side's fans for a four or a six off the bat, the fielding side's for a wicket
    // (not for an LBW you can still review). A milestone on the same ball has already taken it.
    if ((r.outcome === 6 || r.outcome === 4) && !r.extra) fanCamRef.current(r.outcome === 6 ? "six" : "four", "batting");
    else if (r.outcome === "out" && !(r.howOut === "lbw" && userBatsRef.current)) fanCamRef.current("wicket", "fielding");
    if (r.outcome === "out") L.excite = Math.max(L.excite, 0.85);

    if (r.outcome === "out") {
      buzz([70, 50, 70]);
      sfx("crowd-groan");
    } else if (L.noBall) sfx("crowd-cheer");
    else if (r.outcome === 6) sfx("crowd-roar");
    else if (r.outcome === 4) sfx(boundaryStreak(next.history) >= 2 ? "crowd-roar" : "crowd-cheer");

    const over = isOver(next);
    // A boundary gets the ground's music and the dhol, unless it won the match (the winning fanfare has the stage then).
    if (r.outcome !== "out" && typeof r.outcome === "number" && r.outcome >= 4 && !over) window.setTimeout(() => sfx("boundary-music"), 450);
    goPhase(over ? "done" : "result");
  }, []);

  const difficultyRef = useRef(difficulty);
  difficultyRef.current = difficulty;

  /**
   * Plays a shot. `at` is when the input happened (the finger landing, the
   * key going down), not when this ran, and the result is scored against
   * the perfect moment moved later by the input device's usual delay.
   */
  const playShot = useCallback((shot: Shot, at: number, input: InputKind) => {
    const L = live.current;
    if (L.phase !== "delivery" || L.shotAt !== null || !L.delivery || !L.traj || !rngRef.current) return;
    // A press that began before the ball left the hand is not a shot at it.
    if (at < L.releaseAt) return;
    L.shot = shot;
    L.shotAt = at;
    L.gestureAt = null;
    L.input = input;
    if (L.wide) return; // you can swing at a wide; it is still a wide.
    const offset = at - L.contactAt - INPUT_ALLOWANCE_MS[input];
    let r = resolveShot(offset, L.delivery, shot, L.traj.pitch.x, rngRef.current, { anyDirection: difficultyRef.current === "easy" });
    // Beaten and out: bowled if it would have hit low and straight, otherwise it hit the pad - an LBW shout.
    if (r.outcome === "out" && r.contact === "miss") {
      const outright = wicketsVerdict(L.traj) === "hitting" && L.traj.impact.y < 0.25;
      r = outright ? { ...r, howOut: "bowled", detail: "Beaten. Bowled" } : { ...r, howOut: "lbw", detail: "Struck on the pad. LBW" };
    }
    // The powerplay: only two men out, so the gaps on the rope are open.
    const before = stateRef.current;
    if (before && inPowerplay(before)) r = withPowerplay(r);
    // The rest of the ball: byes, leg-byes, a stumping, a run-out going for the extra run.
    r = runningAndKeeping(r, L.delivery, L.traj.pitch.x, rngRef.current);
    if (L.noBall) r = protectFromDismissal(r, "no-ball");
    else if (L.freeHit) r = protectFromDismissal(r, "free-hit");
    L.result = r;
    // The timing meter is about your timing: not shown for the computer's.
    if (userBatsRef.current) setTimingMeter(Math.max(-320, Math.min(320, offset)));
    if (shot.kind === "loft" && r.contact !== "miss") window.setTimeout(() => sfx("whoosh"), 60);
  }, []);
  playShotRef.current = playShot;

  /** Bowling: the first press starts the accuracy needle, the second lets the ball go. */
  const bowlTap = useCallback(() => {
    const L = live.current;
    if (pausedRef.current) return;
    if (L.phase !== "idle" && L.phase !== "result") return;
    const current = stateRef.current;
    if (!current || isOver(current)) return;
    if (meterRef.current === null) {
      const at = performance.now();
      meterRef.current = at;
      setMeterAt(at);
      return;
    }
    const accuracy = meterAccuracy(performance.now() - meterRef.current);
    accuracyRef.current = accuracy;
    setLastAccuracy(accuracy);
    meterRef.current = null;
    setMeterAt(null);
    bowl();
  }, [bowl]);

  // Keyboard: arrows/WASD to play, Shift to loft, L toggles loft, Space bowls between balls.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const L = live.current;
      // The menu, the toss and the innings break have their own buttons.
      if (matchStageRef.current !== "play") return;
      if (e.key.length === 1 && /[a-z]/i.test(e.key)) {
        secretKeys.current = (secretKeys.current + e.key.toLowerCase()).slice(-4);
        if (secretKeys.current === "life") {
          secretKeys.current = "";
          secondLifeRef.current();
          return;
        }
      }
      if (e.code === "KeyP" || e.code === "Escape") {
        e.preventDefault();
        togglePauseRef.current();
        return;
      }
      if (e.code === "KeyC" && matchStageRef.current === "play" && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        openScorecardRef.current();
        return;
      }
      if (pausedRef.current) return;
      if (!userBatsRef.current) {
        const target = e.target instanceof Element ? e.target : null;
        if (target?.closest("select, input, textarea")) return;
        // Space or Enter on a focused button already presses that button.
        if ((e.code === "Space" || e.code === "Enter") && target?.closest("button")) return;
        if (L.phase !== "idle" && L.phase !== "result") return;
        const p = planRef.current;
        // As the screen shows it: the off side on the left, as on the batting pad.
        const lines = ["off", "straight", "leg"] as const;
        const li = lines.indexOf(p.aim);
        const lengths = ["yorker", "full", "good", "short", "bouncer"] as const;
        const le = lengths.indexOf(p.length);
        if (e.code === "Space" || e.code === "Enter") {
          e.preventDefault();
          bowlTap();
        } else if (e.code === "ArrowLeft") setPlan({ ...p, aim: lines[Math.max(0, li - 1)]! });
        else if (e.code === "ArrowRight") setPlan({ ...p, aim: lines[Math.min(2, li + 1)]! });
        else if (e.code === "ArrowUp") setPlan({ ...p, length: lengths[Math.max(0, le - 1)]! });
        else if (e.code === "ArrowDown") setPlan({ ...p, length: lengths[Math.min(4, le + 1)]! });
        else if (e.code === "Digit1") setPlan({ ...p, bowler: "pace" });
        else if (e.code === "Digit2") setPlan({ ...p, bowler: "medium" });
        else if (e.code === "Digit3") setPlan({ ...p, bowler: "spin" });
        return;
      }
      if (L.phase === "delivery") {
        const shot = shotFromKey(e.code, e.shiftKey, false);
        if (shot) {
          e.preventDefault();
          if (!e.repeat) playShot(shot, eventTime(e), "key");
        }
        return;
      }
      // A key on the start screen's own controls (the team list, the difficulty) works that control instead.
      const target = e.target instanceof Element ? e.target : null;
      if (target?.closest("select, input, textarea, .cp-prompt button")) return;
      if ((e.code === "Space" || e.code === "Enter") && (L.phase === "idle" || L.phase === "result")) {
        e.preventDefault();
        bowl();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [bowl, playShot, bowlTap]);

  // Swipes on the ground play the shot the moment the gesture is clear; a
  // tap plays the picked direction. Either way the shot is timed from the
  // moment the finger landed.
  const onPointerDown = (e: React.PointerEvent) => {
    const L = live.current;
    if (stage !== "play" || paused) return;
    if (L.phase === "idle" || L.phase === "result") {
      if (userBatsRef.current) bowl();
      else bowlTap();
      return;
    }
    if (!userBatsRef.current) return;
    const at = eventTime(e);
    swipeRef.current = { x: e.clientX, y: e.clientY, id: e.pointerId, done: false, at, input: inputKindOf(e.pointerType) };
    if (L.phase === "delivery" && L.shotAt === null && at >= L.releaseAt) L.gestureAt = at;
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const sw = swipeRef.current;
    if (!sw || sw.done || sw.id !== e.pointerId) return;
    const dx = e.clientX - sw.x;
    const dy = e.clientY - sw.y;
    if (Math.hypot(dx, dy) > 22) {
      sw.done = true;
      playShot(shotFromSwipe(dx, dy, false), sw.at, sw.input);
    }
  };
  const endGesture = () => {
    swipeRef.current = null;
    live.current.gestureAt = null;
  };
  const onPointerUp = (e: React.PointerEvent) => {
    const sw = swipeRef.current;
    if (!sw || sw.id !== e.pointerId) return;
    if (!sw.done) playShot({ dir: dirRef.current, kind: "ground" }, sw.at, sw.input);
    endGesture();
  };

  // Auto-bowl the next ball after a short pause, unless a review is pending
  // (a longer pause after a four or a six in 3D, for its replay).
  useEffect(() => {
    if (phase !== "result" || shout || !userBats || stage !== "play" || paused || pauseWanted) return;
    const L = live.current;
    const R = replayRef.current;
    const worth = replayWorthy(L.result, userBats);
    const replayMs = view3dRef.current && worth && R.state === "recording" && R.frames.length > 8 ? replayLength(R) : 0;
    autoNext.current = window.setTimeout(() => bowl(), NEXT_BALL_MS + replayMs + (milestone ? 2600 : 0));
    return () => {
      if (autoNext.current) window.clearTimeout(autoNext.current);
    };
  }, [phase, shout, bowl, userBats, stage, paused, pauseWanted, milestone]);

  // The milestone banner, the crowd and the raised bat (when it's the batter's).
  celebrateRef.current = (m: Milestone) => {
    if (milestoneTimer.current) window.clearTimeout(milestoneTimer.current);
    setMilestone(m);
    live.current.excite = 1;
    if (m.kind === "batter") {
      celebrateAt.current = performance.now();
      live.current.closeUpAt = celebrateAt.current;
      const mark = m.big.startsWith("FIFTY") ? "50" : m.big.startsWith("HUNDRED") ? "100" : m.big.startsWith("150") ? "150" : "200";
      fanCamRef.current(mark === "50" ? "fifty" : "hundred", "batting", { batter: m.name, placard: mark });
    }
    sfx("crowd-roar");
    if (m.kind === "batter") window.setTimeout(() => sfx("boundary-music"), 250);
    milestoneTimer.current = window.setTimeout(() => {
      setMilestone(null);
      // The ball's result stays off once the batter's moment has had the screen.
      if (m.kind === "batter") setSplash(null);
    }, m.kind === "batter" ? 3600 : 2600);
  };
  useEffect(() => () => {
    if (milestoneTimer.current) window.clearTimeout(milestoneTimer.current);
    if (cheerTimer.current) window.clearTimeout(cheerTimer.current);
  }, []);

  fanCamRef.current = (kind, side, more) => {
    if (!currentPrefs().fanCam) return;
    const now = performance.now();
    const held = cheerHeld.current;
    if (held && now - held.at < 800 && held.rank > CHEER_RANK[kind]) return;
    const batting = userBatsRef.current ? team : opponent;
    const fielding = userBatsRef.current ? opponent : team;
    cheerSeq.current += 1;
    cheerHeld.current = { rank: CHEER_RANK[kind], at: now };
    setCheer({ kind, team: side === "batting" ? batting : fielding, batter: more?.batter, placard: more?.placard, id: cheerSeq.current });
    if (cheerTimer.current) window.clearTimeout(cheerTimer.current);
    cheerTimer.current = window.setTimeout(() => setCheer(null), FAN_CAM_MS);
  };
  // The next ball: the picture goes back to the middle.
  useEffect(() => {
    if (phase === "runup" || stage !== "play") setCheer(null);
  }, [phase, stage]);

  /*
    The secret (asked 19 December 2026: "if the player was out, to get him
    back keep one secret option to continue again"): tap the score three
    times, or type "life", while your batter's wicket is still on screen.
    20 December 2026: "it show zero for that ball but ... playing again for
    that ball". So the ball is taken back altogether and bowled again: the
    score, the over, the batter's balls and the bowler's figures are as they
    were before it. Not shown anywhere in the game; the result doesn't
    mention it either.
  */
  const secondLife = () => {
    const base = lastOut.current;
    const current = stateRef.current;
    const L = live.current;
    if (!base || !current || !userBatsRef.current || (L.phase !== "result" && L.phase !== "done")) return;
    const lastBall = current.history[current.history.length - 1];
    if (!lastBall || lastBall.outcome !== "out" || current.ballsBowled !== base.ballsBowled + 1) return;
    lastOut.current = null;
    replayTheBall(base);
    setSummaryReady(false);
    sfx("crowd-cheer");
  };
  const secondLifeRef = useRef(secondLife);
  secondLifeRef.current = secondLife;
  const onScoreTap = (e: React.PointerEvent) => {
    e.stopPropagation();
    const now = performance.now();
    secretTaps.current = [...secretTaps.current.filter((t) => now - t < 1200), now];
    if (secretTaps.current.length >= 3) {
      secretTaps.current = [];
      secondLife();
    }
  };
  // The menu's music: under the menu and the toss, gone when the first ball is bowled.
  useEffect(() => {
    if (stage === "play" || !gamePrefs.music) return;
    const stop = startMenuMusic();
    return stop;
  }, [stage, gamePrefs.music]);
  // On the menu the coming match's conditions follow the choice; once it starts they stay as they are.
  useEffect(() => {
    if (stage === "menu") setMatchConditions(settleConditions(conditionsPick, matchSeed));
  }, [stage, conditionsPick, matchSeed]);
  /** Another side to play: the next seed that gives someone else. */
  const changeOpponent = () => {
    let seed = matchSeed + 1;
    while (opponentFor(team.code, seed).code === opponent.code) seed++;
    setMatchSeed(seed);
  };
  useEffect(() => {
    if (toasts.length === 0) return;
    const id = window.setTimeout(() => setToasts((q) => q.slice(1)), 3500);
    return () => window.clearTimeout(id);
  }, [toasts]);
  // The scorecard closes when the match goes on.
  useEffect(() => {
    if (!paused) setCardView(false);
  }, [paused]);
  /** Opens the scorecard: the match pauses first (after this ball, if one is in the air). */
  const openScorecard = () => {
    setCardView(true);
    if (!paused && !pauseWanted) togglePauseRef.current();
  };
  const openScorecardRef = useRef(openScorecard);
  openScorecardRef.current = openScorecard;
  // A pause asked for during a delivery happens when the ball is dead (see pauseCanStart).
  useEffect(() => {
    if (pauseWanted && pauseCanStart(phase, live.current.phase)) {
      setPauseWanted(false);
      setPaused(true);
    }
  }, [pauseWanted, phase]);
  const togglePause = () => {
    if (paused) {
      setPaused(false);
      return;
    }
    if (pauseWanted) {
      setPauseWanted(false);
      return;
    }
    if (autoNext.current) window.clearTimeout(autoNext.current);
    meterRef.current = null;
    setMeterAt(null);
    const p = live.current.phase;
    if (p === "idle" || p === "result") setPaused(true);
    else if (p !== "done") setPauseWanted(true);
  };
  togglePauseRef.current = togglePause;
  // Leaving the tab pauses the match (between balls), so nobody is bowled at while away.
  useEffect(() => {
    const onHide = () => {
      if (document.hidden && matchStageRef.current === "play" && !pausedRef.current && live.current.phase !== "done") togglePauseRef.current();
    };
    document.addEventListener("visibilitychange", onHide);
    return () => document.removeEventListener("visibilitychange", onHide);
  }, []);
  // The floodlights and the picture quality: on the 3D view as soon as there is one, and whenever they change.
  useEffect(() => {
    if (view3d === "on") view3dRef.current?.setConditions(matchConditions);
  }, [matchConditions, view3d]);
  useEffect(() => {
    if (view3d === "on") view3dRef.current?.setNight(night);
  }, [night, view3d]);
  useEffect(() => {
    if (view3d === "on") view3dRef.current?.setQuality(quality);
  }, [quality, view3d]);
  const picture: "auto" | "high" | "low" | "2d" = graphics === "2d" ? "2d" : quality;
  const pickPicture = (q: "auto" | "high" | "low" | "2d") => {
    if (q === "2d") {
      setGraphics("2d");
      saveGraphics("2d");
      return;
    }
    if (graphics !== "3d") {
      setGraphics("3d");
      saveGraphics("3d");
    }
    setQuality(q);
    saveQuality(q);
  };
  useEffect(
    () => () => {
      if (aiTimer.current) window.clearTimeout(aiTimer.current);
    },
    []
  );

  // The canvas only exists while the match screen is showing (not before the
  // first state, not behind the scorecard), so the loop starts with it.
  const stageMounted = state !== null && !(phase === "done" && summaryReady && !shout && !playing);

  // The 3D view: three.js is fetched only now, with the game already drawing
  // in 2D underneath, and given back (with its GPU memory) when the match
  // screen goes. Without WebGL 2 the 2D view simply stays.
  useEffect(() => {
    if (!stageMounted || graphics !== "3d") {
      setView3d("off");
      return;
    }
    const canvas = glCanvasRef.current;
    if (!canvas) return;
    let cancelled = false;
    let view: Cricket3D | null = null;
    setView3d("loading");
    import("./three/scene3d")
      .then((m) => {
        if (cancelled) return;
        view = m.createCricket3D(canvas);
        if (!view) {
          setView3d("unsupported");
          return;
        }
        const r = stageRef.current?.getBoundingClientRect();
        if (r) view.resize(r.width, r.height, Math.min(2, window.devicePixelRatio || 1));
        view3dRef.current = view;
        setView3d("on");
      })
      .catch(() => {
        if (!cancelled) setView3d("unsupported");
      });
    return () => {
      cancelled = true;
      if (view3dRef.current === view) view3dRef.current = null;
      view?.dispose();
    };
  }, [stageMounted, graphics]);

  // The render loop.
  useEffect(() => {
    const canvas = canvasRef.current;
    const stage = stageRef.current;
    if (!canvas || !stage) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    let raf = 0;
    let W = 0;
    let H = 0;
    let dpr = 1;
    let sized3d: Cricket3D | null = null;
    const resize = () => {
      const r = stage.getBoundingClientRect();
      dpr = Math.min(2, window.devicePixelRatio || 1);
      W = r.width;
      H = r.height;
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
      canvas.style.width = `${W}px`;
      canvas.style.height = `${H}px`;
      view3dRef.current?.resize(W, H, dpr);
      sized3d = view3dRef.current;
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(stage);
    const t0 = performance.now();

    const frame = (now: number) => {
      const L = live.current;
      const t = (now - t0) / 1000;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      L.excite = Math.max(0, L.excite - 0.008);

      // ── advance the ball ──────────────────────────────────────────────
      let runup = 0;
      let ballPos: SceneFrame["ball"] = null;
      let marker: SceneFrame["marker"] = null;
      let backlift = 0;
      let swing: number | null = null;
      const d = L.delivery;
      const tr = L.traj;
      const showMarker = difficulty !== "hard";

      if (L.phase === "runup" && d && tr) {
        runup = Math.min(1, (now - L.phaseAt) / RUNUP_MS);
        const stepsDue = Math.floor(runup * 9);
        while (L.steps < stepsDue) {
          L.steps++;
          sfx("footstep");
        }
        if (showMarker && !L.wide) marker = { x: tr.pitch.x, z: tr.pitch.z, alpha: Math.min(1, runup * 2) };
        backlift = Math.max(0, (runup - 0.75) * 2);
        if (now >= L.releaseAt) goPhase("delivery");
      } else if (L.phase === "delivery" && d && tr) {
        runup = 1 + Math.min(0.9, (now - L.releaseAt) / 700);
        const rawP = (now - L.releaseAt) / d.travelMs;
        // A touch still being read as a tap or a swipe keeps the ball at the bat for a moment (GESTURE_HOLD_MS).
        const holding = L.gestureAt !== null && L.shotAt === null && now - L.gestureAt < GESTURE_HOLD_MS;
        const p = holding ? Math.min(rawP, 1) : rawP;
        const fate = L.result ?? (L.shot === null ? L.noShot : null);
        const after = fate?.howOut === "bowled" ? "stumps" : fate?.howOut === "lbw" ? "pad" : "keeper";
        ballPos = ballAt(tr, Math.min(1.35, p), d.bowler, L.wide, after);
        L.trail.push(ballPos);
        if (L.trail.length > TRAIL_FRAMES) L.trail.shift();
        if (!L.wide && showMarker) marker = { x: tr.pitch.x, z: tr.pitch.z, alpha: Math.max(0, 1 - p * 1.4) };
        else if (!L.wide && difficulty === "hard") marker = { x: tr.pitch.x, z: tr.pitch.z, alpha: Math.max(0, 0.9 - p * 1.6) };
        const pitchP = (RELEASE.z - tr.pitch.z) / (RELEASE.z - PAD_Z);
        if (!L.bouncePlayed && p >= pitchP) {
          L.bouncePlayed = true;
          sfx("bounce");
        }
        backlift = 1;
        if (L.shotAt !== null) swing = (now - L.shotAt) / 260;

        const r = L.result;
        if (r && r.contact !== "miss" && p >= 1) {
          // Bat meets ball: the sound, then the ball leaves the bat.
          sfx(r.contact === "perfect" || r.contact === "great" ? "bat-perfect" : r.contact === "edge" ? "bat-edge" : r.shot?.kind === "defend" ? "defend" : "bat-good");
          if (L.input === "touch") buzz(r.contact === "perfect" || r.contact === "great" ? 35 : 15);
          if (r.outcome === 6 || r.outcome === 4) L.excite = 1;
          L.trail = [];
          goPhase("after");
        } else if (p >= 1.35 || (r?.howOut === "bowled" && p >= 1.33)) {
          // Past the bat.
          if (L.wide) {
            const next = applyWide(stateRef.current!);
            stateRef.current = next;
            setState(next);
            recordOnCardRef.current(null, "wide", next, next.runs - 1);
            setSplash({ timing: "Too wide", big: "WIDE", tone: "wide" });
            setCallOut("Wide. A free run, and the ball is bowled again.");
            goPhase(isOver(next) ? "done" : "result");
          } else {
            const res = r ?? L.noShot!;
            L.result = res;
            // Bowled, or stumped: the bails come off.
            if (res.howOut === "bowled" || res.howOut === "stumped") {
              L.stumpsAt = now;
              sfx("stumps");
            } else if (res.outcome === "out") {
              sfx("defend");
            } else sfx("crowd-ooh");
            settle(res);
          }
        }
      } else if (L.phase === "after" && d && tr && L.result) {
        const k = (now - L.phaseAt) / 1000;
        swing = 1 + k * 2;
        backlift = 1;
        runup = 1.9;
        ballPos = ballOffBat(L.result, tr, k);
        if (k > 0.42) {
          const r = L.result;
          if (r.landing && (r.landing.distance > 0.2 || r.outcome !== 0)) {
            L.flight = {
              angle: r.landing.angle,
              distance: r.landing.distance,
              airborne: r.landing.airborne,
              caught: r.outcome === "out",
              runs: typeof r.outcome === "number" ? r.outcome : 0,
              p: 0,
            };
            goPhase("flight");
          } else settle(r);
        }
      } else if (L.phase === "flight" && L.flight && L.result) {
        const dur = L.flight.distance > 1 ? 2100 : L.flight.caught ? 1800 : L.flight.runs >= 4 ? 1700 : 1200 + L.flight.runs * 380;
        L.flight.p = Math.min(1, (now - L.phaseAt) / dur);
        if (L.flight.p >= 1) {
          if (L.flight.caught) sfx("defend");
          settle(L.result);
        }
      } else if ((L.phase === "result" || L.phase === "done") && L.result) {
        swing = L.result.shot ? 1.4 : null;
        backlift = 0.2;
        runup = 0;
      }

      const r = L.result;
      // The 3D view when it is up (it can drop out if the GPU loses its context: then 2D again).
      let view = view3dRef.current;
      if (view?.lost) {
        view3dRef.current = null;
        view = null;
        setView3d("unsupported");
      }
      if (view && view !== sized3d) {
        view.resize(W, H, dpr);
        sized3d = view;
      }
      if (view) ctx.clearRect(0, 0, W, H);

      // A milestone or the winning runs: the director cuts from the ball in the field to the batter
      // raising his bat, close up, and stays on the live view until the next ball (both views).
      const closeUpOn = L.closeUpAt !== null && (L.phase === "result" || L.phase === "done");
      const closeUp = closeUpOn ? celebrateLevel(L.closeUpAt, now) : 0;
      // Seconds since the ball reached the boundary, the fielder or the catcher: the throw back to the keeper.
      const sinceSettled = L.phase === "result" || L.phase === "done" ? (now - L.phaseAt) / 1000 : 0;

      // The replay of a four or a six: the recorded frames again, side-on and slowed down.
      // A close-up plays first; the replay waits for it to finish.
      const R = replayRef.current;
      if (view && R.state === "recording" && L.phase === "result" && replayWorthy(r, userBatsRef.current) && R.frames.length > 8 && now - L.phaseAt >= REPLAY_LEAD_MS && closeUp === 0) {
        R.state = "playing";
        R.startAt = now;
        setReplaying(true);
      }
      if (R.state === "playing") {
        const [from, to] = replaySpan(R);
        const clock = from + (now - R.startAt) * REPLAY_SPEED;
        if (!view || L.phase !== "result" || clock > to + 120) {
          R.state = "done";
          setReplaying(false);
        } else {
          view.renderBroadcast({ ...replayFrameAt(R.frames, clock), t }, { camera: "replay", k: (clock - from) / Math.max(1, to - from) });
          raf = requestAnimationFrame(frame);
          return;
        }
      }

      if ((L.phase === "flight" || ((L.phase === "result" || L.phase === "done") && L.flight)) && L.flight && !closeUpOn) {
        if (view) view.renderFlight({ t, flight: L.flight, excite: L.excite, kits: kitsRef.current, start: tr && d ? ballAt(tr, 1, d.bowler, false, "keeper") : null, after: sinceSettled });
        else {
          drawAerial(ctx, W, H, t, L.flight, L.excite, kitsRef.current, conditionsRef.current.ground, sinceSettled);
          const wash = WEATHER_WASH[conditionsRef.current.weather];
          if (wash) {
            ctx.fillStyle = wash;
            ctx.fillRect(0, 0, W, H);
          }
        }
      } else {
        const cam = makeCamera(W, H, closeUp);
        // For the 3D batter: the stroke as a whole (0 top of the backlift, 0.5 on the ball, 1 finished).
        let stroke: SceneFrame["stroke"] = null;
        let leave = 0;
        const contact = tr && d ? ballAt(tr, 1, d.bowler, L.wide, "keeper") : null;
        if (contact && L.shot && L.shotAt !== null) {
          const angle = L.result?.landing?.angle ?? null;
          if (L.phase === "delivery") {
            const connects = !!L.result && L.result.contact !== "miss" && !L.wide;
            const since = Math.max(0, now - L.shotAt);
            // A connecting shot comes down to just short of the ball and meets it when it arrives.
            stroke = { shot: L.shot, p: connects ? Math.min(0.46, (since / 150) * 0.46) : Math.min(1, since / 320), angle, contact };
          } else if (L.phase === "after") {
            stroke = { shot: L.shot, p: 0.5 + 0.5 * Math.min(1, (now - L.phaseAt) / 320), angle, contact };
          } else if (L.phase === "result" || L.phase === "done") {
            stroke = { shot: L.shot, p: 1, angle, contact };
          }
        } else if (L.phase === "delivery" && d) {
          // No shot yet: bat up and out of the way as the ball goes past.
          leave = Math.max(0, Math.min(1, ((now - L.releaseAt) / d.travelMs - 0.72) / 0.2));
        } else if ((L.phase === "result" || L.phase === "done") && d && !L.shot) {
          leave = 1 - Math.max(0, Math.min(1, (now - L.phaseAt - 800) / 600));
        }
        const frame: SceneFrame = {
          t,
          runup,
          // On the close-up the ball is out in the field, not in the picture.
          ball: closeUpOn ? null : ballPos,
          trail: L.phase === "delivery" ? L.trail : undefined,
          marker,
          batAngle: batAngleFor(L.shot, swing, backlift),
          batLean: L.shot?.kind === "loft" && swing !== null ? Math.min(1, swing) : 0,
          stumpsBrokenFor: L.stumpsAt !== null ? (now - L.stumpsAt) / 1000 : null,
          umpire:
            (L.phase === "result" || L.phase === "done") && r
              ? r.outcome === 6
                ? "six"
                : r.outcome === 4
                  ? "four"
                  : r.outcome === "out" && r.howOut !== "lbw"
                    ? "out"
                    : "none"
              : L.phase === "result" && L.wide
                ? "wide"
                : "none",
          excite: L.excite,
          kits: kitsRef.current,
          backlift,
          stroke,
          leave,
          batterCelebrate: celebrateLevel(celebrateAt.current, now),
          closeUp,
          pitchColours: PITCH_COLOURS[conditionsRef.current.pitch],
          ground: conditionsRef.current.ground,
          bowlerStyle: d?.bowler,
        };
        if (view) view.renderBroadcast(frame);
        else {
          drawBroadcast(ctx, cam, frame);
          const wash = WEATHER_WASH[conditionsRef.current.weather];
          if (wash) {
            ctx.fillStyle = wash;
            ctx.fillRect(0, 0, W, H);
          }
        }
        // Kept for the replay. (The ball's tail is the live array: copied.)
        if (view && R.state === "recording" && (L.phase === "delivery" || L.phase === "after") && R.frames.length < 900) {
          R.frames.push({ at: now, frame: { ...frame, trail: frame.trail ? frame.trail.map((b) => ({ ...b })) : undefined } });
        }
        // The timing ring, on Easy and Normal, until the shot is played.
        if (L.phase === "delivery" && d && tr && !L.wide && L.shotAt === null && difficulty !== "hard") {
          const at = ballAt(tr, 1, d.bowler, false, "keeper");
          drawTimingRing(ctx, cam, {
            x: at.x,
            y: at.y,
            z: at.z,
            msToContact: L.contactAt - now,
            leadMs: Math.min(900, d.travelMs * 0.8),
            greatMs: CONTACT_WINDOWS.great * d.forgiveness,
          });
        }
        const rr = Math.max(22, Math.min(36, W * 0.055));
        drawRadar(ctx, 12 + rr, 12 + rr, rr);
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [difficulty, settle, stageMounted]);

  // Leaving the aerial view: the next ball starts on the broadcast camera.
  useEffect(() => {
    if (phase === "runup") live.current.flight = null;
  }, [phase]);

  /* ── DRS ─────────────────────────────────────────────────────────────── */
  const review = () => {
    if (!shout) return;
    const result = reviewLbw(shout.trajectory, shout.playedShot);
    setPlaying({ shout, result, outcome: settleReview(shout.onField, result) });
  };
  /** The secret's second life: the match as it was before the ball, which is then bowled again. */
  const replayTheBall = (base: MatchState) => {
    if (replayRef.current.state === "playing") {
      replayRef.current.state = "done";
      setReplaying(false);
    }
    const back = secondLifeState(base);
    stateRef.current = back;
    setState(back);
    // The scorecard as it was before the ball: his balls faced and the bowler's figures too.
    const saved = cardBeforeBall.current;
    if (saved) {
      cardsRef.current = [...cardsRef.current];
      cardsRef.current[saved.slot] = saved.card;
      setCards(cardsRef.current);
    }
    setCallOut("Second life! That ball never happened. Here it comes again.");
    setSplash({ timing: "The secret worked: that ball is bowled again", big: "SECOND LIFE", tone: "four" });
    goPhase("result");
  };
  const rewindToNotOut = (base: MatchState, line: string) => {
    const current = stateRef.current;
    const played = current ? current.history[current.history.length - 1] : undefined;
    const rewound: MatchState = {
      ...base,
      ballsBowled: base.ballsBowled + 1,
      history: played ? [...base.history, { ...played, outcome: 0 }] : base.history,
    };
    stateRef.current = rewound;
    setState(rewound);
    // The scorecard too: back to before the ball, then a dot ball instead of the wicket.
    const saved = cardBeforeBall.current;
    if (saved) {
      cardsRef.current = [...cardsRef.current];
      cardsRef.current[saved.slot] = saved.card;
      recordOnCardRef.current(null, "legal", rewound);
    }
    setCallOut(line);
    setSplash({ timing: "Decision overturned", big: "NOT OUT", tone: "dot" });
    goPhase(isOver(rewound) ? "done" : "result");
  };
  const applyReview = () => {
    if (!playing) return;
    const p = playing;
    setPlaying(null);
    setShout(null);
    if (!p.outcome.reviewRetained) setReviewsLeft((n) => Math.max(0, n - 1));
    if (p.outcome.finalDecision === "not-out") rewindToNotOut(p.shout.state, "Not out! The review saves you.");
    else setCallOut(`${p.outcome.headline}. ${p.result.reason}`);
  };
  const declineReview = () => {
    if (shout && shout.onField === "not-out") rewindToNotOut(shout.state, "Given not out. The appeal is turned down.");
    setShout(null);
  };

  // Let the last ball's splash and aerial view play out before the scorecard replaces them.
  useEffect(() => {
    if (phase !== "done") {
      setSummaryReady(false);
      return;
    }
    const id = window.setTimeout(() => setSummaryReady(true), lastOut.current ? 3600 : 2400);
    return () => window.clearTimeout(id);
  }, [phase]);

  /** This match's innings: who batted and bowled, and whether you played them (not the first innings the computer plays out for a chase or a defence). */
  const playedInnings = (): Array<{ card: Scorecard | undefined; batting: string; bowling: string; userPlayed: boolean }> => {
    const cs = cardsRef.current;
    const out: Array<{ card: Scorecard | undefined; batting: string; bowling: string; userPlayed: boolean }> = [];
    if (oneInnings) out.push({ card: cs[0], batting: team.code, bowling: opponent.code, userPlayed: true });
    else if (firstInnings) {
      const firstBat = firstInnings.batting === "user" ? team : opponent;
      const firstBowl = firstInnings.batting === "user" ? opponent : team;
      out.push({ card: cs[0], batting: firstBat.code, bowling: firstBowl.code, userPlayed: mode === "match" });
      out.push({ card: cs[1], batting: firstBowl.code, bowling: firstBat.code, userPlayed: true });
    }
    if (stateRef.current?.superOver && cs[2]) out.push({ card: cs[2], batting: team.code, bowling: opponent.code, userPlayed: true });
    return out;
  };
  // Record the innings once, when its result is shown: until then the secret second life can still bring the last wicket back.
  useEffect(() => {
    if (phase !== "done" || !state || recordedRef.current || !summaryReady) return;
    // The first innings ending is half-time, not the end of the match (unless it's the only one).
    if (innings === 0 && !state.superOver && !oneInnings) return;
    recordedRef.current = true;
    const won = state.superOver
      ? resultOf(state) === "won"
      : singleInnings
        ? state.runs >= parScore(format, difficulty)
        : firstInnings
        ? arenaResult(firstInnings, inningsSummary(userBats ? "user" : "ai", state), state.maxWickets, state.totalBalls).winner === "user"
        : resultOf(state) === "won";
    window.setTimeout(() => sfx(won ? "win" : "lose"), 600);
    ambienceStop.current?.();
    ambienceStop.current = null;
    {
      const played = playedInnings();
      const second = firstInnings ? inningsSummary(userBats ? "user" : "ai", state) : null;
      const result = !state.superOver && firstInnings && second ? arenaResult(firstInnings, second, state.maxWickets, state.totalBalls) : null;
      const tied = result ? result.winner === "tie" : !!challenge && !state.superOver && outcomeOf(state) === "tied";
      const winnerCode = won ? team.code : tied ? null : opponent.code;
      const mom = playerOfMatch(played, winnerCode);
      const scoreOf = (side: "user" | "ai", runs: number, wickets: number, balls: number) => `${(side === "user" ? team : opponent).code} ${runs}/${wickets} (${formatOvers(balls)})`;
      const scores = state.superOver
        ? [`${team.code} ${state.runs}/${state.wickets} in the Super Over`]
        : firstInnings && second
          ? [scoreOf(firstInnings.batting, firstInnings.runs, firstInnings.wickets, firstInnings.balls), scoreOf(second.batting, second.runs, second.wickets, second.balls)]
          : [scoreOf("user", state.runs, state.wickets, state.ballsBowled)];
      let r = addMatch(recordsRef.current, {
        at: Date.now(),
        mode,
        overs: format,
        difficulty,
        team: team.code,
        opponent: opponent.code,
        result: won ? "won" : tied ? "tied" : "lost",
        margin:
          result && result.winner !== "tie"
            ? result.margin
            : singleInnings
              ? `par ${parScore(format, difficulty)}`
              : challenge && !state.superOver
                ? challengeResult(challenge, state).headline.replace(/^Challenge/, "challenge")
                : undefined,
        scores,
        mom: mom ?? undefined,
      });
      r = addAppearance(r, team.code, squadPrints(team.code, 11));
      for (const inn of played) if (inn.card && inn.userPlayed) r = addInnings(r, team.code, inn.card, inn.batting === team.code ? "batting" : "bowling");
      const chased = state.superOver ? undefined : challenge ? challenge.target : firstInnings && firstInnings.batting === "ai" && userBats ? firstInnings.runs + 1 : undefined;
      const defended = !state.superOver && !!firstInnings && firstInnings.batting === "user" && won;
      const u = unlock(r, matchAchievements({ won, difficulty, overs: format, superOver: !!state.superOver, chased, defended, finished: true }));
      keepRecords(u.records, u.fresh);
      if (challenge && !state.superOver) track("challenge_finished", { game: "cricket", result: won ? "won" : tied ? "tied" : "lost", overs: String(format), level: difficulty });
    }
    setApplied(
      recordRound({
        gameId: "cricket",
        // Your runs: the innings you batted (a Super Over is always yours).
        score: !state.superOver && firstInnings && firstInnings.batting === "user" ? firstInnings.runs : state.superOver || userBats ? state.runs : (firstInnings?.runs ?? state.runs),
        outcome: won ? "win" : "loss",
        flags: won && difficulty === "hard" ? ["cricket:beat-hard"] : [],
      })
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps -- playedInnings reads the same cards, team and mode
  }, [phase, state, difficulty, recordRound, innings, firstInnings, userBats, singleInnings, oneInnings, challenge, format, summaryReady]);

  // A half-played match is kept after every ball, so it can be resumed; a finished one is forgotten.
  useEffect(() => {
    if (stage !== "play" || !state || state.superOver) return;
    const finished = phase === "done" && (innings === 1 || oneInnings);
    if (finished) {
      clearMatch();
      return;
    }
    if (state.ballsBowled === 0 && innings === 0) return;
    saveMatch({
      mode,
      chase: withTarget,
      format,
      difficulty,
      teamCode: team.code,
      matchSeed,
      innings,
      userBats,
      state,
      cards: cardsRef.current.map((c) => c ?? null),
      firstInnings: innings === 1 ? firstInnings : null,
      toss,
      conditions: matchConditions,
      challenge: challenge ?? undefined,
    });
    // Saved on each ball (state) and at the end of an innings (phase).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, phase, stage, matchConditions]);

  const toggleGraphics = () => {
    const next: Graphics = graphics === "3d" ? "2d" : "3d";
    setGraphics(next);
    saveGraphics(next);
  };

  const toggleFullscreen = () => {
    const node = shellRef.current;
    if (!node) return;
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    else void node.requestFullscreen?.().catch(() => undefined);
  };

  if (!state) return null;
  const chase = chaseState(state);
  const streak = boundaryStreak(state.history);
  /*
    The fielder throws this ball back to the keeper (broadcast.ts, throwIn), through the middle of
    the picture where the result sits ("1 RUN" covered most of the throw in 2D). Once the result
    has been read, it moves up out of the way and shrinks, as a TV graphic does (29 December 2026).
    Not on the winning runs: the camera is on the batter then, not the throw.
  */
  const throwComing = (phase === "result" || phase === "done") && live.current.closeUpAt === null && !!live.current.flight && throwIn(live.current.flight, 1) !== null;
  const matchOver = phase === "done" && summaryReady && !shout && !playing && (innings === 1 || !!state.superOver || oneInnings);
  if (matchOver && challenge && !state.superOver) {
    // A challenge from a link: one innings chasing its target. Won by wickets, lost by runs, or level.
    const { outcome, headline } = challengeResult(challenge, state);
    const won = outcome === "won";
    const inn = inningsSummary("user", state);
    const mom = playerOfMatch(playedInnings(), won ? team.code : null);
    const pass = challengeAfter({ mode, overs: format, level: difficulty, superOver: false, outcome, challenge });
    const sameAgain = challenge;
    return (
      <div className="game">
        {toasts[0] && <AchievementToast key={`${toasts[0]}-${toasts.length}`} id={toasts[0]} />}
        {won && <WinCelebration team={team.name} margin={headline.replace(/^Challenge won /, "")} />}
        <RoundSummary
          gameTitle="Cricket Arena: challenge"
          headline={headline}
          detail={`${team.code} ${state.runs}/${state.wickets} in ${formatOvers(state.ballsBowled)} overs, chasing ${challengeWords(challenge)}.${state.extras ? ` Extras: ${state.extras}.` : ""}`}
          score={state.runs}
          scoreLabel="Runs"
          won={won}
          applied={applied}
          lines={mom ? [`🏅 Best of the innings: ${mom.name}, ${mom.line}`] : []}
          extraAction={won ? undefined : { label: "Try the challenge again", onClick: () => takeChallenge(sameAgain) }}
          onPlayAgain={() => newMatch(difficulty)}
          onBackToHub={onBackToHub}
          shareUrl={pass ? challengeLink(pass.challenge) : CRICKET_URL}
          shareInvite={pass?.invite}
          shareLabel={pass ? "Challenge a friend" : undefined}
          gameId="cricket"
        />
        <ScorecardTable innings={[{ team: team.name, code: team.code, card: cards[0], summary: inn }]} />
      </div>
    );
  }
  if (matchOver && singleInnings && !state.superOver) {
    // Batting with no target: your innings is the match. Par for the overs and level is the mark to beat.
    const par = parScore(format, difficulty);
    const beat = state.runs >= par;
    const inn = inningsSummary("user", state);
    const mom = playerOfMatch(playedInnings(), beat ? team.code : null);
    // Your score, as a challenge: one more than it to win, in the same overs on the same level.
    const pass = challengeAfter({ mode, overs: format, level: difficulty, superOver: false, outcome: beat ? "won" : "lost", setScore: state.runs });
    return (
      <div className="game">
        {toasts[0] && <AchievementToast key={`${toasts[0]}-${toasts.length}`} id={toasts[0]} />}
        {beat && <WinCelebration team={team.name} margin={`past par: ${state.runs} against ${par}`} />}
        <RoundSummary
          gameTitle="Cricket Arena: batting"
          headline={`${team.code} ${state.runs}/${state.wickets} in ${formatOvers(state.ballsBowled)} overs`}
          detail={`${beat ? "Beat" : "Short of"} par for ${format} overs on ${DIFFICULTY_LABEL[difficulty]} (${par}).${state.extras ? ` Extras: ${state.extras}.` : ""}`}
          score={state.runs}
          scoreLabel="Runs"
          won={beat}
          applied={applied}
          lines={mom ? [`🏅 Best of the innings: ${mom.name}, ${mom.line}`] : []}
          onPlayAgain={() => newMatch(difficulty)}
          onBackToHub={onBackToHub}
          shareUrl={pass ? challengeLink(pass.challenge) : CRICKET_URL}
          shareInvite={pass?.invite}
          shareLabel={pass ? "Challenge a friend" : undefined}
          gameId="cricket"
        />
        <ScorecardTable innings={[{ team: team.name, code: team.code, card: cards[0], summary: inn }]} />
      </div>
    );
  }
  if (matchOver) {
    const second = inningsSummary(userBats ? "user" : "ai", state);
    const result = !state.superOver && firstInnings ? arenaResult(firstInnings, second, state.maxWickets, state.totalBalls) : null;
    const superOutcome = state.superOver ? outcomeOf(state) : null;
    const won = result ? result.winner === "user" : superOutcome === "won";
    const tied = result ? result.winner === "tie" : superOutcome === "tied";
    const winnerName = result && result.winner !== "tie" ? (result.winner === "user" ? team.name : opponent.name) : "";
    const avgError = averageTimingError(state.history);
    const sideName = (side: "user" | "ai") => (side === "user" ? team.code : opponent.code);
    const score = (i: InningsSummary) => `${sideName(i.batting)} ${i.runs}/${i.wickets} (${formatOvers(i.balls)})`;
    const cardLines = (c: Scorecard | undefined, title: string) => {
      if (!c) return [];
      const bat = c.batters
        .filter((b) => b.balls > 0 || b.out)
        .sort((a, b) => b.runs - a.runs)
        .slice(0, 3)
        .map((b) => `${b.name} ${b.runs}${b.out ? "" : "*"} (${b.balls})${b.fours ? ` ${b.fours}x4` : ""}${b.sixes ? ` ${b.sixes}x6` : ""}`);
      const bowl = c.bowlers
        .filter((b) => b.balls > 0)
        .sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)
        .slice(0, 2)
        .map((b) => `${b.name} ${figures(b)}`);
      return [`${title}: ${bat.join(", ")}`, `Bowling: ${bow(bowl)}`];
    };
    const bow = (lines: string[]) => (lines.length ? lines.join(", ") : "none");
    const userScore = result ? (firstInnings!.batting === "user" ? firstInnings!.runs : second.runs) : state.runs;
    const sideTeam = (side: "user" | "ai") => (side === "user" ? team : opponent);
    const mom = playerOfMatch(playedInnings(), won ? team.code : tied ? null : opponent.code);
    // The chase this match hands on: the target you faced, or one more than the score you set.
    const pass = challengeAfter({ mode, overs: format, level: difficulty, superOver: !!state.superOver, outcome: won ? "won" : tied ? "tied" : "lost", firstInnings });
    const inningsCards = firstInnings
      ? [
          { team: sideTeam(firstInnings.batting).name, code: sideTeam(firstInnings.batting).code, card: cards[0], summary: firstInnings },
          { team: sideTeam(second.batting).name, code: sideTeam(second.batting).code, card: cards[1], summary: state.superOver ? inningsSummary(userBats ? "user" : "ai", state) : second },
        ]
      : [];
    return (
      <div className="game">
        {toasts[0] && <AchievementToast key={`${toasts[0]}-${toasts.length}`} id={toasts[0]} />}
        {won && <WinCelebration team={team.name} margin={state.superOver ? "the Super Over" : result!.margin} />}
        <RoundSummary
          gameTitle={state.superOver ? "Cricket Arena: Super Over" : "Cricket Arena"}
          headline={
            state.superOver
              ? won
                ? `Won the Super Over: ${state.runs}/${state.wickets}`
                : tied
                  ? `Super Over tied: ${state.runs}/${state.wickets}`
                  : `Lost the Super Over: ${state.runs}/${state.wickets}`
              : tied
                ? "Match tied!"
                : `${winnerName} won ${result!.margin}`
          }
          detail={
            result && firstInnings
              ? `${score(firstInnings)} · ${score(second)}.${tied ? " Level on runs: it goes to a Super Over." : ""}${avgError === null || !userBats ? "" : ` Your average timing in the chase was ${avgError}ms off the middle.`}`
              : `Target was ${state.target}.${state.extras ? ` Extras: ${state.extras}.` : ""}`
          }
          score={userScore}
          scoreLabel="Runs"
          won={won || tied}
          applied={applied}
          extraAction={
            tied
              ? {
                  label: "Play the Super Over",
                  onClick: () => {
                    const rng = rngRef.current;
                    if (!rng) return;
                    const next = createSuperOver(state, rng);
                    stateRef.current = next;
                    setState(next);
                    // You bat the Super Over.
                    setUserBats(true);
                    userBatsRef.current = true;
                    cardsRef.current = [...cardsRef.current];
                    cardsRef.current[2] = newScorecard(squadPrints(team.code, 11), squadPrints(opponent.code, 11));
                    setCards(cardsRef.current);
                    recordedRef.current = false;
                    setCallOut("Six balls. One wicket. Whatever it takes.");
                    setSplash(null);
                    goPhase("idle");
                  },
                }
              : undefined
          }
          lines={[
            ...(mom ? [`🏅 Player of the match: ${mom.name} (${mom.team}), ${mom.line}`] : []),
            ...(state.superOver
              ? cardLines(cards[2], `${team.code} in the Super Over`)
              : [...(firstInnings ? cardLines(cards[0], `${sideName(firstInnings.batting)} batting`) : []), ...cardLines(cards[1], `${sideName(userBats ? "user" : "ai")} batting`)]),
          ]}
          onPlayAgain={() => newMatch(difficulty)}
          onBackToHub={onBackToHub}
          shareUrl={pass ? challengeLink(pass.challenge) : CRICKET_URL}
          shareInvite={pass?.invite}
          shareLabel={pass ? "Challenge a friend" : undefined}
          gameId="cricket"
        />
        {!state.superOver && inningsCards.length > 0 && <ScorecardTable innings={inningsCards} initial={1} />}
      </div>
    );
  }
  const inningsBreak = phase === "done" && summaryReady && !shout && !playing && innings === 0 && !state.superOver && !oneInnings;
  const liveInnings = (() => {
    const now = { team: battingTeam.name, code: battingTeam.code, card, summary: { batting: (userBats ? "user" : "ai") as "user" | "ai", runs: state.runs, wickets: state.wickets, balls: state.ballsBowled } };
    if (state.superOver || innings === 0 || !firstInnings) return [now];
    const firstTeam = firstInnings.batting === "user" ? team : opponent;
    return [{ team: firstTeam.name, code: firstTeam.code, card: cards[0], summary: firstInnings }, now];
  })();
  const setting = !Number.isFinite(state.target);

  const overStart = Math.floor(Math.max(0, state.ballsBowled - (state.ballsBowled % BALLS_PER_OVER === 0 && state.ballsBowled > 0 && phase === "result" ? 1 : 0)) / BALLS_PER_OVER) * BALLS_PER_OVER;
  const thisOver = state.history.slice(overStart, overStart + BALLS_PER_OVER);

  return (
    <div className={`game game--cricketpro${fullscreen ? " is-fs" : ""}${stage === "menu" && !guide ? " is-menu" : ""}`} ref={shellRef}>
      <div
        className="cp-stage"
        ref={stageRef}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={endGesture}
      >
        {/* The 3D picture sits under the 2D canvas, which then only draws the timing ring and the radar on top. */}
        <canvas ref={glCanvasRef} className={`cp-canvas cp-canvas--gl${view3d === "on" ? " is-on" : ""}`} aria-hidden="true" />
        <canvas ref={canvasRef} className="cp-canvas cp-canvas--2d" role="img" aria-label={view3d === "on" ? "Cricket match, 3D broadcast view" : "Cricket match, broadcast view"} />

        {/* TV graphics: from the first ball, once the toss has decided who bats. */}
        <div className="cp-tv" aria-live="polite" hidden={stage !== "play"}>
          <div className="cp-tv__bat">
            <span className="cp-tv__team" style={{ background: battingTeam.shirt, color: readableOn(battingTeam.shirt) }}>
              {battingTeam.code}
            </span>
            <strong className="cp-tv__score" onPointerDown={onScoreTap}>
              {state.runs}/{state.wickets}
            </strong>
            <span className="cp-tv__ov">{formatOvers(state.ballsBowled)}</span>
            {inPowerplay(state) && (
              <span className="cp-tv__pp" title="Powerplay: only two fielders outside the circle">
                PP
              </span>
            )}
          </div>
          <div className="cp-tv__chase">
            {setting ? (
              <span>
                <span className="cp-tv__inn">1st innings · </span>CRR <b>{runRate(state.runs, state.ballsBowled).toFixed(2)}</b>
              </span>
            ) : state.runs >= state.target ? (
              "Target reached"
            ) : (
              <>
                <span>
                  Need <b>{chase.runsNeeded}</b> off <b>{chase.ballsLeft}</b>
                </span>
                {Number.isFinite(chase.requiredRate) && chase.ballsLeft > 0 ? (
                  <small className="cp-tv__rrr">
                    RRR {chase.requiredRate.toFixed(1)} · CRR {runRate(state.runs, state.ballsBowled).toFixed(1)}
                  </small>
                ) : null}
              </>
            )}
          </div>
          <div className="cp-tv__over" aria-label="This over">
            {Array.from({ length: BALLS_PER_OVER }, (_, i) => {
              const b = thisOver[i];
              return (
                <span key={i} className={`cp-ball${b ? ` cp-ball--${b.outcome === "out" ? "w" : b.extra ? "x" : b.outcome}` : ""}`}>
                  {b ? (b.outcome === "out" ? "W" : `${b.outcome}${b.extra === "bye" ? "b" : b.extra === "leg-bye" ? "lb" : ""}`) : ""}
                </span>
              );
            })}
          </div>
        </div>

        {stage === "play" && <ScoreStrip card={card} />}
        {stage === "play" && milestone && <MilestoneBanner milestone={milestone} />}

        {state.freeHit && phase !== "done" && (
          <div className="cp-freehit" role="status">
            FREE HIT
          </div>
        )}
        {streak >= 2 && (phase === "result" || phase === "runup" || phase === "delivery") && (
          <div className="cp-streak" aria-label={`${streak} boundaries in a row`}>
            <span aria-hidden="true">🔥</span> {streak} in a row
          </div>
        )}

        {hudDelivery && (phase === "runup" || phase === "delivery") && (
          <div className="cp-bowler">
            <span>{BOWLER_LABEL[hudDelivery.bowler]}</span>
            {phase === "delivery" && <strong>{speedGun(hudDelivery)} km/h</strong>}
          </div>
        )}

        {view3d !== "unsupported" && (
          <button
            type="button"
            className="cp-gfx"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={toggleGraphics}
            aria-pressed={graphics === "3d"}
            aria-label={graphics === "3d" ? "3D view is on. Switch to the simple 2D view" : "Simple 2D view is on. Switch to the 3D view"}
            title={graphics === "3d" ? "Simple 2D view (for slower phones)" : "3D view"}
          >
            {graphics === "3d" ? (view3d === "loading" ? "3D…" : "3D") : "2D"}
          </button>
        )}

        {graphics === "3d" && (view3d === "loading" || (view3d === "on" && loadShare !== null && loadShare < 1)) && (
          <StadiumLoader
            share={view3d === "loading" ? null : (loadShare ?? 0)}
            label={view3d === "loading" ? "Getting the stadium ready…" : "The players are walking out…"}
            tipSeed={matchSeed}
            onSkip={() => pickPicture("2d")}
          />
        )}

        {stage === "play" && !inningsBreak && phase !== "done" && (
          <button
            type="button"
            className={`cp-pause${pauseWanted ? " is-waiting" : ""}`}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={togglePause}
            aria-pressed={paused || pauseWanted}
            aria-label={paused ? "Resume the match" : pauseWanted ? "Pausing after this ball. Press to cancel" : "Pause the match"}
            title={pauseWanted ? "Pausing after this ball" : "Pause (P)"}
          >
            {paused ? (
              <>
                <span aria-hidden="true">▶</span>
                <span className="cp-pause__word">Resume</span>
              </>
            ) : (
              <>
                <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                  <rect x="3" y="2" width="3.6" height="12" rx="1" fill="currentColor" />
                  <rect x="9.4" y="2" width="3.6" height="12" rx="1" fill="currentColor" />
                </svg>
                <span className="cp-pause__word">Pause</span>
              </>
            )}
          </button>
        )}
        {stage === "play" && !inningsBreak && phase !== "done" && !paused && (
          <button
            type="button"
            className="cp-cardbtn"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={openScorecard}
            aria-label="Scorecard and squads: who's in and who's next"
            title="Scorecard (C)"
          >
            <span aria-hidden="true">📋</span>
            <span className="cp-pause__word">Scorecard</span>
          </button>
        )}
        {pauseWanted && <div className="cp-pausing" role="status">{cardView ? "Scorecard after this ball…" : "Pausing after this ball…"}</div>}

        <button
          type="button"
          className="cp-fs"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={toggleFullscreen}
          aria-label={fullscreen ? "Exit full screen" : "Full screen"}
        >
          {fullscreen ? "⤡" : "⤢"}
        </button>

        {replaying && (
          <div className="cp-replay" aria-hidden="true">
            <span className="cp-replay__dot" /> REPLAY
          </div>
        )}

        {cheer && !inningsBreak && stage === "play" && <FanCam key={cheer.id} cheer={cheer} />}

        {splash && !replaying && !inningsBreak && meterAt === null && milestone?.kind !== "batter" && (phase === "result" || phase === "done") && (
          <div className={`cp-splash cp-splash--${splash.tone}${throwComing ? " cp-splash--dock" : ""}`} role="status">
            <span className="cp-splash__big">{splash.big}</span>
            <span className="cp-splash__timing">{splash.timing}</span>
          </div>
        )}

        {timingMeter !== null && difficulty !== "hard" && gamePrefs.meter && (phase === "result" || phase === "flight" || phase === "after") && (
          <div className="cp-meter" aria-label={`${Math.abs(Math.round(timingMeter))} milliseconds ${timingMeter < 0 ? "early" : "late"}`}>
            <span className="cp-meter__bar">
              <span className="cp-meter__seg cp-meter__seg--early" />
              <span className="cp-meter__seg cp-meter__seg--good" />
              <span className="cp-meter__seg cp-meter__seg--perfect" />
              <span className="cp-meter__seg cp-meter__seg--good" />
              <span className="cp-meter__seg cp-meter__seg--late" />
              <span className="cp-meter__tick" style={{ left: `${50 + (timingMeter / 320) * 50}%` }} />
            </span>
            <span className="cp-meter__labels">
              <span>EARLY</span>
              <span>PERFECT</span>
              <span>LATE</span>
            </span>
          </div>
        )}

        {stage === "menu" && !guide && (
          <ArenaMenu
            team={team}
            opponent={opponent}
            format={format}
            difficulty={difficulty}
            difficulties={DIFFICULTIES}
            difficultyLabel={DIFFICULTY_LABEL}
            onFormat={pickFormat}
            onDifficulty={pickDifficulty}
            onTeam={pickTeam}
            onOpponent={changeOpponent}
            conditions={`${!conditionsPick.ground || conditionsPick.ground === "random" ? "Any stadium" : GROUND_LABEL[conditionsPick.ground]} · ${night ? "🌙 Night" : "☀️ Day"} · ${conditionsPick.pitch === "random" ? "any pitch" : `${PITCH_LABEL[conditionsPick.pitch].toLowerCase()} pitch`} · ${
              conditionsPick.weather === "random" ? "any sky" : `${WEATHER_LABEL[conditionsPick.weather].toLowerCase()} sky`
            }`}
            onSettings={() => setSettingsOpen(true)}
            onRecords={() => setRecordsOpen(true)}
            mode={mode}
            onMode={(m) => pickMode(m)}
            chase={withTarget}
            onChase={(c) => pickMode(mode, c)}
            par={parScore(format, difficulty)}
            resume={
              saved
                ? {
                    line: `${saved.userBats ? teamByCode(saved.teamCode).code : "Them"} ${saved.state.runs}/${saved.state.wickets} (${formatOvers(saved.state.ballsBowled)} ov) · ${saved.format} overs${saved.challenge ? ` · chasing ${saved.challenge.target}` : ""}`,
                    onResume: resumeSaved,
                    onDiscard: () => {
                      clearMatch();
                      setSaved(null);
                    },
                  }
                : null
            }
            challenge={offer ? { line: `Chase ${challengeWords(offer)}`, onTake: () => takeChallenge(offer), onDismiss: dismissChallenge } : null}
            onPlay={playFromMenu}
            onGuide={() => setGuide(true)}
          />
        )}
        {recordsOpen && <RecordsDialog records={records} teamCode={team.code} onClose={() => setRecordsOpen(false)} onUnlockAll={reloadRecords} />}
        {toasts[0] && <AchievementToast key={`${toasts[0]}-${toasts.length}`} id={toasts[0]} />}
        {settingsOpen && (
          <SettingsDialog
            inMatch={stage === "play"}
            prefs={gamePrefs}
            onPrefs={changePrefs}
            soundOn={soundOn}
            onSound={setSoundOn}
            commentary={voiceOn}
            commentaryOk={speechOk}
            onCommentary={(on) => {
              if (on !== voiceOn) toggleCommentary();
            }}
            night={night}
            onNight={(n) => {
              saveNight(n);
              setNight(n);
            }}
            conditions={conditionsPick}
            onConditions={changeConditions}
            picture={picture}
            pictureOk={view3d !== "unsupported"}
            onPicture={pickPicture}
            onClose={() => setSettingsOpen(false)}
          />
        )}
        {stage === "target" && firstInnings && (
          <InningsBreak
            title={mode === "bat" ? "Your target" : "Defend this"}
            line={`${(firstInnings.batting === "user" ? team : opponent).name} made ${firstInnings.runs}/${firstInnings.wickets} in ${formatOvers(firstInnings.balls)} overs.`}
            detail={
              mode === "bat"
                ? `You need ${firstInnings.runs + 1} to win off ${format * BALLS_PER_OVER} balls.`
                : `${opponent.name} need ${firstInnings.runs + 1} off ${format * BALLS_PER_OVER} balls. Bowl them out or keep them short.`
            }
            action={mode === "bat" ? "Start the chase" : `Bowl at ${opponent.code}`}
            onStart={startTarget}
          />
        )}
        {paused && stage === "play" && !guide && cardView && (
          <LiveScorecard
            line={`${battingTeam.code} ${state.runs}/${state.wickets} (${formatOvers(state.ballsBowled)} ov) · CRR ${runRate(state.runs, state.ballsBowled).toFixed(2)}${
              Number.isFinite(state.target) && state.runs < state.target
                ? ` · need ${state.target - state.runs} off ${state.totalBalls - state.ballsBowled}${
                    state.totalBalls - state.ballsBowled > 0 ? ` · RRR ${(((state.target - state.runs) * 6) / (state.totalBalls - state.ballsBowled)).toFixed(2)}` : ""
                  }`
                : ""
            }`}
            innings={liveInnings}
            format={format}
            squads={[battingTeam, fieldingTeam].map((t) => {
              const players = squadPrints(t.code, 11).map((pl, i) => ({ ...pl, role: roleAt(i) }));
              return { team: t.name, code: t.code, players, bowlers: [10, 9, 8, 7, 6].map((i) => ({ name: players[i]?.name ?? "", style: styleAt(i) })) };
            })}
            onResume={() => {
              setCardView(false);
              setPaused(false);
            }}
            onBack={() => setCardView(false)}
          />
        )}
        {paused && stage === "play" && !guide && !cardView && (
          <PausePanel
            onScorecard={() => setCardView(true)}
            onSettings={() => setSettingsOpen(true)}
            line={`${battingTeam.code} ${state.runs}/${state.wickets} in ${formatOvers(state.ballsBowled)} overs${Number.isFinite(state.target) ? `, need ${Math.max(0, state.target - state.runs)} off ${state.totalBalls - state.ballsBowled}` : ""}.`}
            onResume={() => setPaused(false)}
            onGuide={() => setGuide(true)}
            onRestart={() => newMatch(difficulty, false)}
            onQuit={onBackToHub}
          />
        )}
        {guide && <ControlsGuide onClose={() => setGuide(false)} />}
        {stage === "toss" && <TossPanel team={team} opponent={opponent} toss={toss} onCall={callToss} onChoose={chooseAtToss} onContinue={continueFromToss} />}
        {stage === "play" && inningsBreak && (
          <InningsBreak
            line={`${battingTeam.name} ${state.runs}/${state.wickets} in ${formatOvers(state.ballsBowled)} overs.`}
            detail={`${fieldingTeam.name} need ${state.runs + 1} to win off ${state.totalBalls} balls.`}
            action={userBats ? `Bowl at ${opponent.code}` : `Start the chase`}
            onStart={() => {
              setFirstInnings(inningsSummary(userBats ? "user" : "ai", state));
              startInnings(1, !userBats, state.runs + 1);
            }}
          />
        )}

        {stage === "play" && phase === "idle" && state.ballsBowled === 0 && userBats && !paused && (
          <div className="cp-prompt cp-prompt--start" onPointerDown={(e) => e.stopPropagation()}>
            <p className="cp-prompt__title">
              {setting
                ? `${team.code} bat first: ${format} over${format === 1 ? "" : "s"}`
                : `${team.code} need ${state.target} off ${state.totalBalls / BALLS_PER_OVER} over${state.totalBalls === BALLS_PER_OVER ? "" : "s"}`}
            </p>
            <p className="cp-prompt__vs">
              {team.name} v {opponent.name}
            </p>
            <p className="cp-prompt__ground">at {GROUND_LABEL[matchConditions.ground]}</p>
            <button type="button" className="cp-start" onClick={() => bowl()}>
              ▶ Start batting
            </button>
            <ol className="cp-howto">
              <li>
                <b>◀ ▲ ▶</b> pick where to hit
              </li>
              <li>
                Hit <b>STROKE</b> (or tap the pitch) when the yellow ring meets the white one
              </li>
              <li>
                <b>LOFT</b> for six, <b>DEFEND</b> to stay in
              </li>
            </ol>
          </div>
        )}

        {stage === "play" && phase === "idle" && state.ballsBowled > 0 && userBats && !paused && (
          <div className="cp-prompt">
            <p className="cp-prompt__title">Ready</p>
            <button type="button" className="cp-start cp-start--next" onPointerDown={(e) => e.stopPropagation()} onClick={() => bowl()}>
              ▶ Next ball
            </button>
            {difficulty !== "hard" && <p className="cp-prompt__tip">Swing when the yellow ring closes on the white one.</p>}
          </div>
        )}

        {stage === "play" && !userBats && !inningsBreak && !paused && !isOver(state) && (meterAt !== null || phase === "idle") && (
          <div className="cp-prompt cp-prompt--bowl">
            <p className="cp-prompt__title">{meterAt === null ? "Your ball" : "Release on the green"}</p>
            <p className="cp-prompt__tip">{meterAt === null ? "Pick the line and length below, then BOWL (or tap the pitch)." : "Tap again as the needle crosses the middle."}</p>
          </div>
        )}

        {shout && reviewCardShown({ shout, replaying: playing, paused }) && (
          <div className="cp-drs" role="alert" onPointerDown={(e) => e.stopPropagation()}>
            <p className="cp-drs__head">{shout.onField === "out" ? "Given OUT, LBW" : "Appeal turned down"}</p>
            <p className="cp-drs__note">
              {reviewsLeft} review{reviewsLeft === 1 ? "" : "s"} left
            </p>
            <div className="cp-drs__actions">
              <button type="button" className="cp-drs__go" onClick={review} disabled={reviewsLeft <= 0}>
                {reviewsLeft > 0 ? "Review (DRS)" : "No reviews left"}
              </button>
              <button type="button" className="cp-drs__no" onClick={declineReview}>
                Accept
              </button>
            </div>
          </div>
        )}
      </div>

      {playing && (
        <DrsReview trajectory={playing.shout.trajectory} result={playing.result} outcome={playing.outcome} onFieldDecision={playing.shout.onField} onComplete={applyReview} />
      )}

      {/* Always there, so a line of commentary never pushes the shot buttons down. The microphone switches the spoken commentary. */}
      <div className="cp-commentary-row">
        {speechOk ? (
          <button
            type="button"
            className="cp-voice"
            onClick={toggleCommentary}
            aria-pressed={voiceOn}
            aria-label={voiceOn ? "Spoken commentary is on. Turn it off" : "Spoken commentary is off. Turn it on"}
            title={voiceOn ? "Commentary on" : "Commentary off"}
          >
            <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
              <rect x="9" y="3" width="6" height="11" rx="3" fill="currentColor" />
              <path d="M6 11a6 6 0 0 0 12 0M12 17v4M8.5 21h7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
              {!voiceOn && <path d="M4 4l16 16" stroke="#e5484d" strokeWidth="2.4" strokeLinecap="round" />}
            </svg>
          </button>
        ) : null}
        <p className="cp-commentary" aria-live="polite">
          {callOut ||
            (stage === "menu"
              ? `${team.name} v ${opponent.name}. Choose the overs and the level, then play.`
              : setting
              ? `${team.name} v ${opponent.name}: ${battingTeam.code} batting, ${state.runs} for ${state.wickets}.`
              : `${team.name} v ${opponent.name}: ${chase.runsNeeded > 0 ? `${chase.runsNeeded} to win off ${chase.ballsLeft} balls.` : "target reached."}`)}
        </p>
        {/* The same width on the other side, so the line stays centred. */}
        {speechOk ? <span className="cp-voice-spacer" aria-hidden="true" /> : null}
      </div>

      {stage === "play" && !userBats ? (
        <BowlingControls
          plan={plan}
          onPlan={setPlan}
          meterAt={meterAt}
          onBowl={bowlTap}
          busy={paused || pauseWanted || (phase !== "idle" && phase !== "result")}
          lastAccuracy={lastAccuracy}
          bowler={card ? (card.bowlers[card.bowler] ?? null) : null}
        />
      ) : (
      <div className="cp-controls">
        <div className="cp-pad" role="radiogroup" aria-label="Direction">
          {(
            [
              ["off", "◀", "Off side"],
              ["straight", "▲", "Straight"],
              ["leg", "▶", "Leg side"],
            ] as Array<[ShotDir, string, string]>
          ).map(([d, icon, label]) => (
            <button key={d} type="button" role="radio" aria-checked={dir === d} aria-label={label} className={dir === d ? "is-on" : ""} onPointerDown={() => setDir(d)}>
              <span aria-hidden="true">{icon}</span>
              <small>{label}</small>
            </button>
          ))}
        </div>
        <div className="cp-shots" role="group" aria-label="Play the shot">
          {(
            [
              ["defend", "DEFEND"],
              ["ground", "STROKE"],
              ["loft", "LOFT"],
            ] as Array<[ShotKind, string]>
          ).map(([kind, label]) => (
            <button
              key={kind}
              type="button"
              className={`cp-shot cp-shot--${kind}`}
              onPointerDown={(e) => {
                if (live.current.phase === "delivery") playShot({ dir: kind === "defend" ? "straight" : dirRef.current, kind }, eventTime(e), inputKindOf(e.pointerType));
                else if (stage === "play" && userBats) bowl();
              }}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      )}
      <p className="cp-help">
        <span className="cp-help--touch">
          {userBats
            ? "Swing when the rings meet: tap the pitch, or hit DEFEND, STROKE or LOFT. Pick a direction with your left thumb, or swipe the shot on the pitch."
            : "Pick the bowler, line and length, tap BOWL, then tap again as the needle crosses the green."}
        </span>
        <span className="cp-help--keys" hidden={!gamePrefs.keyHints}>
          {userBats ? "Keys: ← ↑ → play a stroke that way, hold Shift to loft, ↓ defends. Space bowls the next ball." : "Keys: ← → line, ↑ ↓ length, 1 2 3 the bowler, Space twice to bowl."}
        </span>
      </p>
    </div>
  );
}

