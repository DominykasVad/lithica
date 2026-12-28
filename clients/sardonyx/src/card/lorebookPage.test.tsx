import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { POST } from "@/post/fixtures";
import { INFO, renderApp, type Sent } from "@/test-utils";
import { CARD, lorebookSite } from "./fixtures";

// jsdom lays nothing out: an entry is as high as a browser draws a closed
// one, an open one higher. What the list measures its rows by.
const CLOSED = 30;
const OPEN = 240;
const offsetHeight = Object.getOwnPropertyDescriptor(
  HTMLElement.prototype,
  "offsetHeight",
);

beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
    configurable: true,
    get(this: HTMLElement) {
      if (!this.hasAttribute("data-index")) {
        return 0;
      }
      return this.querySelector("[aria-expanded=true]") ? OPEN : CLOSED;
    },
  });
});

afterEach(() => {
  if (offsetHeight) {
    Object.defineProperty(HTMLElement.prototype, "offsetHeight", offsetHeight);
  }
});

/** A lorebook of `count` entries: every 10th always active, every 7th off. */
function bigBook(count: number) {
  return {
    ...CARD.lorebook,
    entries: Array.from({ length: count }, (_, i) => ({
      keys: [`key${i}`, i % 3 ? "forest" : "harbour"],
      secondaryKeys: i % 5 === 0 ? ["night"] : [],
      content: `Entry ${i} tells of the ${i % 2 ? "Dragon" : "lamp"}.`,
      enabled: i % 7 !== 0,
      order: i,
      name: i % 4 ? `Name ${i}` : "",
      comment: i % 4 ? "" : `Comment ${i}`,
      constant: i % 10 === 0,
      selective: true,
      caseSensitive: i === 2 ? true : null,
      useRegex: null,
      position: i === 2 ? "before_char" : null,
      priority: null,
      id: i,
      extensions: {},
    })),
  };
}

const rows = () =>
  screen.getByTestId("lorebook-entries").querySelectorAll("[data-entry]");
const kindButton = (label: RegExp) => screen.getByRole("button", { name: label });

function searchOf(view: ReturnType<typeof renderApp>) {
  return (view.router.state.matches.at(-1)?.search ?? {}) as Record<string, unknown>;
}

