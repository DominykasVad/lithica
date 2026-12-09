import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { api } from "@/api/client";
import { asApiError, unwrap } from "@/api/errors";
import { usePrivileges } from "@/app/privileges";
import { ApiErrorMessage } from "@/components/ApiErrorMessage";
import { Button } from "@/components/ui/button";
import type { LibrarySearch } from "@/library/search";
import type { ArchivedLink, Card, CardImagePost, ImageReference } from "@/post/queries";
import { DOCUMENT_EDIT_PRIVILEGE } from "@/versions/RestoreControl";
import { formatVersionDate } from "@/versions/VersionList";

const SITE = new URL(import.meta.env.BASE_URL, document.baseURI);

export const ARCHIVE_IMAGES_PRIVILEGES = [
  "posts:edit:typedRelations",
  "uploads:create",
] as const;

export const ARCHIVE_POLL_MS = 5_000;

/** Truncate a long URL in the middle so both host and filename stay readable. */
export function truncateMiddle(value: string, maxLength = 72): string {
  if (value.length <= maxLength) {
    return value;
  }
  const available = maxLength - 1;
  const start = Math.ceil(available * 0.55);
  const end = available - start;
  return `${value.slice(0, start)}…${value.slice(value.length - end)}`;
}

const FAILURE_REASONS: Record<string, string> = {
  failed: "could not be downloaded",
  "too-large": "too large",
  "not-media": "not a picture or video",
  unavailable: "unavailable",
};

/** Status text for an archived link entry. */
export function linkStatusText(link: ArchivedLink): string {
  if (link.status === "archived") {
    return "Archived";
  }
  if (link.status === "failed") {
    const detail = link.reason ? FAILURE_REASONS[link.reason] : undefined;
    return detail ? `Failed: ${detail}` : "Failed";
  }
  return "Not archived yet";
}

function PostThumbnail({ post, from }: { post: CardImagePost; from: LibrarySearch }) {
  if (post.id == null) {
    return null;
  }
  return (
    <Link
      to="/posts/$id"
      params={{ id: String(post.id) }}
      search={from}
      aria-label={`Post ${post.id}`}
      className="flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-lg border bg-muted outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {post.thumbnailUrl ? (
        <img
          src={new URL(post.thumbnailUrl, SITE).href}
          alt=""
          loading="lazy"
          className="size-full object-cover"
        />
      ) : (
        <span className="text-muted-foreground text-xs">#{post.id}</span>
      )}
    </Link>
  );
}

function LinkRow({ link, from }: { link: ArchivedLink; from: LibrarySearch }) {
  const url = link.url ?? "";
  const attempts = link.attempts ?? 0;
  const lastAttempt = formatVersionDate(link.lastAttemptTime);
  const status = linkStatusText(link);
  const statusClass =
    link.status === "archived"
      ? "text-ok"
      : link.status === "failed"
        ? "text-destructive"
        : "text-muted-foreground";

  return (
    <li className="flex items-start justify-between gap-4 px-4 py-3">
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <span
          title={url}
          className="break-all font-mono text-foreground text-xs leading-relaxed"
        >
          {truncateMiddle(url)}
        </span>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs">
          <span className={statusClass}>{status}</span>
          {attempts > 0 ? (
            <span className="text-muted-foreground">
              {attempts === 1 ? "1 attempt" : `${attempts} attempts`}
              {lastAttempt ? ` · ${lastAttempt}` : ""}
            </span>
          ) : null}
        </div>
      </div>
      {link.status === "archived" && link.post ? (
        <PostThumbnail post={link.post} from={from} />
      ) : null}
    </li>
  );
}

