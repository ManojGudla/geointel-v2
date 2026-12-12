import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  beforeSend,
  browserAsksNotToBeTracked,
  countedPage,
  resetVisitCountForTests,
  startVisitCount,
} from "@/features/analytics/visitCount";
import { readConsent, refusedToBeCounted, writeConsent } from "@/features/analytics/consent";

describe("what a counted page view carries", () => {
  it("keeps the page and drops the coordinates a shared link carries", () => {
    expect(countedPage("https://www.manowj.com/?lat=17.4474&lon=78.3762&zoom=12&s=ai")).toBe("https://www.manowj.com/");
    expect(countedPage("https://www.manowj.com/maps/hyderabad?lat=1&lon=2#place")).toBe("https://www.manowj.com/maps/hyderabad");
  });

  it("does not count the admin page", () => {
    expect(countedPage("https://www.manowj.com/admin")).toBeNull();
    expect(countedPage("https://www.manowj.com/admin#maintenance")).toBeNull();
    expect(countedPage("https://www.manowj.com/admin/anything")).toBeNull();
    // Only the admin page itself, not every path that starts with the word.
    expect(countedPage("https://www.manowj.com/administration-offices")).toBe("https://www.manowj.com/administration-offices");
  });

  it("sends nothing for an address it cannot read", () => {
    expect(countedPage("not a url")).toBeNull();
  });

  it("passes page views through countedPage and sends no custom events", () => {
    expect(beforeSend({ type: "pageview", url: "https://www.manowj.com/?lat=17.4&lon=78.3" })).toEqual({
      type: "pageview",
      url: "https://www.manowj.com/",
    });
    expect(beforeSend({ type: "pageview", url: "https://www.manowj.com/admin" })).toBeNull();
    expect(beforeSend({ type: "event", url: "https://www.manowj.com/" })).toBeNull();
  });
});

describe("browser privacy signals", () => {
  it("respects Global Privacy Control and Do Not Track", () => {
    expect(browserAsksNotToBeTracked({ globalPrivacyControl: true } as never)).toBe(true);
    expect(browserAsksNotToBeTracked({ doNotTrack: "1" } as never)).toBe(true);
    expect(browserAsksNotToBeTracked({ doNotTrack: null } as never, { doNotTrack: "1" })).toBe(true);
    expect(browserAsksNotToBeTracked({ doNotTrack: null, msDoNotTrack: "1" } as never)).toBe(true);
    expect(browserAsksNotToBeTracked({ doNotTrack: "yes" } as never)).toBe(true);
  });

  it("counts a browser that sends neither", () => {
    expect(browserAsksNotToBeTracked({ doNotTrack: null } as never)).toBe(false);
    expect(browserAsksNotToBeTracked({ doNotTrack: "0", globalPrivacyControl: false } as never)).toBe(false);
    expect(browserAsksNotToBeTracked(undefined)).toBe(false);
  });
});

describe("starting the count", () => {
  const quietNav = { doNotTrack: null } as never;
  beforeEach(() => resetVisitCountForTests());

  it("starts once in production, with the address filter", () => {
    const start = vi.fn();
    expect(startVisitCount({ production: true, nav: quietNav, refused: () => false, start })).toBe(true);
    expect(start).toHaveBeenCalledTimes(1);
    expect(start).toHaveBeenCalledWith({ mode: "production", beforeSend });
    // A second call in the same page load does nothing.
    expect(startVisitCount({ production: true, nav: quietNav, refused: () => false, start })).toBe(false);
    expect(start).toHaveBeenCalledTimes(1);
  });

  it("never runs in development or test builds", () => {
    const start = vi.fn();
    expect(startVisitCount({ production: false, nav: quietNav, refused: () => false, start })).toBe(false);
    expect(start).not.toHaveBeenCalled();
  });

  it("never counts someone who said no to 'Can we count this visit?'", () => {
    const start = vi.fn();
    expect(startVisitCount({ production: true, nav: quietNav, refused: () => true, start })).toBe(false);
    expect(start).not.toHaveBeenCalled();
  });

  it("never counts a browser that asks not to be tracked", () => {
    const start = vi.fn();
    expect(startVisitCount({ production: true, nav: { globalPrivacyControl: true } as never, refused: () => false, start })).toBe(false);
    expect(start).not.toHaveBeenCalled();
  });

  it("cannot break the page if the counter fails to start", () => {
    const start = vi.fn(() => {
      throw new Error("script blocked");
    });
    expect(() => startVisitCount({ production: true, nav: quietNav, refused: () => false, start })).not.toThrow();
  });
});

describe("answers given under the old and the new banner", () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => localStorage.clear());

  it("a 'No' to 'Can we count this visit?' means not counted at all, and still no Google", () => {
    localStorage.setItem("manowj.consent.v1", "denied");
    expect(refusedToBeCounted()).toBe(true);
    expect(readConsent()).toBe("denied");
  });

  it("a 'Yes' to the old question keeps Google Analytics on and is counted", () => {
    localStorage.setItem("manowj.consent.v1", "granted");
    expect(refusedToBeCounted()).toBe(false);
    expect(readConsent()).toBe("granted");
  });

  it("a first-time visitor is counted, and asked about Google", () => {
    expect(refusedToBeCounted()).toBe(false);
    expect(readConsent()).toBeNull();
  });

  it("a 'No' to the new banner turns off Google only; the stated anonymous count carries on", () => {
    writeConsent("denied");
    expect(localStorage.getItem("manowj.consent.v2")).toBe("denied");
    expect(readConsent()).toBe("denied");
    expect(refusedToBeCounted()).toBe(false);
  });

  it("an answer to the new banner takes over from an old one", () => {
    localStorage.setItem("manowj.consent.v1", "denied");
    writeConsent("granted");
    expect(readConsent()).toBe("granted");
    expect(refusedToBeCounted()).toBe(false);
  });
});

describe("what the visitor is told", () => {
  const banner = readFileSync(join(process.cwd(), "src/features/analytics/ConsentBanner.tsx"), "utf8");
  const facts = readFileSync(join(process.cwd(), "src/features/privacy/privacyFacts.ts"), "utf8");

  it("the banner says visits are counted before it asks anything", () => {
    const line = banner.slice(banner.indexOf('className="consent__line"'));
    expect(line.indexOf("Visits are counted anonymously")).toBeGreaterThan(-1);
    expect(line.indexOf("Visits are counted anonymously")).toBeLessThan(line.indexOf("Can we also use Google Analytics"));
    expect(banner).not.toContain("Can we count this visit? Analytics");
  });

  it("the privacy page describes the count, its limits and who it skips", () => {
    expect(facts).toContain("Visits are counted anonymously, without cookies");
    expect(facts).toContain("Do Not Track or Global Privacy Control");
    expect(facts).toContain("Can we count this visit?");
    expect(facts).toContain("src/features/analytics/visitCount.ts");
  });
});
