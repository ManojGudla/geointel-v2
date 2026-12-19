import { usePlayStore } from "./progress/playStore";

/**
 * Game sound effects, synthesised in the browser.
 *
 * The first version of play sound was a single sine beep at different
 * pitches, which is why the games felt silent even with sound on: a beep says
 * "something happened", not "you nailed it" or "you crashed". These are built
 * from the same three ingredients real game audio uses - tones with shaped
 * envelopes, filtered noise (whooshes, bat cracks, crowds) and short
 * sequences (fanfares) - so each event has a sound you can tell apart with
 * your eyes shut.
 *
 * Still no audio files: everything is generated, so it adds no download and
 * cannot fail to load. Every effect checks the player's sound switch at the
 * moment it plays (usePlayStore.soundEnabled), so callers just call
 * sfx("hit") and never pass the setting around.
 */

export type Sfx =
  | "tap"
  | "select"
  | "correct"
  | "wrong"
  | "win"
  | "lose"
  | "tick"
  | "flap"
  | "point"
  | "crash"
  | "whoosh"
  | "bat-perfect"
  | "bat-good"
  | "bat-edge"
  | "defend"
  | "bounce"
  | "stumps"
  | "footstep"
  | "crowd-roar"
  | "crowd-cheer"
  | "crowd-ooh"
  | "crowd-groan"
  | "dhol"
  | "boundary-music"
  | "drop";

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let noiseBuffer: AudioBuffer | null = null;

function audio(): { ctx: AudioContext; out: GainNode } | null {
  if (typeof window === "undefined") return null;
  try {
    if (!ctx) {
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return null;
      ctx = new Ctor();
      master = ctx.createGain();
      master.gain.value = 0.55;
      // A gentle compressor keeps a six's roar and a bat crack from clipping
      // when they land together.
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -14;
      comp.ratio.value = 4;
      master.connect(comp).connect(ctx.destination);
    }
    if (ctx.state === "suspended") void ctx.resume().catch(() => undefined);
    return { ctx, out: master! };
  } catch {
    return null;
  }
}

function noise(c: AudioContext): AudioBuffer {
  if (noiseBuffer && noiseBuffer.sampleRate === c.sampleRate) return noiseBuffer;
  const length = Math.floor(c.sampleRate * 2.5);
  const buf = c.createBuffer(1, length, c.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
  noiseBuffer = buf;
  return buf;
}

interface ToneOpts {
  type?: OscillatorType;
  from: number;
  to?: number;
  at?: number;
  dur: number;
  gain?: number;
  attack?: number;
}

function tone(c: AudioContext, out: AudioNode, o: ToneOpts) {
  const t0 = c.currentTime + (o.at ?? 0);
  const osc = c.createOscillator();
  const g = c.createGain();
  osc.type = o.type ?? "sine";
  osc.frequency.setValueAtTime(o.from, t0);
  if (o.to) osc.frequency.exponentialRampToValueAtTime(o.to, t0 + o.dur);
  const peak = o.gain ?? 0.25;
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(peak, t0 + (o.attack ?? 0.008));
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + o.dur);
  osc.connect(g).connect(out);
  osc.start(t0);
  osc.stop(t0 + o.dur + 0.05);
}

interface NoiseOpts {
  at?: number;
  dur: number;
  gain?: number;
  filter?: BiquadFilterType;
  freq: number;
  freqTo?: number;
  q?: number;
  attack?: number;
  /** Seconds to hold near peak before the release (crowds swell and hang). */
  hold?: number;
}

function hiss(c: AudioContext, out: AudioNode, o: NoiseOpts) {
  const t0 = c.currentTime + (o.at ?? 0);
  const src = c.createBufferSource();
  src.buffer = noise(c);
  src.loop = true;
  const f = c.createBiquadFilter();
  f.type = o.filter ?? "bandpass";
  f.frequency.setValueAtTime(o.freq, t0);
  if (o.freqTo) f.frequency.exponentialRampToValueAtTime(o.freqTo, t0 + o.dur);
  f.Q.value = o.q ?? 1;
  const g = c.createGain();
  const peak = o.gain ?? 0.3;
  const attack = o.attack ?? 0.005;
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(peak, t0 + attack);
  if (o.hold) g.gain.setValueAtTime(peak, t0 + attack + o.hold);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + o.dur);
  src.connect(f).connect(g).connect(out);
  src.start(t0, Math.random() * 1.5);
  src.stop(t0 + o.dur + 0.05);
}

