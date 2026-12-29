/** The raw document of a post, read for an edit. */
import { type QueryClient, queryOptions } from "@tanstack/react-query";
import { api } from "@/api/client";
import { asApiError, unwrap } from "@/api/errors";
import { type Post, postQuery } from "@/post/queries";
import { type Json, parseExact } from "./rawJson";

/** What an edit is made on: `data` is the document's, a card's or a lorebook's. */
export interface RawBase {
  post: Post;
  /** null: not asked for */
  document: { version: number; data: Json } | null;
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
    withDocument
      ? unwrap(
          api.GET("/post/{post_id}/document", {
            params: { path: { post_id: id } },
            // read here: large whole numbers in it are kept to the digit
            parseAs: "text",
            signal,
          }),
        )
      : null,
  ]);
  return {
    post,
    document:
      document === null
        ? null
        : (parseExact(document) as { version: number; data: Json }),
  };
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
