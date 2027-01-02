import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { RotateCcw } from "lucide-react";
import {
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { api } from "@/api/client";
import { asApiError, unwrap } from "@/api/errors";
import { usePrivileges } from "@/app/privileges";
import type { SectionPath } from "@/app/sections";
import { ApiErrorMessage } from "@/components/ApiErrorMessage";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import type { LibrarySearch } from "@/library/search";
import {
  changes,
  DELETE_PRIVILEGE,
  type Draft,
  deletedPost,
  draftOf,
  type EditField,
  editableFields,
  listed,
  savedPost,
} from "./edit";
import { PostFields, SAFETY_LABELS } from "./PostFields";
import { type Post, postQuery } from "./queries";
import type { PostSearch } from "./search";

/** Escape, unless something inside (the list of tags) took it first, cancels. */
function escapeCancels(onCancel: () => void) {
  return (event: KeyboardEvent) => {
    if (event.key === "Escape" && !event.defaultPrevented) {
      event.preventDefault();
      onCancel();
    }
  };
}

/** An edit or a delete refused because the post changed since it was read. */
export const isConflict = (error: unknown) => asApiError(error).status === 409;

/**
 * The post was changed by someone else since it was read: what the site
 * said, and a way to read it again.
 */
export function Conflict({
  error,
  onReload,
  reloading,
}: {
  error: unknown;
  onReload(): void;
  reloading: boolean;
}) {
  return (
    <Alert variant="destructive" role="alert">
      <AlertTitle>Changed meanwhile by someone else</AlertTitle>
      <AlertDescription className="flex flex-col items-start gap-2">
        <span>{asApiError(error).description}</span>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={onReload}
          disabled={reloading}
        >
          <RotateCcw />
          Reload
        </Button>
      </AlertDescription>
    </Alert>
  );
}

/** The edit that could not be saved, to be made again by hand on the new post. */
function UnsavedEdits({
  base,
  draft,
  fields,
  onDismiss,
}: {
  base: Post;
  draft: Draft;
  fields: readonly EditField[];
  onDismiss(): void;
}) {
  const changed = changes(base, draft, fields);
  return (
    <section
      aria-label="Your unsaved edits"
      className="flex flex-col gap-2 rounded-xl border border-warn bg-card p-3 text-sm"
    >
      <h3 className="font-semibold">Your unsaved edits</h3>
      <p className="text-muted-foreground">
        The fields below show the post as it is now. What you had changed is here, to
        make again where it still applies:
      </p>
      <dl className="flex flex-col gap-1.5">
        {changed.tags ? (
          <div>
            <dt className="text-muted-foreground text-xs">Tags</dt>
            <dd className="break-words font-mono">
              {changed.tags.join(" ") || "none"}
            </dd>
          </div>
        ) : null}
        {changed.safety ? (
          <div>
            <dt className="text-muted-foreground text-xs">Safety</dt>
            <dd>{SAFETY_LABELS[changed.safety]}</dd>
          </div>
        ) : null}
        {changed.listed !== undefined ? (
          <div>
            <dt className="text-muted-foreground text-xs">Listed</dt>
            <dd>{changed.listed ? "Yes" : "No"}</dd>
          </div>
        ) : null}
        {changed.source !== undefined ? (
          <div>
            <dt className="text-muted-foreground text-xs">Source</dt>
            <dd className="whitespace-pre-wrap break-all">
              {changed.source || "none"}
            </dd>
          </div>
        ) : null}
      </dl>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="self-start"
        onClick={onDismiss}
      >
        Dismiss
      </Button>
    </section>
  );
}

function Editor({
  post,
  fields,
  postFields,
  canCreateTags,
  onDone,
}: {
  post: Post;
  fields: readonly EditField[];
  postFields: string;
  canCreateTags: boolean;
  onDone(): void;
}) {
  const client = useQueryClient();
  const postId = post.id ?? 0;
  // the post the edit is made on: its version goes with the request
  const [base, setBase] = useState(post);
  const [draft, setDraft] = useState(() => draftOf(post));
  // an edit the site refused as made on an older post, kept to be redone
  const [unsaved, setUnsaved] = useState<{ base: Post; draft: Draft } | null>(null);
  const changed = changes(base, draft, fields);
  const dirty = Object.keys(changed).length > 0;
  const form = useRef<HTMLFormElement>(null);

  // opened, the focus goes to the first field: in the order shown, the
  // tags, the chosen safety, the source
  useEffect(() => {
    form.current
      ?.querySelector<HTMLElement>(
        "input[type=text], textarea, [role=radio][aria-checked=true], [role=switch]",
      )
      ?.focus();
  }, []);

  const save = useMutation({
    mutationFn: () =>
      unwrap(
        api.PUT("/post/{post_id}", {
          params: { path: { post_id: String(postId) }, query: { fields: postFields } },
          body: { version: base.version ?? 0, ...changed },
        }),
      ),
    onSuccess: (saved) => {
      savedPost(client, saved, changed);
      onDone();
    },
  });

  const reload = useMutation({
    mutationFn: () =>
      client.fetchQuery({ ...postQuery(postId, postFields), staleTime: 0 }),
    onSuccess: (fresh) => {
      // the post as it is now, in the fields; what the user had, beside them
      setUnsaved({ base, draft });
      setBase(fresh);
      setDraft(draftOf(fresh));
      save.reset();
    },
  });

  return (
    <form
      ref={form}
      aria-label={`Edit post ${postId}`}
      onKeyDown={escapeCancels(onDone)}
      className="flex flex-col gap-3 rounded-md border border-border bg-background p-2.5"
      onSubmit={(event) => {
        event.preventDefault();
        if (dirty && !save.isPending) {
          save.mutate();
        }
      }}
    >
      {unsaved ? (
        <UnsavedEdits
          base={unsaved.base}
          draft={unsaved.draft}
          fields={fields}
          onDismiss={() => setUnsaved(null)}
        />
      ) : null}
      <PostFields
        draft={draft}
        onChange={(part) => setDraft((now) => ({ ...now, ...part }))}
        fields={fields}
        canCreateTags={canCreateTags}
        knownTags={base.tags}
      />
      {save.isError ? (
        isConflict(save.error) ? (
          <Conflict
            error={save.error}
            onReload={() => reload.mutate()}
            reloading={reload.isPending}
          />
        ) : (
          <ApiErrorMessage error={save.error} />
        )
      ) : null}
      {reload.isError ? <ApiErrorMessage error={reload.error} /> : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="submit"
          disabled={!dirty || save.isPending}
          className="h-10 md:h-7 md:text-xs"
        >
          {save.isPending ? "Saving…" : "Save"}
        </Button>
        <Button
          type="button"
          variant="outline"
          onClick={onDone}
          className="h-10 md:h-7 md:text-xs"
        >
          Cancel
        </Button>
        {dirty ? null : (
          <span className="text-muted-foreground text-xs">Nothing changed yet.</span>
        )}
      </div>
    </form>
  );
}

function DeleteConfirmation({
  post,
  name,
  postFields,
  from,
  backTo,
  afterDelete,
  onCancel,
}: {
  post: Post;
  name: string | null;
  postFields: string;
  from: LibrarySearch;
  backTo: SectionPath;
  afterDelete?: { cardId: number; search: PostSearch };
  onCancel(): void;
}) {
  const id = useId();
  const client = useQueryClient();
  const navigate = useNavigate();
  const postId = post.id ?? 0;
  const what = name ? `post ${postId} (${name})` : `post ${postId}`;
  const cancel = useRef<HTMLButtonElement>(null);

  // opened, the focus goes to the safe choice
  useEffect(() => cancel.current?.focus(), []);

  const remove = useMutation({
    mutationFn: () =>
      unwrap(
        api.DELETE("/post/{post_id}", {
          params: { path: { post_id: String(postId) } },
          body: { version: post.version ?? 0 },
        }),
      ),
    onSuccess: async () => {
      // back to the card or section list, then the post out of what is kept
      if (afterDelete) {
        await navigate({
          to: "/posts/$id",
          params: { id: String(afterDelete.cardId) },
          search: afterDelete.search,
        });
      } else {
        await navigate({ to: backTo, search: from });
      }
      deletedPost(client, postId);
    },
  });
  const reload = useMutation({
    mutationFn: () =>
      client.fetchQuery({ ...postQuery(postId, postFields), staleTime: 0 }),
    onSuccess: () => remove.reset(),
  });

  return (
    <section
      role="alertdialog"
      onKeyDown={escapeCancels(onCancel)}
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-text`}
      className="flex flex-col gap-3 rounded-xl border border-destructive bg-card p-4"
    >
      <h3 id={`${id}-title`} className="font-semibold">
        Delete {what}?
      </h3>
      <p id={`${id}-text`} className="text-muted-foreground text-sm">
        The post and its file are deleted from the site. This cannot be undone.
      </p>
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
          variant="destructive"
          disabled={remove.isPending}
          onClick={() => remove.mutate()}
          className="h-10 md:h-8"
        >
          {remove.isPending ? "Deleting…" : `Delete ${what}`}
        </Button>
        <Button
          ref={cancel}
          variant="outline"
          onClick={onCancel}
          className="h-10 md:h-8"
        >
          Cancel
        </Button>
      </div>
    </section>
  );
}

/**
 * Edit and Delete on a post page, as far as this user may: Edit shows the
 * fields their rank can change (a card's or a lorebook's leads to its editor),
 * Delete only with the privilege to delete. Nothing is shown to a user who
 * may do neither.
 */
export function PostActions({
  post,
  name,
  postFields,
  from,
  backTo,
  afterDelete,
  layout = "row",
  onShare,
  beforeEdit,
  edit,
  afterShare,
  beforeDelete,
  deleteLabel,
}: {
  post: Post;
  /** the card's name, for the confirmation of a delete */
  name: string | null;
  postFields: string;
  from: LibrarySearch;
  backTo: SectionPath;
  /** return to this card instead of the section list after deleting */
  afterDelete?: { cardId: number; search: PostSearch };
  /** "row" for media and lorebook posts, "grid" for cards with extra secondary and destructive actions */
  layout?: "row" | "grid";
  /** present when the user may open the Share links dialog from the bar */
  onShare?(): void;
  /** extra secondary button placed before Edit in grid layout (e.g. Export…) */
  beforeEdit?: ReactNode;
  /**
   * The way to the post's own editor, or null for a user who may not edit;
   * left out in row layout, Edit opens the small form
   */
  edit?: ReactNode;
  /** extra secondary button placed after Share in grid layout (e.g. Replace file…) */
  afterShare?: ReactNode;
  /** extra destructive control placed before Delete in grid layout (e.g. Delete original…) */
  beforeDelete?: ReactNode;
  /** visible label for the delete link in grid layout */
  deleteLabel?: string;
}) {
  const can = usePrivileges();
  const fields = layout === "row" && edit === undefined ? editableFields(can) : [];
  const canDelete = can?.(DELETE_PRIVILEGE) ?? false;
  const [open, setOpen] = useState<"edit" | "delete" | null>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const deleteButton = useRef<HTMLButtonElement>(null);
  // closed, the focus goes back to the button that opened it
  const returnTo = useRef<"edit" | "delete" | null>(null);
  useEffect(() => {
    if (open === null && returnTo.current) {
      (returnTo.current === "edit" ? editButton : deleteButton).current?.focus();
      returnTo.current = null;
    }
  }, [open]);
  const close = (which: "edit" | "delete") => {
    returnTo.current = which;
    setOpen(null);
  };
  const hasSecondary = Boolean(
    beforeEdit || edit || fields.length || onShare || afterShare,
  );
  const hasDestructive = Boolean(beforeDelete || canDelete);
  if (!hasSecondary && !hasDestructive) {
    return null;
  }
  const showBar = open === null;
  const actionBtn =
    "h-10 min-w-0 flex-1 rounded-md border-control-border bg-transparent px-2 text-sm md:h-[26px] md:text-xs dark:border-control-border dark:bg-transparent";
  return (
    <div className="flex flex-col gap-1.5">
      {showBar && layout === "grid" ? (
        <>
          {hasSecondary ? (
            <div className="grid grid-cols-2 gap-1.5">
              {beforeEdit}
              {edit}
              {onShare ? (
                <Button
                  type="button"
                  variant="outline"
                  className={actionBtn}
                  onClick={onShare}
                >
                  Share
                </Button>
              ) : null}
              {afterShare}
            </div>
          ) : null}
          {hasDestructive ? (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              {beforeDelete}
              {canDelete ? (
                <button
                  ref={deleteButton}
                  type="button"
                  aria-label="Delete post"
                  className="inline-flex min-h-10 cursor-pointer items-center border-0 bg-transparent p-0 text-destructive text-sm underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-ring md:min-h-[22px] md:text-xs"
                  onClick={() => setOpen("delete")}
                >
                  {deleteLabel ?? "Delete post"}
                </button>
              ) : null}
            </div>
          ) : null}
        </>
      ) : showBar ? (
        <div className="flex gap-1.5">
          {edit}
          {fields.length ? (
            <Button
              ref={editButton}
              type="button"
              variant="outline"
              aria-label={`Edit ${listed(fields)}`}
              className={actionBtn}
              onClick={() => setOpen("edit")}
            >
              Edit
            </Button>
          ) : null}
          {onShare ? (
            <Button
              type="button"
              variant="outline"
              className={actionBtn}
              onClick={onShare}
            >
              Share
            </Button>
          ) : null}
          {canDelete ? (
            <Button
              ref={deleteButton}
              type="button"
              variant="outline"
              aria-label="Delete post"
              className={`${actionBtn} text-destructive hover:text-destructive`}
              onClick={() => setOpen("delete")}
            >
              Delete
            </Button>
          ) : null}
        </div>
      ) : null}
      {open === "edit" ? (
        <Editor
          key={post.id}
          post={post}
          fields={fields}
          postFields={postFields}
          canCreateTags={can?.("tags:create") ?? false}
          onDone={() => close("edit")}
        />
      ) : null}
      {open === "delete" ? (
        <DeleteConfirmation
          post={post}
          name={name}
          postFields={postFields}
          from={from}
          backTo={backTo}
          afterDelete={afterDelete}
          onCancel={() => close("delete")}
        />
      ) : null}
    </div>
  );
}