describe("the lorebook page", () => {
  it("says what the lorebook is, and draws only the entries on screen", async () => {
    lorebookSite({ lorebook: bigBook(2500) });
    renderApp("/posts/12?q=sea");
    expect(
      await screen.findByRole("heading", { name: "The Gullrock Ledger", level: 1 }),
    ).toBeInTheDocument();
    const aside = screen.getByRole("complementary", { name: "Details" });
    const fact = (label: string) =>
      within(aside).getByText(label, { selector: "dt" }).nextElementSibling;
    expect(fact("Format")).toHaveTextContent("V3");
    expect(fact("Entries")).toHaveTextContent("2,500");
    expect(fact("Characters")?.textContent).toMatch(/^[\d,]+$/);
    expect(fact("Scan depth")).toHaveTextContent("4");
    expect(fact("Token budget")).toHaveTextContent("2,048");
    expect(
      screen.getByRole("link", { name: "Details and linked cards" }),
    ).toHaveAttribute("href", `#${aside.id}`);
    expect(screen.getByText("Showing 2,500 of 2,500 entries")).toBeInTheDocument();
    await waitFor(() => expect(rows().length).toBeGreaterThan(0));
    // a 768 px window holds ~26 rows of 30 px plus overscan
    expect(rows().length).toBeLessThan(45);
    expect(screen.getByTestId("lorebook-entries").style.height).toBe(
      `${2500 * CLOSED}px`,
    );
    // the way back: to Lorebooks, keeping the search
    const crumbs = within(screen.getByRole("navigation", { name: "Breadcrumb" }));
    expect(crumbs.getByText("The Gullrock Ledger")).toBeInTheDocument();
    expect(crumbs.getByRole("link", { name: "Back to Lorebooks" })).toHaveAttribute(
      "href",
      "/lorebooks?q=sea",
    );
  });

  it("names an entry by its name, else its comment, else its first key", async () => {
    lorebookSite({ lorebook: bigBook(30) });
    renderApp("/posts/12");
    await waitFor(() => expect(rows().length).toBeGreaterThan(4));
    const [first, second] = [...rows()] as [HTMLElement, HTMLElement];
    expect(first).toHaveTextContent("Comment 0");
    expect(second).toHaveTextContent("Name 1");
    expect(second).toHaveTextContent("key1");
    expect(second).toHaveTextContent("forest");
    expect(second).toHaveTextContent("keyword");
    expect(second).not.toHaveTextContent("enabled");
    expect(second).not.toHaveTextContent("disabled");
    // entry 0: always active, and off
    expect(first).toHaveTextContent("always active");
    expect(within(first).getByText("disabled")).toHaveClass("text-warn");
  });

  it("finds entries by key, name, comment or content, whatever the case, with counts per kind", async () => {
    lorebookSite({ lorebook: bigBook(2500) });
    const view = renderApp("/posts/12");
    const user = userEvent.setup();
    const field = await screen.findByRole("searchbox", { name: /Filter entries/ });
    // before: the kinds of every entry
    expect(kindButton(/^All /)).toHaveTextContent("All 2,500");
    expect(kindButton(/^Always active /)).toHaveTextContent("Always active 250");
    expect(kindButton(/^Disabled /)).toHaveTextContent("Disabled 358");
    expect(kindButton(/^Selective /)).toHaveTextContent("Selective 250");

    await user.type(field, "DRAGON");
    await waitFor(() =>
      expect(screen.getByText("Showing 1,250 of 2,500 entries")).toBeInTheDocument(),
    );
    expect(kindButton(/^All /)).toHaveTextContent("All 1,250");
    expect(kindButton(/^Always active /)).toHaveTextContent("Always active 0");
    // by a key, and by a comment
    await user.clear(field);
    await user.type(field, "harbour");
    await waitFor(() =>
      expect(screen.getByText(/^Showing 834 of/)).toBeInTheDocument(),
    );
    await user.clear(field);
    await user.type(field, "comment 12");
    await waitFor(() => expect(screen.getByText(/^Showing 29 of/)).toBeInTheDocument());
    // the URL says it once typing rests, without history entries
    await waitFor(() => expect(searchOf(view).filter).toBe("comment 12"));
    expect(view.router.history.length).toBe(1);
  });

  it("shows one kind at a time, in the URL", async () => {
    lorebookSite({ lorebook: bigBook(100) });
    const view = renderApp("/posts/12");
    const user = userEvent.setup();
    await screen.findByRole("searchbox", { name: /Filter entries/ });
    await user.click(kindButton(/^Disabled /));
    await waitFor(() => expect(searchOf(view).kind).toBe("disabled"));
    expect(kindButton(/^Disabled /)).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("Showing 15 of 100 entries")).toBeInTheDocument();
    for (const row of rows()) {
      expect(row).toHaveTextContent("disabled");
    }
    await user.click(kindButton(/^All /));
    await waitFor(() => expect(searchOf(view).kind).toBeUndefined());
    expect(view.router.history.length).toBe(1);
  });

  it("opens with the filter and kind of the URL", async () => {
    lorebookSite({ lorebook: bigBook(100) });
    renderApp("/posts/12?filter=lamp&kind=constant");
    expect(
      await screen.findByRole("searchbox", { name: /Filter entries/ }),
    ).toHaveValue("lamp");
    expect(kindButton(/^Always active /)).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("Showing 10 of 100 entries")).toBeInTheDocument();
  });

  it("says when no entry matches", async () => {
    lorebookSite({ lorebook: bigBook(10) });
    renderApp("/posts/12?filter=nowhere");
    expect(
      await screen.findByText("No entry matches this filter."),
    ).toBeInTheDocument();
  });

  it("opens and closes an entry: its content and the details it sets", async () => {
    lorebookSite({ lorebook: bigBook(30) });
    renderApp("/posts/12");
    const user = userEvent.setup();
    await waitFor(() => expect(rows().length).toBeGreaterThan(4));
    const third = () =>
      screen
        .getByTestId("lorebook-entries")
        .querySelector("[data-entry='2']") as HTMLElement;
    const toggle = within(third()).getByRole("button");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    const rowKeys = third().querySelector("[data-slot='entry-row-keys']");
    expect(rowKeys).not.toHaveClass("md:hidden");
    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    // opened entry displays all keys cleanly
    const allKeys = third().querySelector("[data-slot='entry-all-keys']");
    expect(allKeys).toHaveTextContent("key2");
    expect(allKeys).toHaveTextContent("forest");
    // once: from md up below the line only, under md in the line only
    expect(rowKeys).toHaveClass("md:hidden");
    expect(allKeys).toHaveClass("hidden", "md:flex");
    expect(third()).toHaveTextContent("Entry 2 tells of the lamp.");
    expect(third()).toHaveTextContent("Order:2");
    expect(third()).toHaveTextContent("Position:before_char");
    expect(third()).toHaveTextContent("Case sensitive:yes");
    expect(third()).toHaveTextContent("Id:2");
    // what the card does not set is not listed
    expect(third()).not.toHaveTextContent("Priority");
    expect(third()).not.toHaveTextContent("Regex");
    // the list makes room for it: measured anew
    await waitFor(() =>
      expect(screen.getByTestId("lorebook-entries").style.height).toBe(
        `${29 * CLOSED + OPEN}px`,
      ),
    );
    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(third()).not.toHaveTextContent("Entry 2 tells of the lamp.");
  });

  it("shows a made-up tag of an entry's content as written", async () => {
    const book = bigBook(3);
    (book.entries[1] as { content: string }).content = "<Nora>\n- *tall*\n\n</Nora>";
    lorebookSite({ lorebook: book });
    renderApp("/posts/12");
    await waitFor(() => expect(rows().length).toBe(3));
    const row = rows()[1] as HTMLElement;
    await userEvent.click(within(row).getByRole("button", { expanded: false }));
    const text = row.querySelector("[data-text=readable]");
    expect(text?.firstElementChild?.textContent).toBe("<Nora>");
    expect(text?.querySelector("li em")).toHaveTextContent("tall");
    expect(text?.lastElementChild?.textContent).toBe("</Nora>");
  });

  it("draws other entries as the window scrolls", async () => {
    lorebookSite({ lorebook: bigBook(2500) });
    renderApp("/posts/12");
    await waitFor(() => expect(rows().length).toBeGreaterThan(0));
    await act(async () => {
      window.scrollTo({ top: 2000 * CLOSED });
    });
    await waitFor(() =>
      expect(
        screen.getByTestId("lorebook-entries").querySelector("[data-entry='2000']"),
      ).not.toBeNull(),
    );
    expect(rows().length).toBeLessThan(45);
  });

  function makeLinkedCards(count: number) {
    const ids = Array.from({ length: count }, (_, i) => i + 101);
    const cards = ids.map((id) => ({
      id,
      kind: "card",
      type: "png",
      thumbnailUrl: `data/generated-thumbnails/${id}.jpg`,
      nsfw: false,
      card: {
        name: `Card ${id}`,
        creator: `maker_${id}`,
        spec: "v2",
        format: "png",
        avatar: null,
        greetingCount: 1,
        lorebookEntryCount: 5,
      },
      lorebook: null,
    }));
    return { ids, cards };
  }

  it("lists 3 linked cards in the sidebar without Show all", async () => {
    const { ids, cards } = makeLinkedCards(3);
    lorebookSite({ lorebook: bigBook(5), cardIds: ids, cards });
    renderApp("/posts/12");
    const aside = await screen.findByRole("complementary", { name: "Details" });
    const section = await within(aside).findByRole("region", {
      name: "Linked cards",
    });
    expect(
      within(section).getByRole("heading", { name: "Linked cards (3)" }),
    ).toBeInTheDocument();
    const first = await within(section).findByRole("link", { name: /Card 101/ });
    expect(first).toHaveAttribute("href", "/posts/101");
    expect(first).toHaveTextContent("maker_101");
    expect(within(section).getAllByRole("link")).toHaveLength(3);
    expect(within(section).queryByRole("button", { name: "Show all" })).toBeNull();
  });

  it("shows the first 12 of 30 linked cards and loads the rest on Show all with listed:any", async () => {
    const { ids, cards } = makeLinkedCards(30);
    const sent = lorebookSite({ lorebook: bigBook(5), cardIds: ids, cards });
    renderApp("/posts/12?q=sea&at=50");
    const user = userEvent.setup();
    const section = await screen.findByRole("region", { name: "Linked cards" });
    expect(
      within(section).getByRole("heading", { name: "Linked cards (30)" }),
    ).toBeInTheDocument();
    await within(section).findByRole("link", { name: /Card 101/ });
    expect(within(section).getAllByRole("link")).toHaveLength(12);
    expect(within(section).queryByText("Card 113")).toBeNull();

    const firstQuery = sent.find((one) => one.path.startsWith("/posts?"))?.path ?? "";
    expect(decodeURIComponent(firstQuery)).toContain("listed:any");

    await user.click(within(section).getByRole("button", { name: "Show all" }));
    expect(await within(section).findByText("Card 130")).toBeInTheDocument();
    expect(within(section).getAllByRole("link")).toHaveLength(30);
    expect(within(section).queryByRole("button", { name: "Show all" })).toBeNull();
  });

  it("loads more than 112 linked cards in chunks of at most 100 per request", async () => {
    const { ids, cards } = makeLinkedCards(125);
    const sent = lorebookSite({ lorebook: bigBook(5), cardIds: ids, cards });
    renderApp("/posts/12");
    const user = userEvent.setup();
    const section = await screen.findByRole("region", { name: "Linked cards" });
    await within(section).findByRole("link", { name: /Card 101/ });
    expect(within(section).getAllByRole("link")).toHaveLength(12);

    await user.click(within(section).getByRole("button", { name: "Show all" }));
    expect(await within(section).findByText("Card 225")).toBeInTheDocument();
    expect(within(section).getAllByRole("link")).toHaveLength(125);

    const postReqs = sent.filter(
      (one) => one.path.startsWith("/posts?") && !one.aborted,
    );
    expect(postReqs).toHaveLength(3);
    const limits = postReqs.map((req) =>
      Number(new URLSearchParams(req.path.split("?")[1] ?? "").get("limit")),
    );
    expect(limits).toEqual([12, 100, 13]);
    for (const limit of limits) {
      expect(limit).toBeLessThanOrEqual(100);
    }
  });

  it("hides NSFW linked card pictures and names under nsfwHidesNames and reveals on click", async () => {
    lorebookSite({
      lorebook: bigBook(5),
      info: { nsfwHidesNames: true },
      cardIds: [201],
      cards: [
        {
          id: 201,
          kind: "card",
          type: "png",
          thumbnailUrl: "data/generated-thumbnails/201.jpg",
          nsfw: true,
          card: {
            name: "Hidden Card",
            creator: "secret_maker",
            spec: "v3",
            format: "png",
            avatar: null,
            greetingCount: 1,
            lorebookEntryCount: 5,
          },
          lorebook: null,
        },
      ],
    });
    renderApp("/posts/12");
    const user = userEvent.setup();
    const section = await screen.findByRole("region", { name: "Linked cards" });
    expect(
      await within(section).findByRole("link", { name: "NSFW card" }),
    ).toBeInTheDocument();
    expect(section).not.toHaveTextContent("Hidden Card");
    expect(section).not.toHaveTextContent("secret_maker");
    expect(section.querySelector("img")).toHaveClass("blur-2xl");

    await user.click(within(section).getByRole("button", { name: "Show this post" }));
    expect(
      await within(section).findByRole("link", { name: /Hidden Card/ }),
    ).toBeInTheDocument();
    expect(section).toHaveTextContent("secret_maker");
    expect(section.querySelector("img")).not.toHaveClass("blur-2xl");
  });

  it("still opens an old link carrying cardsAt and ignores it", async () => {
    const { ids, cards } = makeLinkedCards(3);
    lorebookSite({ lorebook: bigBook(5), cardIds: ids, cards });
    renderApp("/posts/12?cardsAt=50&q=sea");
    expect(
      await screen.findByRole("heading", { name: "The Gullrock Ledger", level: 1 }),
    ).toBeInTheDocument();
    const linked = await screen.findByRole("region", { name: "Linked cards" });
    expect(
      await within(linked).findByRole("link", { name: /Card 101/ }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Pages" })).toBeNull();
  });

  it("says when the lorebook is not linked to any card", async () => {
    lorebookSite({ lorebook: bigBook(5), cardIds: [], cards: [] });
    renderApp("/posts/12");
    expect(await screen.findByText("Not linked to any card.")).toBeInTheDocument();
  });

  it("shows post actions, facts, and tags, and refreshes after editing tags", async () => {
    sessionStorage.setItem(
      "sardonyx.session",
      JSON.stringify({ user: "ada", token: "f5a2c0de-0000-4000-8000-000000000001" }),
    );
    const state = {
      post: {
        ...POST,
        id: 12,
        version: 3,
        kind: "lorebook",
        type: null,
        mimeType: null,
        fileSize: null,
        canvasWidth: null,
        canvasHeight: null,
        contentUrl: null,
        thumbnailUrl: null,
        card: null,
        lorebook: { name: "The Gullrock Ledger", entryCount: 5 },
      } as Record<string, unknown>,
    };
    lorebookSite({
      lorebook: bigBook(5),
      cardIds: [],
      cards: [],
      info: {
        config: {
          ...INFO.config,
          privileges: {
            "posts:edit:tags": "regular",
            "posts:edit:safety": "power",
            "posts:edit:listed": "regular",
            "posts:delete": "moderator",
          },
        },
      },
      routes: {
        "GET /user/ada": { body: { name: "ada", rank: "moderator" } },
        "GET /post/12": () => ({ body: state.post }),
        "PUT /post/12": (sent: Sent) => {
          const body = sent.body as { tags?: string[]; version: number };
          state.post = {
            ...state.post,
            version: body.version + 1,
            ...(body.tags
              ? {
                  tags: body.tags.map((name) => ({
                    names: [name],
                    category: "default",
                    usages: 1,
                  })),
                }
              : {}),
          };
          return { body: state.post };
        },
      },
    });
    renderApp("/posts/12");
    const user = userEvent.setup();
    const aside = (await screen.findByRole("complementary")) as HTMLElement;
    expect(within(aside).getByRole("button", { name: /^Edit / })).toBeInTheDocument();
    expect(
      within(aside).getByRole("button", { name: "Delete post" }),
    ).toBeInTheDocument();
    expect(
      within(aside).getByText("Safety", { selector: "dt" }).nextElementSibling,
    ).toHaveTextContent("sketchy");
    expect(
      await within(aside).findByRole("link", { name: /^coastal/ }),
    ).toBeInTheDocument();
    // no download or share links on a lorebook page
    expect(within(aside).queryByRole("button", { name: /Download/ })).toBeNull();
    expect(within(aside).queryByRole("region", { name: /Share links/ })).toBeNull();

    // edit tags and verify the page refreshes with the new tag
    await user.click(within(aside).getByRole("button", { name: /^Edit / }));
    const tagsField = within(aside).getByRole("combobox", { name: /^Tags/ });
    await user.type(tagsField, "worldbook{Enter}");
    await user.click(within(aside).getByRole("button", { name: "Save" }));
    expect(
      await within(aside).findByRole("link", { name: /^worldbook/ }),
    ).toBeInTheDocument();
  });
});
