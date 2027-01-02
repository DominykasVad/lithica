/** The tab "Lorebooks" of the card editor: links, entries, and saving them with the card. */
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { POST } from "@/post/fixtures";
import { fakeSite, INFO, renderApp, type Sent } from "@/test-utils";

// lazy routes: loaded here, not in the first test's wait for the page
beforeAll(() =>
  Promise.all([
    import("./EditPage"),
    import("./EditCardPage"),
    import("./EditLorebookPage"),
    import("@/post/PostPage"),
  ]),
);

const ALL = {
  "posts:edit:tags": "regular",
  "posts:edit:safety": "regular",
  "posts:edit:source": "regular",
  "posts:edit:listed": "regular",
  "posts:edit:document": "regular",
};
const draftOf = (id: number) => `sardonyx.draft.${id}.ada`;

type Json = Record<string, unknown>;
interface Document {
  post: number;
  version: number;
  nsfw: boolean;
  data: Json;
}

const card = (lorebooks: number[]) => ({
  spec: "v2",
  card: {
    spec: "chara_card_v2",
    spec_version: "2.0",
    data: { name: "Mira Vell", description: "Keeper.", extensions: {} },
  },
  lorebooks,
});
const book = (name: string, entries: unknown = []) => ({
  spec: "v3",
  book: { name, entries },
});
const TIDES = [
  { id: 1, comment: "Sea", keys: ["sea"], content: "Deep.", enabled: true, x: 1 },
  {
    id: 2,
    comment: "Fog",
    keys: ["fog"],
    content: "Thick.",
    enabled: true,
    extensions: { position: 4, depth: 4, role: 0, probability: 80, sticky: 3 },
  },
  { id: 3, comment: "Gull", keys: ["gull"], content: "Loud.", constant: true },
];

const problem = (status: number, name: string) => ({
  status,
  body: { name, title: "No", description: `${name}.` },
});

/**
 * Card 5 linking 12 (Gullrock), 90 (which the user can't see) and 13 (Ledger),
 * with 14 and 15 to link. All are the site's state: an edit of an old
 * version is a 409.
 */
