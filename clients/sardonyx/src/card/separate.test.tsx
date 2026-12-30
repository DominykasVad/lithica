import { screen, waitFor, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { INFO, renderApp } from "@/test-utils";
import { lorebookSite } from "./fixtures";
import * as lorebook from "./lorebook";
import { BROKEN, CONFLICT, separationState, written } from "./separationSite";

// lazy routes: loaded here, not in the first test's wait for the page
beforeAll(() => Promise.all([import("./EditPage"), import("./EditLorebookPage")]));

beforeEach(() =>
  sessionStorage.setItem(
    "sardonyx.session",
    JSON.stringify({ user: "ada", token: "f5a2c0de" }),
  ),
);

const ALL = {
  "posts:edit:listed": "regular",
  "posts:edit:document": "regular",
  "posts:create:identified": "regular",
};
const [SEA, FOG, GULL] = [
  { id: 1, comment: "Sea", keys: ["sea"], content: "Deep.", x: 1 },
  { id: 2, comment: "Fog", keys: ["fog"], content: "Thick." },
  { id: 3, comment: "Gull", keys: ["gull"], content: "Loud.", constant: true },
];
const BOOK = { name: "Tides", scan_depth: 4, entries: [SEA, FOG, GULL] };

function site({
  privileges = ALL as Record<string, string>,
  book = BOOK as Record<string, unknown>,
  cards = { 5: [12], 6: [12] } as Record<number, number[]>,
  post = {},
  info = {},
  fail = {} as Parameters<typeof separationState>[0]["fail"],
} = {}) {
  const { state, routes } = separationState({ book, cards, fail });
  const sent = lorebookSite({
    lorebook: { name: "Tides", entries: [] },
    cardIds: Object.keys(cards).map(Number),
    post: { version: 3, nsfw: false, safety: "safe", tags: [], ...post },
    info: { config: { ...INFO.config, privileges }, ...info },
    routes: {
      "GET /user/ada": { body: { name: "ada", rank: "regular" } },
      ...routes,
    },
  });
  return { state, sent, writes: () => written(sent) };
}

const button = (name: string) => screen.getByRole("button", { name });
const SEPARATE = "Separate entries…";
const MOVE = "Move to new lorebook…";
const COPY = "Copy to new lorebook…";
const boxes = () =>
  screen.getAllByRole("checkbox").map((one) => one.getAttribute("aria-label"));
const box = (name: string) => screen.getByRole("checkbox", { name });

async function openEditor(path = "/posts/12/edit") {
  const app = renderApp(path);
  await screen.findByRole("tab", { name: /^Entries/ });
  return { ...app, user: userEvent.setup() };
}

async function openMode(path?: string) {
  const app = await openEditor(path);
  await app.user.click(await screen.findByRole("button", { name: SEPARATE }));
  return app;
}

/** The dialog, with its cards read. */
async function openDialog(user: UserEvent, name = MOVE) {
  await user.click(button(name));
  const dialog = await screen.findByRole("dialog");
  const submit = within(dialog).getByRole("button", {
    name: name === MOVE ? "Move" : "Copy",
  });
  await waitFor(() => expect(submit).toBeEnabled());
  return { dialog, submit };
}

describe("the button", () => {
  it("is there only for who may also make posts", async () => {
    site({ privileges: { "posts:edit:document": "regular" } });
    await openEditor();
    expect(button("Add entry")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: SEPARATE })).toBeNull();
  });

  it("is off with one entry", async () => {
    site({ book: { name: "One", entries: [SEA, "no entry"] } });
    const { user } = await openEditor();
    expect(await screen.findByRole("button", { name: SEPARATE })).toBeDisabled();
    // an empty one that was added is none
    await user.click(button("Add entry"));
    expect(button(SEPARATE)).toBeDisabled();
    expect(screen.queryByText("Save first to separate entries")).toBeNull();
  });

  it("is off while something isn't saved, and says so", async () => {
    site();
    const { user } = await openEditor();
    expect(await screen.findByRole("button", { name: SEPARATE })).toBeEnabled();
    await user.click(screen.getByRole("switch", { name: "Fog enabled" }));
    expect(button(SEPARATE)).toBeDisabled();
    expect(button(SEPARATE)).toHaveAccessibleDescription(
      "Save first to separate entries",
    );
    await user.click(screen.getByRole("switch", { name: "Fog enabled" }));
    expect(button(SEPARATE)).toBeEnabled();
  });
});

