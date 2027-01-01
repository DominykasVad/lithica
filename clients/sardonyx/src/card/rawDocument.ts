/** The raw document of a post, read for an edit. */
import { type QueryClient, queryOptions } from "@tanstack/react-query";
import { api } from "@/api/client";
import { asApiError, unwrap } from "@/api/errors";
import { type Post, postQuery } from "@/post/queries";
import type { BookBase } from "./bookDrafts";
import { type Json, parseExact } from "./rawJson";

/** What an edit is made on: `data` is the document's, a card's or a lorebook's. */
export interface RawBase {
  post: Post;
  /** null: not asked for */
  document: { version: number; data: Json } | null;
}

/** The document of a post as it is now, large whole numbers in it kept to the digit. */
export async function readDocument(
  id: number,
  signal?: AbortSignal,
): Promise<{ version: number; data: Json }> {
  const document = await unwrap(
    api.GET("/post/{post_id}/document", {
      params: { path: { post_id: id } },
      parseAs: "text",
      signal,
    }),
  );
  return parseExact(document) as { version: number; data: Json };
}

/** The post and its document as they are now. */
export async function readRaw(
  client: QueryClient,
  id: number,
  fields: string,
  withDocument: boolean,
  signal?: AbortSignal,
): Promise<RawBase> {
  const [post, document] = await Promise.all([
    client.fetchQuery({ ...postQuery(id, fields), staleTime: 0 }),
    withDocument ? readDocument(id, signal) : null,
  ]);
  return { post, document };
}

/** A lorebook's post and its book as they are now. */
export async function readBook(
  client: QueryClient,
  id: number,
  fields: string,
  withBook: boolean,
  signal?: AbortSignal,
): Promise<BookBase> {
  const { post, document } = await readRaw(client, id, fields, withBook, signal);
  return {
    post,
    document: document && {
      version: document.version,
      book: document.data.book as Json,
    },
  };
}

/** Save a book over this version of it. */
export const putBook = (id: number, book: Json, version: number, fields: string) =>
  unwrap(
    api.PUT("/modules/cards/lorebook/{post_id}", {
      params: { path: { post_id: String(id) }, query: { fields } },
      body: { version, book },
    }),
  );

/** What shows a saved book: also the cards that link it. */
export const staleBook = (id: number) => [["lorebook", id], ["post", id], ["card"]];

/** The key of a linked book as the card editor reads it, in `editQuery`. */
export const editedBookKey = (id: number) => ["edit", "linked-lorebook", id];

/** The book of an older version; null when it was pruned. */
export async function readBookVersion(
  id: number,
  number: number,
): Promise<Json | null> {
  const data = await readRawVersion(id, number);
  return data && (data.book as Json);
}

/** Read anew each time the page opens, and never again behind the edit. */
export function editQuery<Base>(
  key: readonly unknown[],
  read: (signal: AbortSignal) => Promise<Base>,
) {
  return queryOptions({
    queryKey: ["edit", ...key],
    queryFn: ({ signal }) => read(signal),
    gcTime: 0,
    staleTime: Number.POSITIVE_INFINITY,
    refetchOnMount: "always",
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    // the document is compared and sent as it was parsed
    structuralSharing: false,
  });
}

/** The data of an older version of the document; null when it was pruned. */
export async function readRawVersion(id: number, number: number): Promise<Json | null> {
  try {
    const version = await unwrap(
      api.GET("/post/{post_id}/document-version/{number}", {
        params: { path: { post_id: id, number } },
        parseAs: "text",
      }),
    );
    return (parseExact(version) as { data: Json }).data;
  } catch (error) {
    if (asApiError(error).status === 404) {
      return null;
    }
    throw error;
  }
}
