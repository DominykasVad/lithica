import { useQuery } from "@tanstack/react-query";
import { Link, useBlocker } from "@tanstack/react-router";
import { FileUp, RotateCcw, X } from "lucide-react";
import { type DragEvent, useEffect, useId, useRef, useState } from "react";
import { api } from "@/api/client";
import { unwrap } from "@/api/errors";
import { infoQuery, useHasCards } from "@/app/info";
import { uploadRank, useCanUpload, usePrivileges } from "@/app/privileges";
import { useAuth } from "@/auth/AuthProvider";
import { ARCHIVE_IMAGES_PRIVILEGES } from "@/card/CardImageLinksTab";
import { ApiErrorMessage } from "@/components/ApiErrorMessage";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { cn } from "@/lib/utils";
import { CompletionInput } from "@/search/CompletionInput";
import { type AskedCard, lookUpTags, readCards } from "./askTags";
import { CardTagsDialog } from "./CardTagsDialog";
import { cardSaysNsfw } from "./cardTags";
import { formatBytes, refusal } from "./files";
import { type Batch, type Outcome, send } from "./send";
import { type Choice, makeChoice } from "./tagChoice";

/** Files sent at the same time. */
export const PARALLEL = 2;
/** The tag a NSFW post carries when the site does not say (`nsfwTag` of GET /info). */
export const DEFAULT_NSFW_TAG = "nsfw";

const SAFETIES = ["safe", "sketchy", "unsafe"] as const;
const SAFETY_LABELS = { safe: "Safe", sketchy: "Sketchy", unsafe: "Unsafe" } as const;

type Step = "ready" | "waiting" | "uploading" | "creating" | "done";

interface Item {
  id: number;
  file: File;
  /** why the site would surely refuse it: it is not sent */
  refused: string | null;
  nsfw: boolean;
  /** the card's own tags say NSFW: the site tags it so in any case, so the box is held */
  cardNsfw: boolean;
  step: Step;
  /** share of the file sent, 0 to 1 */
  sent: number;
  /** the card's own tags left out of its post, as chosen before the upload */
  skip?: string[];
  /** whether to queue archiving of linked pictures once the card post is created */
  archiveLinkedPictures?: boolean;
  /** true when the archive request itself failed after the post was created */
  archiveFailed?: boolean;
  outcome?: Outcome;
}

/** The files about to be sent, while the tags of the cards among them are asked. */
interface Asking {
  ids: ReadonlySet<number>;
  /** what the dialog shows; null: still finding out, or nothing to ask */
  dialog: {
    cards: AskedCard[];
    unreadable: string[];
    unreadableIds: ReadonlySet<number>;
    choice: Choice | null;
    error: unknown;
    canArchive: boolean;
  } | null;
  busy: boolean;
}

/**
 * The tags a file is sent with: the batch's, with the site's NSFW tag as
 * its box says.
 */
export function tagsFor(batchTags: string, nsfw: boolean, nsfwTag: string): string[] {
  const names = batchTags
    .split(/\s+/)
    .filter(Boolean)
    .filter((name) => name.toLowerCase() !== nsfwTag.toLowerCase());
  const unique = names.filter((name, i) => names.indexOf(name) === i);
  return nsfw ? [...unique, nsfwTag] : unique;
}

let nextId = 1;

function Progress({ item }: { item: Item }) {
  const label =
    item.step === "waiting"
      ? "Waiting"
      : item.step === "creating"
        ? "Making the post…"
        : `Sending, ${Math.round(item.sent * 100)}%`;
  return (
    <div className="flex min-w-40 flex-1 flex-col gap-1">
      <div
        role="progressbar"
        aria-label={`${item.file.name}: ${label}`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(item.sent * 100)}
        className="h-2 overflow-hidden rounded-full bg-muted"
      >
        <div
          className="h-full rounded-full bg-primary transition-[width]"
          style={{ width: `${item.step === "creating" ? 100 : item.sent * 100}%` }}
        />
      </div>
      <span className="text-muted-foreground text-xs">{label}</span>
    </div>
  );
}

