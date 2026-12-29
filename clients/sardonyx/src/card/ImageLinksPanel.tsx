import { Link } from "@tanstack/react-router";
import { type ReactNode, useRef, useState } from "react";
import { usePrivileges } from "@/app/privileges";
import { ApiErrorMessage } from "@/components/ApiErrorMessage";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { ArchivedLink, CardImagePost, ImageReference } from "@/post/queries";
import { DOCUMENT_EDIT_PRIVILEGE } from "@/versions/RestoreControl";
import { formatVersionDate } from "@/versions/VersionList";
import { DownloadLogDialog } from "./DownloadLogDialog";
import {
  ARCHIVE_IMAGES_PRIVILEGES,
  failureReason,
  type NamedText,
  offersFor,
  rowCount,
  textsWithAddress,
  textsWithPost,
  truncateMiddle,
} from "./imageLinks";
import type { ImageLinksRun } from "./useImageLinks";

const SITE = new URL(import.meta.env.BASE_URL, document.baseURI);

/** Reading the log of a download. */
const LOG_PRIVILEGE = "posts:edit:typedRelations";

const BUTTON = "h-10 px-3 md:h-7 md:px-2.5 md:text-xs";

const focusOnMount = (element: HTMLElement | null) => element?.focus();

function Thumbnail({ post }: { post: CardImagePost | null | undefined }) {
  if (post?.id == null || !post.thumbnailUrl) {
    return <div aria-hidden className="size-14 shrink-0 rounded-lg border bg-muted" />;
  }
  return (
    // the link in words is beside it
    <Link
      to="/posts/$id"
      params={{ id: String(post.id) }}
      aria-hidden
      tabIndex={-1}
      className="size-14 shrink-0 overflow-hidden rounded-lg border bg-muted"
    >
      <img
        src={new URL(post.thumbnailUrl, SITE).href}
        alt=""
        loading="lazy"
        className="size-full object-cover"
      />
    </Link>
  );
}

function PostLink({ id, children }: { id: number; children: ReactNode }) {
  return (
    <Link
      to="/posts/$id"
      params={{ id: String(id) }}
      className="inline-flex min-h-10 items-center text-link underline-offset-4 hover:underline md:min-h-0"
    >
      {children}
    </Link>
  );
}

