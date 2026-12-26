import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { CARD, lorebookSite } from "@/card/fixtures";
import { renderApp } from "@/test-utils";

function makeVersion(
  number: number,
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    number,
    schemaVersion: 1,
    hash: `book-hash-${number}`,
    size: 400,
    creationTime: `2026-10-2${Math.min(number, 9)}T10:00:00Z`,
    user: { name: number === 0 ? "ashwyn" : "editor", avatarUrl: "" },
    note: number === 0 ? "Split from card" : `Book edit ${number}`,
    ...extra,
  };
}

describe("lorebook versions", () => {
  it("shows Versions (N) and source note in the aside, views a version, and keeps linked cards current", async () => {
    const versions = [makeVersion(1), makeVersion(0)];
    const v0Book = {
      ...CARD.lorebook,
      name: "Original Ledger",
      entries: [
        {
          keys: ["harbor"],
          secondaryKeys: [],
          content: "Version zero harbor lore.",
          enabled: true,
          order: 0,
          name: "Harbor",
          comment: "",
          constant: false,
          selective: false,
          caseSensitive: null,
          useRegex: null,
          position: null,
          priority: null,
          id: 1,
          extensions: {},
        },
      ],
    };

    lorebookSite({
      versions: { results: versions, total: 2 },
      routes: {
        "GET /modules/cards/lorebook/12/document-version/0": {
          body: {
            version: versions[1],
            lorebook: {
              id: 12,
              spec: "v3",
              name: "Original Ledger",
              entryCount: 1,
              lorebook: v0Book,
            },
          },
        },
      },
    });

    const user = userEvent.setup();
    renderApp("/posts/12");

    // Aside has source note and Versions (2) section
    const versionsSection = await screen.findByRole("region", { name: "Versions" });
    expect(versionsSection).toHaveTextContent("Versions (2)");
    expect(versionsSection.closest("aside")).toHaveTextContent(
      "Source: Split from card",
    );

    const items = within(versionsSection).getAllByRole("listitem");
    expect(items).toHaveLength(2);
    await user.click(
      within(items[1] as HTMLElement).getByRole("button", { name: "View" }),
    );

    // Version bar, historical lorebook name and version-specific sidebar facts
    const bar = await screen.findByRole("region", { name: "Viewing version 0" });
    expect(bar).toHaveTextContent("Version 0");
    expect(bar).toHaveTextContent("Split from card");
    expect(
      await screen.findByRole("heading", { name: "Original Ledger", level: 1 }),
    ).toBeInTheDocument();
    expect(screen.getByText(/Showing 1 of 1 entries/)).toBeInTheDocument();
    const aside = screen.getByRole("complementary", { name: "Details" });
    expect(
      within(aside).getByText("Entries", { selector: "dt" }).nextElementSibling,
    ).toHaveTextContent("1");
    expect(
      within(aside).getByText("Characters", { selector: "dt" }).nextElementSibling,
    ).toHaveTextContent(String("Version zero harbor lore.".length));

    // Linked cards stay current
    const linked = screen.getByRole("region", { name: "Linked cards" });
    expect(linked).toHaveTextContent("Linked cards (1)");

    // Back to current restores current book
    await user.click(within(bar).getByRole("button", { name: "Back to current" }));
    expect(
      await screen.findByRole("heading", { name: "The Gullrock Ledger", level: 1 }),
    ).toBeInTheDocument();
  });

  it("shows API error with Back to current for a missing lorebook version", async () => {
    lorebookSite({
      versions: { results: [makeVersion(2), makeVersion(0)], total: 2 },
      routes: {
        "GET /modules/cards/lorebook/12/document-version/1": {
          status: 404,
          body: {
            name: "DocumentNotFoundError",
            title: "Not found",
            description: "Document version not found.",
          },
        },
      },
    });

    renderApp("/posts/12?version=1");
    expect(await screen.findByText("Document version not found.")).toBeInTheDocument();
    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: "Back to current" }));
    expect(
      await screen.findByRole("heading", { name: "The Gullrock Ledger", level: 1 }),
    ).toBeInTheDocument();
  });

  it("hides NSFW lorebook version content while keeping the aside version list visible", async () => {
    const versions = [makeVersion(1), makeVersion(0)];
    const sent = lorebookSite({
      post: { nsfw: true },
      versions: { results: versions, total: 2 },
      routes: {
        "GET /modules/cards/lorebook/12/document-version/0": {
          body: {
            version: versions[1],
            lorebook: {
              id: 12,
              spec: "v3",
              name: "Hidden Book",
              entryCount: 0,
              lorebook: { ...CARD.lorebook, entries: [] },
            },
          },
        },
      },
    });

    renderApp("/posts/12?version=0");
    expect(
      await screen.findByRole("region", { name: "Card text hidden" }),
    ).toBeInTheDocument();
    expect(sent.some((req) => req.path.includes("/document-version/0"))).toBe(false);
    const versionsSection = await screen.findByRole("region", { name: "Versions" });
    expect(versionsSection).toHaveTextContent("Version 1");
    expect(versionsSection).toHaveTextContent("Split from card");
  });
});
