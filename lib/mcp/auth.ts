/**
 * Bearer-token check for /api/mcp. Pure (node:crypto only) so it is unit-testable.
 *
 * Both sides are hashed to SHA-256 before `timingSafeEqual`: the comparison takes the same time
 * whatever the input, and a wrong-length token leaks nothing about the real token's length.
 */
import { createHash, timingSafeEqual } from "node:crypto";

/** Tokens shorter than this are treated as "not configured": the route refuses to run. */
export const MIN_TOKEN_LENGTH = 32;

/** The configured token, or null when it is unset or too short to be safe (route answers 503). */
export function configuredToken(env: Record<string, string | undefined> = process.env): string | null {
  const t = env.EOD_MCP_TOKEN?.trim();
  return t && t.length >= MIN_TOKEN_LENGTH ? t : null;
}

const digest = (s: string) => createHash("sha256").update(s, "utf8").digest();

/** True when the Authorization header is exactly `Bearer <expected>` (constant-time). */
export function bearerMatches(header: string | null, expected: string): boolean {
  const m = /^Bearer[ ]+(\S+)\s*$/i.exec(header ?? "");
  // Compare even when the header is malformed, so a missing token takes the same path as a wrong one.
  const presented = m ? m[1] : "";
  const same = timingSafeEqual(digest(presented), digest(expected));
  return same && m !== null;
}