function Row({
  post,
  urls,
  places,
  children,
}: {
  post?: CardImagePost | null;
  urls: readonly string[];
  places: readonly string[];
  /** the state */
  children: ReactNode;
}) {
  return (
    <li className="flex items-start gap-3 px-3 py-2.5">
      <Thumbnail post={post} />
      <div className="flex min-w-0 flex-1 flex-col gap-1 md:flex-row md:items-start md:justify-between md:gap-4">
        <div className="flex min-w-0 flex-col gap-0.5 md:flex-1">
          {urls.map((url) => (
            <span
              key={url}
              title={url}
              className="break-all font-mono text-foreground text-xs leading-relaxed"
            >
              {truncateMiddle(url)}
            </span>
          ))}
          {places.length > 0 ? (
            <span className="wrap-anywhere text-muted-foreground text-xs">
              In {places.join(", ")}
            </span>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs md:max-w-[45%] md:justify-end">
          {children}
        </div>
      </div>
    </li>
  );
}

const Muted = ({ children }: { children: ReactNode }) => (
  <span className="text-muted-foreground">{children}</span>
);

function LinkState({
  link,
  onLog,
}: {
  link: ArchivedLink;
  /** opens the log; without it this user can't read it */
  onLog?(opener: HTMLElement): void;
}) {
  if (link.status === "archived") {
    return (
      <>
        <span className="text-ok">Downloaded, not swapped</span>
        {link.post?.id != null ? (
          <PostLink id={link.post.id}>Post {link.post.id}</PostLink>
        ) : (
          <Muted>Post not available</Muted>
        )}
      </>
    );
  }
  if (link.status === "failed") {
    const reason = failureReason(link.reason);
    const tries = link.attempts ?? 0;
    const last = formatVersionDate(link.lastAttemptTime);
    return (
      <>
        {onLog ? (
          <button
            type="button"
            aria-haspopup="dialog"
            aria-label={`Download failed: log of ${link.url}`}
            onClick={(event) => onLog(event.currentTarget)}
            className="inline-flex min-h-10 cursor-pointer items-center rounded-sm text-destructive underline underline-offset-4 outline-none focus-visible:ring-2 focus-visible:ring-ring md:min-h-0"
          >
            Download failed
          </button>
        ) : (
          <span className="text-destructive">Download failed</span>
        )}
        {reason ? <Muted>{reason}</Muted> : null}
        {tries > 0 ? (
          <Muted>
            {tries === 1 ? "1 try" : `${tries} tries`}
            {last ? ` · ${last}` : ""}
          </Muted>
        ) : null}
      </>
    );
  }
  return <Muted>Not downloaded</Muted>;
}

function ReferenceState({ reference }: { reference: ImageReference }) {
  const { id, post } = reference;
  const swapped = (reference.originalUrls?.length ?? 0) > 0;
  const label = swapped ? `Now post ${id}` : `Post ${id}`;
  return (
    <>
      <span className={cn(swapped && "text-ok")}>
        {swapped ? "Swapped" : "From the Library"}
      </span>
      {post && id != null ? (
        <PostLink id={id}>{label}</PostLink>
      ) : (
        <>
          <span>{label}</span>
          <Muted>Post not available</Muted>
        </>
      )}
    </>
  );
}

/**
 * The pictures a card's texts link to, with their states, and the buttons
 * that download them and swap their links for Lithica's own posts. No
 * outside address is loaded here.
 */
export function ImageLinksPanel({
  postId,
  links,
  references,
  untrackedLinks,
  texts,
  run,
  queued,
  confirmation,
  swapDisabled = false,
  onDownload,
  onSwap,
  children,
}: {
  postId: number;
  links: readonly ArchivedLink[];
  references: readonly ImageReference[];
  untrackedLinks: number;
  /** where the links are looked for */
  texts: readonly NamedText[];
  run: ImageLinksRun;
  /** the site is downloading for this card */
  queued: boolean;
  /** asked before a swap, if anything is */
  confirmation?: string;
  swapDisabled?: boolean;
  onDownload(urls: string[]): void;
  /** swaps, after downloading these */
  onSwap(urls: string[]): void;
  /** below the list */
  children?: ReactNode;
}) {
  const can = usePrivileges();
  const [asking, setAsking] = useState(false);
  // the question was taken back: the focus returns to its button
  const [takenBack, setTakenBack] = useState(false);
  // the address whose log is shown, also once it is no longer a failed one
  const [logOf, setLogOf] = useState<string | null>(null);
  const logOpener = useRef<HTMLElement | null>(null);
  const list = useRef<HTMLUListElement>(null);
  const canReadLog = Boolean(can?.(LOG_PRIVILEGE));
  const canDownload = Boolean(can && ARCHIVE_IMAGES_PRIVILEGES.every(can));
  const canSwap = Boolean(can?.(DOCUMENT_EDIT_PRIVILEGE));
  const offers = offersFor(links, { canDownload, canSwap });
  const busy =
    run.phase === "swapping"
      ? "Swapping…"
      : run.phase === "downloading" || queued
        ? "Downloading…"
        : null;
  const buttons = [offers.swap, offers.downloadOnly, offers.retry].filter(
    (one) => one !== null,
  );
  const cancel = () => {
    setAsking(false);
    setTakenBack(true);
  };

  let actions: ReactNode = null;
  if (busy && (canDownload || canSwap)) {
    actions = (
      <>
        <Button type="button" className={BUTTON} disabled>
          {busy}
        </Button>
        {buttons
          .filter((one) => one !== offers.swap)
          .map((one) => (
            <Button
              key={one.label}
              type="button"
              variant="outline"
              className={BUTTON}
              disabled
            >
              {one.label}
            </Button>
          ))}
      </>
    );
  } else if (!busy && asking && offers.swap) {
    const { urls } = offers.swap;
    actions = (
      <div
        role="alertdialog"
        aria-label="Confirm swapping links"
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            cancel();
          }
        }}
        className="flex flex-wrap items-center gap-2 rounded-lg border bg-background px-3 py-2 text-sm"
      >
        <span>{confirmation}</span>
        <div className="flex gap-1.5">
          <Button
            type="button"
            className={BUTTON}
            disabled={swapDisabled}
            onClick={() => {
              setAsking(false);
              setTakenBack(false);
              onSwap(urls);
            }}
          >
            Confirm swap
          </Button>
          <Button
            ref={focusOnMount}
            type="button"
            variant="outline"
            className={BUTTON}
            onClick={cancel}
          >
            Cancel
          </Button>
        </div>
      </div>
    );
  } else if (buttons.length > 0) {
    actions = buttons.map((one) => (
      <Button
        key={one === offers.swap ? "swap" : one.label}
        ref={one === offers.swap && takenBack ? focusOnMount : undefined}
        type="button"
        variant={one === offers.swap ? "default" : "outline"}
        className={BUTTON}
        disabled={one === offers.swap && swapDisabled}
        onClick={() => {
          if (one !== offers.swap) {
            onDownload(one.urls);
          } else if (confirmation) {
            setAsking(true);
          } else {
            onSwap(one.urls);
          }
        }}
      >
        {one.label}
      </Button>
    ));
  }

  return (
    <div className="flex min-w-0 flex-col gap-3">
      {actions ? (
        <div className="flex flex-wrap items-center gap-2">{actions}</div>
      ) : null}
      {run.outcome ? (
        <p
          role={run.outcome.problem ? "alert" : "status"}
          className={cn(
            "text-sm md:text-xs",
            run.outcome.problem ? "text-destructive" : "text-muted-foreground",
          )}
        >
          {run.outcome.text}
        </p>
      ) : null}
      {run.error ? <ApiErrorMessage error={run.error} /> : null}

      {rowCount(links, references) > 0 ? (
        <ul
          ref={list}
          tabIndex={-1}
          aria-label="Image links"
          className="flex flex-col divide-y rounded-xl border bg-background outline-none"
        >
          {links.map((link) => (
            <Row
              key={link.url}
              post={link.post}
              urls={link.url ? [link.url] : []}
              places={link.url ? textsWithAddress(texts, link.url) : []}
            >
              <LinkState
                link={link}
                onLog={
                  canReadLog && link.url
                    ? (opener) => {
                        logOpener.current = opener;
                        setLogOf(link.url ?? null);
                      }
                    : undefined
                }
              />
            </Row>
          ))}
          {references.map((reference) => (
            <Row
              key={`post-${reference.id}`}
              post={reference.post}
              urls={reference.originalUrls ?? []}
              places={reference.id != null ? textsWithPost(texts, reference.id) : []}
            >
              <ReferenceState reference={reference} />
            </Row>
          ))}
        </ul>
      ) : null}

      {untrackedLinks > 0 ? (
        <p className="text-muted-foreground text-sm md:text-xs">
          {untrackedLinks} more links are not tracked (500 at most per card).
        </p>
      ) : null}
      {children}
      {logOf !== null ? (
        <DownloadLogDialog
          postId={postId}
          url={logOf}
          reason={failureReason(links.find((one) => one.url === logOf)?.reason)}
          busy={busy !== null}
          error={run.error}
          onRetry={canDownload ? () => onDownload([logOf]) : undefined}
          onClose={() => setLogOf(null)}
          returnFocus={() => {
            // downloaded meanwhile: its button is gone
            const opener = logOpener.current;
            (opener?.isConnected ? opener : list.current)?.focus();
          }}
        />
      ) : null}
    </div>
  );
}
