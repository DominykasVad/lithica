import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { dropDraft, isKept, keepDraft } from "./drafts";

/** A draft is stored once typing rests this long. */
const REST_MS = 500;

/** A draft stored under a key of its own. */
export interface KeptPart {
  key: string;
  /** what it is the draft of: another object once anything of it changed */
  of: object;
  /** nothing to keep without */
  dirty: boolean;
  stored(time: number): object;
}

type Attempts = ReadonlyMap<string, { of: object; ok: boolean }>;

/**
 * Keeps the editor's unsaved changes in this browser: once typing rests, and
 * at once when the page is hidden or left (iOS closes tabs without asking).
 * Back at the base, a stored draft goes.
 */
export function useKeptDraft<State extends object>(
  state: State,
  /** the drafts in the state, each once; the same function each time */
  partsOf: (state: State) => readonly KeptPart[],
  /** the editor starts with stored drafts */
  restored: boolean,
): {
  state: "kept" | "refused" | "waiting";
  /** Store it now, if it isn't; false when the browser doesn't take it. */
  store(): boolean;
  /** Keep this in place of what the editor holds, at once. */
  replace(state: State): void;
  /** Forget the draft of this key: it is saved, or not wanted. */
  drop(key: string): void;
  /** All is saved: forget the draft of this key, and store none any more. */
  finish(key: string): void;
} {
  const parts = useMemo(() => partsOf(state), [partsOf, state]);
  const [attempts, setAttempts] = useState<Attempts>(
    () =>
      new Map(
        parts
          .filter(({ key }) => restored && isKept(key))
          .map(({ key, of }) => [key, { of, ok: true }]),
      ),
  );
  const latest = useRef({ parts, attempts });
  // the keys with a stored draft of this editor's
  const own = useRef(new Set(attempts.keys()));
  const finished = useRef(false);

  const store = useCallback(() => {
    if (finished.current) {
      return true;
    }
    const next = new Map(latest.current.attempts);
    let all = true;
    let tried = false;
    for (const { key, of, dirty, stored } of latest.current.parts) {
      const last = next.get(key);
      if (!dirty || (last?.ok && last.of === of)) {
        continue;
      }
      const ok = keepDraft(key, stored(Date.now()));
      if (ok) {
        own.current.add(key);
      }
      next.set(key, { of, ok });
      tried = true;
      all &&= ok;
    }
    if (tried) {
      latest.current.attempts = next;
      setAttempts(next);
    }
    return all;
  }, []);

  /** What the editor holds now; what is back at its base isn't kept any more. */
  const take = useCallback((now: readonly KeptPart[]) => {
    const { attempts } = latest.current;
    const clean = now.filter(({ dirty }) => !dirty).map(({ key }) => key);
    const left = new Map([...attempts].filter(([key]) => !clean.includes(key)));
    latest.current = {
      parts: now,
      attempts: left.size === attempts.size ? attempts : left,
    };
    setAttempts(latest.current.attempts);
    for (const key of clean) {
      // only its own: another tab may have stored one
      if (own.current.delete(key)) {
        dropDraft(key);
      }
    }
  }, []);

  useEffect(() => {
    take(parts);
    if (parts.some(({ dirty }) => dirty)) {
      const timer = setTimeout(store, REST_MS);
      return () => clearTimeout(timer);
    }
  }, [parts, take, store]);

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

  const tries = parts
    .filter(({ dirty }) => dirty)
    .map(({ key, of }) => ({ of, last: attempts.get(key) }));
  return {
    state: tries.some(({ last }) => last?.ok === false)
      ? "refused"
      : tries.every(({ of, last }) => last?.of === of)
        ? "kept"
        : "waiting",
    store,
    replace(next) {
      take(partsOf(next));
      store();
    },
    drop(key) {
      own.current.delete(key);
      dropDraft(key);
    },
    finish(key) {
      // the other parts may have something left to keep
      store();
      finished.current = true;
      dropDraft(key);
    },
  };
}
