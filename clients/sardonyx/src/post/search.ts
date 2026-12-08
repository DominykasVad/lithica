import { type LibrarySearch, validateLibrarySearch } from "@/library/search";

/** The kinds of lorebook entries the lorebook page shows. */
export const KINDS = ["all", "constant", "selective", "disabled"] as const;
export type Kind = (typeof KINDS)[number];

/**
 * Where a post page is: the library's search and place it was opened
 * from (`q`, `at`: the way back, and what previous and next go through),
 * the card viewer's tab, and (for a lorebook post) its entry filter,
 * entry kind and linked-cards offset.
 */
export interface PostSearch extends LibrarySearch {
  tab?: string;
  filter?: string;
  kind?: Exclude<Kind, "all">;
  cardsAt?: number;
}

export function validatePostSearch(search: Record<string, unknown>): PostSearch {
  const tab = typeof search.tab === "string" && search.tab ? search.tab : undefined;
  const filter =
    typeof search.filter === "string" && search.filter ? search.filter : undefined;
  const kind = KINDS.find((one) => one !== "all" && one === search.kind) as
    | PostSearch["kind"]
    | undefined;
  const rawCardsAt = Number(search.cardsAt);
  const cardsAt =
    Number.isSafeInteger(rawCardsAt) && rawCardsAt > 0 ? rawCardsAt : undefined;
  return { ...validateLibrarySearch(search), tab, filter, kind, cardsAt };
}

/** The library's part of a search: where "back" goes. */
export function fromLibrary({ q, at }: LibrarySearch): LibrarySearch {
  return { q, at };
}
