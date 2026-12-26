/**
 * Sorting in section lists, read from and written into the search line
 * (`draft`): the text is the truth. Any `sort:` token other than the section's
 * named choices (including negated or multiple tokens) reads as "custom" and
 * stays untouched until a choice is picked.
 */
import { parts, replaceToken, type Token, tokens, unescapeValue } from "./query";

export const SORT_OPTIONS = [
  { value: "", label: "Newest" },
  { value: "sort:id,asc", label: "Oldest" },
  { value: "sort:edit-date", label: "Recently edited" },
  { value: "sort:area", label: "Largest picture" },
  { value: "sort:file-size", label: "Largest file" },
  { value: "sort:tag-count", label: "Most tags" },
] as const;

export type SortValue = (typeof SORT_OPTIONS)[number]["value"];
export type SortState = SortValue | "custom";

export interface SortOption {
  readonly value: SortValue;
  readonly label: string;
}

/** Sort choices offered in Lorebooks (books have no picture or file). */
export const LOREBOOK_SORT_OPTIONS: readonly SortOption[] = [
  { value: "", label: "Newest" },
  { value: "sort:id,asc", label: "Oldest" },
  { value: "sort:edit-date", label: "Recently edited" },
  { value: "sort:tag-count", label: "Most tags" },
];

function sortTokens(query: string): Token[] {
  return tokens(query).filter((token) => parts(token.text).key === "sort");
}

/** True when `query` contains any `sort:random` token (with any direction or negation). */
export function hasRandomSort(query: string): boolean {
  return sortTokens(query).some((token) => {
    const { value } = parts(token.text);
    const name = unescapeValue(value.split(",")[0] ?? "").toLowerCase();
    return name === "random";
  });
}

/** Which sort choice `query` represents among `options`, or `"custom"` if it cannot be shown. */
export function readSort(
  query: string,
  options: readonly SortOption[] = SORT_OPTIONS,
): SortState {
  const owned = sortTokens(query);
  if (owned.length === 0) {
    return "";
  }
  const [only] = owned;
  if (owned.length > 1 || !only) {
    return "custom";
  }
  const { negated, value } = parts(only.text);
  if (negated) {
    return "custom";
  }
  const key = unescapeValue(value).toLowerCase();
  const matched = options.find(
    (one) => one.value !== "" && one.value.slice("sort:".length) === key,
  );
  return matched ? matched.value : "custom";
}

/**
 * `query` with every `sort:` token replaced by `choice`, or removed for
 * Newest (`""`). All other tokens and whitespace stay untouched.
 */
export function writeSort(query: string, choice: SortValue): string {
  const token = choice === "" ? null : choice;
  const owned = sortTokens(query);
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
