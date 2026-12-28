import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Search } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { API_BASE_URL, api, authorization, getCredentials } from "@/api/client";
import { apiError, asApiError, unreachable, unwrap } from "@/api/errors";
import type { components } from "@/api/schema";
import { infoQuery } from "@/app/info";
import { BLURRED, NsfwCover, useNsfwHidden } from "@/app/nsfw";
import { usePrivileges } from "@/app/privileges";
import { ARCHIVE_IMAGES_PRIVILEGES } from "@/card/CardImageLinksTab";
import { ApiErrorMessage } from "@/components/ApiErrorMessage";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { lookUpTags } from "@/upload/askTags";
import { SEARCH_ABOVE } from "@/upload/CardTagsDialog";
import { readCard, tagName } from "@/upload/cardTags";
import { formatBytes } from "@/upload/files";
import { putUp } from "@/upload/send";
import { TagFields } from "@/upload/TagFields";
import {
  type Choice,
  fieldsOf,
  makeChoice,
  move,
  skipped,
  type TagLookupResult,
} from "@/upload/tagChoice";
import { isOwnSite } from "./download";
import { Conflict, isConflict } from "./PostActions";
import { type Card, type Post, postQuery } from "./queries";

export const REPLACE_FILE_PRIVILEGES = [
  "posts:edit:content",
  "uploads:create",
] as const;

type CardFileComparison = components["schemas"]["CardFileComparison"];

const SITE = new URL(import.meta.env.BASE_URL, document.baseURI);
const siteUrl = (url: string) => new URL(url, SITE).href;

async function fetchFilePicture(
  contentToken: string,
  signal: AbortSignal,
): Promise<{ url: string; isVideo: boolean } | null> {
  const url = `${API_BASE_URL}/modules/cards/file-picture`;
  const credentials = isOwnSite(url) ? getCredentials() : null;
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (credentials) {
    headers.Authorization = authorization(credentials);
  }
  let response: Response;
  try {
    response = await fetch(
      new Request(new URL(url, window.location.href), {
        method: "POST",
        headers,
        body: JSON.stringify({ contentToken }),
        signal,
      }),
    );
  } catch (cause) {
    if (signal.aborted) {
      return null;
    }
    throw unreachable(cause);
  }
  if (response.status === 404) {
    return null;
  }
  if (!response.ok) {
    const body: unknown = await response.json().catch(() => null);
    throw apiError(body, response);
  }
  const blob = await response.blob();
  const type = response.headers.get("Content-Type") ?? blob.type;
  return {
    url: URL.createObjectURL(blob),
    isVideo: type.startsWith("video/"),
  };
}

function PreviewTile({
  label,
  src,
  isVideo,
  emptyText,
  hidden,
  onReveal,
}: {
  label: string;
  src: string | null;
  isVideo?: boolean;
  emptyText: string;
  hidden: boolean;
  onReveal(): void;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="font-medium text-sm">{label}</span>
      <div className="relative flex aspect-square items-center justify-center overflow-hidden rounded-xl border bg-muted text-center text-muted-foreground text-xs">
        {src ? (
          <>
            {isVideo ? (
              <video
                src={src}
                muted
                playsInline
                className={cn(
                  "size-full object-contain",
                  hidden && cn("object-cover", BLURRED),
                )}
              />
            ) : (
              <img
                src={src}
                alt={label}
                className={cn(
                  "size-full object-contain",
                  hidden && cn("object-cover", BLURRED),
                )}
              />
            )}
            {hidden ? <NsfwCover compact onReveal={onReveal} /> : null}
          </>
        ) : (
          <span className="px-3">{emptyText}</span>
        )}
      </div>
    </div>
  );
}

type TagPrep =
  | { kind: "none" }
  | { kind: "choice"; choice: Choice }
  | { kind: "notice"; message: string };

interface CardFilePrep {
  tagPrep: TagPrep;
  hasLinkedPictures: boolean;
}

/**
 * Read the replacement file's tags and linked pictures, look up tags the post
 * does not already have, and build the initial choice. Tags named on the
 * current card but absent from the post start in "Left out" (even when the
 * site has them).
 */
