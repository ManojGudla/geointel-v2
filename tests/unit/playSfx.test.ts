import { afterEach, describe, expect, it, vi } from "vitest";
import type { Sfx } from "@/features/play/sfx";

/*
  Game sounds (19 December 2026: "sound effects" like a real match). There
  is no sound card in the test browser, so these run every effect against a
  stand-in audio engine (a mock: nothing is heard). It checks what a real
  browser would refuse: a ramp to zero, a value that is not a number, a
  sound started twice or never stopped. Whether the sounds are pleasant is
  for ears, not tests.
*/

class FakeParam {
  value: number;
  events: Array<[string, number, number]> = [];
  constructor(value = 0) {
    this.value = value;
  }
  private check(v: number, t: number) {
    if (!Number.isFinite(v) || !Number.isFinite(t)) throw new TypeError(`non-finite value ${v} at ${t}`);
  }
  setValueAtTime(v: number, t: number) {
    this.check(v, t);
    this.events.push(["set", v, t]);
    return this;
  }
  linearRampToValueAtTime(v: number, t: number) {
    this.check(v, t);
    this.events.push(["linear", v, t]);
    return this;
  }
  exponentialRampToValueAtTime(v: number, t: number) {
    this.check(v, t);
    // A real browser throws on an exponential ramp to zero.
    if (v === 0) throw new RangeError("exponential ramp to 0");
    this.events.push(["exp", v, t]);
    return this;
  }
  setTargetAtTime(v: number, t: number, c: number) {
    this.check(v, t);
    this.check(c, t);
    this.events.push(["target", v, t]);
    return this;
  }
  cancelScheduledValues(t: number) {
    this.events.push(["cancel", 0, t]);
    return this;
  }
}

class FakeNode {
  outputs: FakeNode[] = [];
  connect(to: FakeNode | FakeParam) {
    if (to instanceof FakeNode) this.outputs.push(to);
    return to;
  }
  disconnect() {}
}

class FakeSource extends FakeNode {
  started: number | null = null;
  stopped: number | null = null;
  constructor(readonly ctx: FakeAudioContext) {
    super();
    ctx.sources.push(this);
  }
  start(when = 0) {
    if (this.started !== null) throw new Error("InvalidStateError: started twice");
    if (!Number.isFinite(when)) throw new TypeError("non-finite start");
    this.started = when;
  }
  stop(when = 0) {
    if (this.started === null) throw new Error("InvalidStateError: stopped before start");
    if (!Number.isFinite(when)) throw new TypeError("non-finite stop");
    this.stopped = when;
  }
}

class FakeOscillator extends FakeSource {
  type = "sine";
  frequency = new FakeParam(440);
  detune = new FakeParam(0);
}

class FakeBufferSource extends FakeSource {
  buffer: unknown = null;
  loop = false;
}

class FakeAudioContext {
  static last: FakeAudioContext | null = null;
  currentTime = 0;
  sampleRate = 8000;
  state = "running";
  destination = new FakeNode();
  sources: FakeSource[] = [];
  constructor() {
    FakeAudioContext.last = this;
  }
  resume() {
    return Promise.resolve();
  }
  gains: FakeParam[] = [];
  createGain() {
    const gain = new FakeParam(1);
    this.gains.push(gain);
    return Object.assign(new FakeNode(), { gain });
  }
  createBiquadFilter() {
    return Object.assign(new FakeNode(), { type: "lowpass", frequency: new FakeParam(350), Q: new FakeParam(1) });
  }
  createDynamicsCompressor() {
    return Object.assign(new FakeNode(), { threshold: new FakeParam(-24), ratio: new FakeParam(12) });
  }
  createOscillator() {
    return new FakeOscillator(this);
  }
  createBufferSource() {
    return new FakeBufferSource(this);
  }
  createBuffer(_channels: number, length: number) {
    const data = new Float32Array(length);
    return { sampleRate: this.sampleRate, getChannelData: () => data };
  }
}

const ALL: Sfx[] = [
  "tap",
  "select",
  "correct",
  "wrong",
  "win",
  "lose",
  "tick",
  "flap",
  "point",
  "crash",
  "whoosh",
  "bat-perfect",
  "bat-good",
  "bat-edge",
  "defend",
  "bounce",
  "stumps",
  "footstep",
  "crowd-roar",
  "crowd-cheer",
  "crowd-ooh",
  "crowd-groan",
  "dhol",
  "boundary-music",
  "drop",
];

/** A fresh copy of the sound module, with the game's store it reads the sound switch from. */
async function freshSfx(sound = true) {
  vi.resetModules();
  const { usePlayStore } = await import("@/features/play/progress/playStore");
  usePlayStore.setState({ soundEnabled: sound });
  const mod = await import("@/features/play/sfx");
  return { ...mod, usePlayStore };
}

