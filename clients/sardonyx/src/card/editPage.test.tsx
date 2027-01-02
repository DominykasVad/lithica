import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { POST } from "@/post/fixtures";
import { INFO, renderApp, type Sent } from "@/test-utils";
import { CARD, cardSite } from "./fixtures";

// lazy routes: loaded here, not in the first test's wait for the page
beforeAll(() =>
  Promise.all([
    import("./EditPage"),
    import("./EditCardPage"),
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

const DRAFT = "sardonyx.draft.5.ada";

const RAW = {
  spec: "chara_card_v2",
  spec_version: "2.0",
  data: {
    name: "Mira Vell",
    creator: "Ann Marie",
    creator_notes: "Made for the contest.",
    description: "Keeper.",
    personality: "Dry.",
    first_mes: "One",
    alternate_greetings: ["Two", "Three"],
    extensions: { fav: true },
    assets: [{ type: "icon" }],
  },
};

const conflict = {
  status: 409,
  body: {
    name: "IntegrityError",
    title: "Integrity violation",
    description: "Someone else modified this in the meantime.",
  },
};

const refusal = {
  status: 400,
  body: { name: "ValidationError", title: "Validation error", description: "No." },
};

/** Post 5 and its raw card as the site's state: an edit of an old version is a 409. */
function site({
  privileges = ALL as Record<string, string>,
  raw = RAW as Record<string, unknown>,
  post = {},
  card = {},
  info = {},
  tagField = "text" as "text" | "clouds",
  user = "ada",
  answer = (_sent: Sent): { status?: number; body: unknown } | null => null,
  /** in place of the document */
  documentAnswer = (): { status?: number; body: unknown } | null => null,
} = {}) {
  if (tagField === "text") {
    localStorage.setItem("sardonyx.tagField", "text");
  } else {
    localStorage.removeItem("sardonyx.tagField");
  }
  sessionStorage.setItem(
    "sardonyx.session",
    JSON.stringify({ user, token: "f5a2c0de" }),
  );
  const state = {
    post: { version: 3, nsfw: false, ...post } as Record<string, unknown>,
    document: 7,
    raw,
    /** older versions of the raw card, by number: the others are gone */
    versions: {} as Record<number, Record<string, unknown>>,
  };
  const version = (number: number) => () => {
    const card = state.versions[number];
    return card
      ? { body: { number, data: { spec: "v2", card, lorebooks: [], avatar: null } } }
      : {
          status: 404,
          body: { name: "DocumentNotFoundError", title: "Not found", description: "" },
        };
  };
  const summary = {
    name: "Mira Vell",
    creator: "Ann Marie",
    spec: "v2",
    format: "png",
  };
  const postBody = () => ({ ...POST, kind: "card", card: summary, ...state.post });
  const sent = cardSite({
    info: { config: { ...INFO.config, privileges }, ...info },
    routes: {
      [`GET /user/${user}`]: { body: { name: user, rank: "regular" } },
      [`GET /user/${user}/settings`]: {
        body: { values: tagField === "text" ? { "sardonyx.tagField": "text" } : {} },
      },
      "GET /post/5": () => ({ body: postBody() }),
      "GET /modules/cards/post/5": { body: { ...CARD, ...card } },
      "GET /post/5/document": () =>
        documentAnswer() ?? {
          body: {
            kind: "card",
            version: state.document,
            data: { spec: "v2", card: state.raw, lorebooks: [], avatar: null },
          },
        },
      "GET /post/5/document-version/7": version(7),
      "GET /tags": { body: { total: 0, results: [] } },
      "PUT /post/5": (one: Sent) => {
        const refused = answer(one);
        if (refused) {
          return refused;
        }
        const { version, tags, ...rest } = one.body as Record<string, unknown>;
        if (version !== state.post.version) {
          return conflict;
        }
        state.post = {
          ...state.post,
          ...rest,
          ...(tags
            ? {
                tags: (tags as string[]).map((name) => ({
                  names: [name],
                  category: "default",
                  usages: 1,
                })),
              }
            : {}),
          version: (version as number) + 1,
        };
        return { body: postBody() };
      },
      "PUT /modules/cards/post/5": (one: Sent) => {
        const refused = answer(one);
        if (refused) {
          return refused;
        }
        const { version, card } = one.body as { version: number; card: typeof RAW };
        if (version !== state.document) {
          return conflict;
        }
        state.raw = card;
        state.document += 1;
        return { body: { post: postBody(), version: state.document, changed: true } };
      },
    },
  });
  return { sent, state };
}

const puts = (sent: Sent[]) =>
  sent
    .filter((one) => one.method === "PUT")
    .map((one) => [one.path.split("?")[0], one.body]);

const field = (name: string | RegExp) => screen.findByRole("textbox", { name });
const button = (name: string) => screen.getByRole("button", { name });

function type(input: HTMLElement, value: string) {
  fireEvent.change(input, { target: { value } });
}

const withData = (data: Record<string, unknown>) => ({
  ...RAW,
  data: { ...RAW.data, ...data },
});

describe("getting there", () => {
  it("opens from the card page, without its version, and goes back", async () => {
    site();
    const { router } = renderApp("/posts/5?q=sea&at=100&pos=0&version=2&tab=prompts");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("link", { name: "Edit" }));
    expect(await field("Creator notes")).toHaveValue("Made for the contest.");
    expect(router.state.location.href).toBe("/posts/5/edit?q=sea&at=100&pos=0");
    expect(screen.getByRole("heading", { name: "Edit Mira Vell" })).toBeInTheDocument();
    expect(screen.getByText("No changes")).toBeInTheDocument();
    expect(screen.getAllByRole("tab").map((one) => one.textContent)).toEqual([
      "Creator notes",
      "Details",
      "Description",
      "Greetings (3)",
      "Examples",
      "Prompts",
      "Lorebooks (0)",
      "Image links",
      "Other data",
    ]);
    await user.click(screen.getByRole("link", { name: "Back to card" }));
    await waitFor(() =>
      expect(router.state.location.href).toBe("/posts/5?q=sea&at=100&pos=0"),
    );
  });

  it("starts in the tag field from Edit beside the tags", async () => {
    site();
    renderApp("/posts/5");
    await userEvent.click(await screen.findByRole("link", { name: "Edit tags" }));
    await waitFor(async () => expect(await field(/^Tags/)).toHaveFocus());
    expect(
      within(screen.getByRole("navigation", { name: "Main" })).getByRole("link", {
        name: "Cards",
      }),
    ).toHaveAttribute("aria-current", "page");
    expect(screen.getByText("fantasy, slow-burn")).not.toBeVisible();
  });

  it("sends a picture to its post page", async () => {
    site({ post: { kind: "media", card: null } });
    const { router } = renderApp("/posts/5/edit?q=sea");
    await waitFor(() => expect(router.state.location.href).toBe("/posts/5?q=sea"));
  });
});

describe("what may be edited", () => {
  it("is the post's fields alone without posts:edit:document", async () => {
    const { "posts:edit:document": _document, ...privileges } = ALL;
    const { sent } = site({ privileges });
    renderApp("/posts/5/edit");
    await field(/^Tags/);
    expect(screen.getAllByRole("tab").map((one) => one.textContent)).toEqual([
      "Details",
    ]);
    expect(screen.queryByRole("textbox", { name: "Name" })).toBeNull();
    expect(sent.some((one) => one.path.includes("/document"))).toBe(false);
  });

  it.each([
    ["posts:edit:tags", () => screen.queryByRole("textbox", { name: /^Tags/ })],
    ["posts:edit:safety", () => screen.queryByRole("radiogroup")],
    ["posts:edit:source", () => screen.queryByRole("textbox", { name: /^Source/ })],
    ["posts:edit:listed", () => screen.queryByRole("switch", { name: "Listed" })],
  ])("leaves the field of %s out without it", async (privilege, find) => {
    const others = Object.fromEntries(
      Object.entries(ALL).filter(([name]) => name !== privilege),
    );
    site({ privileges: others });
    renderApp("/posts/5/edit?tab=details");
    await field("Name");
    expect(find()).toBeNull();
    expect(
      [
        screen.queryByRole("textbox", { name: /^Tags/ }),
        screen.queryByRole("radiogroup"),
        screen.queryByRole("textbox", { name: /^Source/ }),
        screen.queryByRole("switch", { name: "Listed" }),
      ].filter(Boolean),
    ).toHaveLength(3);
  });

  it("is nothing without any privilege, and the page says so", async () => {
    site({ privileges: {} });
    renderApp("/posts/5/edit");
    expect(
      await screen.findByText("Your rank can’t change anything on this card."),
    ).toBeInTheDocument();
  });

  it("offers no Edit on the card page without any privilege", async () => {
    site({ privileges: {} });
    renderApp("/posts/5");
    await screen.findByRole("heading", { name: "Mira Vell" });
    expect(screen.queryByRole("link", { name: /^Edit/ })).toBeNull();
  });
});

describe("saving", () => {
  it("sends the post's fields, then the card, and says the version once", async () => {
    const { sent } = site();
    const { router } = renderApp("/posts/5/edit?q=sea&tab=details");
    const user = userEvent.setup();
    expect(await screen.findByRole("button", { name: "Save" })).toBeDisabled();
    type(await field("Creator"), "Bea");
    await user.click(screen.getByRole("radio", { name: "Unsafe" }));
    await user.click(screen.getByRole("tab", { name: "Description" }));
    type(await field("Scenario"), "A storm.");
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();
    await user.click(button("Save"));

    const saved = await screen.findByText("Saved as version 8.");
    expect(saved).toHaveAttribute("role", "status");
    expect(puts(sent)).toEqual([
      ["/post/5", { version: 3, safety: "unsafe" }],
      [
        "/modules/cards/post/5",
        { version: 7, card: withData({ creator: "Bea", scenario: "A storm." }) },
      ],
    ]);
    expect(router.state.location.href).toBe("/posts/5?q=sea");
    // gone from the history entry: a reload doesn't say it again
    await waitFor(() => expect(router.state.location.state.saved).toBeUndefined());
    expect(screen.getByText("Saved as version 8.")).toBeInTheDocument();
  });

  it("sends only the post when only it changed", async () => {
    const { sent } = site();
    renderApp("/posts/5/edit?tab=details");
    type(await field(/^Source/), "https://example.com/new");
    await userEvent.click(button("Save"));
    expect(await screen.findByText("Saved.")).toBeInTheDocument();
    expect(puts(sent)).toEqual([
      ["/post/5", { version: 3, source: "https://example.com/new" }],
    ]);
  });

  it("shows the card's new tags beside it", async () => {
    site();
    renderApp("/posts/5/edit?tab=details");
    type(await field(/^Tags/), "coastal lighthouse");
    await userEvent.click(button("Save"));
    const list = await screen.findByRole("region", { name: "Tags" });
    expect(within(list).getByRole("link", { name: /lighthouse/ })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /mira_vell/ })).toBeNull();
    expect(screen.getByRole("heading", { name: "Mira Vell" })).toBeInTheDocument();
  });

  it("sends only the card when only it changed, and nothing set back", async () => {
    const { sent } = site();
    renderApp("/posts/5/edit");
    const notes = await field("Creator notes");
    type(notes, "x");
    type(notes, "Made for the contest.");
    expect(button("Save")).toBeDisabled();
    type(notes, "New notes");
    await userEvent.click(button("Save"));
    await screen.findByText("Saved as version 8.");
    expect(puts(sent)).toEqual([
      [
        "/modules/cards/post/5",
        { version: 7, card: withData({ creator_notes: "New notes" }) },
      ],
    ]);
  });

  it("asks for a name", async () => {
    site();
    renderApp("/posts/5/edit?tab=details");
    type(await field("Name"), " ");
    expect(button("Save")).toBeDisabled();
    expect(screen.getByRole("alert")).toHaveTextContent("The name can't be empty.");
  });

  it("keeps the rest when the card is refused, and sends only that again", async () => {
    let refuse = true;
    const { sent } = site({
      answer: (one) => (refuse && one.path.startsWith("/modules") ? refusal : null),
    });
    renderApp("/posts/5/edit?tab=details");
    type(await field("Name"), "Mira V.");
    type(await field(/^Tags/), "coastal");
    await userEvent.click(button("Save"));
    expect(await screen.findByRole("alert")).toHaveTextContent("No.");
    expect(
      screen.getByText(
        "Saved: tags. Not saved: the card. What you typed is still here.",
      ),
    ).toBeInTheDocument();
    expect(await field("Name")).toHaveValue("Mira V.");

    refuse = false;
    await userEvent.click(button("Save"));
    await screen.findByText("Saved as version 8.");
    expect(puts(sent).map(([path]) => path)).toEqual([
      "/post/5",
      "/modules/cards/post/5",
      "/modules/cards/post/5",
    ]);
  });
});

