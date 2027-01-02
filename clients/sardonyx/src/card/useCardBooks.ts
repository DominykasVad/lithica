import { useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import type { EditField } from "@/post/edit";
import { storedBookDraft } from "./bookDrafts";
import { bookPart, bookParts, leftAfter, unedited, withBook } from "./cardBooks";
import { type Base, type Drafts, storedDraft } from "./drafts";
import { readBook } from "./rawDocument";
import { isChanged } from "./saving";
import type { WithBooks } from "./useEditor";
import type { KeptPart } from "./useKeptDraft";

/** The card's edited lorebooks, as the editor saves and keeps them beside the card. */
export function useCardBooks({
  fields,
  postFieldNames,
  keyOf,
  labelOf,
}: {
  fields: readonly EditField[];
  postFieldNames: string;
  keyOf(id: number): string;
  labelOf(id: number): string;
}) {
  const client = useQueryClient();
  const parts = useCallback((draft: Drafts) => bookParts(draft, fields), [fields]);
  // each under the book's own key, where the lorebook editor finds it
  const kept = useCallback(
    (draft: Drafts) =>
      [...draft.books].map(
        ([id, edited]): KeptPart => ({
          key: keyOf(id),
          of: edited,
          dirty: isChanged(bookPart(id, edited, fields)),
          stored: (time) => storedBookDraft(edited.base, edited.draft, time),
        }),
      ),
    [fields, keyOf],
  );
  const books: WithBooks<Drafts> = {
    parts,
    kept,
    leftAfter,
    renewed: (draft, newest) => withBook(draft, newest.post.id ?? 0, unedited(newest)),
    read: (id) => readBook(client, id, postFieldNames, true),
    labelOf,
  };
  return {
    books,
    storedDraft: useCallback(
      (base: Base, draft: Drafts, time: number) =>
        storedDraft(
          base,
          draft,
          time,
          bookParts(draft, fields).flatMap(({ book }) => book ?? []),
        ),
      [fields],
    ),
  };
}
