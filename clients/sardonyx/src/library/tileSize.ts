import { type TileSize, useSetting } from "@/app/settings";

export { TILE_SIZES, type TileSize } from "@/app/settings";

export const TILE_SIZE_LABELS: Record<TileSize, string> = {
  small: "Small",
  medium: "Medium",
  large: "Large",
};

/** The tile size in Library and Cards lists, a setting (src/app/settings.tsx). */
export function useTileSize(): [TileSize, (next: TileSize) => void] {
  return useSetting("tileSize");
}
