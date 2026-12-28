import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { CARD, cardSite, lorebookSite } from "@/card/fixtures";
import { INFO, renderApp, type Sent } from "@/test-utils";

const TOKEN = "f5a2c0de-0000-4000-8000-000000000001";

function makeVersion(number: number, note = `Edit ${number}`) {
  return {
    number,
    schemaVersion: 2,
    hash: `h-${number}`,
    size: 512,
    creationTime: `2026-10-2${Math.min(number, 9)}T10:00:00Z`,
    user: { name: "ashwyn", avatarUrl: "" },
    note,
  };
}

function logInAs(rank: string) {
  sessionStorage.setItem(
    "sardonyx.session",
    JSON.stringify({ user: "ashwyn", token: TOKEN }),
  );
  return {
    "GET /user/ashwyn": { body: { name: "ashwyn", rank } },
  };
}

describe("version restore", () => {
  afterEach(() => {
    sessionStorage.clear();
  });

  it("hides Restore without posts:edit:document and shows it with the privilege", async () => {
    const versions = [makeVersion(1), makeVersion(0)];
    cardSite({
      info: {
        config: {
          ...INFO.config,
          privileges: { ...INFO.config.privileges, "posts:edit:document": "power" },
        },
      },
      versions: { results: versions, total: 2 },
      routes: logInAs("regular"),
    });

    const first = renderApp("/posts/5?tab=versions");
    await screen.findByText("Version 0");
    expect(screen.queryByRole("button", { name: "Restore" })).toBeNull();
    first.unmount();

    cardSite({
      info: {
        config: {
          ...INFO.config,
          privileges: { ...INFO.config.privileges, "posts:edit:document": "power" },
        },
      },
      versions: { results: versions, total: 2 },
      routes: logInAs("power"),
    });

    renderApp("/posts/5?tab=versions");
    // Shown only on the non-current row (version 0), not on current (version 1)
    const buttons = await screen.findAllByRole("button", { name: "Restore" });
    expect(buttons).toHaveLength(1);
  });

  it("shows inline confirmation, restores, returns to current view, and refetches queries", async () => {
    let restored = false;
    const v0 = makeVersion(0, "Original upload");
    const v1 = makeVersion(1, "Edited");
    const v2 = makeVersion(2, "Restored from version 0.");
    let sentBody: unknown = null;

    const sent = cardSite({
      info: {
        config: {
          ...INFO.config,
          privileges: { ...INFO.config.privileges, "posts:edit:document": "regular" },
        },
      },
      routes: {
        ...logInAs("regular"),
        "GET /post/5/document-versions": () => ({
          body: {
            query: "",
            offset: 0,
            limit: 100,
            total: restored ? 3 : 2,
            results: restored ? [v2, v1, v0] : [v1, v0],
          },
        }),
        "GET /modules/cards/post/5": () => ({
          body: {
            ...CARD,
            description: restored
              ? "Restored version zero text."
              : "Current version one text.",
          },
        }),
        "GET /modules/cards/post/5/document-version/0": {
          body: {
            version: v0,
            card: { ...CARD, description: "Restored version zero text." },
          },
        },
        "POST /post/5/document-version/0/restore": (req: Sent) => {
          sentBody = req.body;
          restored = true;
          return {
            body: {
              kind: "card",
              version: 2,
              schemaVersion: 2,
              hash: "h-2",
              size: 512,
              updateTime: "2026-10-22T10:00:00Z",
              data: {},
            },
          };
        },
      },
    });

    const user = userEvent.setup();
    renderApp("/posts/5?version=0");

    const bar = await screen.findByRole("region", { name: "Viewing version 0" });
    await user.click(within(bar).getByRole("button", { name: "Restore" }));

    const dialog = screen.getByRole("alertdialog", {
      name: "Confirm restore version 0",
    });
    expect(dialog).toHaveTextContent(
      "Restore version 0? It becomes a new current version; nothing is lost.",
    );

    await user.click(within(dialog).getByRole("button", { name: "Confirm restore" }));
    expect(sentBody).toEqual({ version: 1 });

    // Back to current view (no Viewing version 0 bar) and updated card text fetched
    await waitFor(() =>
      expect(screen.queryByRole("region", { name: "Viewing version 0" })).toBeNull(),
    );
    await user.click(await screen.findByRole("button", { name: /^Description/ }));
    expect(await screen.findByText("Restored version zero text.")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Versions (3)" })).toBeInTheDocument();

    // Post, card, versions, and typed-relations were refetched
    expect(
      sent.filter((r) => r.path.startsWith("/post/5?")).length,
    ).toBeGreaterThanOrEqual(2);
    expect(
      sent.filter((r) => r.path === "/modules/cards/post/5").length,
    ).toBeGreaterThanOrEqual(2);
    expect(
      sent.filter((r) => r.path.startsWith("/post/5/document-versions")).length,
    ).toBeGreaterThanOrEqual(2);
    expect(
      sent.filter((r) => r.path.startsWith("/post/5/typed-relations")).length,
    ).toBeGreaterThanOrEqual(1);
  });

  it("says Already the current content when restore is a server no-op", async () => {
    const versions = [makeVersion(1), makeVersion(0)];
    cardSite({
      info: {
        config: {
          ...INFO.config,
          privileges: { ...INFO.config.privileges, "posts:edit:document": "regular" },
        },
      },
      versions: { results: versions, total: 2 },
      routes: {
        ...logInAs("regular"),
        "POST /post/5/document-version/0/restore": {
          body: {
            kind: "card",
            version: 1,
            schemaVersion: 2,
            hash: "h-1",
            size: 512,
            updateTime: "2026-10-21T10:00:00Z",
            data: {},
          },
        },
      },
    });

    const user = userEvent.setup();
    renderApp("/posts/5?tab=versions");
    await user.click(await screen.findByRole("button", { name: "Restore" }));
    await user.click(screen.getByRole("button", { name: "Confirm restore" }));

    expect(await screen.findByText("Already the current content.")).toBeInTheDocument();
  });

  it("shows This card changed meanwhile on 409 and reloads the version list", async () => {
    let conflicted = false;
    const versions = [makeVersion(1), makeVersion(0)];
    cardSite({
      info: {
        config: {
          ...INFO.config,
          privileges: { ...INFO.config.privileges, "posts:edit:document": "regular" },
        },
      },
      routes: {
        ...logInAs("regular"),
        "GET /post/5/document-versions": () => ({
          body: {
            query: "",
            offset: 0,
            limit: 100,
            total: conflicted ? 3 : 2,
            results: conflicted ? [makeVersion(2), ...versions] : versions,
          },
        }),
        "POST /post/5/document-version/0/restore": () => {
          conflicted = true;
          return {
            status: 409,
            body: {
              name: "IntegrityError",
              title: "Conflict",
              description: "Someone else modified this document.",
            },
          };
        },
      },
    });

    const user = userEvent.setup();
    renderApp("/posts/5?tab=versions");
    await user.click(await screen.findByRole("button", { name: "Restore" }));
    await user.click(screen.getByRole("button", { name: "Confirm restore" }));

    expect(await screen.findByText("This card changed meanwhile.")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText("Version 2")).toBeInTheDocument());
  });

  it("shows This lorebook changed meanwhile on 409 for a lorebook", async () => {
    let conflicted = false;
    const versions = [makeVersion(1), makeVersion(0)];
    lorebookSite({
      info: {
        config: {
          ...INFO.config,
          privileges: { ...INFO.config.privileges, "posts:edit:document": "regular" },
        },
      },
      routes: {
        ...logInAs("regular"),
        "GET /post/12/document-versions": () => ({
          body: {
            query: "",
            offset: 0,
            limit: 100,
            total: conflicted ? 3 : 2,
            results: conflicted ? [makeVersion(2), ...versions] : versions,
          },
        }),
        "POST /post/12/document-version/0/restore": () => {
          conflicted = true;
          return {
            status: 409,
            body: {
              name: "IntegrityError",
              title: "Conflict",
              description: "Someone else modified this document.",
            },
          };
        },
      },
    });

    const user = userEvent.setup();
    renderApp("/posts/12");
    await user.click(await screen.findByRole("button", { name: "Restore" }));
    await user.click(screen.getByRole("button", { name: "Confirm restore" }));

    expect(
      await screen.findByText("This lorebook changed meanwhile."),
    ).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText("Version 2")).toBeInTheDocument());
  });

  it("invalidates cached card answers when a lorebook is restored", async () => {
    let restored = false;
    const v0 = makeVersion(0, "Original book");
    const v1 = makeVersion(1, "Edited book");
    const v2 = makeVersion(2, "Restored from version 0.");
    const sent = cardSite({
      info: {
        config: {
          ...INFO.config,
          privileges: { ...INFO.config.privileges, "posts:edit:document": "regular" },
        },
      },
      routes: {
        ...logInAs("regular"),
        "GET /modules/cards/post/5": () => ({
          body: {
            ...CARD,
            lorebook: {
              ...CARD.lorebook,
              name: restored ? "Restored Ledger" : "Current Ledger",
            },
          },
        }),
        "GET /post/12/document-versions": () => ({
          body: {
            query: "",
            offset: 0,
            limit: 100,
            total: restored ? 3 : 2,
            results: restored ? [v2, v1, v0] : [v1, v0],
          },
        }),
        "POST /post/12/document-version/0/restore": () => {
          restored = true;
          return {
            body: {
              kind: "lorebook",
              version: 2,
              schemaVersion: 2,
              hash: "h-2",
              size: 512,
              updateTime: "2026-10-22T10:00:00Z",
              data: {},
            },
          };
        },
      },
    });

    const user = userEvent.setup();
    renderApp("/posts/5?tab=lorebook");
    expect(await screen.findByText("Current Ledger")).toBeInTheDocument();

    // Navigate to the linked lorebook page, restore version 0, then go back to card 5.
    await user.click(screen.getByRole("link", { name: "The Gullrock Ledger" }));
    await user.click(await screen.findByRole("button", { name: "Restore" }));
    await user.click(screen.getByRole("button", { name: "Confirm restore" }));
    await waitFor(() => expect(restored).toBe(true));

    await user.click(await screen.findByRole("link", { name: /Mira Vell/i }));
    await user.click(await screen.findByRole("tab", { name: "Lorebook (25)" }));
    expect(await screen.findByText("Restored Ledger")).toBeInTheDocument();
    expect(
      sent.filter((r) => r.path === "/modules/cards/post/5").length,
    ).toBeGreaterThanOrEqual(2);
  });
});
