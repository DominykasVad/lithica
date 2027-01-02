import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { fakeSite, INFO, renderApp, type Sent } from "@/test-utils";
import {
  countLibraryFilters,
  readLibraryFilters,
  writeLibraryFilter,
} from "./libraryFilters";

describe("library filters in the query text", () => {
  it("reads canonical values and server aliases", () => {
    expect(readLibraryFilters("")).toEqual({
      type: { state: "none" },
      safety: { state: "none" },
      card: { state: "none" },
    });
    expect(readLibraryFilters("type:image safety:safe")).toEqual({
      type: { state: "set", value: "image" },
      safety: { state: "set", value: "safe" },
      card: { state: "none" },
    });
    for (const alias of ["animation", "anim", "animated", "gif", "GIF"]) {
      expect(readLibraryFilters(`type:${alias}`).type).toEqual({
        state: "set",
        value: "animation",
      });
    }
    for (const alias of ["video", "webm", "WEBM"]) {
      expect(readLibraryFilters(`type:${alias}`).type).toEqual({
        state: "set",
        value: "video",
      });
    }
    expect(readLibraryFilters("safety:questionable").safety).toEqual({
      state: "set",
      value: "sketchy",
    });
    expect(readLibraryFilters("rating:sketchy").safety).toEqual({
      state: "set",
      value: "sketchy",
    });
    expect(readLibraryFilters("RATING:questionable").safety).toEqual({
      state: "set",
      value: "sketchy",
    });
    expect(readLibraryFilters("rating:unsafe").safety).toEqual({
      state: "set",
      value: "unsafe",
    });
  });

  it("reads negated, multi-value, repeated, or unknown values as custom", () => {
    for (const query of [
      "-type:image",
      "type:image,video",
      "type:image type:video",
      "type:flash",
      "type:swf",
      "type:im*",
    ]) {
      expect(readLibraryFilters(query).type).toEqual({ state: "custom" });
    }
    for (const query of [
      "-safety:unsafe",
      "-rating:safe",
      "safety:safe,sketchy",
      "safety:safe rating:unsafe",
      "safety:other",
    ]) {
      expect(readLibraryFilters(query).safety).toEqual({ state: "custom" });
    }
  });

  it("writes only its own key, replaces aliases and repeated tokens, and leaves others untouched", () => {
    expect(writeLibraryFilter("sea  -nsfw", "type", "video")).toBe(
      "sea  -nsfw type:video",
    );
    expect(writeLibraryFilter("sea  type:gif  -nsfw", "type", "image")).toBe(
      "sea  type:image  -nsfw",
    );
    expect(writeLibraryFilter("sea type:flash type:video -nsfw", "type", null)).toBe(
      "sea -nsfw",
    );
    // rating: belongs to safety and is replaced with canonical safety:
    expect(
      writeLibraryFilter("sea rating:questionable safety:unsafe", "safety", "safe"),
    ).toBe("sea safety:safe");
    expect(
      writeLibraryFilter("sea -rating:unsafe -type:gif", "safety", "sketchy"),
    ).toBe("sea safety:sketchy -type:gif");
    expect(writeLibraryFilter("rating:safe sea", "safety", null)).toBe("sea");
  });

  it("counts active and custom filters", () => {
    expect(countLibraryFilters("sea -nsfw sort:area", true)).toBe(0);
    expect(countLibraryFilters("type:gif", true)).toBe(1);
    expect(countLibraryFilters("type:flash rating:questionable", true)).toBe(2);
    expect(countLibraryFilters("safety:safe rating:unsafe", true)).toBe(1);
    expect(countLibraryFilters("type:gif -card:5 listed:any", true)).toBe(2);
    // not shown without the cards module, so not counted either
    expect(countLibraryFilters("type:gif card:5", false)).toBe(1);
  });

  it("reads one card, and anything else of `card:` as custom", () => {
    for (const query of ["card:12", "sea CARD:12 listed:any", "card:12 listed:no"]) {
      expect(readLibraryFilters(query).card).toEqual({ state: "set", value: 12 });
    }
    for (const query of [
      "-card:12",
      "card:12,13",
      "card:12 card:13",
      "card:12 -card:13",
      "card:12..",
      "card-min:12",
      "card:",
      "card:ada",
      "card:0",
    ]) {
      expect(readLibraryFilters(query).card).toEqual({ state: "custom" });
    }
    expect(readLibraryFilters("card card-name:ada").card).toEqual({ state: "none" });
  });

  it("writes a card with listed:any, unless the query says what is listed", () => {
    expect(writeLibraryFilter("", "card", 12)).toBe("card:12 listed:any");
    expect(writeLibraryFilter("sea ", "card", 12)).toBe("sea card:12 listed:any");
    for (const listed of ["listed:no", "listed:yes", "-listed:yes", "LISTED:any"]) {
      expect(writeLibraryFilter(`${listed} sea`, "card", 12)).toBe(
        `${listed} sea card:12`,
      );
    }
    // in place of what there was of `card:`
    expect(writeLibraryFilter("-card:1 sea card:2,3", "card", 12)).toBe(
      "card:12 sea listed:any",
    );
  });

  it("takes a card out with its listed:any, and no other listed:", () => {
    const without = (query: string) => writeLibraryFilter(query, "card", null);
    expect(without("card:12 listed:any")).toBe("");
    expect(without("listed:any sea card:12 type:gif")).toBe("sea type:gif");
    expect(without("sea card:12 listed:no")).toBe("sea listed:no");
    expect(without("sea card:12")).toBe("sea");
    expect(without("-card:1 sea card:2,3 listed:any")).toBe("sea");
    // no card there: nothing to take out
    expect(without("sea listed:any")).toBe("sea listed:any");
    // the other filters leave listed: alone
    expect(writeLibraryFilter("type:gif listed:any", "type", null)).toBe("listed:any");
  });
});

