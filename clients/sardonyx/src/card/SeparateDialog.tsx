import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useBlocker } from "@tanstack/react-router";
import { useId, useState } from "react";
import { asApiError } from "@/api/errors";
import { usePrivileges } from "@/app/privileges";
import { ApiErrorMessage } from "@/components/ApiErrorMessage";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { EDIT_PRIVILEGES } from "@/post/edit";
import { lorebookQuery } from "@/post/queries";
import { ShortField } from "./EntryForm";
import { entriesText, formatNumber } from "./lorebook";
import {
  LorebookChanged,
  LorebookExists,
  NOTHING_DONE,
  type Progress,
  runSeparation,
  type Separation,
} from "./runSeparation";

const BUTTON = "h-auto min-h-10 whitespace-normal md:min-h-8";
const LINK =
  "inline-flex min-h-10 items-center text-link underline-offset-4 hover:underline md:min-h-0";
const NOTE = "text-muted-foreground text-xs";

/** What came of it, to be said on the editor's page. */
export interface Separated {
  newId: number;
  /** the new lorebook's */
  name: string;
  text: string;
}

/** What is being done now. */
function stepText(task: Separation, now: Progress): string {
  const cards = task.cardIds.length;
  if (now.newId === null) {
    return "Making the new lorebook…";
  }
  if (!now.listedAsOld) {
    return "Unlisting the new lorebook…";
  }
  if (now.linked < cards) {
    return `Linking card ${formatNumber(now.linked + 1)} of ${formatNumber(cards)}…`;
  }
  return task.move ? "Taking the entries out of this lorebook…" : "Finishing…";
}

/** What was done before it failed, and what wasn't. */
function partlyText(task: Separation, now: Progress, error: unknown): string {
  const cards = task.cardIds.length;
  const made = !now.listedAsOld
    ? "The new lorebook is made, but it isn\u2019t unlisted yet."
    : cards === 0
      ? "The new lorebook is made."
      : `The new lorebook is made and linked to ${formatNumber(now.linked)} of ${formatNumber(cards)} ${cards === 1 ? "card" : "cards"}.`;
  if (!task.move) {
    return made;
  }
  // without an answer, or with one that doesn't settle it, they may be out
  const { status } = asApiError(error);
  const unsure = now.taking && (status === 0 || status >= 500);
  return `${made} The entries ${unsure ? "may still be" : "are still"} in this lorebook too.`;
}