async function prepareCardFile(
  file: File,
  post: Post,
  card: Card,
  signal: AbortSignal,
): Promise<CardFilePrep> {
  const reading = await readCard(file);
  if (signal.aborted || reading.kind === "none") {
    return { tagPrep: { kind: "none" }, hasLinkedPictures: false };
  }
  if (reading.kind === "unreadable") {
    return {
      tagPrep: {
        kind: "notice",
        message: "This file's tags can't be read here: the site adds the file's tags.",
      },
      hasLinkedPictures: false,
    };
  }
  const { hasLinkedPictures } = reading.card;
  const postTagNames = new Set(
    (post.tags ?? []).flatMap((tag) =>
      (tag.names ?? []).map((name) => name.toLowerCase()),
    ),
  );
  const own = reading.card.tags.filter(
    (tag) => tag !== reading.card.creatorTag && !postTagNames.has(tag),
  );
  if (!own.length) {
    return { tagPrep: { kind: "none" }, hasLinkedPictures };
  }
  let results: TagLookupResult[];
  try {
    results = await lookUpTags(own, signal);
  } catch {
    if (signal.aborted) {
      return { tagPrep: { kind: "none" }, hasLinkedPictures: false };
    }
    return {
      tagPrep: {
        kind: "notice",
        message:
          "The site couldn't be asked about this file's tags: the site adds the file's tags.",
      },
      hasLinkedPictures,
    };
  }
  if (signal.aborted) {
    return { tagPrep: { kind: "none" }, hasLinkedPictures: false };
  }
  const remaining = results.filter((result) => {
    const names = result.tag?.names ?? [];
    return (
      !postTagNames.has((result.name ?? "").toLowerCase()) &&
      !names.some((name) => postTagNames.has(name.toLowerCase()))
    );
  });
  const initial = makeChoice([{ id: 0, tags: own }], remaining);
  if (!initial) {
    return { tagPrep: { kind: "none" }, hasLinkedPictures };
  }
  const cardTags = new Set((card.tags ?? []).map(tagName).filter(Boolean));
  const leftBefore = [...initial.tags.values()]
    .filter((tag) => !tag.fixed && tag.names.some((name) => cardTags.has(name)))
    .map((tag) => tag.key);
  return {
    tagPrep: {
      kind: "choice",
      choice: leftBefore.length ? move(initial, leftBefore, false) : initial,
    },
    hasLinkedPictures,
  };
}

interface PreparedFile {
  file: File;
  token: string;
  comparison: CardFileComparison;
  picture: { url: string; isVideo: boolean } | null;
}