function site({
  lorebooks = [12, 90, 13],
  entries = TIDES as unknown,
  nsfw = [] as number[],
  info = {} as Json,
  cardIds = [5],
  privileges = ALL as Json,
  /** in place of what the site would do */
  answer = (_sent: Sent): { status: number; body: unknown } | null => null,
} = {}) {
  localStorage.setItem("sardonyx.tagField", "text");
  sessionStorage.setItem(
    "sardonyx.session",
    JSON.stringify({ user: "ada", token: "f5a2c0de" }),
  );
  const state = new Map<number, Document>(
    (
      [
        [5, card(lorebooks)],
        [12, book("Gullrock", entries)],
        [
          13,
          book("Ledger", [{ id: 1, comment: "Ink", keys: ["ink"], content: "Blue." }]),
        ],
        [14, book("Sea: a*b, (old)")],
        [15, book("Harbor")],
      ] as const
    ).map(([id, data]) => [
      id,
      { post: 3, version: id === 5 ? 7 : 5, nsfw: nsfw.includes(id), data },
    ]),
  );
  const of = (id: number) => {
    const found = state.get(id);
    if (!found) {
      throw new Error(`no ${id}`);
    }
    return found;
  };
  const sizeOf = (data: Json) => {
    const { entries } = data.book as Json;
    return Array.isArray(entries) ? entries.length : 0;
  };
  const post = (id: number) => {
    const { post, nsfw, data } = of(id);
    const name = ((data.book ?? {}) as Json).name;
    return {
      ...POST,
      id,
      version: post,
      nsfw,
      kind: id === 5 ? "card" : "lorebook",
      card:
        id === 5 ? { name: "Mira Vell", creator: "", spec: "v2", format: "png" } : null,
      lorebook: id === 5 ? null : { name, entryCount: sizeOf(data) },
    };
  };
  const routes: Record<string, unknown> = {
    "GET /info": {
      body: { ...INFO, ...info, config: { ...INFO.config, privileges } },
    },
    "GET /user/ada": { body: { name: "ada", rank: "regular" } },
    "GET /user/ada/settings": { body: { values: { "sardonyx.tagField": "text" } } },
    "GET /tag-categories": { body: [] },
    "GET /tags": { body: { results: [] } },
    "GET /posts": ({ path }: Sent) => {
      const query = new URLSearchParams(path.split("?")[1]).get("query") ?? "";
      const ids = query
        .match(/id:([\d,]+)/)?.[1]
        ?.split(",")
        .map(Number);
      const word = query.match(/lorebook-name:\*(\S+)\*/)?.[1]?.replace(/\\/g, "");
      const results = [...state.keys()]
        .filter((id) => (ids ? ids.includes(id) : id !== 5))
        .map(post)
        .filter(
          ({ lorebook }) =>
            !word || String(lorebook?.name).toLowerCase().includes(word.toLowerCase()),
        );
      return { body: { query, offset: 0, limit: 100, total: results.length, results } };
    },
    "GET /modules/cards/post/5": () => ({
      body: {
        postId: 5,
        name: "Mira Vell",
        lorebooks: (of(5).data.lorebooks as number[])
          .filter((id) => state.has(id))
          .map((id) => ({ id, name: "x", entryCount: 1 })),
      },
    }),
  };
  for (const id of state.keys()) {
    const conflict = problem(409, "IntegrityError");
    Object.assign(routes, {
      [`GET /post/${id}`]: () => ({ body: post(id) }),
      [`GET /post/${id}/around`]: { body: { prev: null, next: null } },
      [`GET /post/${id}/typed-relations`]: { body: { results: [] } },
      [`GET /post/${id}/document-versions`]: { body: { total: 0, results: [] } },
      [`GET /post/${id}/document`]: () => ({
        body: { version: of(id).version, data: of(id).data },
      }),
      [`GET /modules/cards/lorebook/${id}`]: () => ({
        body: { id, lorebook: { entries: [] }, cardIds },
      }),
      [`PUT /post/${id}`]: (sent: Sent) => {
        const { version, ...fields } = sent.body as Json;
        const now = of(id);
        if (answer(sent)) {
          return answer(sent);
        }
        if (version !== now.post) {
          return conflict;
        }
        now.post += 1;
        return { body: { ...post(id), ...fields } };
      },
      [`PUT /modules/cards/${id === 5 ? "post" : "lorebook"}/${id}`]: (sent: Sent) => {
        const { version, ...data } = sent.body as Json;
        const now = of(id);
        const refused = answer(sent);
        if (refused) {
          return refused;
        }
        if (version !== now.version) {
          return conflict;
        }
        now.version += 1;
        now.data = { ...now.data, ...data };
        return { body: { version: now.version, changed: true, post: post(id) } };
      },
    });
  }
  const sent = fakeSite(routes as never);
  return {
    sent,
    of,
    puts: () =>
      sent
        .filter((one) => one.method === "PUT")
        .map((one) => [one.path.split("?")[0], one.body] as [string, Json]),
    queries: () =>
      sent.flatMap(({ path }) =>
        path.startsWith("/posts?")
          ? [new URLSearchParams(path.split("?")[1]).get("query") ?? ""]
          : [],
      ),
  };
}

const EDITOR = "/posts/5/edit?tab=lorebooks";
const CARD = "/modules/cards/post/5";
const BOOK = (id: number) => `/modules/cards/lorebook/${id}`;

const save = () => screen.getByRole("button", { name: "Save" });
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const list = () => screen.findByRole("list", { name: "Linked lorebooks" });
const names = () =>
  within(screen.getByRole("list", { name: "Linked lorebooks" }))
    .getAllByRole("button", { name: "Unlink" })
    .map(
      (one) =>
        document.getElementById(one.getAttribute("aria-describedby") ?? "")
          ?.textContent,
    );
/** A row's button: several rows have the same ones, told apart by the name they describe. */
const ofRow = (name: string, label: string) => {
  const found = screen
    .getAllByRole("button", { name: label })
    .find((one) => one.getAttribute("aria-describedby") && describes(one, name));
  if (!found) {
    throw new Error(`no ${label} of ${name}`);
  }
  return found;
};
const describes = (one: HTMLElement, name: string) =>
  document.getElementById(one.getAttribute("aria-describedby") ?? "")?.textContent ===
  name;
const field = (name: string) => screen.findByRole("textbox", { name });
const fill = async (name: string, value: string) =>
  fireEvent.change(await field(name), { target: { value } });

async function openTab(path: string = EDITOR) {
  const app = renderApp(path);
  const user = userEvent.setup();
  await screen.findByRole("tab", { name: /^Lorebooks/, selected: true });
  return { ...app, user };
}

/** Opens a book and one of its entries, and changes its content. */
async function edit(
  user: ReturnType<typeof userEvent.setup>,
  name: string,
  entry: string,
  content: string,
) {
  await user.click(await screen.findByRole("button", { name: new RegExp(`^${name}`) }));
  await user.click(
    await screen.findByRole("button", { name: new RegExp(`^${entry}`) }),
  );
  await fill("Content", content);
}

const editedEntries = (content: string) => [
  { ...TIDES[0], content },
  ...TIDES.slice(1),
];

