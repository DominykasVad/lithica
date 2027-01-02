import { type LibrarySearch, validateLibrarySearch } from "@/library/search";

/** The kinds of lorebook entries the lorebook page shows. */
export const KINDS = ["all", "constant", "selective", "disabled"] as const;
export type Kind = (typeof KINDS)[number];

/**
 * Where a post page is: the library's search and place it was opened
 * from (`q`, `at`: the way back), the post's 0-based position in those
 * results (`pos`, for Previous/Next in the search's own order), the card
 * viewer's tab, the card a picture was opened from (`card`), and (for a
 * lorebook post) its entry filter and entry kind.
 */
export interface PostSearch extends LibrarySearch {
  pos?: number;
  tab?: string;
  card?: number;
  filter?: string;
  kind?: Exclude<Kind, "all">;
  version?: number;
  compare?: string;
}

/** Format a pair of version numbers in ascending order: `a,b` with `a < b`. */
export function formatCompare(a: number, b: number): string {
  return a < b ? `${a},${b}` : `${b},${a}`;
}

/** Parse a `compare=a,b` search parameter into `[a, b]` with `a < b`, or null. */
export function parseCompare(value: unknown): [number, number] | null {
  if (typeof value !== "string") {
    return null;
  }
  const match = value.match(/^(\d+),(\d+)$/);
  if (!match) {
    return null;
  }
  const a = Number(match[1]);
  const b = Number(match[2]);
  if (
    !Number.isSafeInteger(a) ||
    !Number.isSafeInteger(b) ||
    a < 0 ||
    b < 0 ||
    a === b
  ) {
    return null;
  }
  return a < b ? [a, b] : [b, a];
}

function parseNonNegativeInt(value: unknown): number | undefined {
  if (typeof value === "number") {
    return Number.isSafeInteger(value) && value >= 0 ? value : undefined;
  }
  if (typeof value === "string" && /^\d+$/.test(value)) {
    const parsed = Number(value);
    return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : undefined;
  }
  return undefined;
}

function parsePositiveInt(value: unknown): number | undefined {
  const parsed = parseNonNegativeInt(value);
  return parsed !== undefined && parsed > 0 ? parsed : undefined;
}

export function validatePostSearch(search: Record<string, unknown>): PostSearch {
  const pos = parseNonNegativeInt(search.pos);
  const tab = typeof search.tab === "string" && search.tab ? search.tab : undefined;
  const card = parsePositiveInt(search.card);
  const filter =
    typeof search.filter === "string" && search.filter ? search.filter : undefined;
  const kind = KINDS.find((one) => one !== "all" && one === search.kind) as
    | PostSearch["kind"]
    | undefined;
  const version = parseNonNegativeInt(search.version);
  const pair = parseCompare(search.compare);
  const compare = pair ? formatCompare(pair[0], pair[1]) : undefined;
  return {
    ...validateLibrarySearch(search),
    pos,
    tab,
    card,
    filter,
    kind,
    version,
    compare,
  };
}

/**
 * Where an editor is: the post page's way back and place, its own tab, and
 * (for a lorebook) the filter and kind of its entries.
 */
export type EditSearch = Pick<
  PostSearch,
  "q" | "at" | "pos" | "tab" | "filter" | "kind"
>;

export function validateEditSearch(search: Record<string, unknown>): EditSearch {
  const { q, at, pos, tab, filter, kind } = validatePostSearch(search);
  return { q, at, pos, tab, filter, kind };
}

/** The part of a search the card page and its editor share: the list and the place in it. */
export function placeInList({ q, at, pos }: EditSearch): EditSearch {
  return { q, at, pos };
}

/** The part of a search the lorebook page and its editor share: also the filter. */
export function placeInBook({ filter, kind, ...search }: EditSearch): EditSearch {
  return { ...placeInList(search), filter, kind };
}

/** The card editor a lorebook editor was opened from: the way back, and what to open. */
export interface FromCard {
  id: number;
  search: EditSearch;
  /** the place of the entry to open in the list as it is edited */
  entry?: number;
  /** go to what is wrong in it */
  problem?: boolean;
}

/** Back in a card editor: the lorebook that was open, and what was saved of it. */
export interface GoOn {
  book: number;
  saved?: string;
}

/** The library's part of a search: where "back" goes. */
export function fromLibrary({ q, at }: LibrarySearch): LibrarySearch {
  return { q, at };
}

/** Search params for a picture opened from a card: keeps the card's own way back and tab. */
export function forCardPicture(
  cardId: number,
  { q, at, pos, tab }: PostSearch,
): PostSearch {
  return { q, at, pos, tab, card: cardId };
}

/** Search params for returning from a card's picture back to that card. */
export function backToCard({ q, at, pos, tab }: PostSearch): PostSearch {
  return { q, at, pos, tab };
}