function ReplaceDialogContent({
  post,
  card,
  postFields,
  canArchive,
  onClose,
  onReplaced,
  onArchiveFailed,
}: {
  post: Post;
  card: Card;
  postFields: string;
  canArchive: boolean;
  onClose(): void;
  onReplaced(keptPostId: number | null): void;
  onArchiveFailed(): void;
}) {
  const id = useId();
  const postId = post.id ?? 0;
  const hasFile = Boolean(post.contentUrl);
  const info = useQuery(infoQuery);
  const client = useQueryClient();
  const { hidden, reveal } = useNsfwHidden(post);

  const [step, setStep] = useState<"idle" | "uploading" | "comparing" | "ready">(
    "idle",
  );
  const [sent, setSent] = useState(0);
  const [pickError, setPickError] = useState<string | null>(null);
  const [prepareError, setPrepareError] = useState<unknown>(null);
  const [prepared, setPrepared] = useState<PreparedFile | null>(null);
  const [keepOldPicture, setKeepOldPicture] = useState(true);
  const [hasLinkedPictures, setHasLinkedPictures] = useState(false);
  const [downloadLinkedPictures, setDownloadLinkedPictures] = useState(true);
  const [choice, setChoice] = useState<Choice | null>(null);
  const [tagNotice, setTagNotice] = useState<string | null>(null);
  const [tagSearch, setTagSearch] = useState("");

  const abortRef = useRef<AbortController | null>(null);
  const blobUrlRef = useRef<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const revokeBlob = () => {
    if (blobUrlRef.current) {
      URL.revokeObjectURL(blobUrlRef.current);
      blobUrlRef.current = null;
    }
  };

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      if (blobUrlRef.current) {
        URL.revokeObjectURL(blobUrlRef.current);
        blobUrlRef.current = null;
      }
    };
  }, []);

  const replace = useMutation({
    mutationFn: () => {
      if (!prepared) {
        throw new Error("No file ready.");
      }
      const sendKeep =
        prepared.comparison.oldPicture && !prepared.comparison.samePixels
          ? keepOldPicture
          : true;
      const skipAutoTags = choice ? (skipped(choice).get(0) ?? []) : [];
      return unwrap(
        api.PUT("/modules/cards/post/{post_id}/file", {
          params: { path: { post_id: String(postId) }, query: { fields: postFields } },
          body: {
            contentToken: prepared.token,
            version: post.version ?? 0,
            keepOldPicture: sendKeep,
            ...(skipAutoTags.length ? { skipAutoTags } : {}),
          },
        }),
      );
    },
    onSuccess: async (result) => {
      const shouldArchive = canArchive && hasLinkedPictures && downloadLinkedPictures;
      onReplaced(result.keptPostId ?? null);
      onClose();
      if (shouldArchive) {
        void unwrap(
          api.POST("/modules/cards/post/{post_id}/archive", {
            params: { path: { post_id: String(postId) } },
            body: { retryFailed: true },
          }),
        )
          .then(() => {
            void client.invalidateQueries({ queryKey: ["card", postId] });
          })
          .catch(() => {
            onArchiveFailed();
          });
      }
      await Promise.all([
        client.refetchQueries({ queryKey: ["post", postId, postFields] }),
        client.refetchQueries({ queryKey: ["card", postId] }),
        client.refetchQueries({ queryKey: ["post", postId, "typed-relations", "in"] }),
        client.refetchQueries({ queryKey: ["post", postId, "document-versions"] }),
        client.invalidateQueries({ queryKey: ["posts"] }),
      ]);
    },
  });

  const reload = useMutation({
    mutationFn: () =>
      client.fetchQuery({ ...postQuery(postId, postFields), staleTime: 0 }),
    onSuccess: () => replace.reset(),
  });

  const handleFile = async (file: File | null) => {
    abortRef.current?.abort();
    revokeBlob();
    setPrepared(null);
    setPickError(null);
    setPrepareError(null);
    setKeepOldPicture(true);
    setHasLinkedPictures(false);
    setDownloadLinkedPictures(true);
    setChoice(null);
    setTagNotice(null);
    setTagSearch("");
    replace.reset();

    if (!file) {
      setStep("idle");
      return;
    }

    const maxUploadSize = info.data?.maxUploadSize;
    if (typeof maxUploadSize === "number" && file.size > maxUploadSize) {
      setStep("idle");
      setPickError(
        `It is larger than this site takes (${formatBytes(maxUploadSize)}).`,
      );
      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;
    setStep("uploading");
    setSent(0);

    const uploaded = await putUp(file, (ratio) => setSent(ratio), controller.signal);
    if (controller.signal.aborted) {
      return;
    }
    if (!("token" in uploaded)) {
      setStep("idle");
      if (uploaded.kind === "refused" || uploaded.kind === "failed") {
        setPrepareError(uploaded.error);
      }
      return;
    }

    setStep("comparing");
    try {
      const [comparison, picture, cardPrep] = await Promise.all([
        unwrap(
          api.POST("/modules/cards/post/{post_id}/file/compare", {
            params: { path: { post_id: String(postId) } },
            body: { contentToken: uploaded.token },
            signal: controller.signal,
          }),
        ),
        fetchFilePicture(uploaded.token, controller.signal),
        prepareCardFile(file, post, card, controller.signal),
      ]);
      if (controller.signal.aborted) {
        if (picture) {
          URL.revokeObjectURL(picture.url);
        }
        return;
      }
      if (picture) {
        blobUrlRef.current = picture.url;
      }
      setPrepared({ file, token: uploaded.token, comparison, picture });
      setHasLinkedPictures(cardPrep.hasLinkedPictures);
      if (cardPrep.tagPrep.kind === "choice") {
        setChoice(cardPrep.tagPrep.choice);
      } else if (cardPrep.tagPrep.kind === "notice") {
        setTagNotice(cardPrep.tagPrep.message);
      }
      setStep("ready");
    } catch (error) {
      if (controller.signal.aborted) {
        return;
      }
      setStep("idle");
      setPrepareError(error);
    }
  };

  const currentSrc = card.avatar
    ? hidden
      ? card.avatar.thumbnailUrl
        ? siteUrl(card.avatar.thumbnailUrl)
        : null
      : card.avatar.mimeType?.startsWith("image/") && card.avatar.contentUrl
        ? siteUrl(card.avatar.contentUrl)
        : card.avatar.thumbnailUrl
          ? siteUrl(card.avatar.thumbnailUrl)
          : null
    : null;

  const showKeepCheckbox =
    Boolean(prepared?.comparison.oldPicture) && !prepared?.comparison.samePixels;

  const missingUpload =
    replace.isError && asApiError(replace.error).name === "MissingRequiredFileError";

  const tagFields = choice ? fieldsOf(choice) : null;
  const searchable =
    tagFields !== null && tagFields.on.length + tagFields.out.length > SEARCH_ABOVE;

  return (
    <DialogContent
      onEscapeKeyDown={(event) => {
        if (event.target === searchRef.current && tagSearch) {
          event.preventDefault();
        }
      }}
      className={cn(
        "flex max-h-[calc(100dvh-1rem)] max-w-[calc(100%-1rem)] flex-col overflow-hidden p-4 md:max-h-[min(90dvh,54rem)] md:p-6",
        choice ? "sm:max-w-[min(780px,calc(100%-1rem))]" : "sm:max-w-lg",
      )}
    >
      <form
        className="flex min-h-0 flex-1 flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (step === "ready" && prepared && !replace.isPending) {
            replace.mutate();
          }
        }}
      >
        <DialogHeader className="shrink-0">
          <DialogTitle>{hasFile ? "Replace the file" : "Add a file"}</DialogTitle>
          <DialogDescription>
            The card&rsquo;s data becomes what the new file holds, as a new version
            (&ldquo;File replaced.&rdquo;). Older versions stay; the old file leaves the
            site, and uploading it again is refused as a duplicate.
          </DialogDescription>
        </DialogHeader>

        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-x-hidden overflow-y-auto">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${id}-file`}>Card file (PNG or CHARX)</Label>
            <input
              id={`${id}-file`}
              type="file"
              accept=".png,.charx,image/png,application/x-charx"
              disabled={replace.isPending}
              onChange={(event) => {
                void handleFile(event.currentTarget.files?.[0] ?? null);
              }}
              className="block min-h-10 w-full rounded-md border border-control-border bg-card px-3 py-2 text-base file:mr-3 file:rounded-md file:border-0 file:bg-secondary file:px-2.5 file:py-1 file:font-medium file:text-secondary-foreground file:text-xs md:min-h-0 md:text-sm"
            />
          </div>

          {pickError ? (
            <Alert variant="destructive" role="alert">
              <AlertDescription>{pickError}</AlertDescription>
            </Alert>
          ) : null}

          {step === "uploading" ? (
            <div className="flex flex-col gap-1">
              <div
                role="progressbar"
                aria-label="Uploading file"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(sent * 100)}
                className="h-2 overflow-hidden rounded-full bg-muted"
              >
                <div
                  className="h-full rounded-full bg-primary transition-[width]"
                  style={{ width: `${sent * 100}%` }}
                />
              </div>
              <span className="text-muted-foreground text-xs">
                Uploading, {Math.round(sent * 100)}%
              </span>
            </div>
          ) : null}

          {step === "comparing" ? (
            <p className="text-muted-foreground text-sm">Comparing pictures…</p>
          ) : null}

          {prepareError ? <ApiErrorMessage error={prepareError} /> : null}

          {prepared ? (
            <div className="flex flex-col gap-3">
              <div className="grid max-w-md grid-cols-2 gap-3">
                <PreviewTile
                  label="Current"
                  src={currentSrc}
                  emptyText="No avatar"
                  hidden={hidden}
                  onReveal={reveal}
                />
                <PreviewTile
                  label="New"
                  src={prepared.picture?.url ?? null}
                  isVideo={prepared.picture?.isVideo}
                  emptyText="No picture in this file"
                  hidden={hidden}
                  onReveal={reveal}
                />
              </div>

              <p className="text-muted-foreground text-sm">
                {prepared.comparison.similarity != null
                  ? `Similarity ${Math.round(prepared.comparison.similarity * 100)}%`
                  : "Similarity unknown"}{" "}
                (rough guide)
              </p>

              {!prepared.comparison.newPicture ? (
                <Alert>
                  <AlertDescription>
                    The card will have no avatar; PNG export needs one.
                  </AlertDescription>
                </Alert>
              ) : null}

              {prepared.comparison.samePixels ? (
                <p className="font-medium text-sm">Same picture</p>
              ) : showKeepCheckbox ? (
                <div className="flex items-center gap-2">
                  <Checkbox
                    id={`${id}-keep`}
                    checked={keepOldPicture}
                    disabled={replace.isPending}
                    onCheckedChange={(checked) => setKeepOldPicture(checked === true)}
                  />
                  <Label htmlFor={`${id}-keep`} className="font-normal">
                    Keep the old picture as an alternate avatar and gallery image
                  </Label>
                </div>
              ) : null}

              {tagNotice ? (
                <p className="break-words text-sm text-warn">{tagNotice}</p>
              ) : null}

              {choice && tagFields ? (
                <div className="flex min-w-0 flex-col gap-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-medium text-sm">Tags from the new file</p>
                    {searchable ? (
                      <div className="relative min-w-0 flex-1 sm:max-w-64">
                        <Search
                          aria-hidden
                          className="absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
                        />
                        {/* 16 px, or iOS zooms in */}
                        <Input
                          ref={searchRef}
                          type="text"
                          inputMode="search"
                          aria-label="Find a tag"
                          placeholder="Find a tag"
                          autoComplete="off"
                          value={tagSearch}
                          onChange={(event) => setTagSearch(event.target.value)}
                          onKeyDown={(event) => {
                            if (event.key === "Enter") {
                              event.preventDefault();
                            } else if (event.key === "Escape") {
                              setTagSearch("");
                            }
                          }}
                          className="h-10 pl-8 text-base md:text-base"
                        />
                      </div>
                    ) : null}
                  </div>
                  <div className="flex h-[22rem] min-w-0 flex-col md:h-72">
                    <TagFields
                      key={prepared.token}
                      on={tagFields.on}
                      out={tagFields.out}
                      search={searchable ? tagSearch : ""}
                      onMove={(keys, toCard) =>
                        setChoice((current) =>
                          current ? move(current, keys, toCard) : current,
                        )
                      }
                    />
                  </div>
                  <p className="text-muted-foreground text-xs">
                    New tags you leave out aren&rsquo;t created. Tags the post already
                    has stay.
                  </p>
                </div>
              ) : null}
            </div>
          ) : null}

          {replace.isError ? (
            isConflict(replace.error) ? (
              <Conflict
                error={replace.error}
                onReload={() => reload.mutate()}
                reloading={reload.isPending}
              />
            ) : (
              <div className="flex flex-col gap-1">
                <ApiErrorMessage error={replace.error} />
                {missingUpload ? (
                  <p className="text-muted-foreground text-xs">
                    The temporary upload expired — pick the file again.
                  </p>
                ) : null}
              </div>
            )
          ) : null}
          {reload.isError ? <ApiErrorMessage error={reload.error} /> : null}
        </div>

        {prepared && canArchive && hasLinkedPictures ? (
          <div className="flex shrink-0 items-center gap-2">
            <Checkbox
              id={`${id}-archive`}
              checked={downloadLinkedPictures}
              disabled={replace.isPending}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                }
              }}
              onCheckedChange={(checked) => setDownloadLinkedPictures(checked === true)}
            />
            <Label htmlFor={`${id}-archive`} className="font-normal">
              Download linked pictures into Lithica
            </Label>
          </div>
        ) : null}

        <DialogFooter className="shrink-0">
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            disabled={replace.isPending}
          >
            Cancel
          </Button>
          <Button type="submit" disabled={step !== "ready" || replace.isPending}>
            {replace.isPending
              ? "Replacing…"
              : hasFile
                ? "Replace the file"
                : "Add file"}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}