/**
 * A struck wooden body - a bat, a stump, the ball on the pitch. Real wood
 * rings at a handful of its own frequencies, each dying away at its own
 * rate, under the sharp click of the contact. Built that way (modal
 * synthesis) a bat sounds like willow rather than a beep.
 */
interface KnockOpts {
  at?: number;
  click: { freq: number; gain: number; q?: number; dur?: number; filter?: BiquadFilterType };
  /** [frequency, loudness, seconds to die away] for each ringing mode. */
  modes: ReadonlyArray<readonly [number, number, number]>;
  thump?: { from: number; to: number; gain: number; dur: number };
  /** Each mode drifts by up to this share, so no two hits are identical. */
  detune?: number;
}

function knock(c: AudioContext, out: AudioNode, o: KnockOpts) {
  const at = o.at ?? 0;
  hiss(c, out, { at, dur: o.click.dur ?? 0.018, gain: o.click.gain, filter: o.click.filter ?? "bandpass", freq: o.click.freq, q: o.click.q ?? 1.1, attack: 0.0005 });
  const spread = o.detune ?? 0.02;
  for (const [freq, gain, dur] of o.modes) {
    tone(c, out, { at, type: "sine", from: freq * (1 + (Math.random() - 0.5) * spread), dur, gain, attack: 0.0008 });
  }
  if (o.thump) tone(c, out, { at, type: "sine", from: o.thump.from, to: o.thump.to, dur: o.thump.dur, gain: o.thump.gain, attack: 0.001 });
}

/** The willow's ringing modes, for a cleanly struck bat. */
const WILLOW: ReadonlyArray<readonly [number, number, number]> = [
  [900, 0.32, 0.34],
  [1750, 0.22, 0.26],
  [2900, 0.15, 0.18],
  [4100, 0.08, 0.12],
];

/** Vowel formants (the resonances that make "aah" sound like "aah"), for men's and women's voices. */
const VOWELS = {
  ah: { men: [730, 1090, 2440], women: [850, 1220, 2810] },
  oh: { men: [570, 840, 2410], women: [590, 920, 2710] },
  oo: { men: [300, 870, 2240], women: [370, 950, 2670] },
} as const;
type Vowel = keyof typeof VOWELS;

interface CrowdOpts {
  at?: number;
  level: number;
  dur: number;
  hold: number;
  attack?: number;
  vowel?: Vowel;
  /** The formants slide to this multiple over the sound: above 1 rises with excitement, below 1 sinks in disappointment. */
  glide?: number;
  /** Then back to where they started (an "oooh" that rises and falls). */
  glideBack?: boolean;
}

/**
 * Thousands of voices: noise through vowel formants, men's and women's
 * together, each band trembling at its own rate (many people never shout in
 * step), the whole swelling, holding and dying away.
 */
function crowdVoices(c: AudioContext, out: AudioNode, o: CrowdOpts) {
  const t0 = c.currentTime + (o.at ?? 0);
  const end = t0 + o.dur;
  const attack = o.attack ?? 0.3;
  const shape = VOWELS[o.vowel ?? "ah"];
  const bands: Array<[number, number, number]> = [];
  shape.men.forEach((f, i) => bands.push([f, [1, 0.5, 0.22][i]!, [3.2, 4, 5][i]!]));
  shape.women.forEach((f, i) => bands.push([f, [0.7, 0.38, 0.18][i]!, [3.4, 4.2, 5.2][i]!]));
  for (const [freq, share, q] of bands) {
    const src = c.createBufferSource();
    src.buffer = noise(c);
    src.loop = true;
    const filter = c.createBiquadFilter();
    filter.type = "bandpass";
    filter.Q.value = q;
    filter.frequency.setValueAtTime(freq, t0);
    if (o.glide) {
      if (o.glideBack) {
        filter.frequency.linearRampToValueAtTime(freq * o.glide, t0 + o.dur * 0.45);
        filter.frequency.linearRampToValueAtTime(freq, end);
      } else filter.frequency.linearRampToValueAtTime(freq * o.glide, end);
    }
    const g = c.createGain();
    const peak = o.level * share;
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(peak, t0 + attack);
    g.gain.setValueAtTime(peak, t0 + attack + o.hold);
    g.gain.exponentialRampToValueAtTime(0.0001, end);
    // The tremble: a slow wobble of a third of the loudness, at a different rate per band.
    const lfo = c.createOscillator();
    lfo.frequency.value = 2.5 + Math.random() * 5;
    const depth = c.createGain();
    depth.gain.value = peak * 0.33;
    lfo.connect(depth).connect(g.gain);
    src.connect(filter).connect(g).connect(out);
    src.start(t0, Math.random() * 2);
    src.stop(end + 0.05);
    lfo.start(t0);
    lfo.stop(end + 0.05);
  }
}