describe("a conflict", () => {
  const dialog = () =>
    screen.findByRole("dialog", { name: "Changed meanwhile by someone else" });
  const difference = async (title: string) => {
    const heading = await within(await dialog()).findByRole("heading", { name: title });
    return heading.closest("section");
  };
  const differences = async () =>
    within(await dialog())
      .getAllByRole("heading", { level: 2 })
      .map((one) => one.textContent)
      .slice(1);

  it("in the post: shows what differs, saves only the fields I changed", async () => {
    const { sent, state } = site();
    renderApp("/posts/5/edit?tab=details");
    type(await field(/^Source/), "mine");
    type(await field(/^Tags/), "Coastal lighthouse");
    state.post = { ...state.post, version: 4, safety: "safe", source: "theirs" };
    await userEvent.click(button("Save"));
    expect(await dialog()).toHaveTextContent(
      "Nothing was saved. Everything you typed is still here.",
    );
    expect(await difference("Source")).toHaveTextContent("removed theirs+added mine");
    expect(await difference("Tags")).toHaveTextContent(
      "removed mira_vell\u2212removed a:b+added lighthouse",
    );
    // the safety is theirs, and stays so
    expect(await differences()).toEqual(["Tags", "Source"]);
    expect(button("Keep editing")).toHaveFocus();
    await userEvent.click(button("Save mine as the newest version"));
    await screen.findByText("Saved.");
    expect(puts(sent).at(-1)).toEqual([
      "/post/5",
      { version: 4, source: "mine", tags: ["Coastal", "lighthouse"] },
    ]);
  });

  it("in the card: shows what differs, saves mine with the newest assets", async () => {
    const { sent, state } = site();
    renderApp("/posts/5/edit?tab=details");
    type(await field("Name"), "Mine");
    type(await field(/^Source/), "mine");
    state.document = 9;
    state.raw = withData({
      description: "Theirs",
      alternate_greetings: ["Two"],
      extensions: { fav: false },
      assets: [{ type: "new" }],
    });
    await userEvent.click(button("Save"));
    expect(await dialog()).toHaveTextContent("Saved: source. Not saved: the card.");
    expect(await difference("Description")).toHaveTextContent(
      "removed Theirs+added Keeper.",
    );
    expect(await differences()).toEqual([
      "Name",
      "Description",
      "Greeting #3 (added)",
      "extensions",
    ]);
    expect(await difference("extensions")).toHaveTextContent('added "fav": true');
    await userEvent.click(button("Save mine as the newest version"));
    await screen.findByText("Saved as version 10.");
    expect(puts(sent).slice(2)).toEqual([
      [
        "/modules/cards/post/5",
        { version: 9, card: withData({ name: "Mine", assets: [{ type: "new" }] }) },
      ],
    ]);
  });

  it("goes back to editing, and is there again at the next save", async () => {
    const { sent, state } = site();
    renderApp("/posts/5/edit");
    type(await field("Creator notes"), "Mine");
    state.document = 9;
    state.raw = withData({ creator_notes: "Theirs" });
    await userEvent.click(button("Save"));
    await difference("Creator notes");
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(await field("Creator notes")).toHaveValue("Mine");
    expect(button("Save")).toHaveFocus();
    expect(puts(sent)).toHaveLength(1);
    await userEvent.click(button("Save"));
    await difference("Creator notes");
    await userEvent.click(button("Keep editing"));
    expect(await field("Creator notes")).toHaveValue("Mine");
  });

  it("is shown anew when the site changed once more", async () => {
    const { state } = site({
      answer: (one) => {
        if ((one.body as { version: number }).version === 9) {
          state.document = 10;
          state.raw = withData({ creator_notes: "Theirs again" });
        }
        return null;
      },
    });
    renderApp("/posts/5/edit");
    type(await field("Creator notes"), "Mine");
    state.document = 9;
    state.raw = withData({ creator_notes: "Theirs" });
    await userEvent.click(button("Save"));
    await difference("Creator notes");
    await userEvent.click(button("Save mine as the newest version"));
    await waitFor(async () =>
      expect(await difference("Creator notes")).toHaveTextContent(
        "removed Theirs again+added Mine",
      ),
    );
    expect(button("Keep editing")).toHaveFocus();
    await userEvent.click(button("Save mine as the newest version"));
    expect(await screen.findByText("Saved as version 11.")).toBeInTheDocument();
  });

  it("offers only to go on editing when the newest can't be read", async () => {
    let broken = false;
    const { state } = site({
      answer: () => {
        broken = true;
        return null;
      },
      documentAnswer: () => (broken ? refusal : null),
    });
    renderApp("/posts/5/edit");
    type(await field("Creator notes"), "Mine");
    state.document = 9;
    await userEvent.click(button("Save"));
    expect(await within(await dialog()).findByRole("alert")).toHaveTextContent("No.");
    expect(
      within(await dialog())
        .getAllByRole("button")
        .map((one) => one.textContent),
    ).toEqual(["Keep editing"]);
  });

  it("discards mine for the newest", async () => {
    const { sent, state } = site();
    renderApp("/posts/5/edit");
    type(await field("Creator notes"), "Mine");
    state.document = 9;
    state.raw = withData({ creator_notes: "Theirs" });
    await userEvent.click(button("Save"));
    await difference("Creator notes");
    await userEvent.click(button("Discard mine"));
    await waitFor(async () =>
      expect(await field("Creator notes")).toHaveValue("Theirs"),
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText("No changes")).toBeInTheDocument();
    expect(puts(sent)).toHaveLength(1);
    expect(localStorage.getItem(DRAFT)).toBeNull();
  });
});

