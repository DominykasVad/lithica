import { useEffect, useRef } from "react";

/**
 * Commits what is half-typed in a field that was left, but only after the
 * click that left it was dispatched: making a cloud of it at once would shift
 * the pressed button out from under the pointer (mouse click or tap).
 */
export function useBlurCommit(
  /** called when the field is left; it may have the focus again by then */
  commit: () => void,
): {
  onFocus(): void;
  /** `pending`: there is something half-typed */
  onBlur(pending: boolean): void;
  cancel(): void;
} {
  const pointerDownRef = useRef(false);
  const pendingRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const commitRef = useRef(commit);
  commitRef.current = commit;

  const clear = () => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };
  const later = () => {
    clear();
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      commitRef.current();
    }, 0);
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: they use refs only
  useEffect(() => {
    const onPointerDown = () => {
      pointerDownRef.current = true;
    };
    const onPointerRelease = () => {
      pointerDownRef.current = false;
      if (pendingRef.current) {
        pendingRef.current = false;
        // after the release's click event
        later();
      }
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("pointerup", onPointerRelease, true);
    window.addEventListener("pointercancel", onPointerRelease, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("pointerup", onPointerRelease, true);
      window.removeEventListener("pointercancel", onPointerRelease, true);
      clear();
    };
  }, []);

  const cancel = () => {
    pendingRef.current = false;
    clear();
  };
  return {
    onFocus: cancel,
    onBlur: (pending) => {
      if (!pending) {
        return;
      }
      if (pointerDownRef.current) {
        pendingRef.current = true;
        return;
      }
      // Later even when no pointer is down: on a touch tap, pointerup fires
      // before the synthetic mousedown/blur/mouseup/click burst, so the
      // pointer is up already at blur. Running after the burst keeps Save,
      // Cancel and other controls from shifting before the tap's click.
      later();
    },
    cancel,
  };
}
