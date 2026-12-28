import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { CARD, cardSite, lorebookSite } from "@/card/fixtures";
import { renderApp } from "@/test-utils";
import { diffLorebooks } from "./lorebookDiff";

function makeVersion(number: number) {
  return {
    number,
    schemaVersion: 2,
    hash: `h-${number}`,
    size: 500,
    creationTime: `2026-10-2${Math.min(number, 9)}T10:00:00Z`,
    user: { name: "ashwyn", avatarUrl: "" },
    note: `Version ${number}`,
  };
}

describe("card comparison", () => {
  it("picks two versions in any order and writes compare=a,b with a < b", async () => {
    const versions = [makeVersion(2), makeVersion(1), makeVersion(0)];
    cardSite({
      versions: { results: versions, total: 3 },
      routes: {
        "GET /modules/cards/post/5/document-version/0": {
          body: { version: versions[2], card: CARD },
        },
        "GET /modules/cards/post/5/document-version/2": {
          body: {
            version: versions[0],
            card: { ...CARD, description: "New description" },
          },
        },
      },
    });

    const user = userEvent.setup();
    const view = renderApp("/posts/5?tab=versions");
    await screen.findByText("Pick two versions to compare");

    // Pick 2 first, then 0
    await user.click(
      screen.getByRole("checkbox", { name: "Select version 2 to compare" }),
    );
    await user.click(
      screen.getByRole("checkbox", { name: "Select version 0 to compare" }),
    );
    // Third checkbox disabled while two are selected
    expect(
      screen.getByRole("checkbox", { name: "Select version 1 to compare" }),
    ).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "Compare" }));
    await waitFor(() =>
      expect(view.router.state.location.searchStr).toContain("compare=0%2C2"),
    );
    expect(
      await screen.findByRole("region", { name: "Comparing version 0 with version 2" }),
    ).toBeInTheDocument();
  });

  it("diffs changed text fields, greetings, tags, linked books, avatar, and supports Swap", async () => {
    const versions = [makeVersion(1), makeVersion(0)];
    const v0 = {
      ...CARD,
      avatar: {
        id: 10,
        thumbnailUrl: "data/generated-thumbnails/10.jpg",
        contentUrl: "data/posts/10.png",
        mimeType: "image/png",
      },
      description: "Old description",
      alternateGreetings: ["First alt old", "Removed alt"],
      tags: ["fantasy", "old-tag"],
      lorebooks: [{ id: 12, name: "Old Book", entryCount: 3 }],
    };
    const v1 = {
      ...CARD,
      avatar: {
        id: 20,
        thumbnailUrl: "data/generated-thumbnails/20.jpg",
        contentUrl: "data/posts/20.png",
        mimeType: "image/png",
      },
      description: "New description",
      alternateGreetings: ["First alt new"],
      tags: ["fantasy", "new-tag"],
      lorebooks: [{ id: 13, name: "New Book", entryCount: 5 }],
    };

    cardSite({
      versions: { results: versions, total: 2 },
      routes: {
        "GET /modules/cards/post/5/document-version/0": {
          body: { version: versions[1], card: v0 },
        },
        "GET /modules/cards/post/5/document-version/1": {
          body: { version: versions[0], card: v1 },
        },
      },
    });

    const user = userEvent.setup();
    renderApp("/posts/5?compare=0,1");

    const bar = await screen.findByRole("region", {
      name: "Comparing version 0 with version 1",
    });
    // Changed sections shown; unchanged Personality omitted
    expect(screen.getByRole("heading", { name: "Avatar" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Version 0" })).toHaveAttribute(
      "src",
      expect.stringMatching(/\/data\/generated-thumbnails\/10\.jpg$/),
    );
    expect(screen.getByRole("img", { name: "Version 1" })).toHaveAttribute(
      "src",
      expect.stringMatching(/\/data\/generated-thumbnails\/20\.jpg$/),
    );
    expect(screen.getByRole("heading", { name: "Description" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Personality" })).toBeNull();
    expect(screen.getByRole("heading", { name: "Greeting #2" })).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Greeting #3 (removed)" }),
    ).toBeInTheDocument();
    const cardRegion = screen.getByRole("region", { name: "Card" });
    expect(
      within(cardRegion).getByRole("heading", { name: "Tags" }),
    ).toBeInTheDocument();
    expect(screen.getByText("old-tag")).toBeInTheDocument();
    expect(screen.getByText("new-tag")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Linked lorebooks" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Linked books show their current content in every version."),
    ).toBeInTheDocument();

    // Swap flips comparison direction
    await user.click(within(bar).getByRole("button", { name: "Swap" }));
    expect(
      await screen.findByRole("region", {
        name: "Comparing version 1 with version 0",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Greeting #3 (added)" }),
    ).toBeInTheDocument();
  });

  it("diffs the nickname, group-only greetings and the Character's Note", async () => {
    const versions = [makeVersion(2), makeVersion(1), makeVersion(0)];
    const note = { prompt: "Stay dry.", depth: 4, role: "system" };
    const old = {
      ...CARD,
      nickname: "Mira",
      groupOnlyGreetings: ["", "Hello, all."],
      characterNote: note,
    };
    const bodies = [
      old,
      {
        ...old,
        nickname: "Keeper",
        groupOnlyGreetings: ["", "Hello, both.", "Late again."],
        characterNote: { ...note, depth: 2, role: "user" },
      },
      { ...old, characterNote: null },
    ];
    const routes = Object.fromEntries(
      bodies.map((card, number) => [
        `GET /modules/cards/post/5/document-version/${number}`,
        { body: { version: makeVersion(number), card } },
      ]),
    );
    const headings = () =>
      within(screen.getByRole("region", { name: "Card" }))
        .getAllByRole("heading", { level: 2 })
        .map((one) => one.textContent);

    cardSite({ versions: { results: versions }, routes });
    const first = renderApp("/posts/5?compare=0,1");
    await screen.findByRole("heading", { name: "Nickname" });
    expect(headings()).toEqual([
      "Nickname",
      "Group greeting #2",
      "Group greeting #3 (added)",
      "Character's Note",
    ]);
    // the note's text is the same: only the line for depth and role
    const section = () =>
      screen.getByRole("heading", { name: "Character's Note" }).closest("section");
    expect(section()).toHaveTextContent(/Depth 4, as system.*Depth 2, as user/);
    expect(section()).not.toHaveTextContent("Stay dry.");
    first.unmount();

    cardSite({ versions: { results: versions }, routes });
    renderApp("/posts/5?compare=0,2");
    await screen.findByRole("heading", { name: "Character's Note" });
    expect(headings()).toEqual(["Character's Note"]);
    expect(section()).toHaveTextContent("Stay dry.");
  });

  it("says No differences when two card versions are identical", async () => {
    const versions = [makeVersion(1), makeVersion(0)];
    cardSite({
      versions: { results: versions, total: 2 },
      routes: {
        "GET /modules/cards/post/5/document-version/0": {
          body: { version: versions[1], card: CARD },
        },
        "GET /modules/cards/post/5/document-version/1": {
          body: { version: versions[0], card: CARD },
        },
      },
    });

    renderApp("/posts/5?compare=0,1");
    expect(await screen.findByText("No differences.")).toBeInTheDocument();
  });

  it("keeps NSFW card comparisons behind the cover", async () => {
    const versions = [makeVersion(1), makeVersion(0)];
    const sent = cardSite({
      post: { nsfw: true },
      versions: { results: versions, total: 2 },
    });

    renderApp("/posts/5?compare=0,1");
    expect(
      await screen.findByRole("region", { name: "Card text hidden" }),
    ).toBeInTheDocument();
    expect(sent.some((req) => req.path.includes("/document-version/"))).toBe(false);
  });
});

describe("lorebook comparison", () => {
  it("matches entries by id when all ids are unique, and falls back to position otherwise", () => {
    const entryA = {
      id: "a",
      name: "Alpha",
      comment: "",
      keys: ["k1"],
      secondaryKeys: [],
      content: "Alpha body",
      enabled: true,
      constant: false,
      selective: false,
      order: 1,
      position: "before_char",
      priority: 10,
    };
    const entryB = {
      id: "b",
      name: "Beta",
      comment: "",
      keys: ["k2"],
      secondaryKeys: [],
      content: "Beta body",
      enabled: true,
      constant: false,
      selective: false,
      order: 2,
      position: "after_char",
      priority: 20,
    };

    // Reordered with unique IDs -> matched by id, zero entry diffs!
    const byId = diffLorebooks(
      {
        id: 12,
        name: "Book",
        entryCount: 2,
        spec: "v3",
        lorebook: { name: "Book", description: "", entries: [entryA, entryB] },
      },
      {
        id: 12,
        name: "Book",
        entryCount: 2,
        spec: "v3",
        lorebook: { name: "Book", description: "", entries: [entryB, entryA] },
      },
    );
    expect(byId.matchedBy).toBe("id");
    expect(byId.entries).toHaveLength(0);

    // Duplicate/missing ID -> falls back to position, both entries differ
    const byPos = diffLorebooks(
      {
        id: 12,
        name: "Book",
        entryCount: 2,
        spec: "v3",
        lorebook: {
          name: "Book",
          description: "",
          entries: [
            { ...entryA, id: null },
            { ...entryB, id: null },
          ],
        },
      },
      {
        id: 12,
        name: "Book",
        entryCount: 2,
        spec: "v3",
        lorebook: {
          name: "Book",
          description: "",
          entries: [
            { ...entryB, id: null },
            { ...entryA, id: null },
          ],
        },
      },
    );
    expect(byPos.matchedBy).toBe("position");
    expect(byPos.entries).toHaveLength(2);
  });

  it("renders book field diffs, entry diffs with flags and keys, and pages large diffs", async () => {
    const versions = [makeVersion(1), makeVersion(0)];
    const makeEntry = (
      i: number,
      content: string,
      extra: Record<string, unknown> = {},
    ) => ({
      id: i,
      name: `Entry ${i}`,
      comment: "",
      keys: [`key-${i}`],
      secondaryKeys: [],
      content,
      enabled: true,
      constant: false,
      selective: false,
      order: i,
      position: null,
      priority: null,
      caseSensitive: null,
      useRegex: null,
      extensions: {},
      ...extra,
    });

    const v0Entries = Array.from({ length: 55 }, (_, i) =>
      makeEntry(i, `Old content ${i}`),
    );
    const v1Entries = Array.from({ length: 55 }, (_, i) =>
      makeEntry(
        i,
        `New content ${i}`,
        i === 0
          ? {
              enabled: false,
              constant: true,
              keys: ["key-0", "extra-key"],
              priority: 99,
            }
          : {},
      ),
    );

    lorebookSite({
      versions: { results: versions, total: 2 },
      routes: {
        "GET /modules/cards/lorebook/12/document-version/0": {
          body: {
            version: versions[1],
            lorebook: {
              id: 12,
              spec: "v3",
              name: "Old Book",
              entryCount: 55,
              lorebook: {
                name: "Old Book",
                description: "Old desc",
                scanDepth: 4,
                tokenBudget: 1024,
                recursiveScanning: false,
                extensions: {},
                entries: v0Entries,
              },
            },
          },
        },
        "GET /modules/cards/lorebook/12/document-version/1": {
          body: {
            version: versions[0],
            lorebook: {
              id: 12,
              spec: "v3",
              name: "New Book",
              entryCount: 55,
              lorebook: {
                name: "New Book",
                description: "New desc",
                scanDepth: 8,
                tokenBudget: 2048,
                recursiveScanning: true,
                extensions: {},
                entries: v1Entries,
              },
            },
          },
        },
      },
    });

    const user = userEvent.setup();
    renderApp("/posts/12?compare=0,1");

    expect(
      await screen.findByRole("region", { name: "Comparing version 0 with version 1" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Scan depth" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Token budget" })).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Recursive scanning" }),
    ).toBeInTheDocument();

    // Entry 0 shows changed flags and keys
    const entriesSection = screen.getByRole("region", { name: "Changed entries" });
    expect(entriesSection).toHaveTextContent("Entries (55 changed)");
    expect(entriesSection).toHaveTextContent("Enabled:");
    expect(entriesSection).toHaveTextContent("Constant:");
    expect(entriesSection).toHaveTextContent("Priority:");
    expect(entriesSection).toHaveTextContent("extra-key");

    // Paging: 50 on page 1, Next shows remaining 5
    expect(entriesSection).toHaveTextContent("Showing 1–50 of 55");
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(entriesSection).toHaveTextContent("Showing 51–55 of 55");
  });
});
