import { useQueryClient } from "@tanstack/react-query";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import { api } from "@/api/client";
import { unwrap } from "@/api/errors";
import { ApiErrorMessage } from "@/components/ApiErrorMessage";
import { keepingCursor } from "@/editor/textChanges";
import type { Picture } from "@/picker/pictures";
import type { Card, ImageLinksAnswer } from "@/post/queries";
import type { CardImageMap } from "@/text/CardText";
import { buildCardImageMap } from "./CardViewer";
import {
  type DraftText,
  draftTexts,
  postsNamed,
  sameTexts,
  swapsIn,
  withSwaps,
} from "./draftTexts";
import { assetUris, type CardDraft } from "./editing";
import { ImageLinksPanel } from "./ImageLinksPanel";
import { downloadOutcome, failedOf, rowCount, swapOutcome } from "./imageLinks";
import {
  ARCHIVE_POLL_MS,
  downloadPictures,
  pause,
  useCardPolling,
  useImageLinksRun,
} from "./useImageLinks";

/** The links are read again once typing rests this long. */
export const LINKS_REST_MS = 1_000;

/** A swap asks again about texts typed in meanwhile once they rest this long. */
export const SWAP_REST_MS = 500;

const NO_TEXTS: DraftText[] = [];

/**
 * The image links of the editor's draft: read by the site from the texts as
 * they are, saved or not. Kept by the editor, not by the tab that shows
 * them, so that a download goes on while another tab is open.
 */
export function useDraftImageLinks({
  postId,
  draft,
  card,
  kept,
  setCard,
}: {
  postId: number;
  /** null: this user may not edit the card */
  draft: CardDraft | null;
  /** the saved card's answer */
  card: Card | undefined;
  /** the editor started with a draft that was kept */
  kept: boolean;
  setCard(change: (card: CardDraft) => Partial<CardDraft>): void;
}) {
  const client = useQueryClient();
  const run = useImageLinksRun();
  const texts = useMemo(() => (draft ? draftTexts(draft) : NO_TEXTS), [draft]);
  const latest = useRef(texts);
  useLayoutEffect(() => {
    latest.current = texts;
  }, [texts]);

  const [answer, setAnswer] = useState<ImageLinksAnswer | null>(null);
  const [error, setError] = useState<unknown>(null);
  // every picture an answer named, or that was put in: what was typed back is
  // known too
  const [pictures, setPictures] = useState<CardImageMap>(new Map());
  // the questions are counted, so that an answer that comes late is dropped
  const asked = useRef(0);
  const answered = useRef(0);
  const askedFor = useRef<DraftText[] | null>(null);

  const addPictures = useCallback((more: CardImageMap) => {
    setPictures((now) => {
      const added = [...more].filter(([url, address]) => now.get(url) !== address);
      return added.length > 0 ? new Map([...now, ...added]) : now;
    });
  }, []);

  const ask = useCallback(
    async (swap: boolean) => {
      const number = ++asked.current;
      const sent = latest.current;
      askedFor.current = sent;
      try {
        const read = await unwrap(
          api.POST("/modules/cards/post/{post_id}/image-links", {
            params: { path: { post_id: String(postId) } },
            body: { texts: sent.map((one) => one.text), swap },
          }),
        );
        if (number > answered.current) {
          answered.current = number;
          setAnswer(read);
          setError(null);
        }
        addPictures(buildCardImageMap(read));
        return { sent, read };
      } catch (problem) {
        if (askedFor.current === sent) {
          // the same texts may be asked for again
          askedFor.current = null;
        }
        throw problem;
      }
    },
    [postId, addPictures],
  );

  /** A picture just put into a text: its address is known, the site isn't asked. */
  const addPicture = useCallback(
    (picture: Picture) =>
      addPictures(
        buildCardImageMap({ references: [{ id: picture.id, post: picture }] }),
      ),
    [addPictures],
  );

  /** Reads the links again; `changed`: only if the texts are others by now. */
  const refresh = useCallback(
    async ({ changed = false } = {}) => {
      if (changed && sameTexts(askedFor.current, latest.current)) {
        return;
      }
      const number = asked.current + 1;
      try {
        await ask(false);
      } catch (problem) {
        if (number > answered.current) {
          setError(problem);
        }
      }
    },
    [ask],
  );

  // the pictures of a kept draft that the saved card doesn't know of
  const looked = useRef(!kept);
  useEffect(() => {
    if (looked.current || !card) {
      return;
    }
    looked.current = true;
    const known = new Set(card.references?.map((one) => one.id));
    if ([...postsNamed(latest.current)].some((id) => !known.has(id))) {
      void refresh();
    }
  }, [card, refresh]);

  const download = (urls: string[]) =>
    run.start("downloading", async ({ signal }) => {
      await downloadPictures(client, postId, urls, signal);
      const { read } = await ask(false);
      return { text: downloadOutcome(urls, read.links ?? []) };
    });

  /** Waits until nobody has typed for a while: not one request after the other. */
  const textsRested = async (signal: AbortSignal) => {
    let seen: DraftText[];
    do {
      seen = latest.current;
      await pause(signal, SWAP_REST_MS);
    } while (!sameTexts(seen, latest.current));
  };

  const swap = (urls: string[]) =>
    run.start(urls.length > 0 ? "downloading" : "swapping", async (now) => {
      if (urls.length > 0) {
        await downloadPictures(client, postId, urls, now.signal);
        now.setPhase("swapping");
      }
      let links = 0;
      // a text that was typed in meanwhile is asked for again; the last
      // answer, with nothing left to swap, is that of the texts as they are
      for (;;) {
        const { sent, read } = await ask(true);
        now.signal.throwIfAborted();
        const swaps = swapsIn(sent, read.texts ?? []);
        if (swaps.size === 0) {
          const outcome = swapOutcome(links, failedOf(urls, read.links ?? []));
          return { text: links > 0 ? `${outcome} Save keeps it.` : outcome };
        }
        const typedIn = !sameTexts(sent, latest.current);
        for (const { key, text } of latest.current) {
          const done = swaps.get(key);
          links += done?.from === text ? done.links : 0;
        }
        keepingCursor(() => flushSync(() => setCard((one) => withSwaps(one, swaps))));
        if (typedIn) {
          await textsRested(now.signal);
        }
      }
    });

  return {
    postId,
    run,
    texts,
    answer,
    error,
    pictures,
    addPicture,
    refresh,
    download,
    swap,
    queued: Boolean(card?.archiveQueued),
    /** null until the site has read the links */
    count: answer ? rowCount(answer.links ?? [], answer.references ?? []) : null,
  };
}

