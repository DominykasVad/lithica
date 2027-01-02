import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";
import { api } from "@/api/client";
import { unwrap } from "@/api/errors";
import { infoQuery } from "@/app/info";
import {
  availableSections,
  CARDS_SECTION,
  hasCardToken,
  hasLorebookToken,
  kindRedirect,
  LOREBOOKS_SECTION,
  type SectionPath,
  scopedQuery,
} from "@/app/sections";
import { type LibrarySearch, librarySearch } from "./search";

/**
 * `/posts` redirect: sends old `/posts?q=…&at=…` links and tag links from
 * `/tags` to the right section, replacing the history entry so Back never
 * lands here again. Rendered as a component (not a loader) so a visitor on a
 * `visibility: login` site causes no request before logging in.
 */
export function PostsRedirect({ search }: { search: LibrarySearch }) {
  const { q = "", at } = search;
  const info = useQuery(infoQuery);
  const navigate = useNavigate();

  const hasInfo = info.data !== undefined;
  const infoFailed = !hasInfo && info.isError;
  const modules = info.data?.modules;

  useEffect(() => {
    if (!hasInfo && !infoFailed) {
      return;
    }
    const enabled = modules ?? [];
    const hasCards = enabled.includes("cards");
    const available = availableSections(enabled);

    // 1. Cards off, or GET /info failed with no cached data: /library, q unchanged.
    if (!hasCards) {
      void navigate({
        to: "/library",
        search: librarySearch(q, at),
        replace: true,
      });
      return;
    }

    // 2. Single non-negated kind: token naming an available section.
    const byKind = kindRedirect(q, available);
    if (byKind) {
      void navigate({
        to: byKind.section.to,
        search: librarySearch(byKind.query, at),
        replace: true,
      });
      return;
    }

    // 3. Any non-negated token that only finds cards, or only lorebooks.
    const isCards = hasCardToken(q);
    if (isCards || hasLorebookToken(q)) {
      void navigate({
        to: isCards ? CARDS_SECTION.to : LOREBOOKS_SECTION.to,
        search: librarySearch(q, at),
        replace: true,
      });
      return;
    }

    // 4. First of Cards, Lorebooks, Library that has a result (probing Cards
    // and Lorebooks only, one after the other; any failure falls back to Library).
    const controller = new AbortController();
    let done = false;
    const probe = async () => {
      let destination: SectionPath = "/library";
      for (const section of [CARDS_SECTION, LOREBOOKS_SECTION] as const) {
        try {
          const data = await unwrap(
            api.GET("/posts", {
              params: {
                query: {
                  query: scopedQuery(q, section, true),
                  limit: 1,
                  fields: "id",
                },
              },
              signal: controller.signal,
            }),
          );
          if (controller.signal.aborted) {
            return;
          }
          if ((data.total ?? 0) > 0) {
            destination = section.to;
            break;
          }
        } catch {
          if (controller.signal.aborted) {
            return;
          }
          destination = "/library";
          break;
        }
      }
      done = true;
      if (!controller.signal.aborted) {
        void navigate({
          to: destination,
          search: librarySearch(q, at),
          replace: true,
        });
      }
    };
    void probe();
    return () => {
      if (!done) {
        controller.abort();
      }
    };
  }, [hasInfo, infoFailed, modules, q, at, navigate]);

  return (
    <main className="mx-auto max-w-[1360px] px-4 py-6 sm:px-8">
      <p className="text-muted-foreground">Opening the search…</p>
    </main>
  );
}