describe("choosing entries", () => {
  it("shows only the list, and leaves by Escape or Cancel", async () => {
    site();
    const { user, router } = await openMode();
    expect(
      screen.getByRole("heading", { name: "Separate entries of Tides" }),
    ).toHaveFocus();
    expect(screen.getByRole("status")).toHaveTextContent(
      "Select the entries to separate",
    );
    for (const gone of ["tab", "switch", "textbox"]) {
      expect(screen.queryByRole(gone)).toBeNull();
    }
    expect(screen.queryByRole("button", { name: /Save|Add entry/ })).toBeNull();
    expect(button(MOVE)).toBeDisabled();
    expect(button(COPY)).toBeDisabled();
    expect(router.state.location.href).toBe("/posts/12/edit");
    await user.keyboard("{Escape}");
    expect(button(SEPARATE)).toHaveFocus();
    await user.click(button(SEPARATE));
    await user.click(button("Cancel"));
    expect(button(SEPARATE)).toHaveFocus();
  });

  it("takes a press anywhere on the line, and the keyboard", async () => {
    site();
    const { user } = await openMode();
    await user.click(screen.getByText("always active"));
    expect(box("Gull")).toBeChecked();
    expect(screen.getByRole("status")).toHaveTextContent("1 entry selected");
    box("Sea").focus();
    await user.keyboard(" ");
    expect(box("Sea")).toBeChecked();
    expect(screen.getByRole("status")).toHaveTextContent("2 entries selected");
    await user.click(screen.getByText("gull"));
    expect(box("Gull")).not.toBeChecked();
  });

  it("keeps the selection while the filter hides it", async () => {
    site();
    const { user } = await openMode();
    await user.click(box("Sea"));
    await user.type(screen.getByRole("searchbox"), "fog");
    await waitFor(() => expect(boxes()).toEqual(["Fog"]));
    expect(screen.getByRole("status")).toHaveTextContent("1 entry selected");
    await user.click(button("Select all"));
    expect(screen.getByRole("status")).toHaveTextContent("2 entries selected");
    await user.click(button("Select none"));
    expect(screen.getByRole("status")).toHaveTextContent("1 entry selected");
    await user.clear(screen.getByRole("searchbox"));
    await waitFor(() => expect(boxes()).toHaveLength(3));
    expect(box("Sea")).toBeChecked();
    await user.click(screen.getByRole("button", { name: /^Always active/ }));
    await waitFor(() => expect(boxes()).toEqual(["Gull"]));
  });

  it("draws only the row that is toggled again", async () => {
    site();
    const { user } = await openMode();
    const drawn = vi.spyOn(lorebook, "modeOf");
    await user.click(box("Sea"));
    // the filter's counts aside: once for a row, twice in StrictMode
    expect(new Set(drawn.mock.calls.map(([entry]) => entry.comment))).toEqual(
      new Set(["Sea"]),
    );
  });

  it("can copy all entries, not move them", async () => {
    site();
    const { user } = await openMode();
    await user.click(button("Select all"));
    expect(button(COPY)).toBeEnabled();
    expect(button(MOVE)).toBeDisabled();
    expect(button(MOVE)).toHaveAccessibleDescription("At least one entry has to stay.");
  });

  it("closes only the dialog by Escape there", async () => {
    site();
    const { user } = await openMode();
    await user.click(box("Sea"));
    await openDialog(user);
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(box("Sea")).toBeChecked();
    await waitFor(() => expect(button(MOVE)).toHaveFocus());
  });

  it("waits for a hidden NSFW book to be shown", async () => {
    site({ post: { nsfw: true }, info: { nsfwHidesNames: true } });
    renderApp("/posts/12/edit");
    const user = userEvent.setup();
    const show = await screen.findByRole("button", { name: /show/i });
    expect(screen.queryByRole("button", { name: SEPARATE })).toBeNull();
    await user.click(show);
    await user.click(await screen.findByRole("button", { name: SEPARATE }));
    expect(
      screen.getByRole("heading", { name: "Separate entries of Tides" }),
    ).toBeInTheDocument();
    expect(boxes()).toHaveLength(3);
  });
});

