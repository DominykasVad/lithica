/**
 * The filters of the Library section, read from and written into the query
 * text: the text is the truth. Each control owns only the tokens of its key
 * (`type:`, and `safety:` / `rating:`).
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
}

export type LibraryFilterName = keyof LibraryFilterValues;

export type LibraryFilters = {
  [Name in LibraryFilterName]: Control<LibraryFilterValues[Name]>;
};

const KEYS: Record<LibraryFilterName, string> = {
  type: "type",
  safety: "safety",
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

const NONE = { state: "none" } as const;
const CUSTOM = { state: "custom" } as const;

function owns(name: LibraryFilterName, token: Token): boolean {
  const { key } = parts(token.text);
  if (name === "safety") {
    return key === "safety" || key === "rating";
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
  const { negated, value } = parts(only.text);
  const shown = !negated ? READ[name](value) : null;
  return shown === null ? CUSTOM : { state: "set", value: shown };
}

/** What the Library filters panel shows for this query text. */
export function readLibraryFilters(query: string): LibraryFilters {
  const all = tokens(query);
  const of = (name: LibraryFilterName) => all.filter((token) => owns(name, token));
  return {
    type: read("type", of("type")),
    safety: read("safety", of("safety")),
  };
}

/** How many Library filters are active (custom ones too). */
export function countLibraryFilters(query: string): number {
  return Object.values(readLibraryFilters(query)).filter(
    (control) => control.state !== "none",
  ).length;
}

/**
 * The query text with one Library filter set to `value`, or taken out for null:
 * the control's tokens are replaced where the first of them was (or the new
 * one is added at the end), and every other token stays as typed.
 */
export function writeLibraryFilter<Name extends LibraryFilterName>(
  query: string,
  name: Name,
  value: LibraryFilterValues[Name] | null,
): string {
  const token = value === null ? null : `${KEYS[name]}:${value}`;
  const owned = tokens(query).filter((one) => owns(name, one));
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