/** Clapping: bright noise fluttering at two odd rates, so it reads as many hands. */
function applause(c: AudioContext, out: AudioNode, at: number, dur: number, level: number) {
  const t0 = c.currentTime + at;
  const src = c.createBufferSource();
  src.buffer = noise(c);
  src.loop = true;
  const filter = c.createBiquadFilter();
  filter.type = "bandpass";
  filter.frequency.value = 2100;
  filter.Q.value = 0.6;
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(level, t0 + 0.15);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  for (const rate of [11.3, 16.7]) {
    const lfo = c.createOscillator();
    lfo.type = "square";
    lfo.frequency.value = rate;
    const depth = c.createGain();
    depth.gain.value = level * 0.3;
    lfo.connect(depth).connect(g.gain);
    lfo.start(t0);
    lfo.stop(t0 + dur + 0.05);
  }
  src.connect(filter).connect(g).connect(out);
  src.start(t0, Math.random() * 2);
  src.stop(t0 + dur + 0.05);
}

/** A two-note whistle from the stands ("wheet-wheeoo"), with the wobble of a real one. */
function whistle(c: AudioContext, out: AudioNode, at: number, base: number, gain: number) {
  const parts: Array<[number, number, number, number]> = [
    [0, base * 0.55, base, 0.18],
    [0.27, base * 0.7, base * 1.12, 0.42],
  ];
  for (const [offset, from, to, dur] of parts) {
    const t0 = c.currentTime + at + offset;
    const osc = c.createOscillator();
    osc.type = "sine";
    osc.frequency.setValueAtTime(from, t0);
    osc.frequency.exponentialRampToValueAtTime(to, t0 + dur * 0.4);
    osc.frequency.exponentialRampToValueAtTime(to * 0.72, t0 + dur);
    const vib = c.createOscillator();
    vib.frequency.value = 6.5;
    const vibDepth = c.createGain();
    vibDepth.gain.value = base * 0.015;
    vib.connect(vibDepth).connect(osc.frequency);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(gain, t0 + 0.03);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g).connect(out);
    osc.start(t0);
    osc.stop(t0 + dur + 0.05);
    vib.start(t0);
    vib.stop(t0 + dur + 0.05);
  }
}

/** A plastic stadium horn: two buzzy saws a hair apart, through a low-pass. */
function horn(c: AudioContext, out: AudioNode, at: number, freq: number, dur: number, gain: number) {
  const t0 = c.currentTime + at;
  const filter = c.createBiquadFilter();
  filter.type = "lowpass";
  filter.frequency.value = 1300;
  filter.Q.value = 1.4;
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(gain, t0 + 0.04);
  g.gain.setValueAtTime(gain, t0 + dur - 0.08);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  for (const cents of [-9, 9]) {
    const osc = c.createOscillator();
    osc.type = "sawtooth";
    osc.frequency.value = freq;
    osc.detune.value = cents;
    osc.connect(filter);
    osc.start(t0);
    osc.stop(t0 + dur + 0.05);
  }
  filter.connect(g).connect(out);
}

