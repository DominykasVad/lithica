import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "@/api/client";
import { asApiError, unwrap } from "@/api/errors";
import { usePrivileges } from "@/app/privileges";
import { ApiErrorMessage } from "@/components/ApiErrorMessage";
import { Button } from "@/components/ui/button";

export const DOCUMENT_EDIT_PRIVILEGE = "posts:edit:document";

/**
 * Restore button + inline confirmation for a non-current document version.
 * Shown only when the viewer has `posts:edit:document`.
 */
export function RestoreControl({
  postId,
  kind,
  number,
  currentNumber,
  onRestored,
  onReloadVersions,
}: {
  postId: number;
  kind: "card" | "lorebook";
  number: number;
  currentNumber: number | undefined;
  onRestored(): void;
  onReloadVersions(): void;
}) {
  const can = usePrivileges();
  const queryClient = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);

  const restore = useMutation({
    mutationFn: () => {
      if (currentNumber === undefined) {
        throw new Error("Current document version is unknown.");
      }
      return unwrap(
        api.POST("/post/{post_id}/document-version/{number}/restore", {
          params: { path: { post_id: postId, number } },
          body: { version: currentNumber },
        }),
      );
    },
    onSuccess: async (result) => {
      setConflict(false);
      if (result.version === currentNumber) {
        setConfirming(false);
        setNotice("Already the current content.");
        return;
      }
      setConfirming(false);
      setNotice(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["post", postId] }),
        queryClient.invalidateQueries({
          queryKey: kind === "lorebook" ? ["card"] : ["card", postId],
        }),
        queryClient.invalidateQueries({ queryKey: ["lorebook", postId] }),
        queryClient.invalidateQueries({ queryKey: ["posts"] }),
      ]);
      onRestored();
    },
    onError: (error) => {
      setNotice(null);
      if (asApiError(error).status === 409) {
        setConflict(true);
        setConfirming(false);
        onReloadVersions();
      }
    },
  });

  if (!can?.(DOCUMENT_EDIT_PRIVILEGE)) {
    return null;
  }
  if (currentNumber === undefined || number === currentNumber) {
    return null;
  }

  return (
    <div className="flex flex-col items-start gap-2">
      {confirming ? (
        <div
          role="alertdialog"
          aria-label={`Confirm restore version ${number}`}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              setConfirming(false);
            }
          }}
          className="flex flex-wrap items-center gap-2 rounded-lg border bg-card px-3 py-2 text-sm"
        >
          <span>
            Restore version {number}? It becomes a new current version; nothing is lost.
          </span>
          <div className="flex gap-1.5">
            <Button
              type="button"
              size="sm"
              disabled={restore.isPending}
              onClick={() => restore.mutate()}
            >
              {restore.isPending ? "Restoring…" : "Confirm restore"}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={restore.isPending}
              onClick={() => setConfirming(false)}
            >
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => {
            setNotice(null);
            setConflict(false);
            restore.reset();
            setConfirming(true);
          }}
        >
          Restore
        </Button>
      )}
      {notice ? (
        <p role="status" className="text-muted-foreground text-xs">
          {notice}
        </p>
      ) : null}
      {conflict ? (
        <p role="alert" className="text-destructive text-xs">
          {kind === "lorebook"
            ? "This lorebook changed meanwhile."
            : "This card changed meanwhile."}
        </p>
      ) : restore.isError ? (
        <ApiErrorMessage error={restore.error} />
      ) : null}
    </div>
  );
}
