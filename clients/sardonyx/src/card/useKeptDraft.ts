import { useCallback, useEffect, useRef, useState } from "react";
import { dropDraft, keepDraft } from "./drafts";

/** A draft is stored once typing rests this long. */
const REST_MS = 500;

interface State<Base, Drafts> {
  base: Base;
  draft: Drafts;
}

/**
 * Keeps the editor's unsaved changes in this browser: once typing rests, and
 * at once when the page is hidden or left (iOS closes tabs without asking).
 * Back at the base, the stored draft goes.
 */
export function useKeptDraft<Base, Drafts>(
  key: string,
  { base, draft }: State<Base, Drafts>,
  dirty: boolean,
  /** the editor starts with the draft that is stored */
  restored: boolean,
  /** the draft to store; the same function each time */
  storedDraft: (base: Base, draft: Drafts, time: number) => object,
): {
  state: "kept" | "refused" | "waiting";
  /** Store it now, if it isn't; false when the browser doesn't take it. */
  store(): boolean;
  /** Store this in place of what the editor holds. */
  replace(state: State<Base, Drafts>): void;
  /** The edit is saved: forget the draft, and store none any more. */
  finish(): void;
} {
  const [last, setLast] = useState<(State<Base, Drafts> & { ok: boolean }) | null>(
    restored ? { base, draft, ok: true } : null,
  );
  const latest = useRef({ base, draft, dirty, last });
  // whether there is a stored draft of this editor's
  const stored = useRef(restored);
  const finished = useRef(false);

  const store = useCallback(() => {
    const now = latest.current;
    if (finished.current || !now.dirty) {
      return true;
    }
    if (now.last?.ok && now.last.base === now.base && now.last.draft === now.draft) {
      return true;
    }
    const ok = keepDraft(key, storedDraft(now.base, now.draft, Date.now()));
    stored.current ||= ok;
    now.last = { base: now.base, draft: now.draft, ok };
    setLast(now.last);
    return ok;
  }, [key, storedDraft]);

  useEffect(() => {
    latest.current = { base, draft, dirty, last: latest.current.last };
    if (dirty) {
      const timer = setTimeout(store, REST_MS);
      return () => clearTimeout(timer);
    }
    latest.current.last = null;
    setLast(null);
    // only its own: another tab may have stored one
    if (stored.current) {
      stored.current = false;
      dropDraft(key);
    }
  }, [key, base, draft, dirty, store]);

  useEffect(() => {
    const onHidden = () => {
      if (document.visibilityState === "hidden") {
        store();
      }
    };
    document.addEventListener("visibilitychange", onHidden);
    window.addEventListener("pagehide", store);
    return () => {
      document.removeEventListener("visibilitychange", onHidden);
      window.removeEventListener("pagehide", store);
      store();
    };
  }, [store]);

  return {
    state: !last?.ok
      ? last
        ? "refused"
        : "waiting"
      : last.base === base && last.draft === draft
        ? "kept"
        : "waiting",
    store,
    replace(state) {
      stored.current =
        keepDraft(key, storedDraft(state.base, state.draft, Date.now())) ||
        stored.current;
    },
    finish() {
      finished.current = true;
      dropDraft(key);
    },
  };
}
