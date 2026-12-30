/**
 * Separating entries of a lorebook into a new one: the documents to write,
 * out of the raw ones as they were read. Entries go as they are, whatever
 * they hold, and are told apart by their places in the book's own list.
 */
import { asList, type Json } from "./rawJson";

/** What the new book takes over from the old one, where it is there. */
const TAKEN = ["scan_depth", "token_budget", "recursive_scanning"] as const;

/** The new book: the entries at these places, in their order. */
export function separatedBook(
  book: Json,
  places: ReadonlySet<number>,
  name: string,
): Json {
  return {
    name,
    description: "",
    ...Object.fromEntries(
      TAKEN.filter((one) => Object.hasOwn(book, one)).map((one) => [one, book[one]]),
    ),
    extensions: {},
    entries: asList(book.entries).filter((_, place) => places.has(place)),
  };
}

/** The old book without them; everything else in the list stays in its order. */
export function bookWithout(book: Json, places: ReadonlySet<number>): Json {
  return {
    ...book,
    entries: asList(book.entries).filter((_, place) => !places.has(place)),
  };
}

const written = (value: unknown) => JSON.stringify(value);

/** Two documents, or parts of them, that say the same: as they are written. */
export const isSameJson = (left: unknown, right: unknown) =>
  written(left) === written(right);

/**
 * A later version of the old book without the entries that were separated;
 * null when one of them isn't in it as it was then.
 */
export function laterBookWithout(later: Json, separated: readonly unknown[]) {
  const places = new Set<number>();
  const list = asList(later.entries).map(written);
  for (const entry of separated.map(written)) {
    const place = list.findIndex((one, at) => one === entry && !places.has(at));
    if (place < 0) {
      return null;
    }
    places.add(place);
  }
  return bookWithout(later, places);
}

/**
 * A card's list of lorebooks with the new one right after the old one; null
 * when there is nothing to do: it has the new one, or not the old one.
 */
export function linkedAfter(
  lorebooks: unknown,
  oldId: number,
  newId: number,
): number[] | null {
  const list = asList(lorebooks) as number[];
  const at = list.indexOf(oldId);
  return at < 0 || list.includes(newId) ? null : list.toSpliced(at + 1, 0, newId);
}

/** The format as creating a lorebook names it; a document has its longer name. */
export const specOf = (spec: unknown): "v2" | "v3" =>
  spec === "card_v2" ? "v2" : "v3";
