import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { INFO, renderApp, type Sent } from "@/test-utils";
import { lorebookSite } from "./fixtures";

// lazy routes: loaded here, not in the first test's wait for the page
beforeAll(() =>
  Promise.all([
    import("./EditPage"),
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
  "tags:create": "regular",
};
const DRAFT = "sardonyx.draft.12.ada";

const BOOK = {
  name: "Tides",
  scan_depth: 4,
  odd: 1,
  entries: [
    { id: 1, comment: "Sea", keys: ["sea"], content: "Deep.", enabled: true, x: 1 },
    { id: 2, comment: "Fog", keys: ["fog"], content: "Thick.", enabled: true },
    { id: 3, comment: "Gull", keys: ["gull"], content: "Loud.", constant: true },
  ],
};
type Book = Record<string, unknown>;

/** Post 12 and its raw book as the site's state: an edit of an old version is a 409. */
function site({
  privileges = ALL as Record<string, string>,
  book = BOOK as Book,
  post = {},
  info = {},
  tagField = "clouds",
} = {}) {
  localStorage.setItem("sardonyx.tagField", tagField);
  sessionStorage.setItem(
    "sardonyx.session",
    JSON.stringify({ user: "ada", token: "f5a2c0de" }),
  );
  const state = { book, version: 7 };
  const conflict = {
    status: 409,
    body: {
      name: "IntegrityError",
      title: "Integrity violation",
      description: "Someone else modified this in the meantime.",
    },
  };
  const sent = lorebookSite({
    lorebook: { name: "Tides", entries: [{ keys: ["sea"], comment: "Sea" }] },
    post: { version: 3, nsfw: false, ...post },
    info: { config: { ...INFO.config, privileges }, ...info },
    routes: {
      "GET /user/ada": { body: { name: "ada", rank: "regular" } },
      "GET /user/ada/settings": { body: { values: { "sardonyx.tagField": tagField } } },
      "GET /post/12/document": () => ({
        body: {
          kind: "lorebook",
          version: state.version,
          data: { spec: "v3", book: state.book },
        },
      }),
      "PUT /modules/cards/lorebook/12": ({ body }: Sent) => {
        const { version, book: mine } = body as { version: number; book: Book };
        if (version !== state.version) {
          return conflict;
        }
        state.book = mine;
        state.version += 1;
        return { body: { version: state.version, changed: true } };
      },
      "PUT /post/12": { body: { id: 12, kind: "lorebook", version: 4, tags: [] } },
    },
  });
  const puts = () =>
    sent
      .filter((one) => one.method === "PUT")
      .map((one) => [one.path.split("?")[0], one.body]);
  /** The entries of the book last saved. */
  const savedEntries = () => {
    const [, body] = puts().at(-1) ?? [];
    return (body as { book: typeof BOOK }).book.entries;
  };
  return { state, puts, savedEntries };
}

const save = () => screen.getByRole("button", { name: "Save" });
const row = (name: string) =>
  screen.getByRole("button", { name: new RegExp(`^${name}`), expanded: false });
const rows = () =>
  screen
    .getAllByRole("switch", { name: /enabled$/ })
    .map((one) => one.getAttribute("aria-label")?.replace(" enabled", ""));
const field = (name: string) => screen.getByRole("textbox", { name });
const fill = (name: string, value: string) =>
  fireEvent.change(field(name), { target: { value } });

async function openEditor(path = "/posts/12/edit") {
  const app = renderApp(path);
  await screen.findByRole("tab", { name: "Lorebook" });
  return { ...app, user: userEvent.setup() };
}

describe("getting there", () => {
  it("opens from the lorebook page and goes back, the filter kept", async () => {
    site();
    const { router } = renderApp("/posts/12?q=sea&filter=sea&kind=selective");
    const user = userEvent.setup();
    const edit = await screen.findByRole("link", { name: "Edit" });
    // the small form is gone
    expect(screen.queryByRole("button", { name: /^Edit / })).toBeNull();
    await user.click(edit);
    await screen.findByRole("tab", { name: "Entries (3)", selected: true });
    await user.click(screen.getByRole("link", { name: "Back to lorebook" }));
    await waitFor(() =>
      expect(router.state.location.href).toBe(
        "/posts/12?q=sea&filter=sea&kind=selective",
      ),
    );
  });

  it("offers only the post's fields without posts:edit:document", async () => {
    site({ privileges: { "posts:edit:source": "regular" } });
    await openEditor();
    expect(screen.getAllByRole("tab").map((one) => one.textContent)).toEqual([
      "Lorebook",
    ]);
    expect(screen.queryByRole("textbox", { name: "Name" })).toBeNull();
    expect(field("Source (one per line)")).toBeInTheDocument();
  });

  it("offers nothing without any privilege", async () => {
    site({ privileges: {} });
    renderApp("/posts/12/edit");
    expect(
      await screen.findByText("Your rank can\u2019t change anything on this lorebook."),
    ).toBeInTheDocument();
  });
});

describe("the entries", () => {
  it("are edited in place, one at a time, and saved with nothing else changed", async () => {
    const { puts } = site();
    const { user } = await openEditor();
    await user.click(row("Sea"));
    fill("Content", "Deeper.");
    await user.selectOptions(screen.getByRole("combobox", { name: "Position" }), [
      "At depth",
    ]);
    fill("Depth", "2");
    await user.click(row("Fog"));
    expect(field("Content")).toHaveValue("Thick.");
    await user.click(save());
    await screen.findByText("Saved as version 8.");
    expect(puts()).toEqual([
      [
        "/modules/cards/lorebook/12",
        {
          version: 7,
          book: {
            ...BOOK,
            entries: [
              {
                ...BOOK.entries[0],
                content: "Deeper.",
                position: "after_char",
                extensions: { position: 4, depth: 2 },
              },
              ...BOOK.entries.slice(1),
            ],
          },
        },
      ],
    ]);
    expect(localStorage.getItem(DRAFT)).toBeNull();
  });

  it("are switched off without opening", async () => {
    const { puts } = site();
    const { user } = await openEditor();
    await user.click(screen.getByRole("switch", { name: "Fog enabled" }));
    expect(screen.getByRole("switch", { name: "Fog enabled" })).not.toBeChecked();
    expect(screen.queryByRole("textbox", { name: "Content" })).toBeNull();
    await user.click(save());
    await screen.findByText("Saved as version 8.");
    expect(puts()[0]?.[1]).toMatchObject({
      book: { entries: [{}, { ...BOOK.entries[1], enabled: false }, {}] },
    });
  });

  it("stay in a filtered list while open, and go once closed", async () => {
    site();
    const { user, router } = await openEditor();
    await user.type(screen.getByRole("searchbox"), "sea");
    await waitFor(() => expect(rows()).toEqual(["Sea"]));
    await waitFor(() => expect(router.state.location.href).toContain("filter=sea"));
    await user.click(row("Sea"));
    expect(screen.getByRole("button", { name: "Move down" })).toBeDisabled();
    fill("Name", "Ocean");
    await user.click(screen.getByRole("button", { name: "Remove sea" }));
    expect(rows()).toEqual(["Ocean"]);
    await user.click(screen.getByRole("button", { name: /^Ocean/ }));
    await waitFor(() =>
      expect(screen.getByText("No entry matches this filter.")).toBeInTheDocument(),
    );
  });

  it("are added at the end, past the filter, with the focus in the name", async () => {
    const { savedEntries } = site();
    const { user } = await openEditor("/posts/12/edit?filter=fog&kind=selective");
    await user.click(screen.getByRole("button", { name: "Add entry" }));
    await waitFor(() => expect(rows()).toHaveLength(4));
    expect(screen.getByRole("searchbox")).toHaveValue("");
    expect(field("Name")).toHaveFocus();
    // left empty, it is no change
    expect(save()).toBeDisabled();
    await user.type(field("Name"), "Rain");
    await user.click(save());
    await screen.findByText("Saved as version 8.");
    expect(savedEntries()[3]).toMatchObject({
      id: 4,
      comment: "Rain",
      position: "after_char",
    });
  });

  it("are copied and moved, the focus with them", async () => {
    site();
    const { user } = await openEditor();
    await user.click(row("Sea"));
    await user.click(screen.getByRole("button", { name: "Duplicate" }));
    expect(rows()).toEqual(["Sea", "Sea", "Fog", "Gull"]);
    const down = screen.getByRole("button", { name: "Move down" });
    await user.click(down);
    expect(rows()).toEqual(["Sea", "Fog", "Sea", "Gull"]);
    expect(screen.getByRole("button", { name: "Move down" })).toHaveFocus();
    await user.click(screen.getByRole("button", { name: "Move down" }));
    expect(rows()).toEqual(["Sea", "Fog", "Gull", "Sea"]);
    expect(screen.getByRole("button", { name: "Move up" })).toHaveFocus();
  });

  it("are removed at once, and back with Undo until the next change", async () => {
    site();
    const { user } = await openEditor();
    await user.click(row("Fog"));
    await user.click(screen.getByRole("button", { name: "Remove" }));
    expect(rows()).toEqual(["Sea", "Gull"]);
    expect(screen.getByText("Entry removed.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(rows()).toEqual(["Sea", "Fog", "Gull"]);
    expect(save()).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Remove" }));
    await user.click(screen.getByRole("switch", { name: "Sea enabled" }));
    expect(screen.queryByText("Entry removed.")).toBeNull();
  });

  it("take keys by Enter and comma, not inside a regular expression", async () => {
    const { savedEntries } = site();
    const { user } = await openEditor();
    await user.click(row("Sea"));
    await user.type(field("Keys"), "Deep Blue{Enter}/a,b/,");
    await user.type(field("Secondary keys"), "cold");
    // the first one turns them on, half-typed or not
    expect(
      screen.getByRole("combobox", { name: "Use of secondary keys" }),
    ).toHaveDisplayValue("Any (AND ANY)");
    await user.click(save());
    await screen.findByText("Saved as version 8.");
    expect(savedEntries()[0]).toEqual({
      ...BOOK.entries[0],
      keys: ["sea", "Deep Blue", "/a,b/"],
      secondary_keys: ["cold"],
      selective: true,
      extensions: { selectiveLogic: 0 },
    });
  });

  it("say what is wrong with a number, and Show leads there", async () => {
    site();
    const { user } = await openEditor();
    await user.click(row("Gull"));
    await user.click(screen.getByText("More settings"));
    fill("Sticky", "soon");
    await user.click(screen.getByRole("button", { name: /^Gull/ }));
    await user.click(screen.getByRole("tab", { name: "Lorebook" }));
    expect(screen.getByRole("alert")).toHaveTextContent(
      "\u201cGull\u201d: Sticky has to be a whole number from 0, or empty.",
    );
    expect(save()).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Show" }));
    await waitFor(() => expect(field("Sticky")).toHaveFocus());
    expect(field("Sticky")).toBeVisible();
    fill("Sticky", "2");
    expect(save()).toBeEnabled();
  });

  it("show a position that can't be chosen, and a probability not used", async () => {
    site({
      book: { entries: [{ extensions: { position: 5, useProbability: false } }] },
    });
    const { user } = await openEditor();
    await user.click(row("Entry 1"));
    const position = screen.getByRole("combobox", { name: "Position" });
    expect(position).toHaveDisplayValue("Before examples");
    expect(screen.getByText("not used")).toBeInTheDocument();
    fill("Probability %", "50");
    expect(screen.queryByText("not used")).toBeNull();
    await user.selectOptions(position, "Before character");
    expect(
      within(position).queryByRole("option", { name: "Before examples" }),
    ).toBeNull();
  });

  it("have More settings folded, whatever the regular expressions switch says", async () => {
    site({
      book: {
        entries: [
          { comment: "Plain", use_regex: true },
          { comment: "Set", use_regex: true, case_sensitive: true },
        ],
      },
    });
    const { user } = await openEditor();
    await user.click(row("Plain"));
    expect(screen.getByLabelText("Sticky")).not.toBeVisible();
    expect(
      screen.getByRole("combobox", { name: "Case sensitive", hidden: true }),
    ).toHaveDisplayValue("Default");
    await user.click(row("Set"));
    expect(field("Sticky")).toBeVisible();
  });

  it("have their other data, without what the form shows", async () => {
    site();
    const { user } = await openEditor();
    await user.click(row("Sea"));
    await user.click(screen.getByText("Other data", { selector: "summary" }));
    const x = screen.getByRole("region", { name: "x" });
    await user.click(within(x).getByRole("button", { name: "Unlock editing" }));
    fireEvent.change(within(x).getByRole("textbox"), { target: { value: "{" } });
    expect(screen.getByRole("alert")).toHaveTextContent(/^\u201cSea\u201d: x: /);
  });
});

describe("the book", () => {
  it("has its own fields, and the post's, saved first", async () => {
    const { puts } = site();
    const { user } = await openEditor("/posts/12/edit?tab=lorebook");
    fill("Name", "Ebb");
    fill("Scan depth", "");
    await user.click(
      screen.getByRole("switch", { name: "Entries can trigger other entries" }),
    );
    fill("Source (one per line)", "https://example.com");
    expect(screen.getByText(/a lorebook file has none/)).toBeInTheDocument();
    await user.click(save());
    await screen.findByText("Saved as version 8.");
    const { scan_depth: _depth, ...rest } = BOOK;
    expect(puts()).toEqual([
      ["/post/12", { version: 3, source: "https://example.com" }],
      [
        "/modules/cards/lorebook/12",
        { version: 7, book: { ...rest, name: "Ebb", recursive_scanning: true } },
      ],
    ]);
  });

  it("without entries takes a first one", async () => {
    site({ book: { name: "Empty" } });
    const { user } = await openEditor();
    expect(screen.getByText("This lorebook has no entries yet.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Add entry" }));
    expect(screen.getByRole("tab", { name: "Entries (1)" })).toBeInTheDocument();
  });

  it("whose entries are no list says so, and keeps them", async () => {
    site({ book: { name: "Odd", entries: { a: 1 } } });
    await openEditor();
    expect(screen.getAllByRole("tab").map((one) => one.textContent)).toEqual([
      "Lorebook",
      "Other data",
    ]);
    expect(screen.getByText(/are not a list/)).toBeInTheDocument();
  });

  it("stays hidden while it is NSFW, its entries' names too", async () => {
    site({ post: { nsfw: true }, info: { nsfwHidesNames: true } });
    const { user } = await openEditorHidden();
    expect(screen.queryByRole("tab")).toBeNull();
    expect(document.title).toContain("NSFW lorebook");
    expect(document.body).not.toHaveTextContent("Tides");
    await user.click(screen.getByRole("button", { name: /show/i }));
    expect(await screen.findByRole("tab", { name: "Entries (3)" })).toBeInTheDocument();
  });
});

async function openEditorHidden() {
  renderApp("/posts/12/edit");
  await screen.findByRole("button", { name: "Save" });
  return { user: userEvent.setup() };
}

describe("a conflict", () => {
  async function conflicted() {
    const it = site();
    const app = await openEditor();
    await app.user.click(row("Sea"));
    fill("Order", "5");
    it.state.version = 9;
    it.state.book = {
      ...BOOK,
      entries: [
        BOOK.entries[0],
        { ...BOOK.entries[1], comment: "Mist" },
        BOOK.entries[2],
      ],
    };
    await app.user.click(save());
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByText("Entries (2 changed)");
    return { ...it, ...app, dialog };
  }

  it("shows what differs, and saves mine over it", async () => {
    const { user, dialog, state, puts } = await conflicted();
    expect(dialog).toHaveTextContent("stays in the lorebook\u2019s history");
    await user.click(
      within(dialog).getByRole("button", { name: "Save mine as the newest version" }),
    );
    await screen.findByText("Saved as version 10.");
    expect(puts()).toHaveLength(2);
    expect(state.book).toMatchObject({
      entries: [{ insertion_order: 5 }, { comment: "Fog" }, {}],
    });
  });

  it("goes back to editing", async () => {
    const { user, dialog } = await conflicted();
    await user.click(within(dialog).getByRole("button", { name: "Keep editing" }));
    expect(field("Order")).toHaveValue("5");
    expect(save()).toHaveFocus();
  });

  it("discards mine for the newest", async () => {
    const { user, dialog } = await conflicted();
    await user.click(within(dialog).getByRole("button", { name: "Discard mine" }));
    await waitFor(() => expect(rows()).toEqual(["Sea", "Mist", "Gull"]));
    expect(save()).toBeDisabled();
  });
});

it("keeps a draft, and offers it on return", async () => {
  site();
  const first = await openEditor();
  await first.user.click(row("Sea"));
  fill("Content", "Kept.");
  await screen.findByText("Draft kept in this browser");
  first.unmount();
  renderApp("/posts/12/edit");
  await first.user.click(await screen.findByRole("button", { name: "Keep editing" }));
  await screen.findByRole("tab", { name: "Entries (3)" });
  expect(save()).toBeEnabled();
  await first.user.click(row("Sea"));
  expect(field("Content")).toHaveValue("Kept.");
  vi.spyOn(window, "confirm").mockReturnValue(true);
  await first.user.click(screen.getByRole("button", { name: "Discard changes" }));
  expect(field("Content")).toHaveValue("Deep.");
});
