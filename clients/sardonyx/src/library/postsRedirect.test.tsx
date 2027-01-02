import { act, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { fakeSite, INFO, renderApp, type Sent } from "@/test-utils";

function searchOf(view: ReturnType<typeof renderApp>) {
  return (view.router.state.matches.at(-1)?.search ?? {}) as {
    q?: string;
    at?: number;
  };
}

function params(sent: Sent): URLSearchParams {
  return new URLSearchParams(sent.path.split("?")[1] ?? "");
}

const probeRequests = (sent: Sent[]) =>
  sent.filter(
    (one) =>
      one.method === "GET" &&
      one.path.startsWith("/posts?") &&
      params(one).get("limit") === "1" &&
      params(one).get("fields") === "id" &&
      !one.aborted,
  );

describe("/posts redirect", () => {
  it("rule 1: goes to /library with q and at unchanged when cards is off or GET /info fails", async () => {
    const offSent = fakeSite({
      "GET /info": { body: { ...INFO, modules: [] } },
      "GET /posts": {
        body: { query: "", offset: 0, limit: 100, total: 0, results: [] },
      },
    });
    const offView = renderApp("/posts?q=kind%3Amedia+card-spec%3Av2&at=50");
    await waitFor(() =>
      expect(offView.router.state.location.pathname).toBe("/library"),
    );
    expect(searchOf(offView)).toEqual({
      q: "kind:media card-spec:v2",
      at: 50,
    });
    expect(probeRequests(offSent)).toEqual([]);
    offView.unmount();

    const failSent = fakeSite({
      "GET /info": {
        status: 503,
        body: { name: "HttpError", title: "Busy", description: "Down." },
      },
      "GET /posts": {
        body: { query: "", offset: 0, limit: 100, total: 0, results: [] },
      },
    });
    const failView = renderApp("/posts?q=sea&at=20");
    await waitFor(() =>
      expect(failView.router.state.location.pathname).toBe("/library"),
    );
    expect(searchOf(failView)).toEqual({ q: "sea", at: 20 });
    expect(probeRequests(failSent)).toEqual([]);
  });

  it("rule 2: goes to the section named by a single positive kind: token, stripping it and keeping at", async () => {
    for (const [q, expectedPath, expectedQ] of [
      ["sea kind:card", "/cards", "sea"],
      ["sea kind:lorebook", "/lorebooks", "sea"],
      ["kind:media", "/library", undefined],
    ] as const) {
      const sent = fakeSite({
        "GET /info": { body: INFO },
        "GET /posts": {
          body: { query: "", offset: 0, limit: 100, total: 0, results: [] },
        },
      });
      const view = renderApp(`/posts?q=${encodeURIComponent(q)}&at=100`);
      await waitFor(() =>
        expect(view.router.state.location.pathname).toBe(expectedPath),
      );
      expect(searchOf(view)).toEqual({
        ...(expectedQ ? { q: expectedQ } : {}),
        at: 100,
      });
      expect(probeRequests(sent)).toEqual([]);
      view.unmount();
    }
  });

  it("rule 3: goes to /cards for any non-negated card-* token without probing", async () => {
    const sent = fakeSite({
      "GET /info": { body: INFO },
      "GET /posts": {
        body: { query: "", offset: 0, limit: 100, total: 0, results: [] },
      },
    });
    const view = renderApp(
      `/posts?q=${encodeURIComponent("sea card-greetings-min:2")}&at=50`,
    );
    await waitFor(() => expect(view.router.state.location.pathname).toBe("/cards"));
    expect(searchOf(view)).toEqual({
      q: "sea card-greetings-min:2",
      at: 50,
    });
    expect(probeRequests(sent)).toEqual([]);
  });

  it("rule 3: goes to /lorebooks for a non-negated lorebook-name token", async () => {
    const sent = fakeSite({
      "GET /info": { body: INFO },
      "GET /posts": {
        body: { query: "", offset: 0, limit: 100, total: 0, results: [] },
      },
    });
    const view = renderApp(`/posts?q=${encodeURIComponent("lorebook-name:*gull*")}`);
    await waitFor(() => expect(view.router.state.location.pathname).toBe("/lorebooks"));
    expect(searchOf(view)).toEqual({ q: "lorebook-name:*gull*" });
    expect(probeRequests(sent)).toEqual([]);
  });

  it("goes to /library for a card's pictures, and to /cards for a card's name", async () => {
    fakeSite({
      "GET /info": { body: INFO },
      // what `card:` finds is neither a card nor a lorebook
      "GET /posts": {
        body: { query: "", offset: 0, limit: 100, total: 0, results: [] },
      },
    });
    const pictures = renderApp("/posts?q=card%3A12%20listed%3Aany");
    await waitFor(() =>
      expect(pictures.router.state.location.pathname).toBe("/library"),
    );
    expect(searchOf(pictures)).toEqual({ q: "card:12 listed:any" });
    pictures.unmount();

    const named = renderApp("/posts?q=card-name%3A*ada*");
    await waitFor(() => expect(named.router.state.location.pathname).toBe("/cards"));
  });

  it("rule 4: probes Cards then Lorebooks in order, showing Opening the search while waiting", async () => {
    // Cards has a result -> stops without asking Lorebooks
    let releaseCards = () => {};
    const holdCards = new Promise<void>((resolve) => {
      releaseCards = resolve;
    });
    const cardsSent = fakeSite({
      "GET /info": { body: INFO },
      "GET /posts": async (req: Sent) => {
        const query = params(req).get("query") ?? "";
        if (params(req).get("limit") === "1" && query.includes("kind:card")) {
          await holdCards;
          return {
            body: { query, offset: 0, limit: 1, total: 2, results: [{ id: 1 }] },
          };
        }
        return { body: { query, offset: 0, limit: 100, total: 2, results: [] } };
      },
    });
    const cardsView = renderApp("/posts?q=sea&at=50");
    expect(await screen.findByText("Opening the search…")).toBeInTheDocument();
    releaseCards();
    await waitFor(() =>
      expect(cardsView.router.state.location.pathname).toBe("/cards"),
    );
    expect(searchOf(cardsView)).toEqual({ q: "sea", at: 50 });
    expect(probeRequests(cardsSent).map((one) => params(one).get("query"))).toEqual([
      "sea kind:card",
    ]);
    cardsView.unmount();

    // Cards empty, Lorebooks has a result -> goes to /lorebooks
    const bookSent = fakeSite({
      "GET /info": { body: INFO },
      "GET /posts": (req: Sent) => {
        const query = params(req).get("query") ?? "";
        const total = query.includes("kind:lorebook") ? 1 : 0;
        return { body: { query, offset: 0, limit: 100, total, results: [] } };
      },
    });
    const bookView = renderApp("/posts?q=sea&at=20");
    await waitFor(() =>
      expect(bookView.router.state.location.pathname).toBe("/lorebooks"),
    );
    expect(searchOf(bookView)).toEqual({ q: "sea", at: 20 });
    expect(probeRequests(bookSent).map((one) => params(one).get("query"))).toEqual([
      "sea kind:card",
      "sea kind:lorebook",
    ]);
    bookView.unmount();

    // Both Cards and Lorebooks empty (including empty q) -> goes to /library without probing Library
    const libSent = fakeSite({
      "GET /info": { body: INFO },
      "GET /posts": (req: Sent) => ({
        body: {
          query: params(req).get("query") ?? "",
          offset: 0,
          limit: 100,
          total: 0,
          results: [],
        },
      }),
    });
    const libView = renderApp("/posts?at=100");
    await waitFor(() =>
      expect(libView.router.state.location.pathname).toBe("/library"),
    );
    expect(searchOf(libView)).toEqual({ at: 100 });
    expect(probeRequests(libSent).map((one) => params(one).get("query"))).toEqual([
      "kind:card",
      "kind:lorebook",
    ]);
    libView.unmount();

    // Negated card-* token does not trigger rule 3; probe failure falls back to /library
    fakeSite({
      "GET /info": { body: INFO },
      "GET /posts": (req: Sent) =>
        params(req).get("limit") === "1"
          ? {
              status: 503,
              body: { name: "HttpError", title: "Busy", description: "Down." },
            }
          : { body: { query: "", offset: 0, limit: 100, total: 0, results: [] } },
    });
    const errView = renderApp("/posts?q=-card-spec%3Av2");
    await waitFor(() =>
      expect(errView.router.state.location.pathname).toBe("/library"),
    );
    expect(searchOf(errView)).toEqual({ q: "-card-spec:v2" });
  });

  it("replaces the history entry so Back does not return to /posts", async () => {
    fakeSite({
      "GET /info": { body: INFO },
      "GET /posts": (req: Sent) => {
        const query = params(req).get("query") ?? "";
        return {
          body: {
            query,
            offset: 0,
            limit: 100,
            total: query.includes("kind:card") ? 1 : 0,
            results: [],
          },
        };
      },
    });
    const view = renderApp("/");
    await screen.findByRole("heading", { name: "My cards" });
    await act(async () => {
      await view.router.navigate({ to: "/posts", search: { q: "sea", at: 50 } });
    });
    await waitFor(() => expect(view.router.state.location.pathname).toBe("/cards"));
    expect(searchOf(view)).toEqual({ q: "sea", at: 50 });

    act(() => view.router.history.back());
    await waitFor(() => expect(view.router.state.location.pathname).toBe("/"));
  });

  it("still applies the rules when cached GET /info data exists and a background refresh failed", async () => {
    let infoFailing = false;
    fakeSite({
      "GET /info": () =>
        infoFailing
          ? {
              status: 503,
              body: { name: "HttpError", title: "Busy", description: "Restarting." },
            }
          : { body: INFO },
      "GET /posts": (req: Sent) => {
        const query = params(req).get("query") ?? "";
        return {
          body: {
            query,
            offset: 0,
            limit: 100,
            total: query.includes("kind:card") ? 1 : 0,
            results: [],
          },
        };
      },
    });
    const view = renderApp("/");
    await screen.findByRole("heading", { name: "My cards" });

    infoFailing = true;
    await act(async () => {
      await view.queryClient.refetchQueries({ queryKey: ["info"] });
    });

    await act(async () => {
      await view.router.navigate({ to: "/posts", search: { q: "sea" } });
    });
    await waitFor(() => expect(view.router.state.location.pathname).toBe("/cards"));
    expect(searchOf(view)).toEqual({ q: "sea" });
  });
});
