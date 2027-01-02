/**
 * Unsaved changes of the card editor, kept in this browser: one key per
 * account and card. A draft holds what differs from the versions it was
 * made on, not the card (a card can be 8 MiB, the storage about 5), and is
 * put back onto those versions, so that saving it over newer data is a
 * conflict as it would have been without leaving.
 */
import type { Draft, Safety } from "@/post/edit";
import { draftOf, parseTags } from "@/post/edit";
import type { Post } from "@/post/queries";
import type { RestoredBook } from "./bookDrafts";
import {
  type CardDraft,
  cardDraftOf,
  type Greeting,
  type NoteDraft,
  otherEdit,
  TEXT_FIELDS,
  type TextField,
} from "./editing";
import { sameList } from "./rawJson";

export type RawCard = Record<string, unknown>;

interface CardDocument {
  version: number;
  card: RawCard;
  /** the ids of the linked lorebooks in order, those the user can't see too */
  lorebooks: readonly number[];
}

/** What an edit is made on: the post, and the raw card with its version. */
export interface Base {
  post: Post;
  /** null: this user may not edit the card */
  document: CardDocument | null;
}

/** What the editor's fields hold. */
export interface Drafts {
  post: Draft;
  card: CardDraft | null;
  /** the linked lorebooks; null without the card */
  lorebooks: readonly number[] | null;
  /** the lorebooks edited here, by id; also ones that were unlinked since */
  books: ReadonlyMap<number, RestoredBook>;
}

export const draftsOf = ({ post, document }: Base): Drafts => ({
  post: draftOf(post),
  card: document ? cardDraftOf(document.card) : null,
  lorebooks: document?.lorebooks ?? null,
  books: new Map(),
});

const FORMAT = 1;

/** A greeting's text, and its place in the list of the card it was edited in. */
type StoredGreeting = Pick<Greeting, "text" | "place" | "added">;

interface StoredCard {
  texts: Partial<Record<TextField, string>>;
  /** the whole list, when anything of it changed */
  greetings?: StoredGreeting[];
  groupGreetings?: StoredGreeting[];
  note: Partial<NoteDraft>;
  /** Other data: the names of the fields, and what was typed */
  other: [string, string][];
}

/** The fields also as they were read: old versions of a post can't be read. */
export interface StoredPost {
  version: number;
  read: Draft;
  edited: Draft;
}

export interface StoredDraft {
  format: typeof FORMAT;
  /** a lorebook's draft has one; cards had none before there were two */
  kind?: undefined;
  /** when it was stored, in milliseconds */
  time: number;
  post: StoredPost | null;
  /** `card` and `lorebooks` only when edited, and so the whole list */
  document: {
    version: number;
    card: StoredCard | null;
    lorebooks?: readonly number[];
  } | null;
  /** the linked lorebooks edited with the card: their drafts are under their own keys */
  books?: readonly number[];
}

/** The entries of `now` that aren't the same in `before`. */
export function differing<T extends object>(before: T, now: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(now).filter(([key, value]) => before[key as keyof T] !== value),
  ) as Partial<T>;
}

const isEmpty = (value: object) => Object.keys(value).length === 0;

function storedGreetings(
  before: readonly Greeting[],
  now: readonly Greeting[],
): StoredGreeting[] | undefined {
  const same =
    before.length === now.length &&
    now.every((one, i) => one.place === i && one.text === before[i]?.text);
  return same
    ? undefined
    : now.map(({ text, place, added }) => ({ text, place, added }));
}

function storedCard(card: RawCard, now: CardDraft): StoredCard | null {
  const before = cardDraftOf(card);
  const greetings = storedGreetings(before.greetings, now.greetings);
  const groupGreetings = storedGreetings(before.groupGreetings, now.groupGreetings);
  const texts = differing(before.texts, now.texts);
  const note = differing(before.note, now.note);
  const other = [...now.other]
    .filter(([, { changed }]) => changed)
    .map(([name, { text }]): [string, string] => [name, text]);
  return greetings ||
    groupGreetings ||
    !isEmpty(texts) ||
    !isEmpty(note) ||
    other.length > 0
    ? { texts, greetings, groupGreetings, note, other }
    : null;
}