function Result({
  outcome,
  archiveFailed,
  onRetry,
}: {
  outcome: Outcome;
  archiveFailed?: boolean;
  onRetry(): void;
}) {
  switch (outcome.kind) {
    case "created": {
      const { post } = outcome;
      const card = post.card;
      return (
        <div className="flex flex-col gap-0.5">
          <span className="font-medium text-ok">
            Created:{" "}
            <Link
              to="/posts/$id"
              params={{ id: String(post.id) }}
              className="text-link underline"
            >
              {card?.name ? card.name : `post ${post.id}`}
            </Link>
          </span>
          {card ? (
            <span className="text-muted-foreground text-xs">
              Card {card.spec?.toUpperCase()}, {card.format?.toUpperCase()},{" "}
              {card.greetingCount ?? 0} greeting{card.greetingCount === 1 ? "" : "s"},{" "}
              {card.lorebookEntryCount
                ? `lorebook of ${card.lorebookEntryCount} entries`
                : "no lorebook"}
            </span>
          ) : null}
          {archiveFailed ? (
            <span className="text-warn text-xs">
              Linked pictures weren&rsquo;t downloaded; you can download them from the
              card&rsquo;s Image links tab.
            </span>
          ) : null}
        </div>
      );
    }
    case "duplicate":
      return (
        <span className="font-medium text-warn">
          Already on the site:{" "}
          <Link
            to="/posts/$id"
            params={{ id: String(outcome.postId) }}
            className="text-link underline"
          >
            post {outcome.postId}
          </Link>
        </span>
      );
    case "refused":
      return (
        <div className="flex flex-col">
          <span className="font-medium text-destructive">
            Refused: {outcome.error.title}
          </span>
          <span className="text-muted-foreground text-sm">
            {outcome.error.description}
          </span>
        </div>
      );
    case "failed":
    case "cancelled":
      return (
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium text-destructive">
            {outcome.kind === "cancelled"
              ? "Cancelled"
              : `Not sent: ${outcome.error.description}`}
          </span>
          <Button variant="outline" size="sm" onClick={onRetry}>
            <RotateCcw />
            Try again
          </Button>
        </div>
      );
  }
}

/** Where uploading is not for this user: why, and what to do. */
function NotAllowed() {
  const { user } = useAuth();
  const info = useQuery(infoQuery);
  const rank = uploadRank(info.data?.config?.privileges);
  return (
    <main className="mx-auto flex max-w-3xl flex-col gap-3 px-4 py-6 sm:px-8">
      <h1 className="font-semibold text-3xl">Upload</h1>
      {user === null ? (
        <p>
          Uploading needs an account.{" "}
          <Link
            to="/login"
            search={{ redirect: "/upload" }}
            className="text-link underline"
          >
            Log in
          </Link>{" "}
          to upload.
        </p>
      ) : (
        <p>
          Your account cannot upload on this site
          {rank && rank !== "nobody" ? `: that takes the rank ${rank} or higher` : ""}.
        </p>
      )}
    </main>
  );
}

/**
 * `/upload`: files to post, one or many, with the batch's safety and tags
 * and a NSFW box per file; sent {PARALLEL} at a time, each with its
 * progress, and each with what became of it.
 */
export function UploadPage() {
  const allowed = useCanUpload();
  if (allowed === null) {
    return (
      <main className="mx-auto max-w-[1360px] px-4 py-6 sm:px-8">
        <p className="text-muted-foreground">Loading…</p>
      </main>
    );
  }
  return allowed ? <Uploader /> : <NotAllowed />;
}

