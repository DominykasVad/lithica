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
import {
  type CardDraft,
  cardDraftOf,
  type Greeting,
  type NoteDraft,
  otherEdit,
  TEXT_FIELDS,
  type TextField,
} from "./editing";

export type RawCard = Record<string, unknown>;

/** What an edit is made on: the post, and the raw card with its version. */
export interface Base {
  post: Post;
  /** null: this user may not edit the card */
  document: { version: number; card: RawCard } | null;
}

/** What the editor's fields hold. */
export interface Drafts {
  post: Draft;
  card: CardDraft | null;
}

export const draftsOf = ({ post, document }: Base): Drafts => ({
  post: draftOf(post),
  card: document ? cardDraftOf(document.card) : null,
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

export interface StoredDraft {
  format: typeof FORMAT;
  /** when it was stored, in milliseconds */
  time: number;
  /** the fields also as they were read: old versions of a post can't be read */
  post: { version: number; read: Draft; edited: Draft } | null;
  document: { version: number; card: StoredCard } | null;
}

/** The entries of `now` that aren't the same in `before`. */
function differing<T extends object>(before: T, now: T): Partial<T> {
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

/** The draft to store: only what differs from the base. */
export function storedDraft(base: Base, draft: Drafts, time: number): StoredDraft {
  const read = draftOf(base.post);
  const card =
    base.document && draft.card ? storedCard(base.document.card, draft.card) : null;
  return {
    format: FORMAT,
    time,
    post: isEmpty(differing(read, draft.post))
      ? null
      : { version: base.post.version ?? 0, read, edited: draft.post },
    document: base.document && card ? { version: base.document.version, card } : null,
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
 * version of the card; null when the site no longer has it.
 */
export async function restored(
  stored: StoredDraft,
  now: Base,
  readVersion: (version: number) => Promise<RawCard | null>,
): Promise<Restored> {
  let { document } = now;
  let gone = false;
  const edit = document ? stored.document : null;
  if (document && edit && edit.version !== document.version) {
    const card = await readVersion(edit.version);
    if (card) {
      document = { version: edit.version, card };
    } else {
      gone = true;
    }
  }
  const post =
    stored.post && stored.post.version !== now.post.version
      ? postAsRead(now.post, stored.post.version, stored.post.read)
      : now.post;
  const base = { post, document };
  const read = draftsOf(base);
  return {
    base,
    draft: {
      post: stored.post?.edited ?? read.post,
      card:
        document && edit ? restoredCard(document.card, edit.card, !gone) : read.card,
    },
    behind: post !== now.post || document !== now.document,
    gone,
  };
}

/** The account's name in it: another account isn't offered the draft. */
export const draftKey = (id: number, user: string | null) =>
  user === null ? `sardonyx.draft.${id}` : `sardonyx.draft.${id}.${user}`;

/** Store the draft; false when the browser refuses or has no room for it. */
export function keepDraft(key: string, draft: StoredDraft): boolean {
  try {
    localStorage.setItem(key, JSON.stringify(draft));
    return true;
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

const isText: Check = (value) => typeof value === "string";
const isFlag: Check = (value) => typeof value === "boolean";
const isCount: Check = (value) => Number.isSafeInteger(value) && Number(value) >= 0;
const isSafety: Check = (value) =>
  (["safe", "sketchy", "unsafe"] satisfies Safety[]).some((one) => one === value);

const nullOr =
  (check: Check): Check =>
  (value) =>
    value === null || check(value);
const optional =
  (check: Check): Check =>
  (value) =>
    value === undefined || check(value);
const listOf =
  (check: Check): Check =>
  (value) =>
    Array.isArray(value) && value.every(check);

const shape =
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
const isGreetings = optional(
  listOf(shape({ text: isText, place: nullOr(isCount), added: isFlag })),
);
const isStoredDraft = shape({
  format: (value) => value === FORMAT,
  time: (value) =>
    typeof value === "number" && !Number.isNaN(new Date(value).getTime()),
  post: nullOr(shape({ version: isCount, read: isPostDraft, edited: isPostDraft })),
  document: nullOr(
    shape({
      version: isCount,
      card: shape({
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
    }),
  ),
});

/** The draft kept under the key, unless there is none that can be read. */
export function keptDraft(key: string): StoredDraft | null {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(key) ?? "null");
    return isStoredDraft(stored) ? (stored as StoredDraft) : null;
  } catch {
    return null;
  }
}
