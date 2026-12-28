import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { CARD, cardSite } from "@/card/fixtures";
import { renderApp, type Sent } from "@/test-utils";

function makeVersion(
  number: number,
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    number,
    schemaVersion: 2,
    hash: `hash-${number}`,
    size: 512,
    creationTime: `2026-10-2${Math.min(number, 9)}T10:00:00Z`,
    user: { name: number === 0 ? "ashwyn" : "editor", avatarUrl: "" },
    note: number === 0 ? "Imported from Chub" : `Edit ${number}`,
    ...extra,
  };
}

describe("card versions", () => {
  it("shows Versions (N) last, marks Current and Original, and shows the source note", async () => {
    const versions = [makeVersion(2), makeVersion(1), makeVersion(0)];
    cardSite({ versions: { results: versions, total: 3 } });
    renderApp("/posts/5");

    const tablist = await screen.findByRole("tablist", { name: "Card sections" });
    const tabs = within(tablist)
      .getAllByRole("tab")
      .map((tab) => tab.textContent);
    expect(tabs.at(-1)).toBe("Versions (3)");

    // Source note under card facts in aside
    const aside = screen.getByRole("complementary", { name: "Details" });
    expect(aside).toHaveTextContent("Source: Imported from Chub");

    const user = userEvent.setup();
    await user.click(screen.getByRole("tab", { name: "Versions (3)" }));
    const panel = screen.getByRole("tabpanel");
    const items = within(panel).getAllByRole("listitem");
    expect(items).toHaveLength(3);

    // Current row has Current badge and no Compare with current button
    expect(items[0]).toHaveTextContent("Version 2");
    expect(items[0]).toHaveTextContent("Current");
    expect(
      within(items[0] as HTMLElement).queryByRole("button", {
        name: "Compare with current",
      }),
    ).toBeNull();

    // Older rows have Compare with current
    expect(items[1]).toHaveTextContent("Version 1");
    expect(
      within(items[1] as HTMLElement).getByRole("button", {
        name: "Compare with current",
      }),
    ).toBeInTheDocument();

    // Version 0 has Original badge
    expect(items[2]).toHaveTextContent("Version 0");
    expect(items[2]).toHaveTextContent("Original");
    expect(items[2]).toHaveTextContent("Imported from Chub");
  });

  it("pages older versions with Show older and fetches version 0 separately for the source note", async () => {
    const firstPage = Array.from({ length: 100 }, (_, i) => makeVersion(104 - i));
    const secondPage = [
      makeVersion(4),
      makeVersion(3),
      makeVersion(2),
      makeVersion(1),
      makeVersion(0, { note: "Uploaded from archive" }),
    ];
    const sent = cardSite({
      routes: {
        "GET /post/5/document-versions": (req: Sent) => {
          const params = new URLSearchParams(req.path.split("?")[1] ?? "");
          const offset = Number(params.get("offset") ?? "0");
          const limit = Number(params.get("limit") ?? "100");
          if (offset === 104 && limit === 1) {
            return {
              body: {
                query: "",
                offset: 104,
                limit: 1,
                total: 105,
                results: [makeVersion(0, { note: "Uploaded from archive" })],
              },
            };
          }
          if (offset === 100) {
            return {
              body: {
                query: "",
                offset: 100,
                limit: 100,
                total: 105,
                results: secondPage,
              },
            };
          }
          return {
            body: {
              query: "",
              offset: 0,
              limit: 100,
              total: 105,
              results: firstPage,
            },
          };
        },
      },
    });

    renderApp("/posts/5?tab=versions");
    await screen.findByText("Source: Uploaded from archive");
    expect(
      sent.some((req) =>
        req.path.includes("/post/5/document-versions?offset=104&limit=1"),
      ),
    ).toBe(true);

    const user = userEvent.setup();
    const showOlder = await screen.findByRole("button", { name: "Show older" });
    await user.click(showOlder);
    await waitFor(() => expect(screen.getByText("Version 0")).toBeInTheDocument());
    expect(screen.queryByRole("button", { name: "Show older" })).toBeNull();
  });

  it("views a historical version with its bar, changed avatar thumbnail, no Images tab, and Back to current", async () => {
    const versions = [makeVersion(1), makeVersion(0)];
    const v0Card = {
      ...CARD,
      description: "Older description from version zero.",
      avatar: {
        id: 77,
        thumbnailUrl: "data/generated-thumbnails/77.jpg",
        contentUrl: "data/posts/77.png",
        mimeType: "image/png",
      },
    };
    cardSite({
      card: {
        ...CARD,
        avatar: {
          id: 88,
          thumbnailUrl: "data/generated-thumbnails/88.jpg",
          contentUrl: "data/posts/88.png",
          mimeType: "image/png",
        },
      },
      relations: [
        {
          id: 1,
          type: "gallery-of",
          label: null,
          direction: "in",
          creationTime: "2026-10-20T10:00:00Z",
          post: {
            id: 99,
            kind: "media",
            type: "image",
            mimeType: "image/png",
            safety: "safe",
            nsfw: false,
            contentUrl: "data/posts/99.png",
            thumbnailUrl: "data/generated-thumbnails/99.jpg",
          },
        },
      ],
      versions: { results: versions, total: 2 },
      routes: {
        "GET /modules/cards/post/5/document-version/0": {
          body: { version: versions[1], card: v0Card },
        },
      },
    });

    const user = userEvent.setup();
    renderApp("/posts/5?tab=versions");

    // Current view has Images (1) tab
    expect(await screen.findByRole("tab", { name: "Images (1)" })).toBeInTheDocument();

    const panel = screen.getByRole("tabpanel");
    const items = within(panel).getAllByRole("listitem");
    await user.click(
      within(items[1] as HTMLElement).getByRole("button", { name: "View" }),
    );

    const bar = await screen.findByRole("region", { name: "Viewing version 0" });
    expect(bar).toHaveTextContent("Version 0");
    expect(bar).toHaveTextContent("ashwyn");
    expect(bar).toHaveTextContent("Imported from Chub");
    expect(
      within(bar).getByRole("img", { name: "Avatar of version 0" }),
    ).toHaveAttribute(
      "src",
      expect.stringMatching(/\/data\/generated-thumbnails\/77\.jpg$/),
    );

    // Historical text shown, Images tab omitted, Versions tab kept
    await user.click(await screen.findByRole("button", { name: /^Description/ }));
    expect(
      await screen.findByText("Older description from version zero."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: /^Images/ })).toBeNull();
    expect(screen.getByRole("tab", { name: "Versions (2)" })).toBeInTheDocument();

    // Back to current restores current card
    await user.click(within(bar).getByRole("button", { name: "Back to current" }));
    await waitFor(() => expect(bar).not.toBeInTheDocument());
    await user.click(await screen.findByRole("button", { name: /^Description/ }));
    expect(await screen.findByText(/Keeper of the/)).toBeInTheDocument();
  });

  it("shows API error and Back to current for a missing or pruned version", async () => {
    cardSite({
      versions: { results: [makeVersion(2), makeVersion(0)], total: 2 },
      routes: {
        "GET /modules/cards/post/5/document-version/1": {
          status: 404,
          body: {
            name: "DocumentNotFoundError",
            title: "Not found",
            description: "Document version not found.",
          },
        },
      },
    });

    renderApp("/posts/5?version=1");
    expect(await screen.findByText("Document version not found.")).toBeInTheDocument();
    const back = screen.getByRole("button", { name: "Back to current" });
    const user = userEvent.setup();
    await user.click(back);
    await user.click(await screen.findByRole("button", { name: /^Description/ }));
    expect(await screen.findByText(/Keeper of the/)).toBeInTheDocument();
  });

  it("keeps NSFW version views behind the cover while showing the version list", async () => {
    const versions = [makeVersion(1), makeVersion(0)];
    const sent = cardSite({
      post: { nsfw: true },
      versions: { results: versions, total: 2 },
      routes: {
        "GET /modules/cards/post/5/document-version/0": {
          body: { version: versions[1], card: CARD },
        },
      },
    });

    renderApp("/posts/5?version=0");
    const cover = await screen.findByRole("region", { name: "Card text hidden" });
    expect(cover).toBeInTheDocument();
    // Version content not fetched while hidden
    expect(sent.some((req) => req.path.includes("/document-version/0"))).toBe(false);
    // Version list is still visible
    const listSection = await screen.findByRole("region", { name: "Versions" });
    expect(listSection).toHaveTextContent("Version 1");
    expect(listSection).toHaveTextContent("Imported from Chub");
  });
});
