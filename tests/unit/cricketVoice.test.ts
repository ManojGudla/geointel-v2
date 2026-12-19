import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/*
  Spoken commentary (19 December 2026: "sounds ... like a real" match). The
  browser's speech engine is replaced here by a recording stand-in (a mock:
  nothing is actually spoken), which shows what would be said, in which
  voice, and that it stays quiet when it should.
*/

type Voice = { lang: string; name: string; localService: boolean; default: boolean };
const voice = (lang: string, name = `${lang} voice`, isDefault = false): Voice => ({ lang, name, localService: true, default: isDefault });

class FakeUtterance {
  text: string;
  voice: Voice | null = null;
  lang = "";
  rate = 1;
  pitch = 1;
  volume = 1;
  constructor(text: string) {
    this.text = text;
  }
}

function installSpeech(voices: Voice[]) {
  const log: string[] = [];
  const spoken: FakeUtterance[] = [];
  const synth = {
    cancel: vi.fn(() => log.push("cancel")),
    speak: vi.fn((u: FakeUtterance) => {
      log.push(`speak:${u.text}`);
      spoken.push(u);
    }),
    getVoices: () => voices,
  };
  Object.defineProperty(window, "speechSynthesis", { value: synth, configurable: true });
  Object.defineProperty(window, "SpeechSynthesisUtterance", { value: FakeUtterance, configurable: true });
  return { log, spoken, synth };
}

/** A fresh copy of the module, and of the game's store it reads the sound switch from. */
async function freshVoice(sound = true) {
  vi.resetModules();
  const { usePlayStore } = await import("@/features/play/progress/playStore");
  usePlayStore.setState({ soundEnabled: sound });
  return import("@/features/play/games/cricket/voice");
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  delete (window as unknown as Record<string, unknown>).speechSynthesis;
  delete (window as unknown as Record<string, unknown>).SpeechSynthesisUtterance;
});

describe("choosing the commentator's voice", () => {
  it("prefers Indian English, then British, then any English, and passes over other languages", async () => {
    const { pickVoice } = await freshVoice();
    expect(pickVoice([voice("en-US", "US", true), voice("en-GB"), voice("en-IN")])?.lang).toBe("en-IN");
    expect(pickVoice([voice("en-US", "US", true), voice("en-GB")])?.lang).toBe("en-GB");
    expect(pickVoice([voice("fr-FR"), voice("en-US")])?.lang).toBe("en-US");
    expect(pickVoice([voice("fr-FR"), voice("hi-IN")])).toBeNull();
    // Android writes en_IN.
    expect(pickVoice([voice("en-US"), voice("en_IN")])?.lang).toBe("en_IN");
    // Among voices of the same accent, the more natural-sounding network voice.
    expect(pickVoice([voice("en-GB", "Daniel"), voice("en-GB", "Google UK English Male")])?.name).toBe("Google UK English Male");
  });
});

describe("what is said", () => {
  it("says shouted words as words, spells out the abbreviations, and drops emoji", async () => {
    const { speakable, isExcited } = await freshVoice();
    expect(speakable("SIX! Into the stands 🎉")).toBe("six! Into the stands");
    expect(speakable("Big appeal for LBW... not out")).toBe("Big appeal for L B W... not out");
    expect(speakable("A FREE HIT next, 142 km/h")).toBe("A free hit next, 142 kilometres per hour");
    expect(isExcited("FOUR! Lovely shot")).toBe(true);
    expect(isExcited("A quiet single to cover.")).toBe(false);
  });
});

describe("speaking", () => {
  it("cuts off the last line and says the new one, in the chosen voice, a little livelier for a boundary", async () => {
    const { log, spoken } = installSpeech([voice("en-US", "US", true), voice("en-IN")]);
    const { speak } = await freshVoice();
    speak("A quiet single to cover.");
    speak("FOUR! Lovely shot");
    expect(log).toEqual(["cancel", "speak:A quiet single to cover.", "cancel", "speak:four! Lovely shot"]);
    expect(spoken[1]!.voice?.lang).toBe("en-IN");
    expect(spoken[1]!.lang).toBe("en-IN");
    expect(spoken[1]!.rate).toBeGreaterThan(spoken[0]!.rate);
  });

  it("falls back to an Indian English accent when the device lists no voices yet", async () => {
    const { spoken } = installSpeech([]);
    const { speak } = await freshVoice();
    speak("Dot ball.");
    expect(spoken[0]!.voice).toBeNull();
    expect(spoken[0]!.lang).toBe("en-IN");
  });

  it("stays quiet when the game's sound is off", async () => {
    const { synth } = installSpeech([voice("en-IN")]);
    const { speak } = await freshVoice(false);
    speak("SIX!");
    expect(synth.speak).not.toHaveBeenCalled();
  });

  it("can be switched off on its own, which stops the current line and is remembered next time", async () => {
    const { synth } = installSpeech([voice("en-IN")]);
    const v = await freshVoice();
    expect(v.commentaryOn()).toBe(true);
    v.setCommentaryOn(false);
    expect(synth.cancel).toHaveBeenCalled();
    v.speak("SIX!");
    expect(synth.speak).not.toHaveBeenCalled();
    expect(localStorage.getItem("manowj.cricket.commentary.v1")).toBe("off");
    const again = await freshVoice();
    expect(again.commentaryOn()).toBe(false);
    again.setCommentaryOn(true);
    again.speak("SIX!");
    expect(synth.speak).toHaveBeenCalledTimes(1);
  });

  it("does nothing, and throws nothing, in a browser that cannot speak", async () => {
    const v = await freshVoice();
    expect(v.canSpeak()).toBe(false);
    expect(() => {
      v.speak("SIX!");
      v.primeSpeech();
      v.stopSpeaking();
    }).not.toThrow();
  });
});
