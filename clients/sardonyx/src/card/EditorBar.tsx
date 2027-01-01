import { useMutation } from "@tanstack/react-query";
import type { ReactNode, Ref } from "react";
import { useNsfwNamesHidden } from "@/app/nsfw";
import { useDocumentTitle } from "@/app/title";
import { ApiErrorMessage } from "@/components/ApiErrorMessage";
import { Button } from "@/components/ui/button";
import type { Post } from "@/post/queries";

const KEEPING = {
  kept: "Draft kept in this browser",
  waiting: "Unsaved changes",
  refused: "Draft can\u2019t be kept in this browser",
} as const;

const DATE = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short" });

const BAR_BUTTON = "h-10 px-3 md:h-7 md:text-xs";

/** The bar over an editor's tabs, always in view: its state, the way back, Save. */
export function EditorBar({
  title,
  state,
  back,
  canDiscard,
  onDiscard,
  saveButton,
  canSave,
  saving,
  onSave,
  children,
}: {
  title: string;
  /** where the unsaved changes are; null without any */
  state: keyof typeof KEEPING | null;
  /** the link back to the post */
  back: ReactNode;
  canDiscard: boolean;
  /** once confirmed */
  onDiscard(): void;
  saveButton: Ref<HTMLButtonElement>;
  canSave: boolean;
  saving: boolean;
  onSave(): void;
  /** what there is to say, in the bar so that it is seen from anywhere */
  children?: ReactNode;
}) {
  return (
    <div className="sticky top-0 z-30 -mx-4 flex flex-wrap items-center gap-x-3 gap-y-1.5 border-border border-b bg-background px-4 py-2">
      <div className="flex min-w-0 flex-1 basis-60 items-baseline gap-2">
        <h1 className="min-w-0 truncate font-semibold text-base">{title}</h1>
        <span role="status" className="shrink-0 text-muted-foreground text-xs">
          {state ? KEEPING[state] : "No changes"}
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <Button asChild variant="ghost" className={BAR_BUTTON}>
          {back}
        </Button>
        <Button
          type="button"
          variant="outline"
          className={BAR_BUTTON}
          disabled={!canDiscard}
          onClick={() => window.confirm("Discard your changes?") && onDiscard()}
        >
          Discard changes
        </Button>
        <Button
          ref={saveButton}
          type="button"
          className={BAR_BUTTON}
          disabled={!canSave}
          onClick={onSave}
        >
          {saving ? "Saving…" : "Save"}
        </Button>
      </div>
      {children}
    </div>
  );
}

/** Why saving or discarding failed, and what was saved all the same. */
export function SaveErrors({
  save,
  partly,
  discard,
}: {
  save: unknown;
  partly: string | null;
  discard: unknown;
}) {
  return save || discard ? (
    <div className="flex max-h-[50vh] w-full flex-col gap-2 overflow-auto">
      {save ? (
        <>
          <ApiErrorMessage error={save} />
          {partly ? <p>{partly}</p> : null}
        </>
      ) : null}
      {discard ? <ApiErrorMessage error={discard} /> : null}
    </div>
  ) : null;
}

/** What was just taken away, with the way back. */
export function UndoNotice({
  button,
  disabled,
  onUndo,
  children,
}: {
  button: Ref<HTMLButtonElement>;
  disabled: boolean;
  onUndo(): void;
  children: ReactNode;
}) {
  return (
    <p role="status" className="flex w-full items-center gap-2 text-xs">
      {children}
      <Button
        ref={button}
        type="button"
        variant="outline"
        disabled={disabled}
        className="h-10 border-control-border px-2.5 md:h-6 md:text-xs"
        onClick={onUndo}
      >
        Undo
      </Button>
    </p>
  );
}

/** When the unsaved changes are from, and whether to go on with them. */
export function KeptChoice({
  time,
  onKeep,
  onDiscard,
}: {
  time: number;
  onKeep(): Promise<void>;
  onDiscard(): void;
}) {
  const keep = useMutation({ mutationFn: onKeep });
  return (
    <>
      <p className="text-sm">
        You have unsaved changes from{" "}
        <time dateTime={new Date(time).toISOString()}>{DATE.format(time)}</time>.
      </p>
      {keep.isError ? <ApiErrorMessage error={keep.error} /> : null}
      <div className="flex flex-wrap gap-1.5">
        <Button
          type="button"
          className={BAR_BUTTON}
          disabled={keep.isPending}
          onClick={() => keep.mutate()}
        >
          Keep editing
        </Button>
        <Button
          type="button"
          variant="outline"
          className={BAR_BUTTON}
          disabled={keep.isPending}
          onClick={onDiscard}
        >
          Discard them
        </Button>
      </div>
    </>
  );
}

/** Unsaved changes were kept: go on with them, or not. Nothing of them is shown. */
export function KeptDraft({
  id,
  name,
  hiddenName,
  post,
  time,
  onKeep,
  onDiscard,
}: {
  id: number;
  name: string | null | undefined;
  /** said in its place while the site hides it */
  hiddenName: string;
  post: Post;
  time: number;
  onKeep(): Promise<void>;
  onDiscard(): void;
}) {
  const shown = useNsfwNamesHidden(post) ? hiddenName : name;
  const title = `Edit ${shown || `post ${id}`}`;
  useDocumentTitle(title);
  return (
    <>
      <h1 className="pt-2 font-semibold text-base">{title}</h1>
      <KeptChoice time={time} onKeep={onKeep} onDiscard={onDiscard} />
    </>
  );
}