/** The dhol's two heads: the big bass skin (a deep falling boom) and the thin treble skin (a sharp crack). */
function dholBass(c: AudioContext, out: AudioNode, at: number, gain: number) {
  tone(c, out, { at, type: "sine", from: 118, to: 52, dur: 0.34, gain, attack: 0.002 });
  tone(c, out, { at, type: "triangle", from: 236, to: 110, dur: 0.07, gain: gain * 0.18, attack: 0.001 });
  hiss(c, out, { at, dur: 0.05, gain: gain * 0.35, filter: "lowpass", freq: 420, attack: 0.001 });
}

function dholTreble(c: AudioContext, out: AudioNode, at: number, gain: number) {
  hiss(c, out, { at, dur: 0.045, gain, filter: "bandpass", freq: 2500, q: 1.3, attack: 0.0005 });
  tone(c, out, { at, type: "sine", from: 690, to: 610, dur: 0.09, gain: gain * 0.4, attack: 0.001 });
}

/**
 * A dhol beat at 128 beats a minute: B is the bass skin, T the treble, X
 * both together, a dot a rest. Our own two-bar pattern, the second bar a fill.
 */
const DHOL_BARS = ["B.TBX.BT", "B.TBTTXT"];

function dhol(c: AudioContext, out: AudioNode, at: number, bars: number, gain: number) {
  const eighth = 60 / 128 / 2;
  for (let bar = 0; bar < bars; bar++) {
    const pattern = DHOL_BARS[bar % DHOL_BARS.length]!;
    for (let i = 0; i < pattern.length; i++) {
      const t = at + (bar * pattern.length + i) * eighth;
      const hit = pattern[i];
      const accent = i % 4 === 0 ? 1 : 0.78;
      if (hit === "B" || hit === "X") dholBass(c, out, t, gain * accent);
      if (hit === "T" || hit === "X") dholTreble(c, out, t, gain * 0.55 * accent);
    }
  }
}

/** A brass stab: two detuned saws through a filter that opens as the note speaks. */
function brass(c: AudioContext, out: AudioNode, at: number, freq: number, dur: number, gain: number) {
  const t0 = c.currentTime + at;
  const filter = c.createBiquadFilter();
  filter.type = "lowpass";
  filter.Q.value = 1.8;
  filter.frequency.setValueAtTime(freq * 1.5, t0);
  filter.frequency.exponentialRampToValueAtTime(freq * 6, t0 + 0.05);
  filter.frequency.exponentialRampToValueAtTime(freq * 2.5, t0 + dur);
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(gain, t0 + 0.02);
  g.gain.exponentialRampToValueAtTime(gain * 0.6, t0 + dur * 0.7);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur + 0.08);
  for (const cents of [-7, 7]) {
    const osc = c.createOscillator();
    osc.type = "sawtooth";
    osc.frequency.value = freq;
    osc.detune.value = cents;
    osc.connect(filter);
    osc.start(t0);
    osc.stop(t0 + dur + 0.12);
  }
  filter.connect(g).connect(out);
}

const A4 = 440;
const note = (semitones: number) => A4 * Math.pow(2, semitones / 12);

/**
 * Our own boundary music, about two seconds at 128 beats a minute: a quick
 * brass run up to a bright major chord, the dhol under it and a cymbal on
 * the chord. Written for this game; it is nobody's theme tune.
 */
function boundaryMusic(c: AudioContext, out: AudioNode) {
  const sixteenth = 60 / 128 / 4;
  // [semitones from A4, start, length], in sixteenths.
  const run: Array<[number, number, number]> = [
    [-5, 0, 1],
    [-5, 1, 1],
    [-2, 2, 1],
    [0, 3, 2],
    [3, 5, 1],
    [2, 6, 1],
    [0, 7, 1],
  ];
  for (const [semi, start, len] of run) brass(c, out, start * sixteenth, note(semi), len * sixteenth * 0.92, 0.07);
  const chordAt = 8 * sixteenth;
  for (const semi of [-12, 0, 4, 7]) brass(c, out, chordAt, note(semi), 7 * sixteenth, semi === -12 ? 0.06 : 0.05);
  dhol(c, out, 0, 1, 0.3);
  hiss(c, out, { at: chordAt, dur: 1.3, gain: 0.07, filter: "highpass", freq: 6000, attack: 0.003 });
}

