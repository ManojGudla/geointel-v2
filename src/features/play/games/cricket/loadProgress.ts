/**
 * How far the 3D players have loaded (Cricket Arena, 19 December 2026). The
 * file of bodies is about 1.5 MB; on a slow phone it takes a few seconds,
 * and the game says so with a bar instead of simple figures turning into
 * people with no explanation. A tiny store with no three.js in it, so the
 * game screen can read it without loading the 3D code first.
 */

/** 0 to 1 while loading; 1 when done; null before anything was asked for, or when it failed. */
let progress: number | null = null;
const listeners = new Set<(p: number | null) => void>();

export function setLoadProgress(p: number | null): void {
  const next = p === null ? null : Math.max(0, Math.min(1, p));
  if (next === progress) return;
  progress = next;
  for (const l of listeners) l(progress);
}

export function loadProgress(): number | null {
  return progress;
}

export function subscribeLoadProgress(listener: (p: number | null) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Reads a response body, reporting the share of `Content-Length` read so far. */
export async function readWithProgress(response: Response, onProgress: (share: number) => void): Promise<ArrayBuffer> {
  const total = Number(response.headers.get("content-length")) || 0;
  if (!response.body || !total) {
    const buf = await response.arrayBuffer();
    onProgress(1);
    return buf;
  }
  const reader = response.body.getReader();
  const out = new Uint8Array(total);
  // Bytes go straight into `out` while they fit; a wrong length header (a compressed answer) sends the rest to `extra`.
  let inOut = 0;
  let got = 0;
  const extra: Uint8Array[] = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (extra.length === 0 && inOut + value.byteLength <= total) {
      out.set(value, inOut);
      inOut += value.byteLength;
    } else extra.push(value);
    got += value.byteLength;
    onProgress(Math.min(0.99, got / total));
  }
  onProgress(1);
  if (extra.length === 0) return inOut === total ? out.buffer : out.slice(0, inOut).buffer;
  const all = new Uint8Array(got);
  all.set(out.subarray(0, inOut), 0);
  let at = inOut;
  for (const c of extra) {
    all.set(c, at);
    at += c.byteLength;
  }
  return all.buffer;
}