function site(cards = true) {
  return fakeSite({
    "GET /info": { body: cards ? INFO : { ...INFO, modules: [] } },
    "GET /posts": (sent: Sent) => {
      const asked = new URLSearchParams(sent.path.split("?")[1] ?? "");
      return {
        body: {
          query: asked.get("query") ?? "",
          offset: 0,
          limit: 100,
          total: 1,
          results: [
            {
              id: 1,
              kind: "media",
              type: "image",
              thumbnailUrl: "data/generated-thumbnails/1.jpg",
              nsfw: false,
            },
          ],
        },
      };
    },
  });
}

describe("Library filters panel", () => {
  it("works in Library even when the cards module is off", async () => {
    site(false);
    const view = renderApp("/library?q=sea%20rating%3Aquestionable");
    const user = userEvent.setup();
    const panel = await screen.findByRole("complementary", {
      name: "Library filters",
    });
    expect(within(panel).getByLabelText("Type")).toHaveValue("");
    expect(within(panel).getByLabelText("Safety")).toHaveValue("sketchy");

    await user.selectOptions(within(panel).getByLabelText("Type"), "animation");
    await waitFor(() =>
      expect(view.router.state.location.search).toEqual({
        q: "sea rating:questionable type:animation",
      }),
    );

    await user.selectOptions(within(panel).getByLabelText("Safety"), "");
    await waitFor(() =>
      expect(view.router.state.location.search).toEqual({
        q: "sea type:animation",
      }),
    );
  });

  it("shows Custom for unsupported tokens and replaces them when changed", async () => {
    site(true);
    const view = renderApp("/library?q=type%3Aflash%20-safety%3Aunsafe");
    const user = userEvent.setup();
    const panel = await screen.findByRole("complementary", {
      name: "Library filters",
    });
    const typeSelect = within(panel).getByLabelText("Type") as HTMLSelectElement;
    const safetySelect = within(panel).getByLabelText("Safety") as HTMLSelectElement;
    expect(typeSelect.value).toBe("custom");
    expect(safetySelect.value).toBe("custom");

    await user.selectOptions(typeSelect, "video");
    await waitFor(() =>
      expect(view.router.state.location.search).toEqual({
        q: "type:video -safety:unsafe",
      }),
    );
  });

  it("does not appear on Cards or Lorebooks", async () => {
    site(true);
    const cards = renderApp("/cards");
    await screen.findByRole("complementary", { name: "Card filters" });
    expect(screen.queryByRole("complementary", { name: "Library filters" })).toBeNull();
    cards.unmount();

    site(true);
    renderApp("/lorebooks");
    await screen.findByRole("search");
    expect(screen.queryByRole("complementary", { name: "Library filters" })).toBeNull();
    expect(screen.queryByRole("complementary", { name: "Card filters" })).toBeNull();
  });
});