/**
 * Plays one effect on an audio context. sfx() wraps this with the sound
 * switch and a safety net; it is exported so the tests can run every effect
 * against a stand-in context and see that each one builds without error.
 */
export function renderSfx(c: AudioContext, out: AudioNode, name: Sfx): void {
  switch (name) {
    case "tap":
      tone(c, out, { type: "triangle", from: 880, dur: 0.05, gain: 0.12 });
      break;
    case "select":
      tone(c, out, { type: "triangle", from: 660, to: 990, dur: 0.08, gain: 0.14 });
      break;
    case "tick":
      tone(c, out, { type: "square", from: 1400, dur: 0.025, gain: 0.05 });
      break;
    case "correct":
      tone(c, out, { type: "triangle", from: 784, dur: 0.1, gain: 0.2 });
      tone(c, out, { type: "triangle", from: 1175, at: 0.08, dur: 0.18, gain: 0.2 });
      break;
    case "wrong":
      tone(c, out, { type: "sawtooth", from: 220, to: 140, dur: 0.28, gain: 0.12 });
      tone(c, out, { type: "square", from: 110, dur: 0.22, gain: 0.06 });
      break;
    case "win":
      [523, 659, 784, 1047].forEach((f, i) => tone(c, out, { type: "triangle", from: f, at: i * 0.11, dur: 0.22, gain: 0.2 }));
      tone(c, out, { type: "sine", from: 1568, at: 0.44, dur: 0.5, gain: 0.12 });
      break;
    case "lose":
      [392, 330, 262].forEach((f, i) => tone(c, out, { type: "triangle", from: f, at: i * 0.16, dur: 0.26, gain: 0.18 }));
      break;
    case "flap":
      hiss(c, out, { dur: 0.13, gain: 0.22, filter: "bandpass", freq: 900, freqTo: 2400, q: 1.2 });
      tone(c, out, { type: "sine", from: 420, to: 640, dur: 0.07, gain: 0.08 });
      break;
    case "point":
      tone(c, out, { type: "square", from: 988, dur: 0.07, gain: 0.08 });
      tone(c, out, { type: "square", from: 1319, at: 0.07, dur: 0.14, gain: 0.08 });
      break;
    case "crash":
      hiss(c, out, { dur: 0.35, gain: 0.45, filter: "lowpass", freq: 1800, freqTo: 200 });
      tone(c, out, { type: "sine", from: 160, to: 50, dur: 0.35, gain: 0.35 });
      break;
    case "whoosh":
      hiss(c, out, { dur: 0.4, gain: 0.18, attack: 0.15, filter: "bandpass", freq: 400, freqTo: 3000, q: 0.8 });
      break;
    case "drop":
      tone(c, out, { type: "sine", from: 600, to: 150, dur: 0.18, gain: 0.18 });
      break;
    // ── Cricket ──────────────────────────────────────────────────────────
    case "bat-perfect":
      // Willow on leather, out of the middle: the crack and the bat ringing under it.
      knock(c, out, { click: { freq: 3600, gain: 0.55, q: 0.9, dur: 0.02 }, modes: WILLOW, thump: { from: 160, to: 105, gain: 0.32, dur: 0.12 } });
      break;
    case "bat-good":
      knock(c, out, {
        click: { freq: 3000, gain: 0.42, q: 1, dur: 0.018 },
        modes: WILLOW.map(([f, g, d]) => [f * 0.97, g * 0.75, d * 0.85] as const),
        thump: { from: 150, to: 100, gain: 0.24, dur: 0.1 },
      });
      break;
    case "bat-edge":
      // Off the edge: thin and clicky, the bat hardly rings.
      knock(c, out, {
        click: { freq: 5200, gain: 0.32, q: 1.5, dur: 0.012 },
        modes: [
          [1450, 0.1, 0.12],
          [3100, 0.08, 0.08],
          [5200, 0.05, 0.05],
        ],
      });
      break;
    case "defend":
      // A dead bat: a soft, dull knock.
      knock(c, out, {
        click: { freq: 1400, gain: 0.3, q: 0.8, dur: 0.02 },
        modes: [
          [620, 0.18, 0.16],
          [1240, 0.1, 0.1],
        ],
        thump: { from: 130, to: 90, gain: 0.2, dur: 0.08 },
      });
      break;
    case "bounce":
      // Leather on a hard, dry pitch.
      knock(c, out, {
        click: { freq: 900, gain: 0.28, filter: "lowpass", dur: 0.03 },
        modes: [
          [230, 0.2, 0.09],
          [1100, 0.04, 0.05],
        ],
        thump: { from: 120, to: 80, gain: 0.22, dur: 0.07 },
      });
      break;
    case "stumps":
      // Three stumps knocked back one after another, the two bails flying and landing.
      for (let i = 0; i < 3; i++) {
        knock(c, out, {
          at: i * 0.035 + Math.random() * 0.015,
          click: { freq: 2400, gain: 0.3 - i * 0.05, q: 1.2, dur: 0.015 },
          modes: [
            [1150 * (1 + i * 0.06), 0.16, 0.22],
            [1720 * (1 + i * 0.05), 0.1, 0.16],
            [2450 * (1 + i * 0.04), 0.06, 0.1],
          ],
        });
      }
      for (const at of [0.05 + Math.random() * 0.04, 0.09 + Math.random() * 0.05]) {
        knock(c, out, {
          at,
          click: { freq: 4200, gain: 0.2, dur: 0.01 },
          modes: [
            [3200, 0.06, 0.06],
            [4700, 0.04, 0.04],
          ],
        });
      }
      for (const at of [0.38 + Math.random() * 0.06, 0.47 + Math.random() * 0.06]) {
        knock(c, out, { at, click: { freq: 3000, gain: 0.08, dur: 0.008 }, modes: [[2600, 0.03, 0.04]] });
      }
      break;
    case "footstep":
      hiss(c, out, { dur: 0.05, gain: 0.12, filter: "lowpass", freq: 380, attack: 0.002 });
      break;
    case "crowd-roar":
      // A six: the whole ground on its feet, whistles, horns, then the clapping.
      crowdVoices(c, out, { level: 0.22, dur: 3.2, hold: 1.4, attack: 0.25, glide: 1.08 });
      for (const at of [0.25, 0.7, 1.4]) whistle(c, out, at + Math.random() * 0.2, 2400 + Math.random() * 700, 0.05);
      horn(c, out, 0.4, 233, 0.5, 0.05);
      horn(c, out, 1.05, 233, 0.7, 0.045);
      applause(c, out, 1.2, 2.4, 0.08);
      break;
    case "crowd-cheer":
      crowdVoices(c, out, { level: 0.16, dur: 2, hold: 0.6, attack: 0.22, glide: 1.05 });
      whistle(c, out, 0.3 + Math.random() * 0.3, 2500 + Math.random() * 500, 0.045);
      applause(c, out, 0.6, 1.8, 0.07);
      break;
    case "crowd-ooh":
      // A rising then falling "oooh" when the ball beats the bat.
      crowdVoices(c, out, { level: 0.16, dur: 1.3, hold: 0.25, attack: 0.3, vowel: "oo", glide: 1.18, glideBack: true });
      break;
    case "crowd-groan":
      // A wicket for the other side: the home crowd sinks.
      crowdVoices(c, out, { level: 0.15, dur: 1.5, hold: 0.3, attack: 0.12, vowel: "oh", glide: 0.72 });
      break;
    case "dhol":
      dhol(c, out, 0, 2, 0.32);
      break;
    case "boundary-music":
      boundaryMusic(c, out);
      break;
  }
}

