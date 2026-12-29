import { useSyncExternalStore } from "react";

// Tailwind's lg: from here on there is room for a text beside its preview
const WIDE = "(min-width: 64rem)";
const hasMedia = typeof matchMedia === "function";

export function useWide(): boolean {
  return useSyncExternalStore(
    (changed) => {
      if (!hasMedia) {
        return () => {};
      }
      const media = matchMedia(WIDE);
      media.addEventListener("change", changed);
      return () => media.removeEventListener("change", changed);
    },
    () => !hasMedia || matchMedia(WIDE).matches,
  );
}
