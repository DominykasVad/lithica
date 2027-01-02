import { useEffect } from "react";

/**
 * On a phone the keyboard covers the page without making it smaller: the
 * dialog takes the part that is seen, so that its toolbar and the line being
 * typed stay in it.
 */
export function useSeenPart(dialog: HTMLElement | null): void {
  useEffect(() => {
    const seen = window.visualViewport;
    if (!seen || !dialog) {
      return;
    }
    const follow = () => {
      // zoomed in, a part of the dialog is what one wants to see
      const zoomed = Math.abs(seen.scale - 1) > 0.01;
      dialog.style.setProperty("--seen-top", zoomed ? "0px" : `${seen.offsetTop}px`);
      dialog.style.setProperty("--seen-height", zoomed ? "100dvh" : `${seen.height}px`);
    };
    follow();
    seen.addEventListener("resize", follow);
    seen.addEventListener("scroll", follow);
    return () => {
      seen.removeEventListener("resize", follow);
      seen.removeEventListener("scroll", follow);
    };
  }, [dialog]);
}