function Uploader() {
  const info = useQuery(infoQuery);
  const hasCards = useHasCards();
  const can = usePrivileges();
  const canArchive = Boolean(
    hasCards && can && ARCHIVE_IMAGES_PRIVILEGES.every((name) => can(name)),
  );
  const nsfwTag = info.data?.nsfwTag || DEFAULT_NSFW_TAG;
  const id = useId();
  const picker = useRef<HTMLInputElement>(null);
  const [safety, setSafety] = useState<Batch["safety"]>("safe");
  const [tags, setTags] = useState("");
  const [items, setItems] = useState<Item[]>([]);
  const [dragging, setDragging] = useState(false);
  const [asking, setAsking] = useState<Asking | null>(null);
  const lookup = useRef<AbortController>(null);
  const uploadButton = useRef<HTMLButtonElement>(null);
  const running = useRef(new Map<number, AbortController>());

  const update = (itemId: number, change: Partial<Item>) =>
    setItems((current) =>
      current.map((item) => (item.id === itemId ? { ...item, ...change } : item)),
    );

  const add = (files: FileList | File[]) => {
    const added: Item[] = [...files].map((file) => ({
      id: nextId++,
      file,
      refused: refusal(file, info.data?.maxUploadSize, info.data?.acceptedTypes),
      nsfw: false,
      cardNsfw: false,
      step: "ready",
      sent: 0,
    }));
    setItems((current) => [...current, ...added]);
    for (const item of added) {
      // a site without cards reads no card, and tags nothing by it
      if (item.refused || !hasCards) {
        continue;
      }
      // what the card itself says; it wins over a box unchecked meanwhile
      cardSaysNsfw(item.file, nsfwTag).then((nsfw) => {
        if (nsfw) {
          update(item.id, { nsfw: true, cardNsfw: true });
        }
      });
    }
  };

  const busy = items.some((item) =>
    ["waiting", "uploading", "creating"].includes(item.step),
  );
  const started = items.some((item) => item.step !== "ready");

  // leaving while files are on their way asks first (in the app, and the tab)
  useBlocker({
    shouldBlockFn: () =>
      !window.confirm("Files are still being uploaded. Leave and stop them?"),
    enableBeforeUnload: () => busy,
    disabled: !busy,
  });

  // the next waiting files, {PARALLEL} at a time
  // biome-ignore lint/correctness/useExhaustiveDependencies: started from the items' steps
  useEffect(() => {
    const active = items.filter(
      (item) => item.step === "uploading" || item.step === "creating",
    );
    const waiting = items.filter((item) => item.step === "waiting");
    for (const item of waiting.slice(0, Math.max(0, PARALLEL - active.length))) {
      if (running.current.has(item.id)) {
        continue;
      }
      const controller = new AbortController();
      running.current.set(item.id, controller);
      update(item.id, { step: "uploading", sent: 0 });
      send(
        item.file,
        {
          safety,
          tags: tagsFor(tags, item.nsfw, nsfwTag),
          skipAutoTags: item.skip,
        },
        {
          signal: controller.signal,
          cards: hasCards,
          onProgress: (sent) => update(item.id, { sent }),
          onCreating: () => update(item.id, { step: "creating", sent: 1 }),
        },
      ).then((outcome) => {
        running.current.delete(item.id);
        update(item.id, { step: "done", outcome });
        if (
          outcome.kind === "created" &&
          item.archiveLinkedPictures &&
          outcome.post.card &&
          outcome.post.id != null
        ) {
          void unwrap(
            api.POST("/modules/cards/post/{post_id}/archive", {
              params: { path: { post_id: String(outcome.post.id) } },
              body: { retryFailed: true },
            }),
          ).catch(() => {
            update(item.id, { archiveFailed: true });
          });
        }
      });
    }
  }, [items]);

  // nothing goes on in the background once the page is gone
  useEffect(() => {
    const controllers = running.current;
    return () => {
      lookup.current?.abort();
      for (const controller of controllers.values()) {
        controller.abort();
      }
    };
  }, []);

  const sendable = items.filter((item) => item.step === "ready" && !item.refused);

  /** Send these files, each card without the tags left out for it. */
  const start = (
    ids: ReadonlySet<number>,
    skip?: Map<number, string[]>,
    archiveIds?: ReadonlySet<number>,
  ) => {
    lookup.current?.abort();
    setAsking(null);
    setItems((current) =>
      current.map((item) =>
        ids.has(item.id)
          ? {
              ...item,
              step: "waiting",
              skip: skip?.get(item.id),
              archiveLinkedPictures: archiveIds?.has(item.id) ?? false,
              archiveFailed: false,
            }
          : item,
      ),
    );
  };

  /** Ask the site for the cards' tags, then the user, if there is a choice. */
  const ask = async (
    ids: ReadonlySet<number>,
    read: {
      cards: AskedCard[];
      unreadable: string[];
      unreadableIds: ReadonlySet<number>;
    },
    signal: AbortSignal,
  ) => {
    const hasLinked = canArchive && read.cards.some((card) => card.hasLinkedPictures);
    const hasOwnTags = read.cards.some((card) => card.tags.length > 0);
    if (!hasOwnTags) {
      if (hasLinked) {
        setAsking({
          ids,
          dialog: { ...read, choice: null, error: null, canArchive },
          busy: false,
        });
      } else {
        start(ids);
      }
      return;
    }
    const typed = tagsFor(tags, false, nsfwTag);
    try {
      const names = [...read.cards.flatMap((card) => card.tags), ...typed];
      const results = await lookUpTags(names, signal);
      if (signal.aborted) {
        return;
      }
      const fixedTags = new Set(
        results
          .filter((one) => one.fixed)
          .flatMap((one) => [...(one.sources ?? []), ...(one.name ? [one.name] : [])]),
      );
      const cards = fixedTags.size
        ? read.cards.map((card) =>
            card.nsfw || !card.tags.some((tag) => fixedTags.has(tag))
              ? card
              : { ...card, nsfw: true },
          )
        : read.cards;
      const choice = makeChoice(cards, results, typed);
      if (choice || hasLinked) {
        setAsking({
          ids,
          dialog: { ...read, cards, choice, error: null, canArchive },
          busy: false,
        });
      } else {
        start(ids);
      }
    } catch (error) {
      if (!signal.aborted) {
        setAsking({
          ids,
          dialog: { ...read, choice: null, error, canArchive },
          busy: false,
        });
      }
    }
  };

  const startAll = async () => {
    if (asking) {
      return;
    }
    const ids = new Set(sendable.map((item) => item.id));
    if (!hasCards) {
      start(ids);
      return;
    }
    const controller = new AbortController();
    lookup.current = controller;
    setAsking({ ids, dialog: null, busy: true });
    const read = await readCards(sendable);
    if (controller.signal.aborted) {
      return;
    }
    if (read.cards.length) {
      await ask(ids, read, controller.signal);
    } else {
      start(ids);
    }
  };

  const askAgain = () => {
    if (asking?.dialog && !asking.busy) {
      const controller = new AbortController();
      lookup.current = controller;
      setAsking({ ...asking, busy: true });
      ask(asking.ids, asking.dialog, controller.signal);
    }
  };

  const stopAsking = () => {
    lookup.current?.abort();
    setAsking(null);
  };

  const cancel = (item: Item) => {
    const controller = running.current.get(item.id);
    if (item.step === "creating") {
      // the post is being made: it is let finish, and shows how it ended
      return;
    }
    if (controller) {
      controller.abort();
    } else if (item.step === "waiting") {
      update(item.id, { step: "done", outcome: { kind: "cancelled" } });
    }
  };

  const cancelRest = () => {
    for (const item of items) {
      cancel(item);
    }
  };

  const retry = (item: Item) =>
    update(item.id, {
      step: "waiting",
      sent: 0,
      outcome: undefined,
      archiveFailed: false,
    });

  const remove = (item: Item) =>
    setItems((current) => current.filter((one) => one.id !== item.id));

  const drop = (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    setDragging(false);
    if (event.dataTransfer.files.length) {
      add(event.dataTransfer.files);
    }
  };

  return (
    <main className="mx-auto flex max-w-[1360px] flex-col gap-5 px-4 py-6 sm:px-8">
      <h1 className="font-semibold text-3xl">Upload</h1>

      <section
        aria-label="Files"
        inert={asking !== null}
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={drop}
        className={cn(
          "flex flex-col items-center gap-3 rounded-2xl border-2 border-dashed bg-card px-6 py-10 text-center",
          dragging ? "border-primary bg-accent" : "border-control-border",
        )}
      >
        <FileUp aria-hidden className="size-8 text-muted-foreground" />
        <p>
          Drop pictures, videos and character cards here (PNG or CHARX), one or many.
        </p>
        <Button variant="outline" onClick={() => picker.current?.click()}>
          Choose files
        </Button>
        <input
          ref={picker}
          type="file"
          multiple
          hidden
          data-testid="file-picker"
          onChange={(event) => {
            if (event.target.files) {
              add(event.target.files);
            }
            event.target.value = "";
          }}
        />
      </section>

      <section
        aria-label="For every file"
        inert={asking !== null}
        className="flex flex-col gap-4 rounded-2xl border bg-card p-4 sm:flex-row sm:items-start sm:gap-8"
      >
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1.5 font-semibold text-sm">Safety</legend>
          <RadioGroup
            value={safety}
            onValueChange={(value) => setSafety(value as Batch["safety"])}
            className="flex gap-4"
            disabled={busy}
          >
            {SAFETIES.map((one) => (
              <div key={one} className="flex items-center gap-2">
                <RadioGroupItem id={`${id}-${one}`} value={one} />
                <Label htmlFor={`${id}-${one}`} className="font-normal">
                  {SAFETY_LABELS[one]}
                </Label>
              </div>
            ))}
          </RadioGroup>
        </fieldset>
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <label htmlFor={`${id}-tags`} className="font-semibold text-sm">
            Tags{" "}
            <span className="font-normal text-muted-foreground">
              (optional, separated by spaces)
            </span>
          </label>
          <CompletionInput
            id={`${id}-tags`}
            mode="names"
            value={tags}
            onChange={setTags}
            placeholder="e.g. fantasy slow_burn"
            inputClassName="h-11"
          />
        </div>
      </section>

      {items.length ? (
        <section
          aria-label="Upload list"
          className="flex flex-col rounded-2xl border bg-card"
        >
          <ul className="divide-y" inert={asking !== null}>
            {items.map((item) => (
              <li
                key={item.id}
                aria-label={item.file.name}
                className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3"
              >
                <div className="flex min-w-48 flex-[2_1_16rem] flex-col">
                  <span className="truncate font-medium">{item.file.name}</span>
                  <span className="text-muted-foreground text-xs">
                    {formatBytes(item.file.size)}
                  </span>
                </div>
                {item.refused ? (
                  <span className="flex-[3_1_20rem] text-destructive text-sm">
                    Not sent: {item.refused}
                  </span>
                ) : (
                  <>
                    <div className="flex items-center gap-2">
                      <Checkbox
                        id={`${id}-nsfw-${item.id}`}
                        checked={item.nsfw}
                        disabled={item.step !== "ready" || item.cardNsfw}
                        aria-describedby={
                          item.cardNsfw ? `${id}-nsfw-note-${item.id}` : undefined
                        }
                        onCheckedChange={(checked) =>
                          update(item.id, { nsfw: checked === true })
                        }
                      />
                      <Label htmlFor={`${id}-nsfw-${item.id}`} className="font-normal">
                        NSFW
                      </Label>
                      {item.cardNsfw ? (
                        <span
                          id={`${id}-nsfw-note-${item.id}`}
                          className="max-w-56 text-muted-foreground text-xs"
                        >
                          This card is tagged NSFW by its creator; the site keeps that
                          tag.
                        </span>
                      ) : null}
                    </div>
                    <div className="flex flex-[3_1_20rem] items-center gap-3">
                      {item.step === "done" && item.outcome ? (
                        <Result
                          outcome={item.outcome}
                          archiveFailed={item.archiveFailed}
                          onRetry={() => retry(item)}
                        />
                      ) : item.step === "ready" ? (
                        <span className="text-muted-foreground text-sm">Ready</span>
                      ) : (
                        <Progress item={item} />
                      )}
                    </div>
                  </>
                )}
                {item.step === "ready" ? (
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Remove ${item.file.name}`}
                    onClick={() => remove(item)}
                  >
                    <X />
                  </Button>
                ) : item.step === "creating" ? (
                  <Button variant="outline" size="sm" disabled>
                    Creating…
                  </Button>
                ) : item.step !== "done" ? (
                  <Button variant="outline" size="sm" onClick={() => cancel(item)}>
                    Cancel
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap items-center gap-3 border-t px-4 py-3">
            {sendable.length ? (
              // not `disabled` meanwhile: the focus comes back here
              <Button
                ref={uploadButton}
                onClick={startAll}
                aria-disabled={asking !== null}
              >
                {asking && !asking.dialog
                  ? "Reading the cards' tags…"
                  : `Upload ${sendable.length} file${sendable.length === 1 ? "" : "s"}`}
              </Button>
            ) : null}
            {asking && !asking.dialog ? (
              <Button variant="outline" onClick={stopAsking}>
                Cancel
              </Button>
            ) : null}
            {busy ? (
              <Button variant="outline" onClick={cancelRest}>
                Cancel the rest
              </Button>
            ) : null}
            {started && !busy ? (
              <Button variant="outline" onClick={() => setItems([])}>
                Upload more
              </Button>
            ) : null}
            <span className="text-muted-foreground text-sm">
              Checked NSFW adds the tag {nsfwTag}.
            </span>
          </div>
        </section>
      ) : null}
      {info.isError ? <ApiErrorMessage error={info.error} /> : null}
      {asking?.dialog ? (
        <CardTagsDialog
          {...asking.dialog}
          retrying={asking.busy}
          onRetry={askAgain}
          onUpload={(skip, downloadLinkedPictures) => {
            const { dialog } = asking;
            const archiveIds =
              downloadLinkedPictures && dialog
                ? new Set([
                    ...dialog.cards
                      .filter((card) => card.hasLinkedPictures)
                      .map((card) => card.id),
                    ...dialog.unreadableIds,
                  ])
                : undefined;
            start(asking.ids, skip, archiveIds);
          }}
          onCancel={stopAsking}
          returnFocus={() => uploadButton.current?.focus()}
        />
      ) : null}
    </main>
  );
}
