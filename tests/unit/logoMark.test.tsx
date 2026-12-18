import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { LogoMark } from "@/components/LogoMark";

/**
 * The mark lives in two places: public/icons/mark.svg, the source of every
 * icon file (browser tab, home screen, link preview), and LogoMark, the same
 * drawing inline in the header. Changed in one and not the other, the header
 * and the browser tab would show two different logos, and nothing would say
 * so. And the files the page and the manifest name must exist at the sizes
 * they claim, or phones fall back to a screenshot of the page.
 */
const read = (file: string) => readFileSync(join(process.cwd(), file));
const text = (file: string) => read(file).toString("utf8");

/** The shapes of a drawing, ignoring ids and how React spells attributes. */
function shapes(svg: string) {
  const paths = [...svg.matchAll(/<path[^>]*\sd="([^"]+)"/g)].map((m) => m[1]);
  const circles = [...svg.matchAll(/<circle([^>]*)>/g)].map((m) => {
    const attr = (name: string) => new RegExp(`\\s${name}="([^"]+)"`).exec(m[1])?.[1];
    return `${attr("cx")},${attr("cy")},${attr("r")},${attr("fill")}`;
  });
  const stops = [...svg.matchAll(/<stop[^>]*(?:stop-color|stopColor)="([^"]+)"/gi)].map((m) => m[1].toLowerCase());
  return { paths, circles, stops };
}

/** Width and height from a PNG's header. */
function pngSize(data: Buffer) {
  expect(data.subarray(1, 4).toString("ascii")).toBe("PNG");
  return { width: data.readUInt32BE(16), height: data.readUInt32BE(20) };
}

describe("the maNOWj mark", () => {
  const file = text("public/icons/mark.svg");
  const inline = renderToStaticMarkup(<LogoMark size={36} />);

  it("is the same drawing in the header as in the icon files", () => {
    const a = shapes(file);
    const b = shapes(inline);
    expect(a.paths.length).toBeGreaterThan(0);
    expect(b).toEqual(a);
    expect(inline).toMatch(/rx="116"/);
  });

  it("is the same drawing in the Android icon, scaled into the safe zone", () => {
    const masked = shapes(text("public/icons/mark-maskable.svg"));
    expect(masked).toEqual(shapes(file));
    expect(text("public/icons/mark-maskable.svg")).toMatch(/scale\(0\.72\)/);
  });
});

describe("icon files", () => {
  const manifest = JSON.parse(text("public/manifest.json")) as { icons: { src: string; sizes: string; purpose: string }[] };

  it("has every manifest icon at the size it claims", () => {
    expect(manifest.icons.some((icon) => icon.purpose === "maskable")).toBe(true);
    for (const icon of manifest.icons) {
      const [w, h] = icon.sizes.split("x").map(Number);
      expect(pngSize(read(`public${icon.src}`)), icon.src).toEqual({ width: w, height: h });
    }
  });

  it("has the browser-tab and iPhone icons index.html names", () => {
    const html = text("index.html");
    expect(html).toContain('href="/icons/icon-32.png"');
    expect(pngSize(read("public/icons/icon-32.png"))).toEqual({ width: 32, height: 32 });
    expect(html).toContain('href="/icons/apple-touch-icon.png"');
    expect(pngSize(read("public/icons/apple-touch-icon.png"))).toEqual({ width: 180, height: 180 });
  });

  it("has a favicon.ico holding 16, 32 and 48 px images", () => {
    const ico = read("public/favicon.ico");
    expect(ico.readUInt16LE(2)).toBe(1);
    const count = ico.readUInt16LE(4);
    const sizes = Array.from({ length: count }, (_, i) => ico.readUInt8(6 + i * 16));
    expect(sizes).toEqual([16, 32, 48]);
    for (let i = 0; i < count; i++) {
      const length = ico.readUInt32LE(6 + i * 16 + 8);
      const offset = ico.readUInt32LE(6 + i * 16 + 12);
      expect(pngSize(ico.subarray(offset, offset + length))).toEqual({ width: sizes[i], height: sizes[i] });
    }
  });

  it("has the link-preview picture the page names, at 1200 x 630", () => {
    const html = text("index.html");
    const url = /<meta property="og:image" content="https:\/\/www\.manowj\.com(\/[^"]+)"/.exec(html)?.[1];
    expect(url).toBe("/og-image-v4.jpg");
    const jpeg = read(`public${url}`);
    // The frame header (SOF0 or SOF2) holds the height, then the width.
    let at = 2;
    let size: { width: number; height: number } | null = null;
    while (at < jpeg.length && !size) {
      const marker = jpeg.readUInt16BE(at);
      const length = jpeg.readUInt16BE(at + 2);
      if (marker === 0xffc0 || marker === 0xffc2) size = { height: jpeg.readUInt16BE(at + 5), width: jpeg.readUInt16BE(at + 7) };
      at += 2 + length;
    }
    expect(size).toEqual({ width: 1200, height: 630 });
  });
});
