import { queryOptions, useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { api } from "@/api/client";
import { unwrap } from "@/api/errors";
import { ApiErrorMessage } from "@/components/ApiErrorMessage";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import type { DownloadAttempt } from "@/post/queries";
import { CopyTextButton } from "@/text/CardText";
import {
  attemptReason,
  attemptTitle,
  logText,
  NO_LOG,
  sentence,
  stepName,
  stepNote,
  stepResult,
  stepTime,
} from "./downloadLog";

const logQuery = (postId: number) =>
  queryOptions({
    queryKey: ["card-download-log", postId],
    queryFn: ({ signal }) =>
      unwrap(
        api.GET("/modules/cards/post/{post_id}/archived-links/log", {
          params: { path: { post_id: String(postId) } },
          signal,
        }),
      ),
    // read anew each time it is opened
    staleTime: 0,
    gcTime: 0,
  });

function Attempt({ attempt }: { attempt: DownloadAttempt }) {
  return (
    <li className="flex flex-col gap-1 py-3 first:pt-0">
      <h3 className="font-semibold text-sm">{attemptTitle(attempt)}</h3>
      {attempt.steps?.length ? (
        <ol className="flex flex-col gap-1">
          {attempt.steps.map((step, i) => {
            const note = stepNote(step);
            return (
              <li
                // biome-ignore lint/suspicious/noArrayIndexKey: a log's steps repeat and never move
                key={i}
                className="grid grid-cols-[6rem_minmax(0,1fr)_auto] gap-x-2"
              >
                <span className="text-muted-foreground">{stepName(step)}</span>
                <span
                  className={cn(
                    "wrap-anywhere",
                    step.result !== "ok" && "text-destructive",
                  )}
                >
                  {stepResult(step)}
                </span>
                <span className="text-muted-foreground">{stepTime(step)}</span>
                {note ? <span className="col-span-2 col-start-2">{note}</span> : null}
              </li>
            );
          })}
        </ol>
      ) : (
        <p>{attemptReason(attempt)}</p>
      )}
    </li>
  );
}

/** What the site has on record of downloading one address, the newest first. */
export function DownloadLogDialog({
  postId,
  url,
  reason,
  busy,
  error,
  onRetry,
  onClose,
  returnFocus,
}: {
  postId: number;
  url: string;
  /** the rough reason it failed, for an address without a log */
  reason: string | null;
  /** a download is going on */
  busy: boolean;
  /** why the last one could not be asked for */
  error: unknown;
  /** downloads this address; without it this user can't */
  onRetry?(): void;
  onClose(): void;
  returnFocus(): void;
}) {
  const log = useQuery(logQuery(postId));
  const { refetch } = log;
  const [tried, setTried] = useState(false);
  const wasBusy = useRef(busy);
  useEffect(() => {
    if (wasBusy.current && !busy) {
      void refetch();
    }
    wasBusy.current = busy;
  }, [busy, refetch]);
  const attempts = log.data?.links?.find((one) => one.url === url)?.attempts ?? [];
  const tool = "h-10 px-3 md:h-7 md:text-xs";
  return (
    <Dialog open onOpenChange={(open) => open || onClose()}>
      <DialogContent
        showCloseButton={false}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          returnFocus();
        }}
        className="flex max-h-[85dvh] flex-col gap-3 p-4 text-sm"
      >
        <DialogTitle className="text-base">Download log</DialogTitle>
        <DialogDescription className="max-h-24 shrink-0 overflow-auto break-all font-mono text-xs">
          {url}
        </DialogDescription>
        <section
          aria-label="Attempts"
          // biome-ignore lint/a11y/noNoninteractiveTabindex: scrolled with the keyboard
          tabIndex={0}
          className="min-h-0 flex-1 overflow-y-auto border-border border-y py-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring md:text-xs"
        >
          {log.isPending ? (
            <p className="text-muted-foreground">Loading the log…</p>
          ) : log.isError ? (
            <ApiErrorMessage error={log.error} />
          ) : attempts.length > 0 ? (
            <ol className="flex flex-col divide-y">
              {attempts.map((attempt) => (
                <Attempt key={attempt.time} attempt={attempt} />
              ))}
            </ol>
          ) : (
            <>
              {reason ? <p>{sentence(reason)}</p> : null}
              <p className="text-muted-foreground">{NO_LOG}</p>
            </>
          )}
        </section>
        {tried && error ? <ApiErrorMessage error={error} /> : null}
        <div className="flex flex-wrap items-center gap-2">
          {log.isSuccess ? (
            <CopyTextButton
              label="Copy log"
              caption="Copy log"
              text={logText(url, attempts, reason)}
            />
          ) : null}
          {onRetry ? (
            <Button
              type="button"
              variant="outline"
              className={tool}
              disabled={busy}
              onClick={() => {
                setTried(true);
                onRetry();
              }}
            >
              {busy ? "Downloading…" : "Try again"}
            </Button>
          ) : null}
          <Button
            type="button"
            variant="outline"
            className={cn(tool, "ml-auto")}
            onClick={onClose}
          >
            Close
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
