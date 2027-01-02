/**
 * The filters of the Library section, read from and written into the query
 * text: the text is the truth. Each control owns only the tokens of its key
 * (`type:`, `safety:` / `rating:`, and `card:`, whose `-min` and `-max`
 * forms are ranges of it). Most pictures of a card are unlisted, so `card:`
 * is written with `listed:any` beside it, and taken out with it.
 *
 * A control shows what it can write itself, recognizing the server's aliases
 * (`anim`, `animated`, `gif` for animation; `webm` for video; `questionable`
 * for sketchy; `rating:` for `safety:`). Any other token of its key (negated,
 * several values, several tokens, another value such as `flash`) reads as
 * "custom" and stays untouched until changed.
 */
import type { Control } from "./cardFilters";
import {
  isRange,
  parts,
  replaceToken,
  type Token,
  tokens,
  unescapeValue,
} from "./query";

export const MEDIA_TYPES = ["image", "animation", "video"] as const;
export const SAFETIES = ["safe", "sketchy", "unsafe"] as const;
export type MediaType = (typeof MEDIA_TYPES)[number];
export type Safety = (typeof SAFETIES)[number];

export interface LibraryFilterValues {
  type: MediaType;
  safety: Safety;
  /** the post number of a card whose pictures are shown */
  card: number;
}

export type LibraryFilterName = keyof LibraryFilterValues;

export type LibraryFilters = {
  [Name in LibraryFilterName]: Control<LibraryFilterValues[Name]>;
};

const KEYS: Record<LibraryFilterName, string> = {
  type: "type",
  safety: "safety",
  card: "card",
};

const TYPE_ALIASES: Record<string, MediaType> = {
  image: "image",
  animation: "animation",
  animated: "animation",
  anim: "animation",
  gif: "animation",
  video: "video",
  webm: "video",
};

const SAFETY_ALIASES: Record<string, Safety> = {
  safe: "safe",
  sketchy: "sketchy",
  questionable: "sketchy",
  unsafe: "unsafe",
};

const LISTED_ANY = "listed:any";

const NONE = { state: "none" } as const;
const CUSTOM = { state: "custom" } as const;

function owns(name: LibraryFilterName, token: Token): boolean {
  const { key } = parts(token.text);
  if (name === "safety") {
    return key === "safety" || key === "rating";
  }
  if (name === "card") {
    return key === "card" || key === "card-min" || key === "card-max";
  }
  return key === "type";
}

function singleWord(value: string): string | null {
  if (!value || /(?<!\\)[*,]/.test(value) || isRange(value)) {
    return null;
  }
  return unescapeValue(value).toLowerCase();
}

const READ: {
  [Name in LibraryFilterName]: (value: string) => LibraryFilterValues[Name] | null;
} = {
  type(value) {
    const word = singleWord(value);
    return word ? (TYPE_ALIASES[word] ?? null) : null;
  },
  safety(value) {
    const word = singleWord(value);
    return word ? (SAFETY_ALIASES[word] ?? null) : null;
  },
  card(value) {
    const id = /^\d+$/.test(value) ? Number(value) : 0;
    return Number.isSafeInteger(id) && id > 0 ? id : null;
  },
};

function read<Name extends LibraryFilterName>(
  name: Name,
  owned: Token[],
): Control<LibraryFilterValues[Name]> {
  if (owned.length === 0) {
    return NONE;
  }
  const [only] = owned;
  if (owned.length > 1 || !only) {
    return CUSTOM;
  }
  const { negated, key, value } = parts(only.text);
  const isRangeKey = key === "card-min" || key === "card-max";
  const shown = !negated && !isRangeKey ? READ[name](value) : null;
  return shown === null ? CUSTOM : { state: "set", value: shown };
}

/** What the Library filters panel shows for this query text. */
export function readLibraryFilters(query: string): LibraryFilters {
  const all = tokens(query);
  const of = (name: LibraryFilterName) => all.filter((token) => owns(name, token));
  return {
    type: read("type", of("type")),
    safety: read("safety", of("safety")),
    card: read("card", of("card")),
  };
}

/** How many Library filters are active (custom ones too); Card only where it is shown. */
export function countLibraryFilters(query: string, hasCards: boolean): number {
  const { card, ...filters } = readLibraryFilters(query);
  return [...Object.values(filters), ...(hasCards ? [card] : [])].filter(
    (control) => control.state !== "none",
  ).length;
}

/**
 * The query text with one Library filter set to `value`, or taken out for null:
 * the control's tokens are replaced where the first of them was (or the new
 * one is added at the end), and every other token stays as typed, except
 * that `card:` brings `listed:any` where the query says nothing of `listed:`,
 * and takes it along when it goes.
 */
export function writeLibraryFilter<Name extends LibraryFilterName>(
  query: string,
  name: Name,
  value: LibraryFilterValues[Name] | null,
): string {
  const owned = tokens(query).filter((one) => owns(name, one));
  const written = writeToken(
    query,
    owned,
    value === null ? null : `${KEYS[name]}:${value}`,
  );
  if (name !== "card") {
    return written;
  }
  const listed = tokens(written).filter((one) => parts(one.text).key === "listed");
  if (value !== null) {
    return listed.length > 0 ? written : `${written.trimEnd()} ${LISTED_ANY}`;
  }
  const any = listed.find((one) => one.text.toLowerCase() === LISTED_ANY);
  return owned.length > 0 && any ? replaceToken(written, any, null) : written;
}

function writeToken(query: string, owned: Token[], token: string | null): string {
  const [first] = owned;
  if (!first) {
    return token === null ? query : [query.trimEnd(), token].filter(Boolean).join(" ");
  }
  let result = query;
  for (const one of owned.slice(1).reverse()) {
    result = replaceToken(result, one, null);
  }
  return replaceToken(result, first, token);
}