/** Whether the saved card has links in its assets, which the editor doesn't list. */
function hasAssetLinks(
  raw: Record<string, unknown>,
  card: Card | undefined,
  answer: ImageLinksAnswer,
): boolean {
  const names = (of: Pick<Card, "links" | "references"> | undefined) =>
    new Set([
      ...(of?.links ?? []).map((one) => one.url),
      ...(of?.references ?? []).map((one) => `lithica:post/${one.id}`),
    ]);
  const saved = names(card);
  const listed = names(answer);
  return assetUris(raw).some((uri) => saved.has(uri) && !listed.has(uri));
}

/** The pictures the draft's texts link to. Swapping changes only the draft. */
export function EditImageLinks({
  links,
  raw,
  card,
}: {
  links: ReturnType<typeof useDraftImageLinks>;
  raw: Record<string, unknown>;
  card: Card | undefined;
}) {
  const { postId, run, texts, answer, error, refresh, download, swap, queued } = links;
  const waiting = queued && run.phase === null;
  useCardPolling(postId, waiting);

  // as the tab opens, and when a download begun elsewhere has finished
  // biome-ignore lint/correctness/useExhaustiveDependencies: also when it has
  useEffect(() => {
    void refresh();
  }, [waiting, refresh]);

  // the saved card's answer doesn't have the links that aren't saved
  const downloading = queued || run.phase === "downloading";
  useEffect(() => {
    if (!downloading) {
      return;
    }
    const timer = setInterval(() => void refresh(), ARCHIVE_POLL_MS);
    return () => clearInterval(timer);
  }, [downloading, refresh]);

  // and while it is open, once the texts have rested
  // biome-ignore lint/correctness/useExhaustiveDependencies: after each change of the texts
  useEffect(() => {
    const timer = setTimeout(() => void refresh({ changed: true }), LINKS_REST_MS);
    return () => clearTimeout(timer);
  }, [texts, refresh]);

  if (!answer) {
    return error ? (
      <ApiErrorMessage error={error} />
    ) : (
      <p className="text-muted-foreground">Reading the links…</p>
    );
  }
  const { links: found = [], references = [], untrackedLinks = 0 } = answer;
  return (
    <ImageLinksPanel
      postId={postId}
      links={found}
      references={references}
      untrackedLinks={untrackedLinks}
      texts={texts}
      run={run}
      queued={queued}
      onDownload={download}
      onSwap={swap}
    >
      {rowCount(found, references) + untrackedLinks === 0 ? (
        <p className="text-muted-foreground">The card’s texts link to no pictures.</p>
      ) : null}
      {hasAssetLinks(raw, card, answer) ? (
        <p className="text-muted-foreground text-sm md:text-xs">
          Links in the card’s assets are on the card page.
        </p>
      ) : null}
      {error ? <ApiErrorMessage error={error} /> : null}
    </ImageLinksPanel>
  );
}
