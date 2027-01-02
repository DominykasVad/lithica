import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/api/client";
import { unwrap } from "@/api/errors";
import { type Card, cardQuery } from "@/post/queries";

export const ARCHIVE_POLL_MS = 5_000;

/** Waits this long; throws once the signal is aborted. */
export const pause = (signal: AbortSignal, time = ARCHIVE_POLL_MS) =>
  new Promise<void>((resolve, reject) => {
    const stop = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", stop);
      resolve();
    }, time);
    signal.addEventListener("abort", stop, { once: true });
  });

/** The pictures related to the card, which a download adds to. */
const picturesChanged = (client: QueryClient, postId: number) =>
  client.invalidateQueries({ queryKey: ["post", postId, "typed-relations", "in"] });

/**
 * Download these addresses for the card and wait until the site is done with
 * them: the card's answer then. The states on the page follow meanwhile.
 */
export async function downloadPictures(
  client: QueryClient,
  postId: number,
  urls: string[],
  signal: AbortSignal,
): Promise<Card> {
  await unwrap(
    api.POST("/modules/cards/post/{post_id}/archive", {
      params: { path: { post_id: String(postId) } },
      body: { urls, retryFailed: true },
    }),
  );
  const query = cardQuery(postId);
  // an answer already on its way may not know of the download
  await client.cancelQueries({ queryKey: query.queryKey, exact: true });
  for (;;) {
    const card = await client.fetchQuery({ ...query, staleTime: 0, retry: 3 });
    signal.throwIfAborted();
    if (!card.archiveQueued) {
      void picturesChanged(client, postId);
      return card;
    }
    await pause(signal);
  }
}

/** Ask for the card every 5 s while `waiting`: for downloads not begun here. */
export function useCardPolling(postId: number, waiting: boolean): void {
  const client = useQueryClient();
  useEffect(() => {
    if (!waiting) {
      return;
    }
    const timer = window.setInterval(() => {
      void client.invalidateQueries({ queryKey: ["card", postId] });
    }, ARCHIVE_POLL_MS);
    return () => window.clearInterval(timer);
  }, [waiting, postId, client]);

  const wasWaiting = useRef(waiting);
  useEffect(() => {
    if (wasWaiting.current && !waiting) {
      void picturesChanged(client, postId);
    }
    wasWaiting.current = waiting;
  }, [waiting, postId, client]);
}

export type Phase = "downloading" | "swapping";

export interface Outcome {
  text: string;
  /** it didn't work out as asked */
  problem?: boolean;
}

interface State {
  phase: Phase | null;
  outcome: Outcome | null;
  error: unknown;
}

const IDLE: State = { phase: null, outcome: null, error: null };

type Work = (run: {
  /** aborted once the page is left */
  signal: AbortSignal;
  setPhase(phase: Phase): void;
}) => Promise<Outcome>;

/** One download or swap at a time, which ends when what holds it is left. */
export function useImageLinksRun(): State & {
  start(phase: Phase, work: Work): void;
} {
  const [state, setState] = useState(IDLE);
  const life = useRef<AbortController | null>(null);
  const running = useRef(false);
  useEffect(() => {
    const controller = new AbortController();
    life.current = controller;
    return () => controller.abort();
  }, []);
  const start = useCallback((phase: Phase, work: Work) => {
    const signal = life.current?.signal;
    if (!signal || running.current) {
      return;
    }
    running.current = true;
    setState({ ...IDLE, phase });
    work({ signal, setPhase: (next) => setState({ ...IDLE, phase: next }) })
      .then(
        (outcome) => ({ ...IDLE, outcome }),
        (error: unknown) => ({ ...IDLE, error }),
      )
      .then((end) => {
        running.current = false;
        if (!signal.aborted) {
          setState(end);
        }
      });
  }, []);
  return { ...state, start };
}

export type ImageLinksRun = ReturnType<typeof useImageLinksRun>;