/** What to store of the post's fields; null when none is edited. */
export function storedPost(post: Post, edited: Draft): StoredPost | null {
  const read = draftOf(post);
  return isEmpty(differing(read, edited))
    ? null
    : { version: post.version ?? 0, read, edited };
}

/** The list of linked lorebooks, if it isn't the card's own any more. */
export function changedList({ document }: Base, { lorebooks }: Drafts) {
  return document && lorebooks && !sameList(document.lorebooks, lorebooks)
    ? lorebooks
    : undefined;
}

/** The draft to store: only what differs from the base. */
export function storedDraft(
  base: Base,
  draft: Drafts,
  time: number,
  /** the edited lorebooks to save with it */
  books: readonly number[] = [],
): StoredDraft {
  const card =
    base.document && draft.card ? storedCard(base.document.card, draft.card) : null;
  const lorebooks = changedList(base, draft);
  return {
    format: FORMAT,
    time,
    post: storedPost(base.post, draft.post),
    document:
      base.document && (card || lorebooks)
        ? { version: base.document.version, card, lorebooks }
        : null,
    books: books.length > 0 ? books : undefined,
  };
}

function restoredCard(card: RawCard, stored: StoredCard, sameCard: boolean): CardDraft {
  const read = cardDraftOf(card);
  let key = 0;
  const greetings = (
    own: readonly Greeting[],
    list: readonly StoredGreeting[] | undefined,
  ): Greeting[] =>
    (list ?? own).map((one) => {
      // in another card the place says nothing: only the text is left
      const from = sameCard || !list ? own[one.place ?? -1] : undefined;
      return {
        key: key++,
        text: one.text,
        raw: from?.raw,
        place: from?.place ?? null,
        added: one.added,
      };
    });
  return {
    texts: { ...read.texts, ...stored.texts },
    greetings: greetings(read.greetings, stored.greetings),
    groupGreetings: greetings(read.groupGreetings, stored.groupGreetings),
    note: { ...read.note, ...stored.note },
    other: new Map(
      stored.other.map(([name, text]) => [name, otherEdit(card, name, text)]),
    ),
  };
}

/** The post as it was read for the edit, as far as the editor uses it. */
function postAsRead(now: Post, version: number, read: Draft): Post {
  const known = new Map((now.tags ?? []).map((tag) => [tag.names?.[0], tag]));
  return {
    ...now,
    version,
    safety: read.safety,
    source: read.source,
    listed: read.listed,
    tags: parseTags(read.tags).map((name) => known.get(name) ?? { names: [name] }),
  };
}

/** The post the stored edit was made on. */
export const postOf = (now: Post, stored: StoredPost | null): Post =>
  stored && stored.version !== now.version
    ? postAsRead(now, stored.version, stored.read)
    : now;

/**
 * The version of the document an edit was made on (null: none is edited), or
 * the newest when the site no longer has it: then it is `gone`.
 */
export async function versionOf<Document extends { version: number }>(
  edited: number | null,
  now: Document | null,
  readVersion: (version: number) => Promise<Document | null>,
): Promise<{ document: Document | null; gone: boolean }> {
  if (!now || edited === null || edited === now.version) {
    return { document: now, gone: false };
  }
  const own = await readVersion(edited);
  return { document: own ?? now, gone: own === null };
}

export interface Restored {
  base: Base;
  draft: Drafts;
  /** the base is older than what the site has now */
  behind: boolean;
  /** the version the card was edited in is gone: the base is the newest one */
  gone: boolean;
}

/**
 * The edit on the versions it was made on. `readVersion` reads an older
 * version of the card; null when the site no longer has it. The edited
 * lorebooks have drafts of their own (`restoredBooks` in `cardBooks.ts`).
 */
