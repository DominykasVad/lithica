import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RefreshCw, Trash2 } from "lucide-react";
import { type KeyboardEvent, useEffect, useId, useRef, useState } from "react";
import { api } from "@/api/client";
import { unwrap } from "@/api/errors";
import { usePrivileges } from "@/app/privileges";
import { ApiErrorMessage } from "@/components/ApiErrorMessage";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatSize } from "@/lib/format";
import { Conflict, isConflict } from "./PostActions";
import { type Post, postQuery } from "./queries";

export const DELETE_FILE_PRIVILEGE = "posts:delete:file";

function normalizeName(value: string): string {
  return value.trim().normalize("NFC");
}

function DeleteOriginalPanel({
  post,
  postFields,
  hideNames,
  onCancel,
  onDeleted,
}: {
  post: Post;
  postFields: string;
  hideNames: boolean;
  onCancel(): void;
  onDeleted(): void;
}) {
  const id = useId();
  const postId = post.id ?? 0;
  const client = useQueryClient();
  const cancelRef = useRef<HTMLButtonElement>(null);
  const [typed, setTyped] = useState("");

  useEffect(() => {
    cancelRef.current?.focus();
  }, []);

  const preview = useQuery({
    queryKey: ["card", postId, "file-deletion"],
    queryFn: ({ signal }) =>
      unwrap(
        api.GET("/modules/cards/post/{post_id}/file/deletion", {
          params: { path: { post_id: String(postId) } },
          signal,
        }),
      ),
    gcTime: 0,
    staleTime: 0,
  });

  const remove = useMutation({
    mutationFn: () => {
      if (!preview.data) {
        throw new Error("Deletion preview is not loaded.");
      }
      return unwrap(
        api.DELETE("/modules/cards/post/{post_id}/file", {
          params: { path: { post_id: String(postId) }, query: { fields: postFields } },
          body: {
            version: preview.data.version ?? post.version ?? 0,
            confirmName: typed,
          },
        }),
      );
    },
    onSuccess: async () => {
      onDeleted();
      await Promise.all([
        client.refetchQueries({ queryKey: ["post", postId, postFields] }),
        client.refetchQueries({ queryKey: ["card", postId] }),
        client.refetchQueries({ queryKey: ["post", postId, "document-versions"] }),
        client.invalidateQueries({ queryKey: ["posts"] }),
      ]);
    },
  });

  const reload = useMutation({
    mutationFn: async () => {
      await Promise.all([
        client.fetchQuery({ ...postQuery(postId, postFields), staleTime: 0 }),
        preview.refetch(),
      ]);
    },
    onSuccess: () => remove.reset(),
  });

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape" && !event.defaultPrevented && !remove.isPending) {
      event.preventDefault();
      onCancel();
    }
  };

  const data = preview.data;
  const blockers = data?.blockers ?? [];
  const confirmName = data?.confirmName ?? "";
  const fileSize = data?.fileSize ?? 0;
  const lostCardData = data?.lost?.cardData ?? 0;
  const lostFiles = data?.lost?.files ?? 0;
  const nameMatches =
    data !== undefined &&
    confirmName !== "" &&
    normalizeName(typed) === normalizeName(confirmName);
  const canDelete =
    data !== undefined && blockers.length === 0 && nameMatches && !remove.isPending;

  return (
    <section
      role="alertdialog"
      onKeyDown={onKeyDown}
      aria-labelledby={`${id}-title`}
      aria-describedby={data ? `${id}-description` : undefined}
      className="flex w-full flex-col gap-3 rounded-md border border-destructive bg-background p-3 text-sm md:text-xs"
    >
      <h3 id={`${id}-title`} className="font-semibold text-base">
        Delete the original file?
      </h3>

      {preview.isPending ? (
        <p className="text-muted-foreground">Checking the original file…</p>
      ) : preview.isError ? (
        <ApiErrorMessage error={preview.error} />
      ) : data ? (
        <>
          <p className="text-muted-foreground">
            File:{" "}
            <span className="font-medium text-foreground">
              {(data.format ?? "").toUpperCase()}
            </span>{" "}
            ({formatSize(fileSize)})
          </p>

          <div id={`${id}-description`} className="flex flex-col gap-3">
            <div className="flex flex-col gap-1">
              <p className="font-medium">What is lost:</p>
              <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
                <li>The original file ({formatSize(fileSize)})</li>
                {lostCardData > 0 ? (
                  <li>
                    {lostCardData} other card data in the file (often an older-format
                    copy)
                  </li>
                ) : null}
                {lostFiles > 0 ? (
                  <li>{lostFiles} embedded files that weren&rsquo;t kept as images</li>
                ) : null}
              </ul>
            </div>

            <p className="text-muted-foreground">
              What stays: the card&rsquo;s data and versions, its images, tags and
              relations, and the file&rsquo;s checksum (uploading the file again is
              refused as a duplicate).
            </p>
          </div>

          {blockers.length > 0 ? (
            <Alert>
              <AlertDescription className="flex flex-col items-start gap-2">
                {blockers.includes("images-not-read") ? (
                  <span>
                    The card&rsquo;s images are still being read from its file.
                  </span>
                ) : (
                  <span>The original file cannot be deleted right now.</span>
                )}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={preview.isFetching}
                  onClick={() => {
                    void preview.refetch();
                  }}
                >
                  <RefreshCw />
                  Check again
                </Button>
              </AlertDescription>
            </Alert>
          ) : null}

          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${id}-confirm`}>
              {hideNames ? "Type the card's name" : `Type "${confirmName}" to confirm`}
            </Label>
            <Input
              id={`${id}-confirm`}
              value={typed}
              disabled={remove.isPending}
              onChange={(event) => setTyped(event.target.value)}
              autoComplete="off"
              className="h-10 text-base md:h-8 md:text-xs"
            />
          </div>
        </>
      ) : null}

      {remove.isError ? (
        isConflict(remove.error) ? (
          <Conflict
            error={remove.error}
            onReload={() => reload.mutate()}
            reloading={reload.isPending}
          />
        ) : (
          <ApiErrorMessage error={remove.error} />
        )
      ) : null}
      {reload.isError ? <ApiErrorMessage error={reload.error} /> : null}

      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="destructive"
          disabled={!canDelete}
          onClick={() => remove.mutate()}
          className="h-10 md:h-7 md:text-xs"
        >
          {remove.isPending ? "Deleting…" : "Delete the original"}
        </Button>
        <Button
          ref={cancelRef}
          type="button"
          variant="outline"
          disabled={remove.isPending}
          onClick={onCancel}
          className="h-10 md:h-7 md:text-xs"
        >
          Cancel
        </Button>
      </div>
    </section>
  );
}

export function CardFileDelete({
  post,
  postFields,
  hideNames,
  onDeleted,
  compact = false,
}: {
  post: Post;
  postFields: string;
  hideNames: boolean;
  onDeleted(): void;
  compact?: boolean;
}) {
  const can = usePrivileges();
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const shouldReturnFocus = useRef(false);

  useEffect(() => {
    if (!open && shouldReturnFocus.current) {
      triggerRef.current?.focus();
      shouldReturnFocus.current = false;
    }
  }, [open]);

  if (!post.contentUrl || !can?.(DELETE_FILE_PRIVILEGE)) {
    return null;
  }

  if (open) {
    return (
      <DeleteOriginalPanel
        post={post}
        postFields={postFields}
        hideNames={hideNames}
        onCancel={() => {
          shouldReturnFocus.current = true;
          setOpen(false);
        }}
        onDeleted={() => {
          setOpen(false);
          onDeleted();
        }}
      />
    );
  }

  if (compact) {
    return (
      <button
        ref={triggerRef}
        type="button"
        className="inline-flex min-h-10 cursor-pointer items-center border-0 bg-transparent p-0 text-destructive text-sm underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-ring md:min-h-[22px] md:text-xs"
        onClick={() => setOpen(true)}
      >
        Delete the original…
      </button>
    );
  }

  return (
    <Button
      ref={triggerRef}
      type="button"
      variant="ghost"
      className="h-11 rounded-xl text-destructive hover:text-destructive"
      onClick={() => setOpen(true)}
    >
      <Trash2 />
      Delete the original…
    </Button>
  );
}
