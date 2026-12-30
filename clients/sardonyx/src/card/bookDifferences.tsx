import { useState } from "react";
import type { Post } from "@/post/queries";
import { LorebookDiff } from "@/versions/LorebookCompare";
import {
  diffLorebooks,
  hasDifferences,
  type LorebookDiffResult,
} from "@/versions/lorebookDiff";
import type { BookBase } from "./bookDrafts";
import { comparedBook } from "./bookEditing";
import { type PostChanges, postSections } from "./postDifferences";
import type { Json } from "./rawJson";

// the dialog asks each time it is drawn, and a book may have thousands of entries
let last: { newest: Json; mine: Json; diff: LorebookDiffResult } | null = null;

function compared(newest: Json, mine: Json): LorebookDiffResult {
  if (last?.newest !== newest || last.mine !== mine) {
    last = {
      newest,
      mine,
      diff: diffLorebooks(comparedBook(newest), comparedBook(mine)),
    };
  }
  return last.diff;
}

function BookDiff({ diff }: { diff: LorebookDiffResult }) {
  const [page, setPage] = useState(0);
  return <LorebookDiff diff={diff} page={page} onPage={setPage} />;
}

/** What saving my edit over the newest version would change of it. */
export function bookDifferences(
  newest: { post: Post; document: BookBase["document"] },
  mine: { book: Json | null; post: PostChanges },
) {
  const sections = postSections(newest.post, mine.post);
  if (mine.book && newest.document) {
    const diff = compared(newest.document.book, mine.book);
    if (hasDifferences(diff)) {
      sections.push(<BookDiff key="book" diff={diff} />);
    }
  }
  return sections;
}