export function sfx(name: Sfx): void {
  try {
    if (!usePlayStore.getState().soundEnabled) return;
  } catch {
    return;
  }
  const a = audio();
  if (!a) return;
  try {
    renderSfx(a.ctx, a.out, name);
  } catch {
    // Audio is a bonus; a game must never break because a sound could not play.
  }
}

/**
 * The ground between balls: a murmur of voices that breathes, and now and
 * then a ripple of cheering, a distant whistle or horn, and the dhol players
 * in the stands striking up. Quiet on purpose: atmosphere, not a soundtrack.
 * Returns a stop function. Turning the sound off mutes it at once, and it
 * comes back when the sound is turned on again.
 */
export function startCrowdAmbience(): () => void {
  try {
    if (!usePlayStore.getState().soundEnabled) return () => undefined;
  } catch {
    return () => undefined;
  }
  const a = audio();
  if (!a) return () => undefined;
  const { ctx: c, out } = a;
  try {
    const bus = c.createGain();
    bus.gain.value = 1;
    bus.connect(out);
    const sources: Array<AudioScheduledSourceNode> = [];
    // The murmur: men's and women's voices, low, each breathing at its own pace.
    for (const [freq, level, q, rate] of [
      [620, 0.026, 1.6, 0.17],
      [1050, 0.016, 2, 0.23],
      [900, 0.014, 1.8, 0.13],
      [2300, 0.006, 2.4, 0.29],
    ] as const) {
      const src = c.createBufferSource();
      src.buffer = noise(c);
      src.loop = true;
      const f = c.createBiquadFilter();
      f.type = "bandpass";
      f.frequency.value = freq;
      f.Q.value = q;
      const g = c.createGain();
      g.gain.setValueAtTime(0.0001, c.currentTime);
      g.gain.exponentialRampToValueAtTime(level, c.currentTime + 1.2);
      const lfo = c.createOscillator();
      const lfoGain = c.createGain();
      lfo.frequency.value = rate;
      lfoGain.gain.value = level * 0.35;
      lfo.connect(lfoGain).connect(g.gain);
      src.connect(f).connect(g).connect(bus);
      src.start(c.currentTime, Math.random() * 2);
      lfo.start();
      sources.push(src, lfo);
    }

    // Now and then something happens in the stands.
    let stopped = false;
    const timers: number[] = [];
    const soundOn = () => {
      try {
        return usePlayStore.getState().soundEnabled;
      } catch {
        return false;
      }
    };
    const every = (min: number, max: number, play: () => void) => {
      const next = () => {
        if (stopped) return;
        timers.push(
          window.setTimeout(() => {
            if (stopped) return;
            if (soundOn()) {
              try {
                play();
              } catch {
                /* a missed ripple in the crowd breaks nothing */
              }
            }
            next();
          }, (min + Math.random() * (max - min)) * 1000)
        );
      };
      next();
    };
    every(7, 15, () => crowdVoices(c, bus, { level: 0.035, dur: 2.6, hold: 0.6, attack: 0.6, glide: 1.04 }));
    every(11, 26, () => (Math.random() < 0.6 ? whistle(c, bus, 0, 2200 + Math.random() * 800, 0.014) : horn(c, bus, 0, 220 + Math.random() * 30, 0.6, 0.012)));
    every(20, 42, () => dhol(c, bus, 0, 2, 0.07));

    // The sound switch: mute and unmute without restarting anything.
    let unsubscribe: (() => void) | null = null;
    try {
      unsubscribe = usePlayStore.subscribe((state) => {
        try {
          bus.gain.setTargetAtTime(state.soundEnabled ? 1 : 0, c.currentTime, 0.05);
        } catch {
          /* closed */
        }
      });
    } catch {
      unsubscribe = null;
    }

    return () => {
      if (stopped) return;
      stopped = true;
      for (const t of timers) window.clearTimeout(t);
      unsubscribe?.();
      try {
        bus.gain.cancelScheduledValues(c.currentTime);
        bus.gain.setValueAtTime(bus.gain.value, c.currentTime);
        bus.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + 0.4);
        for (const src of sources) src.stop(c.currentTime + 0.5);
      } catch {
        /* already stopped */
      }
    };
  } catch {
    return () => undefined;
  }
}