it("an entry's text takes no picture of the site: exports don't resolve it", async () => {
  site();
  const { user } = await openTab();
  const [entry] = TIDES;
  await edit(user, "Gullrock", String(entry?.comment), "Typed.");
  expect(button("Open Content in the large editor")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Insert picture…" })).toBeNull();
});

describe("the links", () => {
  it("are rows in the document's order, with those the user can't see", async () => {
    site();
    const { user } = await openTab();
    await screen.findByText("A lorebook you can’t see");
    expect(names()).toEqual(["Gullrock", "A lorebook you can’t see", "Ledger"]);
    expect(screen.getByRole("tab", { name: "Lorebooks (3)" })).toBeInTheDocument();
    expect(button(/^Gullrock/)).toHaveTextContent("3 entries");
    expect(screen.queryByRole("button", { name: /can’t see/ })).toBeNull();
    expect(
      screen.getByText(
        "The first lorebook’s settings count when the card is exported.",
      ),
    ).toBeInTheDocument();
    await user.click(button(/^Gullrock/));
    expect(await screen.findByText("Showing 3 of 3 entries")).toBeInTheDocument();
  });

  it("move, the focus staying on the button or going to the other one", async () => {
    const { puts } = site();
    const { user } = await openTab();
    await screen.findByText("A lorebook you can’t see");
    await user.click(ofRow("Gullrock", "Move down"));
    expect(ofRow("Gullrock", "Move down")).toHaveFocus();
    await user.click(ofRow("Gullrock", "Move down"));
    expect(names()).toEqual(["A lorebook you can’t see", "Ledger", "Gullrock"]);
    expect(ofRow("Gullrock", "Move up")).toHaveFocus();
    await user.click(save());
    expect(await screen.findByText("Saved as version 8.")).toBeInTheDocument();
    // the card itself isn't sent
    expect(puts()).toEqual([[CARD, { version: 7, lorebooks: [90, 13, 12] }]]);
  });

  it("come back after unlinking, until something else is changed", async () => {
    site();
    const { user } = await openTab();
    await screen.findByText("A lorebook you can’t see");
    await user.click(ofRow("A lorebook you can’t see", "Unlink"));
    expect(names()).toEqual(["Gullrock", "Ledger"]);
    expect(screen.getByText("Lorebook unlinked.")).toBeInTheDocument();
    expect(button("Undo")).toHaveFocus();
    await user.click(button("Undo"));
    expect(names()).toEqual(["Gullrock", "A lorebook you can’t see", "Ledger"]);
    expect(save()).toBeDisabled();
    await user.click(ofRow("Ledger", "Unlink"));
    await user.click(ofRow("Gullrock", "Move down"));
    expect(screen.queryByText("Lorebook unlinked.")).toBeNull();
  });

  it("say so when there is none, and say nothing of an order of one", async () => {
    site({ lorebooks: [12] });
    const { user } = await openTab();
    await list();
    expect(screen.queryByText(/^The first lorebook/)).toBeNull();
    await user.click(button("Unlink"));
    expect(await screen.findByText("No lorebook linked.")).toBeInTheDocument();
  });

  it("are there only for who may edit the card", async () => {
    site({ privileges: { "posts:edit:source": "regular" } });
    renderApp(EDITOR);
    await screen.findByRole("tab", { name: "Details" });
    expect(screen.queryByRole("tab", { name: /^Lorebooks/ })).toBeNull();
  });
});

describe("the picker", () => {
  const picker = () => screen.findByRole("combobox", { name: "Link a lorebook" });

  it("shows the newest while empty, and the linked ones are off", async () => {
    const { queries } = site();
    const { user } = await openTab();
    await user.click(await picker());
    const linked = await screen.findByRole("option", { name: /Gullrock/ });
    expect(linked).toHaveTextContent("Linked");
    expect(linked).toHaveAttribute("aria-disabled", "true");
    expect(queries()).toContain("kind:lorebook listed:any");
    await user.click(linked);
    expect(names()).toHaveLength(3);
  });

  it("finds a name with odd characters, links it at the end and opens it", async () => {
    const { queries, puts } = site();
    const { user } = await openTab();
    await user.type(await picker(), "a*b,");
    const option = await screen.findByRole("option", { name: /Sea: a\*b, \(old\)/ });
    expect(option).toHaveTextContent("#14");
    expect(option).toHaveTextContent("0 entries");
    expect(queries().at(-1)).toBe("kind:lorebook listed:any lorebook-name:*a\\*b\\,*");
    await user.keyboard("{ArrowDown}{Enter}");
    const row = await screen.findByRole("button", { name: /^Sea: a\*b/ });
    await waitFor(() => expect(row).toHaveFocus());
    expect(row).toHaveAttribute("aria-expanded", "true");
    expect(await picker()).toHaveValue("");
    await user.click(save());
    await screen.findByText("Saved as version 8.");
    expect(puts()).toEqual([[CARD, { version: 7, lorebooks: [12, 90, 13, 14] }]]);
  });

  it("closes with Escape and says when nothing is found", async () => {
    site();
    const { user } = await openTab();
    await user.click(await picker());
    await screen.findByRole("option", { name: /Harbor/ });
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("option")).toBeNull();
    await user.type(await picker(), "nowhere");
    expect(await screen.findByText("No lorebook found.")).toBeInTheDocument();
  });

  it("is gone at 100 lorebooks", async () => {
    site({ lorebooks: Array.from({ length: 100 }, (_, i) => i + 200) });
    await openTab();
    expect(
      await screen.findByText("A card can link at most 100 lorebooks."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("combobox")).toBeNull();
  });
});

describe("a book's entries", () => {
  it("have a short form that names what else is set", async () => {
    site({ cardIds: [5, 6, 7] });
    const { user } = await openTab();
    await user.click(await screen.findByRole("button", { name: /^Gullrock/ }));
    expect(
      await screen.findByText(
        "Also used by 2 other cards. Changes here reach them too.",
      ),
    ).toBeInTheDocument();
    await user.click(button(/^Fog/));
    expect(await field("Name")).toHaveValue("Fog");
    expect(
      screen.getByText("Also set: at depth 4 as system, probability 80 %, sticky 3."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Duplicate" })).toBeNull();
    expect(screen.queryByRole("combobox", { name: "Position" })).toBeNull();
    await user.click(await screen.findByRole("button", { name: /^Gull(?!rock)/ }));
    expect(screen.getByText(/^This entry is always active/)).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: /^Keys/ })).toBeNull();
  });

  it("offer the fonts their text uses", async () => {
    localStorage.setItem("sardonyx.cardText", "styled");
    const content =
      "<style>@font-face{font-family:F;src:url(https://font.example/f.woff2)}</style><b>Sea</b>";
    site({ entries: [{ ...TIDES[0], content }] });
    const { user } = await openTab();
    await user.click(await screen.findByRole("button", { name: /^Gullrock/ }));
    const ask = await screen.findByRole("button", {
      name: "Load fonts from font.example",
    });
    expect(
      screen.getByText(
        "This lorebook uses fonts from other sites. They are not loaded until you ask.",
      ),
    ).toBeInTheDocument();
    await user.click(ask);
    expect(
      screen.getByText("Fonts from font.example are shown for this lorebook."),
    ).toBeInTheDocument();
  });

  it("are filtered without the URL, added, switched and removed with a way back", async () => {
    const { of } = site();
    const { user, router } = await openTab();
    await user.click(await screen.findByRole("button", { name: /^Gullrock/ }));
    await user.type(await screen.findByRole("searchbox"), "fog");
    await screen.findByText("Showing 1 of 3 entries");
    await new Promise((done) => setTimeout(done, 350));
    expect(router.state.location.href).toBe(EDITOR);
    await user.click(screen.getByRole("switch", { name: "Fog enabled" }));
    await user.click(button("Add entry"));
    expect(await field("Name")).toHaveFocus();
    await user.type(await field("Name"), "Rain");
    await user.click(button("Remove"));
    expect(screen.getByText("Entry removed.")).toBeInTheDocument();
    await user.click(button("Undo"));
    expect(await field("Name")).toHaveValue("Rain");
    await user.click(save());
    await screen.findByText("Lorebook “Gullrock” saved as version 6.");
    expect((of(12).data.book as Json).entries).toMatchObject([
      TIDES[0],
      { ...TIDES[1], enabled: false },
      TIDES[2],
      { comment: "Rain", id: 4 },
    ]);
  });

  it("stay while the book is closed and another tab is open", async () => {
    site();
    const { user } = await openTab();
    await edit(user, "Gullrock", "Sea", "Deeper.");
    await user.click(button(/^Gullrock/));
    await user.click(screen.getByRole("tab", { name: "Description" }));
    await user.click(screen.getByRole("tab", { name: /^Lorebooks/ }));
    await user.click(await screen.findByRole("button", { name: /^Gullrock/ }));
    await user.click(await screen.findByRole("button", { name: /^Sea/ }));
    expect(await field("Content")).toHaveValue("Deeper.");
  });

  it("that are no list can't be edited here", async () => {
    site({ entries: { 0: TIDES[0] } });
    const { user } = await openTab();
    await user.click(await screen.findByRole("button", { name: /^Gullrock/ }));
    expect(
      await screen.findByText(/^The entries of this lorebook are not a list/),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add entry" })).toBeNull();
  });

  it("of a NSFW book are hidden, and its name everywhere", async () => {
    site({ nsfw: [12], info: { nsfwHidesNames: true } });
    const { user } = await openTab();
    await user.click(await screen.findByRole("button", { name: /^NSFW lorebook/ }));
    await user.click(await screen.findByRole("button", { name: "Show this post" }));
    await user.click(await screen.findByRole("button", { name: /^Sea/ }));
    expect(screen.getByRole("button", { name: /^Gullrock/ })).toBeInTheDocument();
  });

  it("names a hidden NSFW book in no message and no option", async () => {
    site({
      nsfw: [13],
      info: { nsfwHidesNames: true },
      answer: ({ method, path }) =>
        method === "PUT" && path.startsWith(BOOK(13)) ? problem(400, "Refused") : null,
    });
    localStorage.setItem(
      draftOf(13),
      JSON.stringify({
        format: 1,
        kind: "lorebook",
        time: 1000,
        post: null,
        document: {
          version: 5,
          book: {
            fields: { name: "Other" },
            other: [],
            edited: [],
            added: [],
            removed: [],
          },
        },
      }),
    );
    localStorage.setItem(
      draftOf(5),
      JSON.stringify({
        format: 1,
        time: 1000,
        post: null,
        document: null,
        books: [13],
      }),
    );
    renderApp(EDITOR);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Keep editing" }));
    await screen.findByRole("button", { name: /^NSFW lorebook/ });
    await user.click(save());
    expect(await screen.findByText(/^Not saved: NSFW lorebook\./)).toBeInTheDocument();
    await user.click(screen.getByRole("combobox", { name: "Link a lorebook" }));
    expect(
      await screen.findByRole("option", { name: /NSFW lorebook/ }),
    ).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent("Ledger");
  });
});

describe("saving", () => {
  it("sends only the book when only it changed", async () => {
    const { puts } = site();
    const { user } = await openTab();
    await edit(user, "Gullrock", "Sea", "Deeper.");
    await user.click(save());
    const saved = await screen.findByText("Lorebook “Gullrock” saved as version 6.");
    expect(saved).toHaveAttribute("role", "status");
    expect(puts()).toEqual([
      [
        BOOK(12),
        { version: 5, book: { name: "Gullrock", entries: editedEntries("Deeper.") } },
      ],
    ]);
    expect(localStorage.getItem(draftOf(5))).toBeNull();
    expect(localStorage.getItem(draftOf(12))).toBeNull();
  });

  it("sends two books in the order of the links, then the card with its list", async () => {
    const { puts } = site();
    const { user } = await openTab();
    await edit(user, "Gullrock", "Sea", "Deeper.");
    await edit(user, "Ledger", "Ink", "Black.");
    await user.click(ofRow("Ledger", "Move up"));
    await user.click(ofRow("Ledger", "Move up"));
    await user.click(screen.getByRole("tab", { name: "Description" }));
    await fill("Scenario", "A storm.");
    await user.click(save());
    await screen.findByText(
      "Saved as version 8. Lorebook “Ledger” saved as version 6. Lorebook “Gullrock” saved as version 6.",
    );
    expect(puts().map(([path]) => path)).toEqual([BOOK(13), BOOK(12), CARD]);
    expect(puts()[2]?.[1]).toMatchObject({
      version: 7,
      lorebooks: [13, 12, 90],
      card: { data: { scenario: "A storm." } },
    });
  });

  it("leaves what was typed in an unlinked book to its own draft", async () => {
    const { puts } = site();
    const { user } = await openTab();
    await edit(user, "Gullrock", "Sea", "Deeper.");
    await user.click(ofRow("Gullrock", "Unlink"));
    await user.click(button("Undo"));
    await user.click(ofRow("Gullrock", "Unlink"));
    await user.click(save());
    await screen.findByText("Saved as version 8.");
    expect(puts()).toEqual([[CARD, { version: 7, lorebooks: [90, 13] }]]);
    expect(localStorage.getItem(draftOf(12))).toContain("Deeper.");
  });

  it("is off while a number of a book is wrong, and says which", async () => {
    site();
    localStorage.setItem(
      draftOf(12),
      JSON.stringify({
        format: 1,
        kind: "lorebook",
        time: 1000,
        post: null,
        document: {
          version: 5,
          book: {
            fields: {},
            other: [],
            edited: [
              { place: 1, id: "2", name: "Fog", fields: { depth: "x" }, other: [] },
            ],
            added: [],
            removed: [],
          },
        },
      }),
    );
    const { user } = await openTab();
    await user.click(await screen.findByRole("button", { name: /^Gullrock/ }));
    // kept by the lorebook editor: asked about here
    expect(
      await screen.findByText(/^You have unsaved changes from/),
    ).toBeInTheDocument();
    await user.click(button("Keep editing"));
    expect(
      await screen.findByText(
        "Lorebook “Gullrock”, “Fog”: Depth has to be a whole number from 0.",
      ),
    ).toBeInTheDocument();
    expect(save()).toBeDisabled();
  });

  it("says what was saved when the card then fails, and sends only it again", async () => {
    let refuse = true;
    const { puts } = site({
      answer: ({ path }) =>
        refuse && path.startsWith(CARD) ? problem(400, "Refused") : null,
    });
    const { user } = await openTab();
    await edit(user, "Gullrock", "Sea", "Deeper.");
    await user.click(ofRow("Ledger", "Unlink"));
    await user.click(save());
    expect(
      await screen.findByText(
        "Saved: lorebook “Gullrock”. Not saved: the card. What you typed is still here.",
      ),
    ).toBeInTheDocument();
    expect(localStorage.getItem(draftOf(12))).toBeNull();
    expect(localStorage.getItem(draftOf(5))).not.toContain('"books"');
    // the book is read anew
    await user.click(await screen.findByRole("button", { name: /^Sea/ }));
    expect(await field("Content")).toHaveValue("Deeper.");
    refuse = false;
    await user.click(save());
    await screen.findByText(
      "Saved as version 8. Lorebook “Gullrock” saved as version 6.",
    );
    expect(puts().map(([path]) => path)).toEqual([BOOK(12), CARD, CARD]);
  });
});

describe("a newer version", () => {
  const theirs = (of: (id: number) => Document) => {
    of(12).version = 9;
    of(12).data = book("Gullrock", [
      ...TIDES,
      { id: 9, comment: "Theirs", content: "" },
    ]);
  };

  async function conflicting() {
    const made = site();
    const { user } = await openTab();
    await edit(user, "Gullrock", "Sea", "Deeper.");
    await user.click(ofRow("Ledger", "Unlink"));
    theirs(made.of);
    await user.click(save());
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByText(
      "From the newest version (removed) to mine (added).",
    );
    return { ...made, user, dialog };
  }

  it("of a book names it, and saving mine goes on with the rest", async () => {
    const { user, dialog, puts } = await conflicting();
    expect(dialog).toHaveTextContent(
      "The site has a newer version of lorebook “Gullrock”. Not saved: lorebook “Gullrock” and the card. What you typed is still here. The other version stays in the lorebook’s history.",
    );
    expect(dialog).toHaveTextContent("Theirs");
    await user.click(button("Save mine as the newest version"));
    await screen.findByText(
      "Saved as version 8. Lorebook “Gullrock” saved as version 10.",
    );
    expect(puts().map(([path, { version }]) => [path, version])).toEqual([
      [BOOK(12), 5],
      [BOOK(12), 9],
      [CARD, 7],
    ]);
  });

  it("of a book replaces mine, and nothing further is saved", async () => {
    const { user, puts } = await conflicting();
    await user.click(button("Discard mine"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(await screen.findByRole("switch", { name: "Theirs enabled" })).toBeVisible();
    expect(puts()).toHaveLength(1);
    expect(localStorage.getItem(draftOf(12))).toBeNull();
    // the list is still to be saved
    expect(save()).toBeEnabled();
    expect(names()).toHaveLength(2);
  });

  it("of a book leaves everything when editing goes on", async () => {
    const { user } = await conflicting();
    await user.click(button("Keep editing"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(await field("Content")).toHaveValue("Deeper.");
    expect(save()).toBeEnabled();
  });

  it("of the card shows my list, with names, and is what mine replaces", async () => {
    const { of, puts } = site();
    const { user } = await openTab();
    await screen.findByText("A lorebook you can’t see");
    await user.click(ofRow("Gullrock", "Move down"));
    of(5).version = 11;
    of(5).data = card([12, 90, 13, 15]);
    await user.click(save());
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText("Linked lorebooks")).toBeInTheDocument();
    await within(dialog).findByText(/Harbor \(#15\)/);
    await user.click(button("Save mine as the newest version"));
    await screen.findByText("Saved as version 12.");
    expect(puts().at(-1)).toEqual([CARD, { version: 11, lorebooks: [90, 12, 13] }]);
  });

  it("of the card keeps its list when mine wasn't changed", async () => {
    const { of, puts } = site();
    const { user } = await openTab("/posts/5/edit?tab=lorebooks");
    await user.click(screen.getByRole("tab", { name: "Description" }));
    await fill("Scenario", "A storm.");
    of(5).version = 11;
    of(5).data = card([15]);
    await user.click(save());
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByText("Scenario");
    expect(within(dialog).queryByText("Linked lorebooks")).toBeNull();
    await user.click(button("Save mine as the newest version"));
    await screen.findByText("Saved as version 12.");
    expect(puts().at(-1)?.[1]).not.toHaveProperty("lorebooks");
  });
});

describe("drafts", () => {
  it("bring the card, its list and its books back, and go together", async () => {
    site();
    const first = await openTab();
    await edit(first.user, "Gullrock", "Sea", "Deeper.");
    await first.user.click(ofRow("Ledger", "Unlink"));
    first.unmount();
    expect(localStorage.getItem(draftOf(12))).toContain("Deeper.");

    renderApp(EDITOR);
    const user = userEvent.setup();
    await screen.findByText("Also discards the changes to 1 lorebook.");
    await user.click(button("Keep editing"));
    await list();
    expect(screen.getByRole("tab", { name: "Lorebooks (2)" })).toBeInTheDocument();
    await user.click(await screen.findByRole("button", { name: /^Gullrock/ }));
    await user.click(await screen.findByRole("button", { name: /^Sea/ }));
    expect(await field("Content")).toHaveValue("Deeper.");

    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    const discard = button("Discard changes");
    expect(discard).toHaveAccessibleDescription(
      "Also discards the changes to 1 lorebook.",
    );
    await user.click(discard);
    expect(confirm).toHaveBeenCalledWith(
      "Discard your changes? Also discards the changes to 1 lorebook.",
    );
    expect(screen.getByText("No changes")).toBeInTheDocument();
    await waitFor(() => expect(localStorage.getItem(draftOf(12))).toBeNull());
    expect(localStorage.getItem(draftOf(5))).toBeNull();
  });

  it("are both dropped by 'Discard them'", async () => {
    site();
    const first = await openTab();
    await edit(first.user, "Gullrock", "Sea", "Deeper.");
    first.unmount();
    renderApp(EDITOR);
    await userEvent.click(await screen.findByRole("button", { name: "Discard them" }));
    await list();
    expect(localStorage.getItem(draftOf(5))).toBeNull();
    expect(localStorage.getItem(draftOf(12))).toBeNull();
  });

  it("go on without a book whose own draft is gone", async () => {
    site();
    const first = await openTab();
    await edit(first.user, "Gullrock", "Sea", "Deeper.");
    await first.user.click(ofRow("Ledger", "Unlink"));
    first.unmount();
    localStorage.removeItem(draftOf(12));
    const { user } = { user: userEvent.setup(), ...renderApp(EDITOR) };
    await user.click(await screen.findByRole("button", { name: "Keep editing" }));
    await user.click(await screen.findByRole("button", { name: /^Gullrock/ }));
    await user.click(await screen.findByRole("button", { name: /^Sea/ }));
    expect(await field("Content")).toHaveValue("Deep.");
  });

  it("say so when the browser refuses them", async () => {
    site();
    const { user } = await openTab();
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    await edit(user, "Gullrock", "Sea", "Deeper.");
    expect(
      await screen.findByText("Draft can’t be kept in this browser"),
    ).toBeInTheDocument();
    act(() => vi.mocked(Storage.prototype.setItem).mockRestore());
  });
});

describe("all settings, and back", () => {
  const settings = (name: string) => ofRow(name, "All settings…");
  /** The card's list and the book changed; then the lorebook editor on that entry. */
  async function there() {
    const made = site();
    const app = await openTab("/posts/5/edit?q=sea&tab=lorebooks");
    await edit(app.user, "Gullrock", "Sea", "Deeper.");
    await app.user.click(ofRow("Ledger", "Unlink"));
    // the entry's own button comes after the row's
    const all = screen.getAllByRole("button", { name: "All settings…" });
    await app.user.click(
      all.find((one) => !one.hasAttribute("aria-describedby")) ?? save(),
    );
    await screen.findByRole("heading", { name: "Edit Gullrock" });
    return { ...made, ...app };
  }

  it("open the entry on what was typed, without asking", async () => {
    const { router } = await there();
    expect(router.state.location.href).toBe("/posts/12/edit?tab=entries");
    expect(await field("Content")).toHaveValue("Deeper.");
    expect(screen.getByRole("combobox", { name: "Position" })).toBeInTheDocument();
    expect(screen.queryByText(/^You have unsaved changes/)).toBeNull();
    expect(screen.getByRole("link", { name: "Back to card" })).toBeInTheDocument();
  });

  it("go back with the changes of both, and save them together", async () => {
    const { user, router, puts } = await there();
    await fill("Order", "7");
    await user.click(screen.getByRole("tab", { name: "Lorebook" }));
    await user.click(screen.getByRole("link", { name: "Back to card" }));
    await screen.findByRole("tab", { name: "Lorebooks (2)", selected: true });
    expect(router.state.location.href).toBe("/posts/5/edit?q=sea&tab=lorebooks");
    await user.click(await screen.findByRole("button", { name: /^Sea/ }));
    expect(screen.getByText("Also set: order 7.")).toBeInTheDocument();
    await user.click(save());
    await screen.findByText(
      "Saved as version 8. Lorebook “Gullrock” saved as version 6.",
    );
    expect(puts().map(([path]) => path)).toEqual([BOOK(12), CARD]);
    expect(puts()[0]?.[1]).toMatchObject({
      book: { entries: [{ content: "Deeper.", insertion_order: 7 }, {}, {}] },
    });
  });

  it("go back with the browser's Back, also with a change made only there", async () => {
    site();
    const { user, router } = await openTab();
    await list();
    await screen.findByRole("button", { name: /^Gullrock/ });
    await user.click(settings("Gullrock"));
    await user.click(await screen.findByRole("switch", { name: "Fog enabled" }));
    act(() => router.history.back());
    await screen.findByRole("heading", { name: "Edit Mira Vell" });
    expect(
      await screen.findByRole("switch", { name: "Fog enabled" }),
    ).not.toBeChecked();
    expect(save()).toBeEnabled();
  });

  it("go on after a reload of either page", async () => {
    const { router, unmount, user } = await there();
    const state = router.state.location.state;
    unmount();
    const again = renderApp("/");
    await act(() =>
      again.router.navigate({
        to: "/posts/$id/edit",
        params: { id: "12" },
        state: { fromCard: state.fromCard },
      }),
    );
    expect(await field("Content")).toHaveValue("Deeper.");
    await user.click(screen.getByRole("link", { name: "Back to card" }));
    await screen.findByRole("tab", { name: "Lorebooks (2)" });
    const { goOn } = again.router.state.location.state;
    again.unmount();
    const last = renderApp("/");
    await act(() =>
      last.router.navigate({
        to: "/posts/$id/edit",
        params: { id: "5" },
        search: { tab: "lorebooks" },
        state: { goOn },
      }),
    );
    await user.click(await screen.findByRole("button", { name: /^Sea/ }));
    expect(await field("Content")).toHaveValue("Deeper.");
  });

  it("come back after a save there, which the card editor tells once", async () => {
    const { user, router, puts } = await there();
    await user.click(save());
    expect(await screen.findByText("Lorebook saved as version 6.")).toBeInTheDocument();
    expect(router.state.location.href).toBe("/posts/5/edit?q=sea&tab=lorebooks");
    await waitFor(() =>
      expect(router.state.location.state.goOn?.saved).toBeUndefined(),
    );
    expect(puts().map(([path]) => path)).toEqual([BOOK(12)]);
    // the list is still to be saved, the book isn't
    await user.click(save());
    await screen.findByText("Saved as version 8.");
    expect(puts()).toHaveLength(2);
  });

  it("aren't opened while the browser keeps nothing", async () => {
    site();
    const { user, router } = await openTab();
    await edit(user, "Gullrock", "Sea", "Deeper.");
    const refusing = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    await user.click(settings("Gullrock"));
    expect(
      await screen.findByText(/^This browser can’t keep your changes/),
    ).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/posts/5/edit");
    expect(await field("Content")).toHaveValue("Deeper.");
    refusing.mockRestore();
  });

  it("show what is wrong in the entry", async () => {
    const { user } = await there();
    await fill("Order", "x");
    await user.click(screen.getByRole("link", { name: "Back to card" }));
    await screen.findByText(
      "Lorebook “Gullrock”, “Sea”: Order has to be a whole number.",
    );
    await user.click(button("Show"));
    await screen.findByRole("heading", { name: "Edit Gullrock" });
    await waitFor(async () => expect(await field("Order")).toHaveFocus());
  });

  it("leave the lorebook editor as it was when it is opened directly", async () => {
    const { unmount } = await there();
    unmount();
    renderApp("/posts/12/edit");
    expect(
      await screen.findByText(/^You have unsaved changes from/),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to lorebook" })).toBeInTheDocument();
    await userEvent.click(button("Keep editing"));
    await userEvent.click(save());
    expect(await screen.findByText("Saved as version 6.")).toBeInTheDocument();
  });
});
