import { type RefObject, useEffect, useState } from "react";
import type { SectionKind } from "@/app/sections";
import type { TileSize } from "./tileSize";

/**
 * Legacy layout constants kept for the Lorebooks list until 8.2d.
 */
export const LEGACY_GAP = 20;
const LEGACY_CARD_TEXT_HEIGHT = 64;
const LEGACY_PLAIN_TEXT_HEIGHT = 20;
const LEGACY_TEXT_GAP = 8;

/** One-line caption height under a card tile's 3:4 picture (5px + 18px + 5px). */
export const CARD_CAPTION_HEIGHT = 28;

/** Fixed row heights for the Lorebooks table (single line from md up, two lines below). */
export const LOREBOOK_ROW_DESKTOP = 30;
export const LOREBOOK_ROW_MOBILE = 48;

export interface TileSizeSpec {
  readonly target: number;
  readonly gap: number;
  readonly phoneColumns: number;
}

/**
 * Target tile width, grid gap, and below-640px column count for each tile size.
 */
export const TILE_SIZE_SPECS: Record<TileSize, TileSizeSpec> = {
  small: { target: 190, gap: 8, phoneColumns: 3 },
  medium: { target: 290, gap: 12, phoneColumns: 2 },
  large: { target: 430, gap: 12, phoneColumns: 1 },
};

/** What a legacy tile's caption holds: a card/lorebook's lines, or one line. */
export type Captions = "card" | "plain";

export type TileMode = "media" | "card" | "table" | "legacy";

export interface TileLayout {
  mode: TileMode;
  size: TileSize;
  gap: number;
  gridWidth: number;
  viewport: number;
  tileWidth: number;
  pictureHeight: number;
  /** the text below the picture */
  textHeight: number;
  /** the picture and the text below it */
  tileHeight: number;
  /** one row in auto load (tile + gap) */
  rowHeight: number;
  columns: number;
}

/**
 * Columns for a dense grid of `width` px in a `viewport`-wide window.
 * Below 640 px the fixed phone counts apply; from 640 px up tiles scale to
 * fill the grid width with at least two columns.
 */
export function columnsFor(width: number, viewport: number, size: TileSize): number {
  const spec = TILE_SIZE_SPECS[size];
  if (viewport < 640) {
    return spec.phoneColumns;
  }
  return Math.max(2, Math.round((width + spec.gap) / (spec.target + spec.gap)));
}

/** Dense tile layout for Library ("media") and Cards ("card"). */
export function denseLayoutFor(
  width: number,
  viewport: number,
  mode: "media" | "card",
  size: TileSize,
): TileLayout {
  const spec = TILE_SIZE_SPECS[size];
  const columns = columnsFor(width, viewport, size);
  const tileWidth = Math.max(1, (width - spec.gap * (columns - 1)) / columns);
  const pictureHeight = (tileWidth * 4) / 3;
  const textHeight = mode === "card" ? CARD_CAPTION_HEIGHT : 0;
  const tileHeight = pictureHeight + textHeight;
  return {
    mode,
    size,
    gap: spec.gap,
    gridWidth: width,
    viewport,
    tileWidth,
    pictureHeight,
    textHeight,
    tileHeight,
    rowHeight: tileHeight + spec.gap,
    columns,
  };
}

/** Table layout for Lorebooks: one column of fixed-height rows. */
export function lorebookLayoutFor(width: number, viewport: number): TileLayout {
  const rowHeight = viewport >= 768 ? LOREBOOK_ROW_DESKTOP : LOREBOOK_ROW_MOBILE;
  return {
    mode: "table",
    size: "medium",
    gap: 0,
    gridWidth: width,
    viewport,
    tileWidth: Math.max(1, width),
    pictureHeight: 0,
    textHeight: rowHeight,
    tileHeight: rowHeight,
    rowHeight,
    columns: 1,
  };
}

/** Legacy tile layout kept for Lorebooks until 8.2d. */
export function legacyLayoutFor(
  width: number,
  viewport: number,
  captions: Captions = "card",
): TileLayout {
  const tileWidth = viewport >= 640 ? 180 : 150;
  const pictureHeight = (tileWidth * 4) / 3;
  const textHeight =
    captions === "card" ? LEGACY_CARD_TEXT_HEIGHT : LEGACY_PLAIN_TEXT_HEIGHT;
  const tileHeight = pictureHeight + LEGACY_TEXT_GAP + textHeight;
  return {
    mode: "legacy",
    size: "medium",
    gap: LEGACY_GAP,
    gridWidth: width,
    viewport,
    tileWidth,
    pictureHeight,
    textHeight,
    tileHeight,
    rowHeight: tileHeight + LEGACY_GAP,
    columns: Math.max(1, Math.floor((width + LEGACY_GAP) / (tileWidth + LEGACY_GAP))),
  };
}

/** Adjust a legacy layout's caption height; dense layouts derive height from mode. */
export function withCaptions(layout: TileLayout, captions: Captions): TileLayout {
  if (layout.mode !== "legacy") {
    return layout;
  }
  const textHeight =
    captions === "card" ? LEGACY_CARD_TEXT_HEIGHT : LEGACY_PLAIN_TEXT_HEIGHT;
  const tileHeight = layout.pictureHeight + LEGACY_TEXT_GAP + textHeight;
  return {
    ...layout,
    textHeight,
    tileHeight,
    rowHeight: tileHeight + layout.gap,
  };
}

function measureBox(element: HTMLElement | null) {
  return {
    // before it is laid out (and in jsdom tests) the window's width stands in
    width: element?.clientWidth || window.innerWidth,
    viewport: window.innerWidth,
  };
}

/**
 * The tile layout for the width of an element, kept up to date on element and
 * window resizes. Deriving the layout from the measured box means changing
 * `size` or `kind` takes effect in the same render.
 */
export function useTileLayout(
  element: RefObject<HTMLElement | null>,
  kind: SectionKind,
  size: TileSize,
): TileLayout {
  const [box, setBox] = useState(() => measureBox(element.current));

  useEffect(() => {
    const update = () =>
      setBox((current) => {
        const next = measureBox(element.current);
        return next.width === current.width && next.viewport === current.viewport
          ? current
          : next;
      });
    update();
    const observer = new ResizeObserver(update);
    if (element.current) {
      observer.observe(element.current);
    }
    window.addEventListener("resize", update);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", update);
    };
  }, [element]);

  return kind === "lorebook"
    ? lorebookLayoutFor(box.width, box.viewport)
    : denseLayoutFor(box.width, box.viewport, kind, size);
}