afterEach(() => {
  delete (window as unknown as Record<string, unknown>).AudioContext;
  vi.useRealTimers();
});

describe("every effect", () => {
  it("builds without anything a real browser would refuse, and every sound it starts also stops", async () => {
    const { renderSfx } = await freshSfx();
    for (const name of ALL) {
      const c = new FakeAudioContext();
      expect(() => renderSfx(c as unknown as AudioContext, c.destination as unknown as AudioNode, name), name).not.toThrow();
      expect(c.sources.length, name).toBeGreaterThan(0);
      for (const s of c.sources) {
        expect(s.started, name).not.toBeNull();
        expect(s.stopped, name).not.toBeNull();
        expect(s.stopped!, name).toBeGreaterThanOrEqual(s.started!);
      }
    }
  });

  it("makes the boundary music about two seconds long, the dhol under it", async () => {
    const { renderSfx } = await freshSfx();
    const c = new FakeAudioContext();
    renderSfx(c as unknown as AudioContext, c.destination as unknown as AudioNode, "boundary-music");
    const end = Math.max(...c.sources.map((s) => s.stopped!));
    expect(end).toBeGreaterThan(1.5);
    expect(end).toBeLessThan(2.6);
    // The dhol's bass skin: a deep boom falling from about 118 Hz.
    const booms = c.sources.filter((s) => s instanceof FakeOscillator && s.frequency.events.some(([kind, v]) => kind === "set" && v === 118));
    expect(booms.length).toBeGreaterThanOrEqual(4);
  });

  it("rings the bat at the willow's own frequencies, with a low thump, for a ball out of the middle", async () => {
    const { renderSfx } = await freshSfx();
    const c = new FakeAudioContext();
    renderSfx(c as unknown as AudioContext, c.destination as unknown as AudioNode, "bat-perfect");
    const pitches = c.sources
      .filter((s): s is FakeOscillator => s instanceof FakeOscillator)
      .map((o) => o.frequency.events.find(([kind]) => kind === "set")![1]);
    for (const mode of [900, 1750, 2900, 4100]) expect(pitches.some((p) => Math.abs(p - mode) / mode < 0.02)).toBe(true);
    expect(pitches.some((p) => p === 160)).toBe(true);
  });

  it("plays nothing when the sound is off, and nothing breaks in a browser without audio", async () => {
    const { sfx, startCrowdAmbience } = await freshSfx();
    expect(() => sfx("crowd-roar")).not.toThrow();
    const stop = startCrowdAmbience();
    expect(() => stop()).not.toThrow();

    Object.defineProperty(window, "AudioContext", { value: FakeAudioContext, configurable: true });
    const again = await freshSfx(false);
    FakeAudioContext.last = null;
    again.sfx("crowd-roar");
    expect(FakeAudioContext.last).toBeNull();
  });
});

describe("the crowd between balls", () => {
  it("murmurs, has things happen in the stands, mutes with the sound switch, and stops for good", async () => {
    vi.useFakeTimers();
    Object.defineProperty(window, "AudioContext", { value: FakeAudioContext, configurable: true });
    const { startCrowdAmbience, usePlayStore } = await freshSfx();
    const stop = startCrowdAmbience();
    const c = FakeAudioContext.last!;
    const murmur = c.sources.length;
    expect(murmur).toBeGreaterThan(0);
    for (const s of c.sources) expect(s.stopped).toBeNull();

    // A minute in, something has happened in the stands.
    vi.advanceTimersByTime(60_000);
    expect(c.sources.length).toBeGreaterThan(murmur);

    // Sound off: the crowd's own volume control fades to silence at once, and nothing new starts.
    const gains = (c as unknown as { gains: FakeParam[] }).gains;
    usePlayStore.setState({ soundEnabled: false });
    expect(gains.some((g) => g.events.some(([kind, v]) => kind === "target" && v === 0))).toBe(true);
    const before = c.sources.length;
    vi.advanceTimersByTime(60_000);
    expect(c.sources.length).toBe(before);
    // Sound back on: the volume comes back up.
    usePlayStore.setState({ soundEnabled: true });
    expect(gains.some((g) => g.events.some(([kind, v]) => kind === "target" && v === 1))).toBe(true);

    stop();
    for (const s of c.sources.slice(0, murmur)) expect(s.stopped).not.toBeNull();
    const after = c.sources.length;
    vi.advanceTimersByTime(120_000);
    expect(c.sources.length).toBe(after);
  });
});
