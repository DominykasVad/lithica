/**
 * Tag menu helpers: collecting up to 40 tags from the first 100 posts of a
 * search, grouping by category in the site's order, reading excluded plain
 * tag tokens, and toggling/searching tags in the query draft.
 */
import type { Post } from "@/library/posts";
import { CREATOR_CATEGORY, inOrder, swatch, type TagCategory } from "@/tags/categories";
import {
  escapeValue,
  isRange,
  parts,
  replaceToken,
  type Token,
  tokens,
  unescapeValue,
} from "./query";

export const TAG_MENU_LIMIT = 40;

export interface MenuTag {
  name: string;
  names: string[];
  category: string;
  usages: number;
  frequency: number;
}

export interface MenuTagGroup {
  name: string;
  color: string | null;
  tags: MenuTag[];
}

/**
 * If `tokenText` is one plain tag name (optionally negated with `-`) with no
 * key, wildcard, comma, or range, return `{ negated, name }`; otherwise null.
 */
export function plainTagName(
  tokenText: string,
): { negated: boolean; name: string } | null {
  const { negated, key, value } = parts(tokenText);
  if (key !== null || !value || /(?<!\\)[*,]/.test(value) || isRange(value)) {
    return null;
  }
  return { negated, name: unescapeValue(value) };
}

interface MatchedToken {
  token: Token;
  negated: boolean;
}

function matchingTokens(query: string, names: readonly string[]): MatchedToken[] {
  const lowered = new Set(names.map((name) => name.toLowerCase()));
  const found: MatchedToken[] = [];
  for (const token of tokens(query)) {
    const plain = plainTagName(token.text);
    if (plain && lowered.has(plain.name.toLowerCase())) {
      found.push({ token, negated: plain.negated });
    }
  }
  return found;
}

/** Whether any of `names` is positively or negatively present as a plain tag in `query`. */
export function tagState(
  query: string,
  names: readonly string[],
): { added: boolean; excluded: boolean } {
  const matched = matchingTokens(query, names);
  return {
    added: matched.some((one) => !one.negated),
    excluded: matched.some((one) => one.negated),
  };
}

/**
 * Plain negated tag names in `query`, deduplicated case-insensitively in order
 * of appearance. Tokens with keys, wildcards, commas, or ranges are skipped.
 */
export function excludedTags(query: string): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const token of tokens(query)) {
    const plain = plainTagName(token.text);
    if (!plain?.negated) {
      continue;
    }
    const key = plain.name.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      result.push(plain.name);
    }
  }
  return result;
}

/**
 * Toggle adding a tag (`+`): removes it if already added, replaces its
 * excluded opposite(s) if excluded, else appends it.
 */
export function toggleAddTag(query: string, names: readonly string[]): string {
  const primary = names[0];
  if (!primary) {
    return query;
  }
  const matched = matchingTokens(query, names);
  const positive = matched.filter((one) => !one.negated);
  if (positive.length > 0) {
    let result = query;
    for (const one of positive.reverse()) {
      result = replaceToken(result, one.token, null);
    }
    return result;
  }
  const escaped = escapeValue(primary);
  const negative = matched.filter((one) => one.negated);
  const [first] = negative;
  if (first) {
    let result = query;
    for (const one of negative.slice(1).reverse()) {
      result = replaceToken(result, one.token, null);
    }
    return replaceToken(result, first.token, escaped);
  }
  return [query.trimEnd(), escaped].filter(Boolean).join(" ");
}

/**
 * Toggle excluding a tag (`−`): removes it if already excluded, replaces its
 * added opposite(s) if added, else appends `-tag`.
 */
export function toggleExcludeTag(query: string, names: readonly string[]): string {
  const primary = names[0];
  if (!primary) {
    return query;
  }
  const matched = matchingTokens(query, names);
  const negative = matched.filter((one) => one.negated);
  if (negative.length > 0) {
    let result = query;
    for (const one of negative.reverse()) {
      result = replaceToken(result, one.token, null);
    }
    return result;
  }
  const escaped = `-${escapeValue(primary)}`;
  const positive = matched.filter((one) => !one.negated);
  const [first] = positive;
  if (first) {
    let result = query;
    for (const one of positive.slice(1).reverse()) {
      result = replaceToken(result, one.token, null);
    }
    return replaceToken(result, first.token, escaped);
  }
  return [query.trimEnd(), escaped].filter(Boolean).join(" ");
}

/** Search for `name` alone, preserving any `sort:` tokens from `query`. */
export function searchTagOnly(query: string, name: string): string {
  const sorts = tokens(query)
    .filter((token) => parts(token.text).key === "sort")
    .map((token) => token.text);
  return [escapeValue(name), ...sorts].join(" ");
}

/**
 * Collect up to `limit` (40) most frequent tags across `posts`.
 * Ties break by total site usages descending, then tag name ascending.
 * When `hideCreatorsFor(post)` is true, tags in the `creator` category on that
 * post are skipped.
 */
export function collectMenuTags(
  posts: readonly Post[],
  options: {
    hideCreatorsFor?: (post: Post) => boolean;
    excludeNames?: ReadonlySet<string>;
    limit?: number;
  } = {},
): MenuTag[] {
  const limit = options.limit ?? TAG_MENU_LIMIT;
  const byKey = new Map<string, MenuTag>();

  for (const post of posts) {
    const hideCreators = options.hideCreatorsFor?.(post) ?? false;
    const seenInPost = new Set<string>();
    for (const tag of post.tags ?? []) {
      const names = (tag.names ?? []).filter((one): one is string => Boolean(one));
      const primary = names[0];
      if (!primary) {
        continue;
      }
      const category = tag.category ?? "";
      if (hideCreators && category.toLowerCase() === CREATOR_CATEGORY) {
        continue;
      }
      if (
        options.excludeNames &&
        names.some((one) => options.excludeNames?.has(one.toLowerCase()))
      ) {
        continue;
      }
      const key = primary.toLowerCase();
      if (seenInPost.has(key)) {
        continue;
      }
      seenInPost.add(key);
      const existing = byKey.get(key);
      if (existing) {
        existing.frequency += 1;
        existing.usages = Math.max(existing.usages, tag.usages ?? 0);
        for (const alias of names) {
          if (
            !existing.names.some((one) => one.toLowerCase() === alias.toLowerCase())
          ) {
            existing.names.push(alias);
          }
        }
      } else {
        byKey.set(key, {
          name: primary,
          names: [...names],
          category,
          usages: tag.usages ?? 0,
          frequency: 1,
        });
      }
    }
  }

  return [...byKey.values()]
    .sort(
      (a, b) =>
        b.frequency - a.frequency ||
        b.usages - a.usages ||
        a.name.localeCompare(b.name),
    )
    .slice(0, limit);
}

/**
 * Group collected tags under their categories in the site's order (falling
 * back to the category names carried by the tags if categories failed to load).
 * Every category with at least one tag gets a group, including the default one.
 */
export function groupMenuTags(
  tags: readonly MenuTag[],
  categories: readonly TagCategory[] | undefined,
): MenuTagGroup[] {
  const known = inOrder(categories);
  const categoryNames = [
    ...known.map((category) => category.name ?? ""),
    ...new Set(tags.map((tag) => tag.category)),
  ].filter((name, i, all) => all.indexOf(name) === i);

  return categoryNames
    .map((name) => ({
      name,
      color: swatch(known.find((category) => category.name === name)?.color),
      tags: tags.filter((tag) => tag.category === name),
    }))
    .filter((group) => group.tags.length > 0);
}