export function CardFileReplace({
  post,
  card,
  postFields,
  onReplaced,
  onArchiveFailed = () => {},
}: {
  post: Post;
  card: Card;
  postFields: string;
  onReplaced(keptPostId: number | null): void;
  onArchiveFailed?(): void;
}) {
  const can = usePrivileges();
  const [open, setOpen] = useState(false);

  if (!can || !REPLACE_FILE_PRIVILEGES.every((name) => can(name))) {
    return null;
  }

  const canArchive = ARCHIVE_IMAGES_PRIVILEGES.every((name) => can(name));
  const hasFile = Boolean(post.contentUrl);

  return (
    <>
      <Button
        type="button"
        variant="outline"
        className="h-10 min-w-0 rounded-md border-control-border bg-transparent px-2 text-sm md:h-[26px] md:text-xs dark:border-control-border dark:bg-transparent"
        onClick={() => setOpen(true)}
      >
        <span className="truncate">{hasFile ? "Replace file…" : "Add a file…"}</span>
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        {open ? (
          <ReplaceDialogContent
            post={post}
            card={card}
            postFields={postFields}
            canArchive={canArchive}
            onClose={() => setOpen(false)}
            onReplaced={onReplaced}
            onArchiveFailed={onArchiveFailed}
          />
        ) : null}
      </Dialog>
    </>
  );
}
