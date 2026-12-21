import type { SceneFrame } from "./broadcast";

/**
 * Replays of fours, sixes and wickets (3D view only).
 *
 * While the ball is bowled and hit, the game keeps each frame it draws.
 * After a boundary it plays the last moments before contact and the ball
 * leaving the bat again, side-on and slowed down, the way television shows
 * a big hit. A tap skips it, as a tap skips any pause between balls.
 */

/** Fraction of real speed a replay plays at. */
export const REPLAY_SPEED = 0.42;
/** How long after the result comes up the replay starts, so the result is seen first. */
export const REPLAY_LEAD_MS = 700;
/** How much of the delivery before contact the replay shows. */
export const REPLAY_BEFORE_MS = 850;
// (Which balls get one: replayWorthy in CricketPro.tsx.)

export interface ReplayFrame {
  at: number;
  frame: SceneFrame;
}

export interface Replay {
  frames: ReplayFrame[];
  /** When bat met ball (or would have): the replay is built around it. */
  contactAt: number;
  state: "recording" | "playing" | "done";
  startAt: number;
}

/** The recorded stretch a replay shows: from a little before contact to the end of the recording. */
export function replaySpan(r: Replay): [number, number] {
  const first = r.frames[0]?.at ?? 0;
  const last = r.frames[r.frames.length - 1]?.at ?? 0;
  return [Math.min(last, Math.max(first, r.contactAt - REPLAY_BEFORE_MS)), last];
}

/** How long a replay takes, in milliseconds, lead-in included. */
export function replayLength(r: Replay): number {
  const [a, b] = replaySpan(r);
  return REPLAY_LEAD_MS + (b - a) / REPLAY_SPEED + 250;
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** The recorded frame for a moment, with the ball, the stroke and the run-up blended between the frames either side. */
export function replayFrameAt(frames: readonly ReplayFrame[], at: number): SceneFrame {
  let i = 0;
  while (i < frames.length - 2 && frames[i + 1]!.at <= at) i++;
  const a = frames[i]!;
  const b = frames[Math.min(frames.length - 1, i + 1)]!;
  const u = b.at > a.at ? Math.max(0, Math.min(1, (at - a.at) / (b.at - a.at))) : 0;
  const f: SceneFrame = { ...a.frame };
  if (a.frame.ball && b.frame.ball) {
    f.ball = { x: lerp(a.frame.ball.x, b.frame.ball.x, u), y: lerp(a.frame.ball.y, b.frame.ball.y, u), z: lerp(a.frame.ball.z, b.frame.ball.z, u) };
  }
  if (a.frame.stroke && b.frame.stroke) f.stroke = { ...a.frame.stroke, p: lerp(a.frame.stroke.p, b.frame.stroke.p, u) };
  f.runup = lerp(a.frame.runup, b.frame.runup, u);
  return f;
}
