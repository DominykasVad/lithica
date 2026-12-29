import { startTransition, useEffect, useState } from "react";

/** The preview follows once typing rests this long. */
export const PREVIEW_MS = 300;

/** The value once it has rested, taken without holding up the typing. */
export function useRested<T>(value: T): T {
  const [rested, setRested] = useState(value);
  useEffect(() => {
    const timer = setTimeout(
      () => startTransition(() => setRested(() => value)),
      PREVIEW_MS,
    );
    return () => clearTimeout(timer);
  }, [value]);
  return rested;
}
