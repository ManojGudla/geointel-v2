/**
 * Draws every picture of the maNOWj mark the site serves, from the two
 * drawings in public/icons (mark.svg and mark-maskable.svg), plus the
 * link-preview picture. Run it after changing either drawing:
 *
 *   PW_CHROME=/path/to/chrome node scripts/make-brand-images.mjs
 *
 * PW_CHROME is optional where Playwright's own Chromium is installed (as for
 * the end-to-end tests). The preview picture is set in Inter, which must be
 * installed on the machine: the site loads it from Google Fonts, and a
 * headless browser may not reach them.
 *
 * Written:
 *   public/icons/icon-32.png, icon-192.png, icon-512.png   the mark, clear corners
 *   public/icons/icon-512-maskable.png                    Android's adaptive icon
 *   public/icons/apple-touch-icon.png                     iPhone home screen (full-bleed: iOS rounds it)
 *   public/favicon.ico                                    16, 32 and 48 px
 *   public/logo-mark.png                                  the landing page's mark
 *   public/og-image-v4.jpg                                the link preview, 1200x630
 *
 * A new preview picture gets a new file name, never the same one: WhatsApp,
 * LinkedIn and X keep a link's picture by its address, so a file replaced in
 * place goes on showing the old card to anyone who has seen it (index.html).
 */
import { chromium } from "@playwright/test";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pub = (file) => path.join(root, "public", file);

const mark = await readFile(pub("icons/mark.svg"), "utf8");
const maskable = await readFile(pub("icons/mark-maskable.svg"), "utf8");
// iOS cuts its own rounded corners, and fills clear corners with black: the
// tile goes edge to edge for it, drawing unchanged.
const fullBleed = mark.replace('<rect width="512" height="512" rx="116"', '<rect width="512" height="512"');
if (fullBleed === mark) throw new Error("mark.svg has no 512x512 tile with rx=116 to square off");

const browser = await chromium.launch(process.env.PW_CHROME ? { executablePath: process.env.PW_CHROME } : {});
const page = await browser.newPage({ deviceScaleFactor: 1 });

async function png(svg, size, { clearCorners = true } = {}) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(
    `<!doctype html><html><head><style>html,body{margin:0;background:transparent}` +
      `svg{display:block;width:${size}px;height:${size}px}</style></head><body>${svg}</body></html>`,
  );
  return page.screenshot({ type: "png", omitBackground: clearCorners, clip: { x: 0, y: 0, width: size, height: size } });
}

/** A .ico holding PNG images, which every browser since 2008 reads. */
function ico(images) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2); // 1 = icon
  header.writeUInt16LE(images.length, 4);
  const entries = Buffer.alloc(16 * images.length);
  let offset = header.length + entries.length;
  images.forEach(({ size, data }, i) => {
    const at = i * 16;
    entries.writeUInt8(size >= 256 ? 0 : size, at);
    entries.writeUInt8(size >= 256 ? 0 : size, at + 1);
    entries.writeUInt16LE(1, at + 4); // colour planes
    entries.writeUInt16LE(32, at + 6); // bits per pixel
    entries.writeUInt32LE(data.length, at + 8);
    entries.writeUInt32LE(offset, at + 12);
    offset += data.length;
  });
  return Buffer.concat([header, entries, ...images.map((image) => image.data)]);
}

// Everything that matters sits in the middle 630x630 square: WhatsApp usually
// shows a link's picture as a small square cut from the centre.
const PREVIEW = `<!doctype html><html><head><style>
html,body{margin:0}
body{width:1200px;height:630px;position:relative;overflow:hidden;font-family:Inter,sans-serif;background-color:#f8f7fd;
background-image:radial-gradient(620px 320px at 12% 0%,rgba(109,91,255,.12),transparent 70%),
radial-gradient(620px 320px at 92% 100%,rgba(45,212,191,.16),transparent 70%),
linear-gradient(#ece9f7 1px,transparent 1px),linear-gradient(90deg,#ece9f7 1px,transparent 1px);
background-size:auto,auto,40px 40px,40px 40px}
.site{position:absolute;top:34px;right:44px;font-size:22px;font-weight:600;color:#5b5875}
.stack{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center}
.mark{width:168px;height:168px;filter:drop-shadow(0 14px 30px rgba(58,43,184,.30))}
.mark svg{display:block;width:100%;height:100%}
.word{margin-top:24px;font-size:112px;font-weight:900;letter-spacing:-0.035em;line-height:1;color:#1b1838}
.word b{font-weight:900;color:#0f766e}
.sub{margin-top:14px;padding-left:.32em;font-size:28px;font-weight:700;letter-spacing:.32em;color:#5b4cf0}
.tag{margin-top:32px;font-size:28px;font-weight:500;color:#3f3c5a}
</style></head><body>
<div class="site">manowj.com</div>
<div class="stack">
<div class="mark">${mark}</div>
<div class="word">ma<b>NOW</b>j</div>
<div class="sub">GEOINTEL</div>
<div class="tag">Know any place, instantly. Free, no sign-up.</div>
</div>
</body></html>`;

try {
  const out = {
    "icons/icon-32.png": await png(mark, 32),
    "icons/icon-192.png": await png(mark, 192),
    "icons/icon-512.png": await png(mark, 512),
    "icons/icon-512-maskable.png": await png(maskable, 512, { clearCorners: false }),
    "icons/apple-touch-icon.png": await png(fullBleed, 180, { clearCorners: false }),
    "logo-mark.png": await png(mark, 256),
  };
  const sizes = [16, 32, 48];
  const small = [];
  for (const size of sizes) small.push({ size, data: await png(mark, size) });
  out["favicon.ico"] = ico(small);

  await page.setViewportSize({ width: 1200, height: 630 });
  await page.setContent(PREVIEW);
  await page.evaluate(() => document.fonts.ready);
  const inter = await page.evaluate(() => document.fonts.check('900 112px "Inter"'));
  if (!inter) throw new Error("Inter is not installed here: the preview picture would be set in a fallback font");
  out["og-image-v4.jpg"] = await page.screenshot({ type: "jpeg", quality: 90 });

  for (const [file, data] of Object.entries(out)) {
    await writeFile(pub(file), data);
    console.log(`wrote public/${file} (${data.length} bytes)`);
  }
} finally {
  await browser.close();
}
