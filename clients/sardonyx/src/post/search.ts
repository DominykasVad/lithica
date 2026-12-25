import { type LibrarySearch, validateLibrarySearch } from "@/library/search";

/** The kinds of lorebook entries the lorebook page shows. */
export const KINDS = ["all", "constant", "selective", "disabled"] as const;
export type Kind = (typeof KINDS)[number];

/**
 * Where a post page is: the library's search and place it was opened
 * from (`q`, `at`: the way back), the post's 0-based position in those
 * results (`pos`, for Previous/Next in the search's own order), the card
 * viewer's tab, and (for a lorebook post) its entry filter, entry kind
 * and linked-cards offset.
 */
export interface PostSearch extends LibrarySearch {
  pos?: number;
  tab?: string;
  filter?: string;
  kind?: Exclude<Kind, "all">;
  cardsAt?: number;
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

export function validatePostSearch(search: Record<string, unknown>): PostSearch {
  const pos = parseNonNegativeInt(search.pos);
  const tab = typeof search.tab === "string" && search.tab ? search.tab : undefined;
  const filter =
    typeof search.filter === "string" && search.filter ? search.filter : undefined;
  const kind = KINDS.find((one) => one !== "all" && one === search.kind) as
    | PostSearch["kind"]
    | undefined;
  const rawCardsAt = Number(search.cardsAt);
  const cardsAt =
    Number.isSafeInteger(rawCardsAt) && rawCardsAt > 0 ? rawCardsAt : undefined;
  const version = parseNonNegativeInt(search.version);
  const pair = parseCompare(search.compare);
  const compare = pair ? formatCompare(pair[0], pair[1]) : undefined;
  return {
    ...validateLibrarySearch(search),
    pos,
    tab,
    filter,
    kind,
    cardsAt,
    version,
    compare,
  };
}

/** The library's part of a search: where "back" goes. */
export function fromLibrary({ q, at }: LibrarySearch): LibrarySearch {
  return { q, at };
}
