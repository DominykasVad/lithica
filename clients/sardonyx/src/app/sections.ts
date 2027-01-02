import { parts, replaceToken, tokens, unescapeValue } from "@/search/query";

export type SectionPath = "/library" | "/cards" | "/lorebooks";
export type SectionKind = "media" | "card" | "lorebook";

export interface Section {
  readonly name: string;
  readonly to: SectionPath;
  readonly kind: SectionKind;
  readonly module: string | null;
}

export const LIBRARY_SECTION: Section = {
  name: "Library",
  to: "/library",
  kind: "media",
  module: null,
};

export const CARDS_SECTION: Section = {
  name: "Cards",
  to: "/cards",
  kind: "card",
  module: "cards",
};

export const LOREBOOKS_SECTION: Section = {
  name: "Lorebooks",
  to: "/lorebooks",
  kind: "lorebook",
  module: "cards",
};

/** The sections of the client, in navigation order. */
export const SECTIONS: readonly Section[] = [
  LIBRARY_SECTION,
  CARDS_SECTION,
  LOREBOOKS_SECTION,
];

/** Whether a section is available on a site with these enabled modules. */
export function isSectionAvailable(
  section: Section,
  modules: readonly string[],
): boolean {
  return section.module === null || modules.includes(section.module);
}

/** The sections available on a site with these enabled modules. */
export function availableSections(modules: readonly string[]): Section[] {
  return SECTIONS.filter((section) => isSectionAvailable(section, modules));
}

/**
 * The section for a post kind, or Library when that kind has no available
 * section on this site.
 */
export function sectionByKind(
  kind: string | null | undefined,
  modules: readonly string[],
): Section {
  if (!kind) {
    return LIBRARY_SECTION;
  }
  return (
    availableSections(modules).find((section) => section.kind === kind) ??
    LIBRARY_SECTION
  );
}

/**
 * The section of a loaded post: uses `post.kind` whenever present, falling
 * back to its card/lorebook summary when `kind` was omitted.
 */
export function sectionOfPost(
  post: { kind?: string | null; card?: unknown; lorebook?: unknown },
  modules: readonly string[],
): Section {
  const kind =
    post.kind ??
    (post.lorebook != null ? "lorebook" : post.card != null ? "card" : "media");
  return sectionByKind(kind, modules);
}

/**
 * The query text asked of the API for a section: the user's query plus
 * `kind:<section's kind>`. When cards is off (or GET /info failed), Library
 * adds nothing so stored card posts remain visible.
 */
export function scopedQuery(
  query: string,
  section: Pick<Section, "kind" | "module">,
  hasCards: boolean,
): string {
  if (!hasCards && section.module === null) {
    return query;
  }
  const trimmed = query.trim();
  const token = `kind:${section.kind}`;
  return trimmed ? `${trimmed} ${token}` : token;
}

/**
 * If `query` has exactly one `kind:` token, not negated, with a single value
 * naming an available section, return that section and the query with the
 * token taken out; otherwise null.
 */
export function kindRedirect(
  query: string,
  available: readonly Section[],
): { section: Section; query: string } | null {
  const found = tokens(query).filter((token) => parts(token.text).key === "kind");
  if (found.length !== 1) {
    return null;
  }
  const [only] = found;
  if (!only) {
    return null;
  }
  const parsed = parts(only.text);
  if (parsed.negated || /(?<!\\),/.test(parsed.value)) {
    return null;
  }
  const word = unescapeValue(parsed.value).toLowerCase();
  const section = available.find((one) => one.kind === word);
  if (!section) {
    return null;
  }
  return { section, query: replaceToken(query, only, null).trim() };
}

// not `card`: what it finds are a card's pictures, which are in the Library
const CARD_TOKEN_KEYS = new Set([
  "card-name",
  "card-creator",
  "card-spec",
  "card-format",
  "card-lorebook",
  "card-greetings",
]);

const LOREBOOK_TOKEN_KEYS = new Set(["lorebook-name"]);

/** Whether `query` has a non-negated token of these keys, `-min` and `-max` forms too. */
function hasToken(query: string, keys: ReadonlySet<string>): boolean {
  return tokens(query).some((token) => {
    const { negated, key } = parts(token.text);
    if (negated || key === null) {
      return false;
    }
    const base = key.replace(/-(?:min|max)$/, "");
    return keys.has(base);
  });
}

/** Rule 3 for `/posts` redirects: a token that only finds cards. */
export const hasCardToken = (query: string): boolean =>
  hasToken(query, CARD_TOKEN_KEYS);

/** The same for lorebooks. */
export const hasLorebookToken = (query: string): boolean =>
  hasToken(query, LOREBOOK_TOKEN_KEYS);
