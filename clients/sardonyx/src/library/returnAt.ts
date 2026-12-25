import type { SectionPath } from "@/app/sections";

const RETURN_AT_KEY = "sardonyx.returnAt";

interface ReturnNote {
  to: SectionPath;
  q: string;
  at: number;
}

/**
 * Record the last position stepped to via Previous/Next so browser Back
 * returns the list to that post's row. Fails silently when storage is blocked.
 */
export function writeReturnAt(to: SectionPath, q: string, at: number): void {
  if (!Number.isSafeInteger(at) || at < 0) {
    return;
  }
  try {
    sessionStorage.setItem(
      RETURN_AT_KEY,
      JSON.stringify({ to, q: q.trim(), at } satisfies ReturnNote),
    );
  } catch {
    // storage blocked: browser Back falls back to the entry's old `at`
  }
}

/**
 * Read the return position for `(to, q)` without removing it yet so
 * React StrictMode's double render sees the same value. Call `clearReturnAt`
 * in an effect once the list mounts.
 */
export function peekReturnAt(to: SectionPath, q: string): number | null {
  try {
    const raw = sessionStorage.getItem(RETURN_AT_KEY);
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(raw) as Partial<ReturnNote>;
    if (
      parsed.to === to &&
      parsed.q === q.trim() &&
      typeof parsed.at === "number" &&
      Number.isSafeInteger(parsed.at) &&
      parsed.at >= 0
    ) {
      return parsed.at;
    }
  } catch {
    // storage blocked or malformed
  }
  return null;
}

/** Remove any pending return note (matching or for another list). */
export function clearReturnAt(): void {
  try {
    sessionStorage.removeItem(RETURN_AT_KEY);
  } catch {
    // storage blocked
  }
}