describe("while editing", () => {
  it("keeps what is typed through a refetch and another tab", async () => {
    const { state } = site();
    const { queryClient } = renderApp("/posts/5/edit");
    type(await field("Creator notes"), "Mine");
    state.raw = withData({ creator_notes: "Theirs" });
    await act(() => queryClient.refetchQueries());
    expect(await field("Creator notes")).toHaveValue("Mine");
    await userEvent.click(screen.getByRole("tab", { name: "Prompts" }));
    await field("System prompt");
    await userEvent.click(screen.getByRole("tab", { name: "Creator notes" }));
    expect(await field("Creator notes")).toHaveValue("Mine");
  });

  it("keeps what is typed when the login ends", async () => {
    site({
      answer: () => ({
        status: 403,
        body: { name: "InvalidTokenError", title: "Not allowed", description: "Old." },
      }),
    });
    renderApp("/posts/5/edit");
    type(await field("Creator notes"), "Mine");
    await userEvent.click(button("Save"));
    expect(await screen.findByText("You are logged out")).toBeInTheDocument();
    expect(await field("Creator notes")).toHaveValue("Mine");
    expect(screen.getByText("Old.")).toBeInTheDocument();
  });

  it("leaves without asking, and asks before discarding", async () => {
    site();
    const { router } = renderApp("/posts/5/edit");
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const notes = await field("Creator notes");
    type(notes, "Mine");
    await userEvent.click(button("Discard changes"));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(notes).toHaveValue("Mine");

    confirm.mockReturnValue(true);
    await userEvent.click(button("Discard changes"));
    expect(notes).toHaveValue("Made for the contest.");
    type(notes, "Mine again");
    await userEvent.click(screen.getByRole("link", { name: "Back to card" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/posts/5"));
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(localStorage.getItem(DRAFT)).toContain("Mine again");
  });

  it("asks before leaving when the draft can't be kept", async () => {
    site();
    const { router } = renderApp("/posts/5/edit");
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    type(await field("Creator notes"), "Mine");
    expect(
      await screen.findByText("Draft can’t be kept in this browser"),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole("link", { name: "Back to card" }));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(router.state.location.pathname).toBe("/posts/5/edit");
    // nothing to lose any more: not asked
    type(await field("Creator notes"), "Made for the contest.");
    await userEvent.click(screen.getByRole("link", { name: "Back to card" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/posts/5"));
    expect(confirm).toHaveBeenCalledTimes(1);
  });

  it("follows the typing in the preview, and shows one or both", async () => {
    site();
    renderApp("/posts/5/edit");
    type(await field("Creator notes"), "Some *new* notes");
    const preview = screen.getByRole("region", { name: "Preview of Creator notes" });
    expect(preview).toHaveTextContent("Made for the contest.");
    await waitFor(() => expect(preview).toHaveTextContent("Some new notes"));
    await userEvent.click(button("Preview"));
    expect(screen.queryByRole("textbox")).toBeNull();
    await userEvent.click(button("Write"));
    expect(screen.queryByRole("region", { name: /^Preview/ })).toBeNull();
    expect(await field("Creator notes")).toHaveValue("Some *new* notes");
  });

  it("adds, moves and removes greetings", async () => {
    const { sent } = site();
    renderApp("/posts/5/edit?tab=greetings");
    const user = userEvent.setup();
    expect(await field("Greeting #1 (Main)")).toHaveValue("One");
    await user.click(button("Move down"));
    expect(await field("Greeting #2")).toHaveValue("One");
    await user.click(button("Remove"));
    expect(await field("Greeting #2")).toHaveValue("Three");
    await user.click(button("Add greeting"));
    expect(await field("Greeting #3")).toHaveFocus();
    await user.click(button("Add group-only"));
    expect(screen.getByRole("heading", { name: "Only in group chats" })).toBeVisible();
    expect(screen.queryByText("This card is saved as V3.")).toBeNull();
    type(await field("Group greeting #1"), "All");
    expect(screen.getByText("This card is saved as V3.")).toBeInTheDocument();
    await user.click(button("Save"));
    await screen.findByText("Saved as version 8.");
    expect(puts(sent)[0]?.[1]).toEqual({
      version: 7,
      card: {
        spec: "chara_card_v3",
        spec_version: "3.0",
        data: {
          ...RAW.data,
          first_mes: "Two",
          alternate_greetings: ["Three"],
          group_only_greetings: ["All"],
        },
      },
    });
  });

  it("saves the Character's Note", async () => {
    const { sent } = site();
    renderApp("/posts/5/edit?tab=prompts");
    type(await field("Character's Note"), "Calm.");
    type(await field("Depth"), "x");
    expect(button("Save")).toBeDisabled();
    type(await field("Depth"), "2");
    await userEvent.selectOptions(
      screen.getByRole("combobox", { name: "Role" }),
      "user",
    );
    await userEvent.click(button("Save"));
    await screen.findByText("Saved as version 8.");
    expect(puts(sent)[0]?.[1]).toMatchObject({
      card: {
        data: {
          extensions: {
            fav: true,
            depth_prompt: { prompt: "Calm.", depth: 2, role: "user" },
          },
        },
      },
    });
  });
});

describe("other data", () => {
  const section = (name: string) => screen.findByRole("region", { name });
  const unlock = async (name: string) => {
    await userEvent.click(
      within(await section(name)).getByRole("button", { name: "Unlock editing" }),
    );
    return within(await section(name)).getByRole("textbox", { name });
  };

  it("is locked until asked, and again once the tab was left", async () => {
    const { sent } = site();
    renderApp("/posts/5/edit?tab=other");
    const extensions = await section("extensions");
    expect(extensions).toHaveTextContent('{ "fav": true }');
    expect(extensions).toHaveTextContent("The Character’s Note is under Prompts.");
    expect(extensions).toHaveTextContent(
      "Other programs read this. A wrong value can break the card there.",
    );
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("group", { name: "Text and preview" })).toBeNull();
    // the pictures' list can't be unlocked
    expect(within(await section("assets")).queryByRole("button")).toBeNull();

    const input = await unlock("extensions");
    expect(input).toHaveFocus();
    type(input, '{"fav": false}');
    await userEvent.click(screen.getByRole("tab", { name: "Prompts" }));
    expect(screen.getByRole("group", { name: "Text and preview" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("tab", { name: "Other data" }));
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(await section("extensions")).toHaveTextContent('{"fav": false}');
    await userEvent.click(button("Save"));
    await screen.findByText("Saved as version 8.");
    expect(puts(sent)[0]?.[1]).toEqual({
      version: 7,
      card: withData({ extensions: { fav: false } }),
    });
  });

  it("can't be saved while it isn't JSON, and any tab says why", async () => {
    site();
    renderApp("/posts/5/edit?tab=other");
    const input = await unlock("extensions");
    type(input, '{\n  "fav": yes\n}');
    const problem = "Line 2, column 10: a value is expected.";
    expect(input).toHaveAccessibleDescription(expect.stringContaining(problem));
    expect(input).toBeInvalid();
    expect(button("Save")).toBeDisabled();
    await userEvent.click(screen.getByRole("tab", { name: "Details" }));
    expect(screen.getByRole("alert")).toHaveTextContent(`extensions: ${problem}`);
    expect(await screen.findByText("Draft kept in this browser")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("tab", { name: "Other data" }));
    type(await unlock("extensions"), '{"fav":true}');
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText("No changes")).toBeInTheDocument();
  });
});

describe("a draft", () => {
  /** The page left with an edit of the notes, as a closed tab leaves it. */
  async function leaveWith(text: string, path = "/posts/5/edit") {
    const view = renderApp(path);
    type(await field("Creator notes"), text);
    expect(await screen.findByText("Draft kept in this browser")).toBeInTheDocument();
    view.unmount();
  }
  const offered = async () =>
    expect(await screen.findByText(/^You have unsaved changes from/)).toHaveTextContent(
      /from \w+ \d+, \d{4}, \d+:\d\d [AP]M\.$/,
    );

  it("is offered on return, kept until chosen, and saved", async () => {
    const { sent } = site();
    await leaveWith("Mine");
    const stored = localStorage.getItem(DRAFT);
    const view = renderApp("/posts/5/edit");
    await offered();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(document.body).not.toHaveTextContent("Mine");
    view.unmount();
    expect(localStorage.getItem(DRAFT)).toBe(stored);

    renderApp("/posts/5/edit");
    await offered();
    await userEvent.click(button("Keep editing"));
    expect(await field("Creator notes")).toHaveValue("Mine");
    expect(screen.getByText("Draft kept in this browser")).toBeInTheDocument();
    await userEvent.click(button("Save"));
    await screen.findByText("Saved as version 8.");
    expect(puts(sent)).toEqual([
      [
        "/modules/cards/post/5",
        { version: 7, card: withData({ creator_notes: "Mine" }) },
      ],
    ]);
    expect(localStorage.getItem(DRAFT)).toBeNull();
  });

  it("is discarded on request", async () => {
    site();
    await leaveWith("Mine");
    renderApp("/posts/5/edit");
    await offered();
    await userEvent.click(button("Discard them"));
    expect(await field("Creator notes")).toHaveValue("Made for the contest.");
    expect(screen.getByText("No changes")).toBeInTheDocument();
    expect(localStorage.getItem(DRAFT)).toBeNull();
  });

  it("is stored at once when the page is hidden, and dropped when set back", async () => {
    site();
    renderApp("/posts/5/edit");
    const notes = await field("Creator notes");
    type(notes, "Mine");
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();
    expect(localStorage.getItem(DRAFT)).toBeNull();
    act(() => {
      window.dispatchEvent(new Event("pagehide"));
    });
    expect(localStorage.getItem(DRAFT)).toContain("Mine");
    expect(screen.getByText("Draft kept in this browser")).toBeInTheDocument();
    type(notes, "Made for the contest.");
    expect(localStorage.getItem(DRAFT)).toBeNull();

    type(notes, "Mine too");
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(localStorage.getItem(DRAFT)).toContain("Mine too");
  });

  it("isn't offered to another account, nor lost by logging in as it", async () => {
    site();
    await leaveWith("Mine");
    const stored = localStorage.getItem(DRAFT);
    site({ user: "bea" });
    renderApp("/posts/5/edit");
    expect(await field("Creator notes")).toHaveValue("Made for the contest.");
    expect(localStorage.getItem(DRAFT)).toBe(stored);
  });

  it("follows when the post was saved and the card was not", async () => {
    const { sent } = site({
      answer: (one) => (one.path.startsWith("/modules") ? refusal : null),
    });
    const view = renderApp("/posts/5/edit?tab=details");
    type(await field("Name"), "Mira V.");
    type(await field(/^Source/), "mine");
    await userEvent.click(button("Save"));
    await screen.findByText(/^Saved: source\./);
    expect(JSON.parse(localStorage.getItem(DRAFT) ?? "")).toMatchObject({
      post: null,
      document: { version: 7, card: { texts: { name: "Mira V." } } },
    });
    view.unmount();

    renderApp("/posts/5/edit?tab=details");
    await offered();
    await userEvent.click(button("Keep editing"));
    expect(await field("Name")).toHaveValue("Mira V.");
    expect(await field(/^Source/)).toHaveValue("mine");
    await userEvent.click(button("Save"));
    await screen.findByRole("alert");
    expect(puts(sent).map(([path]) => path)).toEqual([
      "/post/5",
      "/modules/cards/post/5",
      "/modules/cards/post/5",
    ]);
  });

  it("goes back onto its own version, so that saving is a conflict", async () => {
    const { sent, state } = site();
    await leaveWith("Mine");
    state.versions[7] = state.raw;
    state.document = 9;
    state.raw = withData({ description: "Theirs" });
    renderApp("/posts/5/edit?tab=description");
    await offered();
    await userEvent.click(button("Keep editing"));
    expect(await field("Description")).toHaveValue("Keeper.");
    await userEvent.click(button("Save"));
    await screen.findByText("Changed meanwhile by someone else");
    expect(puts(sent).at(-1)?.[1]).toMatchObject({ version: 7 });
  });

  it("goes on from the newest version when a draft of an old one is discarded", async () => {
    const { state } = site();
    await leaveWith("Mine");
    state.versions[7] = state.raw;
    state.document = 9;
    state.raw = withData({ creator_notes: "Theirs" });
    renderApp("/posts/5/edit");
    await offered();
    await userEvent.click(button("Keep editing"));
    vi.spyOn(window, "confirm").mockReturnValue(true);
    await userEvent.click(
      await screen.findByRole("button", { name: "Discard changes" }),
    );
    await waitFor(async () =>
      expect(await field("Creator notes")).toHaveValue("Theirs"),
    );
    expect(localStorage.getItem(DRAFT)).toBeNull();
  });

  it("says when the version it was made on is gone", async () => {
    const { sent, state } = site();
    await leaveWith("Mine");
    state.document = 9;
    state.raw = withData({ description: "Theirs" });
    renderApp("/posts/5/edit");
    await offered();
    await userEvent.click(button("Keep editing"));
    expect(
      await screen.findByText(/^The version these changes were made on is gone\./),
    ).toBeInTheDocument();
    await userEvent.click(button("Save"));
    await screen.findByText("Saved as version 10.");
    expect(puts(sent)[0]?.[1]).toEqual({
      version: 9,
      card: withData({ description: "Theirs", creator_notes: "Mine" }),
    });
  });

  it("shows nothing of a hidden NSFW card", async () => {
    site({ post: { nsfw: true }, info: { nsfwHidesNames: true } });
    const view = renderApp("/posts/5/edit");
    await userEvent.click(
      await screen.findByRole("button", { name: "Show this post" }),
    );
    type(await field("Creator notes"), "Mine");
    view.unmount();
    sessionStorage.removeItem("sardonyx.revealedNsfw");
    renderApp("/posts/5/edit");
    await offered();
    expect(document.body).not.toHaveTextContent(/Mira Vell|Ann Marie|Mine/);
  });
});

it("hides a hidden NSFW card, its name too, until it is revealed", async () => {
  site({ post: { nsfw: true }, info: { nsfwHidesNames: true } });
  renderApp("/posts/5/edit");
  expect(
    await screen.findByRole("heading", { name: "Edit NSFW card" }),
  ).toBeInTheDocument();
  expect(document.body).not.toHaveTextContent(CARD.creator);
  expect(document.body).not.toHaveTextContent("Mira Vell");
  expect(screen.queryByRole("textbox")).toBeNull();
  await userEvent.click(button("Show this post"));
  expect(await field("Creator notes")).toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "Edit Mira Vell" })).toBeInTheDocument();
});

it("edits tags as clouds in the default mode and focuses the input from Edit tags", async () => {
  const { sent } = site({ tagField: "clouds" });
  renderApp("/posts/5");
  const user = userEvent.setup();
  await user.click(await screen.findByRole("link", { name: "Edit tags" }));
  const input = await screen.findByRole("combobox", { name: "Tags" });
  await waitFor(() => expect(input).toHaveFocus());

  await user.click(screen.getByRole("button", { name: "Remove mira_vell" }));
  await user.click(screen.getByRole("button", { name: "Remove a:b" }));
  await user.type(input, "lighthouse{Enter}");
  await user.click(button("Save"));

  const list = await screen.findByRole("region", { name: "Tags" });
  expect(within(list).getByRole("link", { name: /lighthouse/ })).toBeInTheDocument();
  expect(screen.queryByRole("link", { name: /mira_vell/ })).toBeNull();
  expect(puts(sent)).toEqual([
    ["/post/5", { version: 3, tags: ["coastal", "lighthouse"] }],
  ]);
});

it("previews CHARX embedded text pictures from the card, including with a kept draft", async () => {
  const embeddedRaw = {
    ...RAW,
    data: {
      ...RAW.data,
      creator_notes: "![Scene](embedded://assets/other/images/1.png)",
    },
  };
  const cardWithEmbedded = {
    ...CARD,
    images: [
      {
        uri: "embeded://assets/other/images/1.png",
        assetType: "x_lithica_text",
        relation: "embedded-in",
        label: null,
        post: {
          id: 20,
          thumbnailUrl: "/data/generated-thumbnails/20.jpg",
          contentUrl: "/data/posts/20.png",
          mimeType: "image/png",
        },
      },
    ],
  };
  const setup = () =>
    site({
      raw: embeddedRaw,
      card: cardWithEmbedded,
    });

  setup();
  const first = renderApp("/posts/5/edit");
  const preview = await screen.findByRole("region", {
    name: "Preview of Creator notes",
  });
  const img = await within(preview).findByRole("img", { name: "Scene" });
  expect(img).toHaveAttribute("src", "/data/posts/20.png");
  expect(screen.queryByText(/outside picture/)).toBeNull();

  // Edit to create a draft, unmount, and reopen with the kept draft.
  fireEvent.change(await screen.findByRole("textbox", { name: "Creator notes" }), {
    target: { value: "Edited\n![Scene](embeded://assets/other/images/1.png)" },
  });
  first.unmount();

  setup();
  renderApp("/posts/5/edit");
  await userEvent.click(await screen.findByRole("button", { name: "Keep editing" }));
  const keptPreview = await screen.findByRole("region", {
    name: "Preview of Creator notes",
  });
  const keptImg = await within(keptPreview).findByRole("img", { name: "Scene" });
  expect(keptImg).toHaveAttribute("src", "/data/posts/20.png");
});