/*
  Cricket Arena's menu music (19 December 2026: "background music for
  menus... mute option"). Our own four-bar loop, made here rather than a
  recording: A minor, F, C, G at 96 beats a minute, a soft pad, a plucked
  line over it, a low bass and a light dhol. Quiet under the menu, it stops
  when the match starts, and the PLAY sound switch mutes it at once.
*/
const MUSIC_BEAT = 0.625;
const MUSIC_CHORDS: ReadonlyArray<readonly [number, number, number]> = [
  [220, 261.63, 329.63],
  [174.61, 220, 261.63],
  [261.63, 329.63, 392],
  [196, 246.94, 293.66],
];
const MUSIC_BASS = [110, 87.31, 130.81, 98];
/** Which chord note each eighth of the plucked line plays. */
const MUSIC_LINE = [0, 1, 2, 1, 0, 2, 1, 2];

function padChord(c: AudioContext, out: AudioNode, at: number, dur: number, freqs: readonly number[], level: number) {
  const t0 = c.currentTime + at;
  const filter = c.createBiquadFilter();
  filter.type = "lowpass";
  filter.frequency.value = 1300;
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(level, t0 + 0.45);
  g.gain.setValueAtTime(level, t0 + dur - 0.3);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur + 0.35);
  filter.connect(g).connect(out);
  for (const f of freqs) {
    for (const cents of [-7, 7]) {
      const osc = c.createOscillator();
      osc.type = "triangle";
      osc.frequency.value = f;
      osc.detune.value = cents;
      osc.connect(filter);
      osc.start(t0);
      osc.stop(t0 + dur + 0.4);
    }
  }
}

