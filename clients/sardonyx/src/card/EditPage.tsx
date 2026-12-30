import { useQuery } from "@tanstack/react-query";
import { Link, lazyRouteComponent, Navigate, useParams } from "@tanstack/react-router";
import { Suspense, useState } from "react";
import { infoQuery, useHasCards } from "@/app/info";
import { ApiErrorMessage } from "@/components/ApiErrorMessage";
import { postFields, postQuery } from "@/post/queries";
import { placeInList } from "@/post/search";
import { useEditSearch } from "./useEditor";

const EDITORS = {
  card: lazyRouteComponent(() => import("./EditCardPage"), "EditCard"),
  lorebook: lazyRouteComponent(() => import("./EditLorebookPage"), "EditLorebook"),
};

/** The editor that fits the post, each loaded on its own; a picture or video has none. */
function EditPost({ param, id }: { param: string; id: number }) {
  const valid = Number.isSafeInteger(id) && id > 0;
  const search = useEditSearch();
  const info = useQuery(infoQuery);
  const hasCards = useHasCards();
  // chosen once: an editor stays open, whatever becomes of the login or the post
  const [kind, setKind] = useState<string | null>(null);
  const post = useQuery({
    ...postQuery(id, postFields(hasCards)),
    enabled: valid && hasCards && kind === null,
  });
  if (kind === null && post.data?.kind) {
    setKind(post.data.kind);
  }

  if (kind === "card" || kind === "lorebook") {
    const Editor = EDITORS[kind];
    return (
      <Suspense fallback={<p className="text-muted-foreground">Loading the {kind}…</p>}>
        <Editor param={param} id={id} />
      </Suspense>
    );
  }
  if (!valid || (info.data && !hasCards) || kind !== null) {
    return (
      <Navigate
        to="/posts/$id"
        params={{ id: param }}
        search={placeInList(search)}
        replace
      />
    );
  }
  return (
    <>
      {info.isError || post.isError ? (
        <ApiErrorMessage error={info.error ?? post.error} />
      ) : (
        <p className="text-muted-foreground">Loading the post…</p>
      )}
      <Link
        to="/posts/$id"
        params={{ id: param }}
        search={placeInList(search)}
        className="inline-flex min-h-10 items-center self-start text-link underline-offset-4 hover:underline md:min-h-0"
      >
        Back to post
      </Link>
    </>
  );
}

/** `/posts/$id/edit`: a card's or a lorebook's document and its post's fields, with one Save. */
export function EditPage() {
  const { id: param } = useParams({ from: "/posts/$id/edit" });
  return (
    <main className="flex flex-col gap-2 px-4 pb-4 text-sm md:text-xs">
      <EditPost key={param} param={param} id={Number(param)} />
    </main>
  );
}