describe("moving and copying", () => {
  it("moves: the new book, the cards, then the old book", async () => {
    const { writes, state } = site();
    const { user } = await openMode();
    await user.click(box("Gull"));
    await user.click(box("Sea"));
    const { dialog, submit } = await openDialog(user);
    expect(dialog).toHaveAccessibleName("Move 2 entries to a new lorebook");
    expect(dialog).toHaveTextContent("With the link, no card loses entries.");
    expect(dialog).toHaveTextContent("“Tides” gets a new version without these");
    const name = within(dialog).getByRole("textbox", { name: "Name" });
    expect(name).toHaveValue("Tides, part 2");
    await user.clear(name);
    expect(submit).toBeDisabled();
    await user.type(name, "Ebb");
    expect(
      within(dialog).getByRole("checkbox", {
        name: "Link it to the 2 cards using “Tides”",
      }),
    ).toBeChecked();
    await user.click(submit);
    const link = await screen.findByRole("link", { name: "Ebb" });
    expect(link).toHaveAttribute("href", "/posts/30");
    await waitFor(() => expect(link).toHaveFocus());
    expect(link.parentElement).toHaveTextContent(
      "2 entries moved to a new lorebook. Ebb",
    );
    const card = { version: 2, lorebooks: [12, 30], note: "Linked lorebook 30." };
    expect(writes()).toEqual([
      [
        "POST /modules/cards/lorebooks",
        {
          book: {
            name: "Ebb",
            description: "",
            scan_depth: 4,
            extensions: {},
            entries: [SEA, GULL],
          },
          spec: "v3",
          safety: "safe",
          tags: [],
          note: "Separated from lorebook 12.",
        },
      ],
      ["PUT /modules/cards/post/5", card],
      ["PUT /modules/cards/post/6", card],
      [
        "PUT /modules/cards/lorebook/12",
        {
          version: 7,
          book: { ...BOOK, entries: [FOG] },
          note: "Entries moved to lorebook 30.",
        },
      ],
    ]);
    // the editor goes on from the newest version
    expect(
      await screen.findByRole("tab", { name: "Entries (1)", selected: true }),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole("switch", { name: "Fog enabled" })).toBeEnabled(),
    );
    expect(button("Save")).toBeDisabled();
    await user.click(screen.getByRole("switch", { name: "Fog enabled" }));
    expect(screen.queryByText(/moved to a new lorebook/)).toBeNull();
    await user.click(button("Save"));
    await waitFor(() => expect(state.version).toBe(9));
  });

  it("copies, and links no card unless asked", async () => {
    const { writes, state } = site({ cards: { 5: [12] } });
    const { user } = await openMode();
    await user.click(box("Fog"));
    const { dialog, submit } = await openDialog(user, COPY);
    expect(dialog).toHaveAccessibleName("Copy 1 entry to a new lorebook");
    expect(dialog).toHaveTextContent("“Tides” stays as it is.");
    expect(
      within(dialog).getByRole("checkbox", {
        name: "Link it to the card using “Tides”",
      }),
    ).not.toBeChecked();
    await user.click(submit);
    await screen.findByText(/1 entry copied to a new lorebook/);
    expect(writes()).toHaveLength(1);
    expect(state.made).toMatchObject({ name: "Tides, part 2", entries: [FOG] });
    expect(state.book).toBe(BOOK);
  });

  it("speaks of no cards where there are none", async () => {
    const { writes } = site({ cards: {} });
    const { user } = await openMode();
    await user.click(box("Fog"));
    const { dialog, submit } = await openDialog(user);
    expect(within(dialog).queryByRole("checkbox")).toBeNull();
    expect(dialog).not.toHaveTextContent("With the link");
    await user.click(submit);
    await screen.findByText(/1 entry moved/);
    expect(writes()).toHaveLength(2);
  });

  it("unlists the new book of an unlisted one", async () => {
    const { writes } = site({ post: { listed: false } });
    const { user } = await openMode();
    await user.click(box("Fog"));
    await user.click((await openDialog(user)).submit);
    await screen.findByText(/1 entry moved/);
    expect(writes()[1]).toEqual(["PUT /post/30", { version: 1, listed: false }]);
  });

  it("links to the same book when it is there, and takes another name", async () => {
    const { writes, state } = site();
    state.made = {
      name: "Tides, part 2",
      description: "",
      scan_depth: 4,
      extensions: {},
      entries: [FOG],
    };
    const { user } = await openMode();
    await user.click(box("Fog"));
    const { dialog, submit } = await openDialog(user);
    await user.click(submit);
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "The same lorebook is there already: Tides, part 2.",
    );
    expect(within(dialog).getByRole("link")).toHaveAttribute("href", "/posts/30");
    expect(writes()).toHaveLength(1);
    await user.type(within(dialog).getByRole("textbox"), "b");
    await user.click(submit);
    await screen.findByText(/1 entry moved/);
  });

  it("does nothing to a lorebook changed meanwhile, and loads it", async () => {
    const { writes, state } = site();
    const { user } = await openMode();
    await user.click(box("Fog"));
    const { dialog, submit } = await openDialog(user);
    state.version = 8;
    state.book = { ...BOOK, entries: [{ ...FOG, comment: "Mist" }, GULL] };
    await user.click(submit);
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "This lorebook was changed meanwhile. Nothing was done.",
    );
    expect(writes()).toEqual([]);
    await user.click(button("Load the newest version"));
    expect(
      await screen.findByRole("switch", { name: "Mist enabled" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("a failure after the new book", () => {
  async function failed(fail: Parameters<typeof separationState>[0]["fail"]) {
    const it = site({ fail });
    const app = await openMode();
    await app.user.click(box("Fog"));
    const { dialog, submit } = await openDialog(app.user);
    await app.user.click(submit);
    const again = await screen.findByRole("button", { name: "Try again" });
    return { ...it, ...app, dialog, again };
  }

  it("at a card says what is done, and goes on without a second book", async () => {
    const { user, dialog, again, writes } = await failed({
      "PUT /modules/cards/post/6": [BROKEN],
    });
    expect(within(dialog).getByRole("status")).toHaveTextContent(
      "The new lorebook is made and linked to 1 of 2 cards. The entries are still in this lorebook too.",
    );
    expect(within(dialog).getByRole("link")).toHaveAttribute("href", "/posts/30");
    await user.click(again);
    await screen.findByText(/1 entry moved/);
    expect(writes().map(([what]) => what)).toEqual([
      "POST /modules/cards/lorebooks",
      "PUT /modules/cards/post/5",
      "PUT /modules/cards/post/6",
      "PUT /modules/cards/post/6",
      "PUT /modules/cards/lorebook/12",
    ]);
  });

  it("at the old book leaves the entries in both, and goes on", async () => {
    const { user, dialog, again, writes, state } = await failed({
      "PUT /modules/cards/lorebook/12": [CONFLICT],
    });
    expect(dialog).toHaveTextContent("linked to 2 of 2 cards. The entries are still");
    expect(state.book).toBe(BOOK);
    await user.click(again);
    await screen.findByText(/1 entry moved/);
    expect(writes()).toHaveLength(5);
    expect(state.book).toMatchObject({ entries: [SEA, GULL] });
  });

  it("closed, leaves the mode and still says so", async () => {
    const { user } = await failed({ "PUT /modules/cards/lorebook/12": ["lost"] });
    await user.click(button("Close"));
    const link = await screen.findByRole("link", { name: "Tides, part 2" });
    expect(link.parentElement).toHaveTextContent("The entries may still be in this");
    // the version the site has, whatever the answer was
    expect(await screen.findByRole("tab", { name: "Entries (2)" })).toBeInTheDocument();
  });
});

it("can't be closed while it is being written", async () => {
  let answer = () => {};
  const waiting = new Promise<void>((resolve) => {
    answer = resolve;
  });
  const { routes } = separationState({ book: BOOK, cards: { 5: [12] } });
  const put = "PUT /modules/cards/post/5";
  lorebookSite({
    lorebook: { name: "Tides", entries: [] },
    post: { version: 3, nsfw: false },
    info: { config: { ...INFO.config, privileges: ALL } },
    routes: {
      "GET /user/ada": { body: { name: "ada", rank: "regular" } },
      ...routes,
      [put]: async (sent: Parameters<NonNullable<(typeof routes)[string]>>[0]) => {
        await waiting;
        return routes[put]?.(sent);
      },
    },
  });
  const { user } = await openMode();
  await user.click(box("Fog"));
  const { dialog, submit } = await openDialog(user);
  await user.click(submit);
  expect(await within(dialog).findByText("Linking card 1 of 1…")).toBeInTheDocument();
  expect(submit).toBeDisabled();
  expect(within(dialog).getByRole("button", { name: "Cancel" })).toBeDisabled();
  await user.keyboard("{Escape}");
  expect(dialog).toBeInTheDocument();
  answer();
  await screen.findByText(/1 entry moved/);
});
