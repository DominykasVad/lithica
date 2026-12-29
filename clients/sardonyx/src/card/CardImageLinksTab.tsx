import { useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import { api } from "@/api/client";
import { asApiError, unwrap } from "@/api/errors";
import type { Card } from "@/post/queries";
import { ImageLinksPanel } from "./ImageLinksPanel";
import {
  downloadOutcome,
  failedOf,
  swapOutcome,
  swappable,
  textsOf,
} from "./imageLinks";
import { downloadPictures, type ImageLinksRun, useCardPolling } from "./useImageLinks";

/** The pictures the saved card links to. Swapping makes a new version of it. */
export function CardImageLinksTab({
  postId,
  card,
  run,
  currentVersionNumber,
  onReloadVersions,
}: {
  postId: number;
  card: Card;
  /** the viewer's: it goes on while another tab is looked at */
  run: ImageLinksRun;
  currentVersionNumber: number | undefined;
  onReloadVersions(): void;
}) {
  const client = useQueryClient();
  const queued = Boolean(card.archiveQueued);
  useCardPolling(postId, queued && run.phase === null);
  const texts = useMemo(() => textsOf(card), [card]);

  const swap = (urls: string[]) => {
    const version = currentVersionNumber;
    if (version === undefined) {
      return;
    }
    run.start(urls.length > 0 ? "downloading" : "swapping", async (now) => {
      let links = card.links ?? [];
      if (urls.length > 0) {
        links = (await downloadPictures(client, postId, urls, now.signal)).links ?? [];
      }
      const failed = failedOf(urls, links);
      if (swappable(links).length === 0) {
        return { text: swapOutcome(0, failed) };
      }
      now.setPhase("swapping");
      try {
        const { replaced = 0 } = await unwrap(
          api.POST("/modules/cards/post/{post_id}/archived-links/replace", {
            params: { path: { post_id: String(postId) } },
            body: { version },
          }),
        );
        await Promise.all([
          client.invalidateQueries({ queryKey: ["post", postId] }),
          client.invalidateQueries({ queryKey: ["card", postId] }),
          client.invalidateQueries({ queryKey: ["posts"] }),
        ]);
        onReloadVersions();
        return { text: swapOutcome(replaced, failed) };
      } catch (error) {
        if (asApiError(error).status !== 409) {
          throw error;
        }
        await client.invalidateQueries({ queryKey: ["card", postId] });
        onReloadVersions();
        const missed = failed > 0 ? ` ${failed} could not be downloaded.` : "";
        return {
          text: `This card changed meanwhile. The pictures are downloaded.${missed}`,
          problem: true,
        };
      }
    });
  };

  return (
    <ImageLinksPanel
      postId={postId}
      links={card.links ?? []}
      references={card.references ?? []}
      untrackedLinks={card.untrackedLinks ?? 0}
      texts={texts}
      run={run}
      queued={queued}
      confirmation="Swap the links in the card’s text? This makes a new version; the current text stays in Versions."
      swapDisabled={currentVersionNumber === undefined}
      onDownload={(urls) =>
        run.start("downloading", async ({ signal }) => {
          const { links } = await downloadPictures(client, postId, urls, signal);
          return { text: downloadOutcome(urls, links ?? []) };
        })
      }
      onSwap={swap}
    />
  );
}