function ReferenceRow({
  reference,
  from,
}: {
  reference: ImageReference;
  from: LibrarySearch;
}) {
  const id = reference.id;
  return (
    <li className="flex items-center justify-between gap-4 px-4 py-3">
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="font-medium text-sm">Lithica reference</span>
        <span className="font-mono text-muted-foreground text-xs">
          {id != null ? `lithica:post/${id}` : ""}
        </span>
        {!reference.post ? (
          <span className="text-muted-foreground text-xs">Post not available</span>
        ) : null}
      </div>
      {reference.post ? <PostThumbnail post={reference.post} from={from} /> : null}
    </li>
  );
}

/**
 * The archiving state of a card's external image links and Lithica references,
 * with actions to queue archiving and replace archived URLs with references.
 */
export function CardImageLinksTab({
  postId,
  card,
  currentVersionNumber,
  onReloadVersions,
  from,
}: {
  postId: number;
  card: Card;
  currentVersionNumber: number | undefined;
  onReloadVersions(): void;
  from: LibrarySearch;
}) {
  const can = usePrivileges();
  const queryClient = useQueryClient();
  const [archiveNotice, setArchiveNotice] = useState<string | null>(null);
  const [confirmingReplace, setConfirmingReplace] = useState(false);
  const [replaceNotice, setReplaceNotice] = useState<string | null>(null);
  const [replaceConflict, setReplaceConflict] = useState(false);

  const links = card.links ?? [];
  const references = card.references ?? [];
  const untrackedLinks = card.untrackedLinks ?? 0;
  const archiveQueued = Boolean(card.archiveQueued);

  // Refetch the card answer every 5 s while archiving is queued; stop on unmount.
  useEffect(() => {
    if (!archiveQueued) {
      return;
    }
    const timer = window.setInterval(() => {
      void queryClient.invalidateQueries({ queryKey: ["card", postId] });
    }, ARCHIVE_POLL_MS);
    return () => window.clearInterval(timer);
  }, [archiveQueued, postId, queryClient]);

  // Refresh the Images tab when archiving finishes.
  const wasQueued = useRef(archiveQueued);
  useEffect(() => {
    if (wasQueued.current && !archiveQueued) {
      void queryClient.invalidateQueries({
        queryKey: ["post", postId, "typed-relations", "in"],
      });
    }
    wasQueued.current = archiveQueued;
  }, [archiveQueued, postId, queryClient]);

  const archiveMutation = useMutation({
    mutationFn: () =>
      unwrap(
        api.POST("/modules/cards/post/{post_id}/archive", {
          params: { path: { post_id: String(postId) } },
          body: { retryFailed: true },
        }),
      ),
    onSuccess: async (result) => {
      if (result.queued === false) {
        setArchiveNotice("Archiving is already running for this card.");
      } else {
        setArchiveNotice(null);
      }
      await queryClient.invalidateQueries({ queryKey: ["card", postId] });
    },
    onError: () => {
      setArchiveNotice(null);
    },
  });

  const replaceMutation = useMutation({
    mutationFn: () => {
      if (currentVersionNumber === undefined) {
        throw new Error("Current document version is unknown.");
      }
      return unwrap(
        api.POST("/modules/cards/post/{post_id}/archived-links/replace", {
          params: { path: { post_id: String(postId) } },
          body: { version: currentVersionNumber },
        }),
      );
    },
    onSuccess: async (result) => {
      setReplaceConflict(false);
      setConfirmingReplace(false);
      const replaced = result.replaced ?? 0;
      setReplaceNotice(
        replaced === 0
          ? "Nothing to replace."
          : replaced === 1
            ? "Replaced 1 link."
            : `Replaced ${replaced} links.`,
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["post", postId] }),
        queryClient.invalidateQueries({ queryKey: ["card", postId] }),
        queryClient.invalidateQueries({ queryKey: ["posts"] }),
      ]);
      onReloadVersions();
    },
    onError: (error) => {
      setReplaceNotice(null);
      if (asApiError(error).status === 409) {
        setReplaceConflict(true);
        setConfirmingReplace(false);
        onReloadVersions();
      }
    },
  });

  const canArchive =
    Boolean(can && ARCHIVE_IMAGES_PRIVILEGES.every(can)) &&
    (links.length > 0 || untrackedLinks > 0 || archiveQueued);
  const hasNew = links.some((link) => link.status === "new");
  const hasFailed = links.some((link) => link.status === "failed");
  const archiveBusy = archiveQueued || archiveMutation.isPending;
  const archiveLabel = archiveBusy
    ? "Archiving…"
    : hasFailed && !hasNew
      ? "Retry failed"
      : "Archive images";

  const hasArchivedWithPost = links.some(
    (link) => link.status === "archived" && link.post != null,
  );
  const canReplace = Boolean(can?.(DOCUMENT_EDIT_PRIVILEGE)) && hasArchivedWithPost;

  const showActionBlock =
    canArchive ||
    canReplace ||
    confirmingReplace ||
    archiveNotice !== null ||
    archiveMutation.isError ||
    replaceNotice !== null ||
    replaceConflict ||
    replaceMutation.isError;

  return (
    <div className="flex flex-col gap-5">
      {showActionBlock ? (
        <div className="flex flex-col items-start gap-2.5">
          {canArchive || (canReplace && !confirmingReplace) ? (
            <div className="flex flex-wrap items-center gap-2">
              {canArchive ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={archiveBusy}
                  onClick={() => {
                    setArchiveNotice(null);
                    archiveMutation.mutate();
                  }}
                >
                  {archiveLabel}
                </Button>
              ) : null}
              {canReplace && !confirmingReplace ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={currentVersionNumber === undefined}
                  onClick={() => {
                    setReplaceNotice(null);
                    setReplaceConflict(false);
                    replaceMutation.reset();
                    setConfirmingReplace(true);
                  }}
                >
                  Use Lithica references
                </Button>
              ) : null}
            </div>
          ) : null}

          {confirmingReplace ? (
            <div
              role="alertdialog"
              aria-label="Confirm replacing archived links"
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  event.preventDefault();
                  setConfirmingReplace(false);
                }
              }}
              className="flex flex-wrap items-center gap-2 rounded-lg border bg-background px-3 py-2 text-sm"
            >
              <span>
                Replace the archived links in the card text with Lithica references?
                This makes a new version; the current text stays in Versions.
              </span>
              <div className="flex gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  disabled={replaceMutation.isPending}
                  onClick={() => replaceMutation.mutate()}
                >
                  {replaceMutation.isPending ? "Replacing…" : "Confirm replace"}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={replaceMutation.isPending}
                  onClick={() => setConfirmingReplace(false)}
                >
                  Cancel
                </Button>
              </div>
            </div>
          ) : null}

          {archiveNotice ? (
            <p role="status" className="text-muted-foreground text-xs">
              {archiveNotice}
            </p>
          ) : null}
          {archiveMutation.isError ? (
            <ApiErrorMessage error={archiveMutation.error} />
          ) : null}

          {replaceNotice ? (
            <p role="status" className="text-muted-foreground text-xs">
              {replaceNotice}
            </p>
          ) : null}
          {replaceConflict ? (
            <p role="alert" className="text-destructive text-xs">
              This card changed meanwhile.
            </p>
          ) : replaceMutation.isError ? (
            <ApiErrorMessage error={replaceMutation.error} />
          ) : null}
        </div>
      ) : null}

      {links.length > 0 || references.length > 0 ? (
        <ul className="flex flex-col divide-y rounded-xl border bg-background">
          {links.map((link) => (
            <LinkRow key={link.url} link={link} from={from} />
          ))}
          {references.map((reference, index) => (
            <ReferenceRow
              key={reference.id ?? `ref-${index}`}
              reference={reference}
              from={from}
            />
          ))}
        </ul>
      ) : null}

      {untrackedLinks > 0 ? (
        <p className="text-muted-foreground text-sm">
          {untrackedLinks} more links are not tracked (500 at most per card).
        </p>
      ) : null}
    </div>
  );
}