describe("the Card filter", () => {
  const CARDS = [
    { id: 12, nsfw: false, card: { name: "Ada the Keeper" } },
    { id: 13, nsfw: true, card: { name: "Night Ada" } },
    { id: 14, nsfw: false, card: { name: "Mira Vell" } },
  ];

  function cardSite(info: object = {}) {
    const sent = fakeSite({
      "GET /info": { body: { ...INFO, ...info } },
      "GET /posts": ({ path }: Sent) => {
        const query = new URLSearchParams(path.split("?")[1]).get("query") ?? "";
        const id = query.match(/^id:(\d+) /)?.[1];
        const words = [...query.matchAll(/card-name:\*(\S+)\*/g)].map((one) =>
          String(one[1]).toLowerCase(),
        );
        const results = CARDS.filter((one) =>
          id
            ? one.id === Number(id)
            : query.startsWith("kind:card") &&
              words.every((word) => one.card.name.toLowerCase().includes(word)),
        );
        return {
          body: { query, offset: 0, limit: 100, total: results.length, results },
        };
      },
    });
    return () =>
      sent
        .filter((one) => one.path.startsWith("/posts?"))
        .map((one) => new URLSearchParams(one.path.split("?")[1]));
  }

  const group = () => screen.findByRole("group", { name: "Card filter" });
  const field = async () =>
    within(await group()).getByRole("combobox", { name: "Card" });

  const options = async () =>
    within(await screen.findByRole("listbox", { name: "Cards" })).getAllByRole(
      "option",
    );

  it("finds cards by words of their name, and writes the chosen one", async () => {
    const asked = cardSite();
    const view = renderApp("/library?q=sea");
    const user = userEvent.setup();

    // the newest ones while nothing is typed
    await user.click(await field());
    expect(await options()).toHaveLength(3);
    const newest = asked().find((one) => one.get("query") === "kind:card listed:any");
    expect(newest?.get("limit")).toBe("20");

    await user.type(await field(), "ada keeper");
    await waitFor(async () => expect(await options()).toHaveLength(1));
    expect((await options())[0]).toHaveTextContent("Ada the Keeper#12");
    expect(asked().map((one) => one.get("query"))).toContain(
      "kind:card listed:any card-name:*ada* card-name:*keeper*",
    );

    await user.keyboard("{ArrowDown}{Enter}");
    await waitFor(() =>
      expect(view.router.state.location.search).toEqual({
        q: "sea card:12 listed:any",
      }),
    );
    const link = await screen.findByRole("link", { name: "Ada the Keeper" });
    expect(link).toHaveAttribute("href", "/posts/12");
    expect(screen.queryByRole("combobox", { name: "Card" })).toBeNull();
    expect(await group()).toHaveFocus();

    await user.click(within(await group()).getByRole("button", { name: "Remove" }));
    await waitFor(() =>
      expect(view.router.state.location.search).toEqual({ q: "sea" }),
    );
    expect(await field()).toHaveValue("");
    expect(await group()).toHaveFocus();
  });

  it("shows what is typed in the query, by its number when there is no name", async () => {
    cardSite();
    renderApp("/library?q=card%3A99");
    const link = await within(await group()).findByRole("link", { name: "Card 99" });
    expect(link).toHaveAttribute("href", "/posts/99");

    const user = userEvent.setup();
    const line = within(screen.getByRole("search")).getByRole("combobox");
    await user.clear(line);
    await user.type(line, "card:14");
    expect(
      await within(await group()).findByRole("link", { name: "Mira Vell" }),
    ).toBeInTheDocument();
  });

  it("hides a NSFW card's name where names are hidden", async () => {
    cardSite({ nsfwHidesNames: true });
    renderApp("/library?q=card%3A13");
    expect(
      await within(await group()).findByRole("link", { name: "NSFW card" }),
    ).toBeInTheDocument();
    expect(screen.queryByText("Night Ada")).toBeNull();
  });

  it("hides it in the list too, and shows it where names are not hidden", async () => {
    cardSite({ nsfwHidesNames: true });
    const hidden = renderApp("/library");
    const user = userEvent.setup();
    await user.click(await field());
    expect(await screen.findByRole("option", { name: /NSFW card/ })).toHaveTextContent(
      "#13",
    );
    expect(screen.queryByText("Night Ada")).toBeNull();
    hidden.unmount();

    cardSite();
    renderApp("/library?q=card%3A13");
    expect(
      await within(await group()).findByRole("link", { name: "Night Ada" }),
    ).toBeInTheDocument();
  });

  it("says Custom for several or negated ones, until changed", async () => {
    cardSite();
    const view = renderApp("/library?q=-card%3A12%20sea%20listed%3Aany");
    const user = userEvent.setup();
    expect(within(await group()).getByText("Custom")).toBeInTheDocument();
    expect(view.router.state.location.search).toEqual({
      q: "-card:12 sea listed:any",
    });
    await user.click(await field());
    await user.click(await screen.findByRole("option", { name: /Mira Vell/ }));
    await waitFor(() =>
      expect(view.router.state.location.search).toEqual({
        q: "card:14 sea listed:any",
      }),
    );
  });

  it("is not there without the cards module", async () => {
    cardSite({ modules: [] });
    renderApp("/library?q=card%3A12");
    const panel = await screen.findByRole("complementary", { name: "Library filters" });
    expect(within(panel).getByLabelText("Safety")).toBeInTheDocument();
    expect(within(panel).queryByText("Card")).toBeNull();
    expect(screen.queryByRole("group", { name: "Card filter" })).toBeNull();
    expect(
      screen.getByRole("button", { name: "Filters and tags" }),
    ).toBeInTheDocument();
  });
});
