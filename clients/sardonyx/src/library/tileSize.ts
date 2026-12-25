import { useState } from "react";

/** Tile sizes in Library and Cards lists. */
export const TILE_SIZES = ["small", "medium", "large"] as const;
export type TileSize = (typeof TILE_SIZES)[number];

export const TILE_SIZE_LABELS: Record<TileSize, string> = {
  small: "Small",
  medium: "Medium",
  large: "Large",
};

const STORAGE_KEY = "sardonyx.tileSize";
const DEFAULT: TileSize = "large";

function stored(): TileSize {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    if (value === "small" || value === "medium" || value === "large") {
      return value;
    }
  } catch {
    // storage may be blocked
  }
  return DEFAULT;
}

/** The tile size choice of this browser, kept in localStorage. */
export function useTileSize(): [TileSize, (next: TileSize) => void] {
  const [size, setSize] = useState<TileSize>(stored);
  const choose = (next: TileSize) => {
    setSize(next);
    try {
      if (next === DEFAULT) {
        localStorage.removeItem(STORAGE_KEY);
      } else {
        localStorage.setItem(STORAGE_KEY, next);
      }
    } catch {
      // not kept; it lasts as long as the page
    }
  };
  return [size, choose];
}
