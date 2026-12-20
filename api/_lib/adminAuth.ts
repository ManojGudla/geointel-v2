import { createHash, timingSafeEqual } from "node:crypto";
import type { ApiRequest } from "./http.js";

const ADMIN_HEADER = "x-geointel-admin-key";
const ENCODING_HEADER = "x-geointel-admin-key-encoding";

/**
 * The key the caller sent, as the text they typed.
 *
 * The app percent-encodes the key and says so in a second header, because a
 * header value cannot carry a curly apostrophe, an emoji or Telugu script, and
 * the browser refused to send such a key at all (see
 * src/services/adminKeyHeader.ts). A header without that marker is taken as
 * written, so a script or an older tab still works with a plain key. A value
 * marked as encoded that does not decode is treated as no key.
 */
export function providedAdminKey(req: ApiRequest): string | null {
  const raw = req.headers[ADMIN_HEADER];
  if (typeof raw !== "string" || !raw) return null;
  if (req.headers[ENCODING_HEADER] !== "uri") return raw;
  try {
    return decodeURIComponent(raw) || null;
  } catch {
    return null;
  }
}

/**
 * Whether the server has an admin key configured at all. Admin routes must
 * check this and fail closed (503, not "any request is admin") when it's
 * missing - GEOINTEL_ADMIN_KEY unset should never silently mean "everyone is
 * an admin."
 */
export function isAdminConfigured(): boolean {
  return !!process.env.GEOINTEL_ADMIN_KEY;
}

/**
 * Below this many characters a shared admin key can be guessed with
 * patience, rate limit or not (1 December 2026). A short key still works:
 * refusing it would lock the owner out of his own dashboard the moment
 * this was deployed. Instead the dashboard warns, and only someone who
 * already sent the correct key is ever told.
 */
export const MIN_ADMIN_KEY_LENGTH = 20;

/** Whether the configured admin key is shorter than MIN_ADMIN_KEY_LENGTH characters. */
export function isWeakAdminKey(): boolean {
  const key = process.env.GEOINTEL_ADMIN_KEY ?? "";
  return key.length > 0 && [...key].length < MIN_ADMIN_KEY_LENGTH;
}

/**
 * True only if the request carries the exact configured admin key in the
 * x-geointel-admin-key header. Uses a constant-time comparison so a wrong
 * guess can't be narrowed down by response-time differences - the one
 * meaningful security property a shared-secret check like this can offer
 * without a real accounts system.
 */
export function isAdminRequest(req: ApiRequest): boolean {
  const expected = process.env.GEOINTEL_ADMIN_KEY;
  if (!expected) return false;

  const provided = providedAdminKey(req);
  if (!provided) return false;

  // Both sides hashed first (audit, 20 December 2026): the digests are always
  // 32 bytes, so the comparison takes the same time whatever was sent, and a
  // guess of the wrong length no longer answers faster than one of the right
  // length (the old early return told an attacker how long the key is).
  const a = createHash("sha256").update(provided, "utf8").digest();
  const b = createHash("sha256").update(expected, "utf8").digest();
  return timingSafeEqual(a, b);
}
