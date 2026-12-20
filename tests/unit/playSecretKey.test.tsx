import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { keyFingerprint, unlockEverything } from "@/features/play/secretKey";
import { SecretKeyForm } from "@/features/play/components/SecretKey";
import { usePlayStore } from "@/features/play/progress/playStore";
import { ACHIEVEMENTS as HUB_ACHIEVEMENTS } from "@/features/play/progress/achievements";
import { ACHIEVEMENTS as CRICKET_ACHIEVEMENTS, RECORDS_KEY } from "@/features/play/games/cricket/achievementList";
import { emptyRecords, loadRecords, unlock, unlockAll } from "@/features/play/games/cricket/records";
import { RecordsDialog } from "@/features/play/games/cricket/ArenaRecords";
import { PlayHub } from "@/features/play/PlayHub";
import { useGamesStore } from "@/stores/gamesStore";

/*
  20 December 2026: "Dont lock anything if you are going lock i need secret
  key to unlock all". Nothing is locked; the achievements (badges) show no
  padlocks, and the secret key marks every one of them done.

  The real key is not in this public repository, only its fingerprint. So
  these tests use a stand-in key, "open sesame", wherever a box is filled in.
*/
const STAND_IN = keyFingerprint("OPENSESAME");
vi.mock("@/features/play/secretKey", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/features/play/secretKey")>();
  return { ...real, isSecretKey: (text: string) => real.isSecretKey(text, real.keyFingerprint("OPENSESAME")) };
});

describe("the secret key", () => {
  beforeEach(() => {
    localStorage.clear();
    act(() => usePlayStore.getState().reset());
  });

  it("a key is checked by its fingerprint, in any case, spaces ignored", async () => {
    const real = await vi.importActual<typeof import("@/features/play/secretKey")>("@/features/play/secretKey");
    for (const ok of ["OPEN SESAME", "open sesame", " Open  Sesame "]) expect(real.isSecretKey(ok, STAND_IN), ok).toBe(true);
    for (const no of ["", "open", "open sesame!", "sesame open"]) expect(real.isSecretKey(no, STAND_IN), no).toBe(false);
    // Typed anywhere in a game: the letters so far end with it.
    expect(real.endsWithSecretKey("qwertyopensesame", STAND_IN)).toBe(true);
    expect(real.endsWithSecretKey("opensesam", STAND_IN)).toBe(false);
    // The real key is none of the easy guesses.
    for (const guess of ["", "password", "unlock", "cricket", "secret", "admin", "1234"]) expect(real.isSecretKey(guess), guess).toBe(false);
    // Different text, different fingerprint.
    expect(keyFingerprint("A")).not.toBe(keyFingerprint("B"));
  });

  it("marks every achievement done, in the PLAY profile and in Cricket Arena, once", () => {
    const n = unlockEverything(Date.UTC(2026, 11, 20));
    expect(n).toBe(HUB_ACHIEVEMENTS.length + CRICKET_ACHIEVEMENTS.length);
    expect([...usePlayStore.getState().stats.unlocked].sort()).toEqual(HUB_ACHIEVEMENTS.map((a) => a.id).sort());
    expect(Object.keys(loadRecords().achievements).sort()).toEqual(CRICKET_ACHIEVEMENTS.map((a) => a.id).sort());
    // Again: nothing new.
    expect(unlockEverything()).toBe(0);
  });

  it("keeps the day of an achievement already won, and the matches already played", () => {
    let r = unlock(emptyRecords(), ["first-win"], 1000).records;
    r = { ...r, matches: [{ at: 5, mode: "match", overs: 2, difficulty: "easy", team: "HYD", opponent: "DEL", result: "won", scores: ["HYD 20/1 (2)"] }] };
    localStorage.setItem(RECORDS_KEY, JSON.stringify(r));
    unlockEverything(2000);
    const after = loadRecords();
    expect(after.achievements["first-win"]).toBe(1000);
    expect(after.achievements.fifty).toBe(2000);
    expect(after.matches).toHaveLength(1);
    // The pure version does the same.
    expect(unlockAll(emptyRecords(), 3).fresh).toHaveLength(CRICKET_ACHIEVEMENTS.length);
  });

  it("leaves records it doesn't understand alone", () => {
    localStorage.setItem(RECORDS_KEY, JSON.stringify({ v: 9, mine: true }));
    unlockEverything();
    expect(JSON.parse(localStorage.getItem(RECORDS_KEY)!)).toEqual({ v: 9, mine: true });
  });

  it("the box: a wrong key says so; the right one unlocks everything", () => {
    const onUnlocked = vi.fn();
    render(<SecretKeyForm onUnlocked={onUnlocked} />);
    fireEvent.click(screen.getByRole("button", { name: "🔑 Secret key" }));
    const box = screen.getByRole("textbox", { name: "Secret key" });
    fireEvent.change(box, { target: { value: "cricket" } });
    fireEvent.click(screen.getByRole("button", { name: "Unlock all" }));
    expect(screen.getByRole("status").textContent).toBe("That's not the key. Try again.");
    expect(onUnlocked).not.toHaveBeenCalled();
    fireEvent.change(box, { target: { value: "open sesame" } });
    fireEvent.click(screen.getByRole("button", { name: "Unlock all" }));
    expect(screen.getByRole("status").textContent).toBe("Unlocked! Every achievement is yours.");
    expect(onUnlocked).toHaveBeenCalledWith(HUB_ACHIEVEMENTS.length + CRICKET_ACHIEVEMENTS.length);
    expect(usePlayStore.getState().stats.unlocked).toHaveLength(HUB_ACHIEVEMENTS.length);
  });

  it("no padlocks: Cricket Arena's badges not won yet say 'Not yet', with the key's box under them", () => {
    render(<RecordsDialog records={emptyRecords()} teamCode="HYD" onClose={() => undefined} />);
    fireEvent.click(screen.getByRole("tab", { name: "Achievements" }));
    const dialog = screen.getByRole("dialog", { name: "Records" });
    expect(dialog.textContent).not.toContain("🔒");
    expect(screen.getAllByText(/^Not yet: /)).toHaveLength(CRICKET_ACHIEVEMENTS.length);
    expect(screen.getByRole("button", { name: "🔑 Secret key" })).toBeTruthy();
  });

  it("no padlocks in the PLAY profile either, and the key works there", () => {
    act(() => useGamesStore.getState().open());
    render(<PlayHub />);
    fireEvent.click(document.querySelector(".play-profile-strip")!);
    const hub = screen.getByRole("dialog", { name: "maNOWj PLAY" });
    expect(hub.textContent).not.toContain("🔒");
    expect(hub.querySelectorAll(".play-achievements li.todo")).toHaveLength(HUB_ACHIEVEMENTS.length);
    fireEvent.click(screen.getByRole("button", { name: "🔑 Secret key" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Secret key" }), { target: { value: "OPEN SESAME" } });
    fireEvent.click(screen.getByRole("button", { name: "Unlock all" }));
    expect(hub.querySelectorAll(".play-achievements li.unlocked")).toHaveLength(HUB_ACHIEVEMENTS.length);
    act(() => useGamesStore.getState().close());
  });
});
