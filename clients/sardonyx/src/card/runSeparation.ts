/**
 * Moving or copying entries of a lorebook into a new one. The requests go in
 * an order that loses nothing wherever they stop: the new book, then the
 * cards that shall link it, and only then the old book without the entries.
 * What is done is reported step by step, and a further try goes on from there.
 */
import type { QueryClient } from "@tanstack/react-query";
import { api } from "@/api/client";
import { ApiError, apiError, asApiError, unreachable, unwrap } from "@/api/errors";
import { tagNames } from "@/post/edit";
import { isConflict } from "@/post/PostActions";
import type { Post } from "@/post/queries";
import { DUPLICATE } from "@/upload/send";
import { readDocument, readRaw } from "./rawDocument";
import type { Json } from "./rawJson";
import {
  bookWithout,
  isSameJson,
  laterBookWithout,
  linkedAfter,
  separatedBook,
  specOf,
} from "./separating";

/** What is asked for. */
export interface Separation {
  move: boolean;
  /** the old lorebook, and the version the entries were chosen in */
  id: number;
  version: number;
  /** the entries, by their places in the book's own list */
  places: ReadonlySet<number>;
  name: string;
  /** the cards that shall link the new one */
  cardIds: readonly number[];
  /** the post's fields, as the editor asks for them */
  postFieldNames: string;
  canUnlist: boolean;
}

/** What is done of it. */
export interface Progress {
  /** the old book as it was read; null before that */
  old: { book: Json; listed: boolean } | null;
  /** the new lorebook's post */
  newId: number | null;
  /** it is as listed as the old one */
  listedAsOld: boolean;
  /** how many of the cards are done */
  linked: number;
  /** the entries were sent to be taken out of the old book */
  taking: boolean;
}

export const NOTHING_DONE: Progress = {
  old: null,
  newId: null,
  listedAsOld: false,
  linked: 0,
  taking: false,
};

/** The old lorebook has another version by now: nothing was written. */
export class LorebookChanged extends Error {}

/** The site has the same lorebook already; as which post, if it may be seen. */
export class LorebookExists extends Error {
  constructor(
    readonly bookName: string,
    readonly postId: number | null,
  ) {
    super("The site has the same lorebook already.");
  }
}

const POST_FIELDS = "id,version,listed";

/** Makes the new lorebook, as safe and tagged as the old one's post; its post. */
async function make(task: Separation, post: Post, data: Json) {
  const {
    data: made,
    error,
    response,
  } = await api
    .POST("/modules/cards/lorebooks", {
      params: { query: { fields: POST_FIELDS } },
      body: {
        book: separatedBook(data.book as Json, task.places, task.name),
        spec: specOf(data.spec),
        safety: post.safety ?? "safe",
        tags: tagNames(post),
        note: `Separated from lorebook ${task.id}.`,
      },
    })
    .catch((cause) => {
      throw unreachable(cause);
    });
  if (made?.post?.id !== undefined && response.ok) {
    return { id: made.post.id, version: made.post.version ?? 0 };
  }
  const failure = error as Record<string, unknown> | undefined;
  if (failure?.name === DUPLICATE) {
    const { otherPostId } = failure;
    throw new LorebookExists(
      task.name,
      typeof otherPostId === "number" ? otherPostId : null,
    );
  }
  throw apiError(error, response);
}

/** Unlists the new lorebook. `version` is null when it isn't known any more. */
async function unlist(id: number, version: number | null) {
  const path = { post_id: String(id) };
  let on = version;
  if (on === null) {
    const post = await unwrap(
      api.GET("/post/{post_id}", { params: { path, query: { fields: POST_FIELDS } } }),
    );
    if (post.listed === false) {
      return;
    }
    on = post.version ?? 0;
  }
  await unwrap(
    api.PUT("/post/{post_id}", {
      params: { path, query: { fields: POST_FIELDS } },
      body: { version: on, listed: false },
    }),
  );
}

const GONE: ReadonlySet<string> = new Set([
  "PostNotFoundError",
  "DocumentNotFoundError",
]);

/** The card's document; null when the card is gone. */
async function cardDocument(id: number) {
  try {
    return await readDocument(id);
  } catch (error) {
    if (GONE.has(asApiError(error).name)) {
      return null;
    }
    throw error;
  }
}

/** Links the new lorebook to a card, right after the old one. */
async function link(cardId: number, oldId: number, newId: number) {
  for (let again = false; ; again = true) {
    const card = await cardDocument(cardId);
    const lorebooks = card && linkedAfter(card.data.lorebooks, oldId, newId);
    if (!lorebooks) {
      return;
    }
    try {
      await unwrap(
        api.PUT("/modules/cards/post/{post_id}", {
          params: { path: { post_id: String(cardId) }, query: { fields: "id" } },
          body: {
            version: card.version,
            lorebooks,
            note: `Linked lorebook ${newId}.`,
          },
        }),
      );
      return;
    } catch (error) {
      if (again || !isConflict(error)) {
        throw error;
      }
    }
  }
}

/** The old book without the entries. `again`: what became of the last try isn't known. */
async function takeOut(task: Separation, book: Json, newId: number, again: boolean) {
  let version = task.version;
  let without: Json | null = bookWithout(book, task.places);
  if (again) {
    const now = await readDocument(task.id);
    const later = now.data.book as Json;
    if (now.version !== version) {
      if (isSameJson(later, without)) {
        return;
      }
      version = now.version;
      without = laterBookWithout(
        later,
        separatedBook(book, task.places, "").entries as unknown[],
      );
    }
  }
  if (!without) {
    throw new ApiError(
      "LorebookChanged",
      "This lorebook was changed meanwhile",
      "Some of these entries are not in it as they were, so none was taken out. The new lorebook has them as they were.",
      0,
    );
  }
  await unwrap(
    api.PUT("/modules/cards/lorebook/{post_id}", {
      params: { path: { post_id: String(task.id) }, query: { fields: "id" } },
      body: {
        version,
        book: without,
        note: `Entries moved to lorebook ${newId}.`,
      },
    }),
  );
}

/** Goes on from what is done, and says after each step what is. */
export async function runSeparation(
  client: QueryClient,
  task: Separation,
  from: Progress,
  onProgress: (now: Progress) => void,
): Promise<{ newId: number }> {
  let now = from;
  const done = (part: Partial<Progress>) => {
    now = { ...now, ...part };
    onProgress(now);
  };

  let version: number | null = null;
  let { old, newId } = now;
  if (!old || newId === null) {
    const { post, document } = await readRaw(
      client,
      task.id,
      task.postFieldNames,
      true,
    );
    if (document?.version !== task.version) {
      throw new LorebookChanged();
    }
    const listed = post.listed !== false;
    if (!listed && !task.canUnlist) {
      throw new ApiError(
        "NotAllowed",
        "The new lorebook can\u2019t be unlisted",
        "This lorebook is unlisted, and your rank can\u2019t make the new one so. Nothing was done.",
        0,
      );
    }
    const made = await make(task, post, document.data);
    old = { book: document.data.book as Json, listed };
    newId = made.id;
    version = made.version;
    done({ old, newId, listedAsOld: listed });
  }
  if (!now.listedAsOld) {
    await unlist(newId, version);
    done({ listedAsOld: true });
  }
  for (const cardId of task.cardIds.slice(now.linked)) {
    await link(cardId, task.id, newId);
    done({ linked: now.linked + 1 });
  }
  if (task.move) {
    const again = now.taking;
    done({ taking: true });
    await takeOut(task, old.book, newId, again);
  }
  return { newId };
}