export function startMenuMusic(): () => void {
  const a = audio();
  if (!a) return () => undefined;
  const { ctx: c, out } = a;
  try {
    const bus = c.createGain();
    const on = () => {
      try {
        return usePlayStore.getState().soundEnabled;
      } catch {
        return false;
      }
    };
    bus.gain.value = on() ? 1 : 0;
    bus.connect(out);
    let nextBarAt = c.currentTime + 0.15;
    let bar = 0;
    let stopped = false;
    const schedule = () => {
      if (stopped) return;
      // A suspended context (no tap yet) doesn't move: nothing piles up meanwhile.
      while (nextBarAt < c.currentTime + 1.4) {
        const at = nextBarAt - c.currentTime;
        const chord = MUSIC_CHORDS[bar % 4]!;
        padChord(c, bus, at, MUSIC_BEAT * 4, chord, 0.028);
        const bass = MUSIC_BASS[bar % 4]!;
        tone(c, bus, { at, type: "sine", from: bass, dur: MUSIC_BEAT * 1.6, gain: 0.07, attack: 0.01 });
        tone(c, bus, { at: at + MUSIC_BEAT * 2, type: "sine", from: bass, dur: MUSIC_BEAT * 1.6, gain: 0.055, attack: 0.01 });
        MUSIC_LINE.forEach((n, i) => {
          // The line rests on the last eighth of every second bar: room to breathe.
          if (bar % 2 === 1 && i === 7) return;
          tone(c, bus, { at: at + (i * MUSIC_BEAT) / 2, type: "sine", from: chord[n]! * 2, dur: 0.42, gain: 0.03, attack: 0.004 });
        });
        dholBass(c, bus, at + MUSIC_BEAT, 0.04);
        dholTreble(c, bus, at + MUSIC_BEAT * 3, 0.022);
        if (bar % 4 === 3) dholTreble(c, bus, at + MUSIC_BEAT * 3.5, 0.018);
        nextBarAt += MUSIC_BEAT * 4;
        bar++;
      }
    };
    schedule();
    const timer = window.setInterval(schedule, 250);
    let unsubscribe: (() => void) | null = null;
    try {
      unsubscribe = usePlayStore.subscribe((state) => {
        try {
          bus.gain.setTargetAtTime(state.soundEnabled ? 1 : 0, c.currentTime, 0.05);
        } catch {
          /* closed */
        }
      });
    } catch {
      unsubscribe = null;
    }
    return () => {
      if (stopped) return;
      stopped = true;
      window.clearInterval(timer);
      unsubscribe?.();
      try {
        bus.gain.cancelScheduledValues(c.currentTime);
        bus.gain.setValueAtTime(Math.max(0.0001, bus.gain.value), c.currentTime);
        bus.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + 0.6);
        window.setTimeout(() => bus.disconnect(), 900);
      } catch {
        /* already stopped */
      }
    };
  } catch {
    return () => undefined;
  }
}
