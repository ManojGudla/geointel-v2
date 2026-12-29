import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { RoundSummary } from "../../src/features/play/components/RoundSummary";
import { PLAY_URL } from "../../src/features/play/share";

/*
  The share button on every game's result screen (29 December 2026).

  On a desktop it copies the result, as it always has. On a phone it opens
  the phone's own share sheet, so the result is one tap from WhatsApp, and
  falls back to copying if the sheet fails. A share is counted only once it
  has happened: a sheet the player closed is not a share.
*/

interface TestWindow extends Window {
  dataLayer?: Array<Record<string, unknown>>;
}
const w = window as TestWindow;

let copied: string[] = [];
let shared: string[] = [];
let shareFails: Error | null = null;

function phone(isPhone: boolean, withSheet = isPhone) {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: (query: string) => ({ matches: isPhone && query === "(pointer: coarse)", media: query, addEventListener() {}, removeEventListener() {} }),
  });
  Object.defineProperty(navigator, "share", {
    configurable: true,
    value: withSheet
      ? vi.fn(async (data: { text: string }) => {
          if (shareFails) throw shareFails;
          shared.push(data.text);
        })
      : undefined,
  });
}

beforeEach(() => {
  copied = [];
  shared = [];
  shareFails = null;
  w.dataLayer = [];
  localStorage.setItem("manowj.consent.v1", "granted");
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: vi.fn(async (t: string) => void copied.push(t)) } });
});

afterEach(() => {
  cleanup();
  localStorage.clear();
});

function summary(props: Partial<Parameters<typeof RoundSummary>[0]> = {}) {
  return render(
    <RoundSummary gameTitle="Cricket Arena" headline="HYD 154/3 in 5 overs" score={154} applied={null} onPlayAgain={() => {}} onBackToHub={() => {}} won={false} {...props} />
  );
}

const CHALLENGE = { shareUrl: `${PLAY_URL}/play/cricket?chase=155&overs=5&level=normal`, shareInvite: "Can you beat my 154? Chase 155 in 5 overs on Normal.", shareLabel: "Challenge a friend", gameId: "cricket" };

const shares = () => (w.dataLayer ?? []).filter((e) => e.event === "result_shared");

describe("on a desktop", () => {
  it("copies the result, ending with the invitation and its link", async () => {
    phone(false);
    summary(CHALLENGE);
    fireEvent.click(screen.getByRole("button", { name: "Challenge a friend" }));
    await waitFor(() => expect(copied).toHaveLength(1));
    expect(copied[0]!.split("\n").slice(-2)).toEqual([CHALLENGE.shareInvite, CHALLENGE.shareUrl]);
    expect(await screen.findByRole("button", { name: "Copied ✓" })).toBeTruthy();
    expect(shares()).toEqual([{ event: "result_shared", surface: "game", game: "cricket", method: "clipboard", invite: true }]);
  });

  it("keeps the words and the link it had for every other game", async () => {
    phone(false);
    summary();
    fireEvent.click(screen.getByRole("button", { name: "Copy result" }));
    await waitFor(() => expect(copied).toHaveLength(1));
    expect(copied[0]!.split("\n").at(-1)).toBe(PLAY_URL);
    expect(shares()[0]).toMatchObject({ game: "Cricket Arena", method: "clipboard", invite: false });
  });

  it("copies even where the browser has a share sheet: on a desktop the copy is the one that always works", async () => {
    phone(false, true);
    summary();
    fireEvent.click(screen.getByRole("button", { name: "Copy result" }));
    await waitFor(() => expect(copied).toHaveLength(1));
    expect(shared).toEqual([]);
  });
});

describe("on a phone", () => {
  it("opens the share sheet with the same text", async () => {
    phone(true);
    summary(CHALLENGE);
    fireEvent.click(screen.getByRole("button", { name: "Challenge a friend" }));
    await waitFor(() => expect(shared).toHaveLength(1));
    expect(shared[0]!.split("\n").slice(-2)).toEqual([CHALLENGE.shareInvite, CHALLENGE.shareUrl]);
    expect(copied).toEqual([]);
    expect(shares()).toEqual([{ event: "result_shared", surface: "game", game: "cricket", method: "native", invite: true }]);
  });

  it("says Share result, not Copy result, when there is no invitation", () => {
    phone(true);
    summary();
    expect(screen.getByRole("button", { name: "Share result" })).toBeTruthy();
  });

  it("counts nothing, and copies nothing, when the sheet is closed", async () => {
    phone(true);
    shareFails = Object.assign(new Error("closed"), { name: "AbortError" });
    summary(CHALLENGE);
    fireEvent.click(screen.getByRole("button", { name: "Challenge a friend" }));
    await waitFor(() => expect((navigator.share as unknown as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 0));
    expect(copied).toEqual([]);
    expect(shares()).toEqual([]);
  });

  it("copies instead when the sheet fails", async () => {
    phone(true);
    shareFails = Object.assign(new Error("not allowed"), { name: "NotAllowedError" });
    summary(CHALLENGE);
    fireEvent.click(screen.getByRole("button", { name: "Challenge a friend" }));
    await waitFor(() => expect(copied).toHaveLength(1));
    expect(shares()).toEqual([expect.objectContaining({ method: "clipboard" })]);
  });

  it("copies when the phone's browser has no share sheet", async () => {
    phone(true, false);
    summary();
    fireEvent.click(screen.getByRole("button", { name: "Copy result" }));
    await waitFor(() => expect(copied).toHaveLength(1));
  });
});

describe("without consent", () => {
  it("still shares, and counts nothing", async () => {
    localStorage.setItem("manowj.consent.v1", "denied");
    phone(false);
    summary(CHALLENGE);
    fireEvent.click(screen.getByRole("button", { name: "Challenge a friend" }));
    await waitFor(() => expect(copied).toHaveLength(1));
    expect(shares()).toEqual([]);
  });
});
