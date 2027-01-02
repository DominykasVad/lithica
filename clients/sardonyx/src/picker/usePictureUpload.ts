import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/api/client";
import { unwrap } from "@/api/errors";
import { infoQuery, useHasCards } from "@/app/info";
import { extensionOf, refusal } from "@/upload/files";
import { type Batch, send } from "@/upload/send";
import { isPicture, PICTURE_FIELDS, type Picture, type PicturePost } from "./pictures";

// what a site may well take, and is no picture for sure
const NO_PICTURES = new Set([
  "avi",
  "charx",
  "flv",
  "json",
  "m4v",
  "mkv",
  "mov",
  "mp4",
  "ogv",
  "swf",
  "webm",
  "wmv",
]);

/** Why the file can't be a picture, as far as its name and type say. */
function notAPicture(file: Pick<File, "name" | "type">): string | null {
  const extension = extensionOf(file.name);
  if (NO_PICTURES.has(extension)) {
    return `A .${extension} file is not a picture.`;
  }
  return /^(?:video|audio|text)\//.test(file.type) ? "This is not a picture." : null;
}

export type UploadState =
  | { step: "ready" }
  /** not sent, and why */
  | { step: "unfit"; reason: string }
  | { step: "uploading" | "creating"; name: string; sent: number }
  /** `existed`: the site had it already */
  | { step: "done"; picture: Picture; existed: boolean }
  /** the post is there, but no picture */
  | { step: "other"; id: number; what: string; existed: boolean }
  /** the site said no */
  | { step: "refused"; error: unknown }
  | { step: "failed"; error: unknown; file: File }
  | { step: "cancelled"; file: File };

const READY: UploadState = { step: "ready" };

/** What the post of a file that isn't a picture is called. */
function nameOf(post: PicturePost): string {
  if (post.kind === "card" || post.kind === "lorebook") {
    return post.kind;
  }
  return post.mimeType?.startsWith("video/") ? "video" : "post";
}

/** Uploads one file at a time, until what holds this is left. */
export function usePictureUpload(
  batch: Pick<Batch, "safety" | "tags">,
  /** the picture is on the site */
  onPicture: (picture: Picture) => void,
) {
  const client = useQueryClient();
  const info = useQuery(infoQuery).data;
  const cards = useHasCards();
  const [state, setState] = useState(READY);
  const running = useRef<AbortController | null>(null);
  useEffect(() => () => running.current?.abort(), []);
  const latest = useRef(onPicture);
  useEffect(() => {
    latest.current = onPicture;
  });

  const upload = async (file: File) => {
    const reason =
      notAPicture(file) ?? refusal(file, info?.maxUploadSize, info?.acceptedTypes);
    if (reason) {
      setState({ step: "unfit", reason });
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    running.current = controller;
    const { name } = file;
    setState({ step: "uploading", name, sent: 0 });
    const outcome = await send(file, batch, {
      signal,
      cards,
      onProgress: (sent) => setState({ step: "uploading", name, sent }),
      onCreating: () => setState({ step: "creating", name, sent: 1 }),
    });
    if (outcome.kind === "created") {
      // also when the dialog is gone: the lists have a new post
      void client.invalidateQueries({ queryKey: ["posts"] });
    }
    if (outcome.kind === "cancelled") {
      setState({ step: "cancelled", file });
    } else if (outcome.kind === "refused") {
      setState({ step: "refused", error: outcome.error });
    } else if (outcome.kind === "failed") {
      setState({ step: "failed", error: outcome.error, file });
    } else {
      const existed = outcome.kind === "duplicate";
      const id = existed ? outcome.postId : outcome.post.id;
      try {
        const post = await unwrap(
          api.GET("/post/{post_id}", {
            params: {
              path: { post_id: String(id) },
              query: { fields: PICTURE_FIELDS },
            },
            signal,
          }),
        );
        if (isPicture(post)) {
          setState({ step: "done", picture: post, existed });
          latest.current(post);
        } else {
          setState({ step: "other", id: Number(id), what: nameOf(post), existed });
        }
      } catch (error) {
        // sent again, the site says it has it
        setState({ step: "failed", error, file });
      }
    }
    running.current = null;
  };

  return {
    state,
    upload,
    /** says why nothing was sent */
    refuse: useCallback((reason: string) => setState({ step: "unfit", reason }), []),
    cancel: () => running.current?.abort(),
  };
}
