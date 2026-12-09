import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import {
  type DocumentVersion,
  documentVersionsInfiniteQuery,
  oldestDocumentVersionQuery,
} from "@/post/queries";

export interface DocumentVersionsState {
  versions: DocumentVersion[];
  total: number;
  currentNumber: number | undefined;
  sourceNote: string | null;
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
  isPending: boolean;
  isError: boolean;
  error: Error | null;
  fetchNextPage(): void;
  refetch(): Promise<unknown>;
}

/**
 * Loads a post's document versions (100 per page, newest first) and resolves
 * version 0's note for the aside's "Source:" line. When page 1 doesn't reach
 * version 0, makes one extra request (`offset=total-1, limit=1`).
 */
export function useDocumentVersions(
  postId: number,
  enabled = true,
): DocumentVersionsState {
  const list = useInfiniteQuery({
    ...documentVersionsInfiniteQuery(postId),
    enabled: enabled && postId > 0,
  });

  const versions = useMemo(
    () => list.data?.pages.flatMap((page) => page.results ?? []) ?? [],
    [list.data],
  );
  const total = list.data?.pages[0]?.total ?? 0;
  const currentNumber = versions[0]?.number;
  const versionZeroInList = versions.find((one) => one.number === 0);
  const needOldest =
    enabled &&
    postId > 0 &&
    list.isSuccess &&
    total > 0 &&
    versionZeroInList === undefined &&
    versions.length < total;

  const oldest = useQuery({
    ...oldestDocumentVersionQuery(postId, total),
    enabled: needOldest,
  });

  const versionZero =
    versionZeroInList ??
    oldest.data?.results?.find((one) => one.number === 0) ??
    undefined;
  const rawNote = versionZero?.note?.trim();
  const sourceNote = rawNote ? rawNote : null;

  return {
    versions,
    total,
    currentNumber,
    sourceNote,
    hasNextPage: list.hasNextPage,
    isFetchingNextPage: list.isFetchingNextPage,
    isPending: list.isPending,
    isError: list.isError,
    error: list.error,
    fetchNextPage: () => {
      void list.fetchNextPage();
    },
    refetch: () => list.refetch(),
  };
}
