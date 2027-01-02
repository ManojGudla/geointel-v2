import { describe, expect, it } from "vitest";
import { autoTier, FrameGovernor, lowerTier, resolveTier, TIERS, type DeviceInfo } from "@/features/map/realism/quality";
import { lookForWeather, skyStrength } from "@/features/map/realism/sky";
import { sunlight } from "@/features/map/realism/RealismLayer";

/*
  How much the realistic look draws on a device, and the light it draws with.
*/

const desktop: DeviceInfo = { coarsePointer: false, cores: 12, memoryGb: 16, pixelRatio: 1, width: 1920, height: 1080, gpu: "ANGLE (NVIDIA, NVIDIA GeForce RTX 3060)" };
const phone: DeviceInfo = { coarsePointer: true, cores: 8, memoryGb: 8, pixelRatio: 2.6, width: 412, height: 915, gpu: "Adreno (TM) 730" };

describe("the quality level for a device", () => {
  it("starts a strong desktop at ultra, a 4K screen a level lower", () => {
    expect(autoTier(desktop)).toBe("ultra");
    expect(autoTier({ ...desktop, width: 3840, height: 2160, pixelRatio: 1.5 })).toBe("high");
  });

  it("keeps phones light, and the weakest lightest", () => {
    expect(autoTier(phone)).toBe("medium");
    expect(autoTier({ ...phone, memoryGb: 4 })).toBe("low");
    expect(autoTier({ ...phone, gpu: "Mali-G52" })).toBe("low");
  });

  it("draws the least on software rendering", () => {
    expect(autoTier({ ...desktop, gpu: "ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)))" })).toBe("low");
  });

  it("keeps a level the person chose", () => {
    expect(resolveTier("ultra", phone)).toBe("ultra");
    expect(resolveTier("auto", phone)).toBe("medium");
  });

  it("draws less at each lower level", () => {
    expect(TIERS.low.reflectionScale).toBe(0);
    expect(TIERS.low.ambientOcclusion).toBe(false);
    expect(TIERS.ultra.shadowMapSize).toBeGreaterThan(TIERS.medium.shadowMapSize);
    expect(lowerTier("ultra")).toBe("high");
    expect(lowerTier("low")).toBeNull();
  });
});

describe("the frame governor", () => {
  it("steps down after two seconds of slow frames, not during the first four", () => {
    const g = new FrameGovernor();
    let t = 0;
    let stepped = false;
    // 10 frames a second.
    for (; t < 3900; t += 100) stepped ||= g.frame(t);
    expect(stepped).toBe(false);
    for (; t < 6500 && !stepped; t += 100) stepped = g.frame(t);
    expect(stepped).toBe(true);
  });

  it("leaves a smooth map alone", () => {
    const g = new FrameGovernor();
    let stepped = false;
    for (let t = 0; t < 10_000; t += 16.7) stepped ||= g.frame(t);
    expect(stepped).toBe(false);
    expect(g.fps()).toBeGreaterThan(55);
  });
});

describe("the light", () => {
  it("is white-ish high in the sky, golden low, and gone at night", () => {
    const noon = sunlight(60, 3, 0);
    const low = sunlight(4, 3, 0);
    const night = sunlight(-6, 3, 0);
    expect(noon.color.b).toBeGreaterThan(0.85);
    expect(low.color.r).toBe(1);
    expect(low.color.b).toBeLessThan(0.6);
    expect(low.intensity).toBeLessThan(noon.intensity);
    expect(night.intensity).toBe(0);
  });

  it("is weaker under cloud", () => {
    expect(sunlight(50, 3, 0.9).intensity).toBeLessThan(sunlight(50, 3, 0.1).intensity * 0.6);
  });

  it("clouds the sky as the weather report says", () => {
    expect(lookForWeather(0).cloudCover).toBeLessThan(lookForWeather(3).cloudCover);
    expect(lookForWeather(61).cloudCover).toBeGreaterThan(0.9);
    // Fog is haze.
    expect(lookForWeather(45).turbidity).toBeGreaterThan(lookForWeather(1).turbidity);
  });

  it("takes the sky model's strength from the sun's height", () => {
    expect(skyStrength(50)).toBeCloseTo(1, 6);
    expect(skyStrength(5)).toBeLessThan(0.4);
    expect(skyStrength(-4)).toBe(0);
  });
});