/** The name of the new lorebook and the cards to link, then the writing. */
export function SeparateDialog({
  id,
  name,
  version,
  move,
  places,
  postFieldNames,
  onClose,
  onSeparated,
  onLoadNewest,
  loading,
  loadError,
  returnFocus,
}: {
  id: number;
  name: string;
  version: number;
  /** or copy */
  move: boolean;
  /** the entries, by their places in the document's list */
  places: ReadonlySet<number>;
  postFieldNames: string;
  /** closed, and nothing was written */
  onClose(): void;
  onSeparated(done: Separated): void;
  onLoadNewest(): void;
  loading: boolean;
  loadError: unknown;
  returnFocus(): void;
}) {
  const linkId = useId();
  const client = useQueryClient();
  const can = usePrivileges();
  const [newName, setNewName] = useState(`${name}, part 2`);
  const [link, setLink] = useState(move);
  const [progress, setProgress] = useState(NOTHING_DONE);
  // the cards that use it now, not when its page was opened
  const cards = useQuery({
    ...lorebookQuery(id),
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const run = useMutation({
    mutationFn: ({ task, from }: { task: Separation; from: Progress }) =>
      runSeparation(client, task, from, setProgress),
    onSettled: (_done, error) => {
      if (error instanceof LorebookExists || error instanceof LorebookChanged) {
        return;
      }
      for (const key of ["lorebook", "card", "post", "posts", "lorebook-cards"]) {
        client.invalidateQueries({ queryKey: [key] });
      }
    },
  });
  const task = run.variables?.task;
  const running = run.isPending;
  useBlocker({
    shouldBlockFn: ({ current, next }) =>
      current.pathname !== next.pathname &&
      !window.confirm("The new lorebook is still being written. Leave all the same?"),
    enableBeforeUnload: true,
    disabled: !running,
  });

  const cardIds = cards.data?.cardIds ?? [];
  const entries = entriesText(places.size);
  const start = (from: Progress, what: Separation) =>
    run.mutate(
      { task: what, from },
      {
        onSuccess: ({ newId }) =>
          onSeparated({
            newId,
            name: what.name,
            text: `${entries} ${move ? "moved" : "copied"} to a new lorebook.`,
          }),
      },
    );
  const submit = () =>
    start(NOTHING_DONE, {
      move,
      id,
      version,
      places,
      name: newName.trim(),
      cardIds: link ? cardIds : [],
      postFieldNames,
      canUnlist: can?.(EDIT_PRIVILEGES.listed) ?? false,
    });

  const { newId } = progress;
  const error = running ? null : run.error;
  const partly =
    task && error && newId !== null
      ? { newId, name: task.name, text: partlyText(task, progress, error) }
      : null;
  const changed = error instanceof LorebookChanged;
  const exists = error instanceof LorebookExists ? error : null;
  const close = () => {
    if (partly) {
      onSeparated(partly);
    } else if (!running && !loading) {
      onClose();
    }
  };
  const ready = !cards.isFetching && cards.data !== undefined;

  return (
    <Dialog open onOpenChange={close}>
      <DialogContent
        showCloseButton={false}
        aria-busy={running}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          returnFocus();
        }}
        className="max-h-[calc(100dvh-2rem)] grid-cols-[minmax(0,1fr)] overflow-y-auto p-4 text-sm md:p-6"
      >
        <DialogTitle className="wrap-anywhere">
          {move ? "Move" : "Copy"} {entries} to a new lorebook
        </DialogTitle>
        {partly ? (
          <>
            <DialogDescription role="status" className="wrap-anywhere text-foreground">
              {partly.text}{" "}
              <Link
                to="/posts/$id"
                params={{ id: String(partly.newId) }}
                className={LINK}
              >
                {partly.name}
              </Link>
            </DialogDescription>
            <ApiErrorMessage error={error} />
            <div className="flex flex-wrap justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                className={BUTTON}
                onClick={close}
              >
                Close
              </Button>
              <Button
                type="button"
                className={BUTTON}
                onClick={() => task && start(progress, task)}
              >
                Try again
              </Button>
            </div>
          </>
        ) : changed ? (
          <>
            <DialogDescription role="alert" className="text-foreground">
              This lorebook was changed meanwhile. Nothing was done.
            </DialogDescription>
            {loadError ? <ApiErrorMessage error={loadError} /> : null}
            <div className="flex flex-wrap justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                className={BUTTON}
                disabled={loading}
                onClick={close}
              >
                Close
              </Button>
              <Button
                type="button"
                className={BUTTON}
                disabled={loading}
                onClick={onLoadNewest}
              >
                {loading ? "Loading…" : "Load the newest version"}
              </Button>
            </div>
          </>
        ) : (
          <form
            className="flex min-w-0 flex-col gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (ready && !running && newName.trim()) {
                submit();
              }
            }}
          >
            <fieldset disabled={running} className="flex min-w-0 flex-col gap-4">
              <ShortField
                label="Name"
                required
                value={newName}
                onChange={(event) => setNewName(event.target.value)}
              />
              {cardIds.length > 0 ? (
                <div className="flex items-start gap-2">
                  <Checkbox
                    id={linkId}
                    className="mt-0.5"
                    checked={link}
                    onCheckedChange={(checked) => setLink(checked === true)}
                  />
                  <label
                    htmlFor={linkId}
                    className="wrap-anywhere min-h-10 min-w-0 flex-1 cursor-pointer md:min-h-0"
                  >
                    Link it to the{" "}
                    {cardIds.length === 1
                      ? "card"
                      : `${formatNumber(cardIds.length)} cards`}{" "}
                    using “{name}”
                  </label>
                </div>
              ) : null}
            </fieldset>
            <DialogDescription className={`${NOTE} wrap-anywhere`}>
              {move && cardIds.length > 0
                ? "With the link, no card loses entries. "
                : null}
              {move
                ? `“${name}” gets a new version without these entries, so this can be undone. `
                : `“${name}” stays as it is. `}
              Scan depth, token budget and tags are copied.
            </DialogDescription>
            {exists ? (
              <p role="alert" className="wrap-anywhere">
                The same lorebook is there already
                {exists.postId === null ? null : (
                  <>
                    :{" "}
                    <Link
                      to="/posts/$id"
                      params={{ id: String(exists.postId) }}
                      className={LINK}
                    >
                      {exists.bookName}
                    </Link>
                  </>
                )}
                . Nothing was written. Another name makes it another lorebook.
              </p>
            ) : error ? (
              <>
                <ApiErrorMessage error={error} />
                <p>“{name}” still has all its entries.</p>
              </>
            ) : null}
            {cards.isError && !cards.isFetching ? (
              <div className="flex flex-col items-start gap-2">
                <ApiErrorMessage error={cards.error} />
                <Button
                  type="button"
                  variant="outline"
                  className={BUTTON}
                  onClick={() => cards.refetch()}
                >
                  Look for its cards again
                </Button>
              </div>
            ) : null}
            <p role="status" className={NOTE}>
              {running && task
                ? stepText(task, progress)
                : cards.isFetching
                  ? "Looking for the cards that use it…"
                  : ""}
            </p>
            <div className="flex flex-wrap justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                className={BUTTON}
                disabled={running}
                onClick={close}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                className={BUTTON}
                disabled={running || !ready || newName.trim() === ""}
              >
                {move ? "Move" : "Copy"}
              </Button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