export async function restored(
  stored: StoredDraft,
  now: Base,
  readVersion: (version: number) => Promise<Omit<CardDocument, "version"> | null>,
): Promise<Restored> {
  const edit = now.document ? stored.document : null;
  const { document, gone } = await versionOf(
    edit?.version ?? null,
    now.document,
    async (version) => {
      const own = await readVersion(version);
      return own && { version, ...own };
    },
  );
  const post = postOf(now.post, stored.post);
  const base = { post, document };
  const read = draftsOf(base);
  return {
    base,
    draft: {
      post: stored.post?.edited ?? read.post,
      card:
        document && edit?.card
          ? restoredCard(document.card, edit.card, !gone)
          : read.card,
      lorebooks: edit?.lorebooks ?? read.lorebooks,
      books: read.books,
    },
    behind: post !== now.post || document !== now.document,
    gone,
  };
}

/** The account's name in it: another account isn't offered the draft. */
export const draftKey = (id: number, user: string | null) =>
  user === null ? `sardonyx.draft.${id}` : `sardonyx.draft.${id}.${user}`;

/** Store the draft; false when the browser refuses or has no room for it. */
export function keepDraft(key: string, draft: object): boolean {
  try {
    localStorage.setItem(key, JSON.stringify(draft));
    return true;
  } catch {
    return false;
  }
}

export function isKept(key: string): boolean {
  try {
    return localStorage.getItem(key) !== null;
  } catch {
    return false;
  }
}

export function dropDraft(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    // no storage: nothing was kept in it
  }
}

type Check = (value: unknown) => boolean;

export const isText: Check = (value) => typeof value === "string";
export const isFlag: Check = (value) => typeof value === "boolean";
export const isCount: Check = (value) =>
  Number.isSafeInteger(value) && Number(value) >= 0;
const isSafety: Check = (value) =>
  (["safe", "sketchy", "unsafe"] satisfies Safety[]).some((one) => one === value);

export const nullOr =
  (check: Check): Check =>
  (value) =>
    value === null || check(value);
export const optional =
  (check: Check): Check =>
  (value) =>
    value === undefined || check(value);
export const listOf =
  (check: Check): Check =>
  (value) =>
    Array.isArray(value) && value.every(check);

export const shape =
  (checks: Record<string, Check>): Check =>
  (value) =>
    typeof value === "object" &&
    value !== null &&
    Object.entries(checks).every(([key, check]) =>
      check((value as Record<string, unknown>)[key]),
    );

const isPostDraft = shape({
  tags: isText,
  safety: isSafety,
  source: isText,
  listed: isFlag,
});
export const isStoredPost = shape({
  version: isCount,
  read: isPostDraft,
  edited: isPostDraft,
});
/** Milliseconds a date can be made of. */
export const isTime: Check = (value) =>
  typeof value === "number" && !Number.isNaN(new Date(value).getTime());
const isGreetings = optional(
  listOf(shape({ text: isText, place: nullOr(isCount), added: isFlag })),
);
const isStoredDraft = shape({
  format: (value) => value === FORMAT,
  kind: (value) => value === undefined,
  time: isTime,
  post: nullOr(isStoredPost),
  document: nullOr(
    shape({
      version: isCount,
      lorebooks: optional(listOf(isCount)),
      card: nullOr(
        shape({
          texts: shape(
            Object.fromEntries(TEXT_FIELDS.map((name) => [name, optional(isText)])),
          ),
          greetings: isGreetings,
          groupGreetings: isGreetings,
          note: shape({
            prompt: optional(isText),
            depth: optional(isText),
            role: optional(isText),
          }),
          other: listOf(shape({ 0: isText, 1: isText })),
        }),
      ),
    }),
  ),
  books: optional(listOf(isCount)),
});

/** What is stored under the key, if it is what `check` takes. */
export function keptAt<Stored>(key: string, check: Check): Stored | null {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(key) ?? "null");
    return check(stored) ? (stored as Stored) : null;
  } catch {
    return null;
  }
}

/** The card draft kept under the key, unless there is none that can be read. */
export const keptDraft = (key: string) => keptAt<StoredDraft>(key, isStoredDraft);
