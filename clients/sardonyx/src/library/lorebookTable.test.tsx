import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { fakeSite, INFO, renderApp, type Sent } from "@/test-utils";
import { LOREBOOK_ROW_DESKTOP, LOREBOOK_ROW_MOBILE } from "./layout";

const CATEGORIES = {
  results: [
    { name: "creator", color: "#e3b866", order: 0, default: false },
    { name: "theme", color: "#8fb8d3", order: 1, default: false },
    { name: "default", color: "default", order: 2, default: true },
  ],
};

const DEFAULT_WIDTH = window.innerWidth;

function setWindowWidth(width: number) {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
  window.dispatchEvent(new Event("resize"));
}

afterEach(() => {
  setWindowWidth(DEFAULT_WIDTH);
});

function params(sent: Sent): URLSearchParams {
  return new URLSearchParams(sent.path.split("?")[1] ?? "");
}

function lorebookListSite({
  books,
  total,
  nsfwHidesNames = false,
}: {
  books?: Record<string, unknown>[];
  total?: number;
  nsfwHidesNames?: boolean;
}) {
  const list = books ?? [];
  const count = total ?? list.length;
  return fakeSite({
    "GET /info": { body: { ...INFO, nsfwHidesNames } },
    "GET /tag-categories": { body: CATEGORIES },
    "GET /posts": (sent: Sent) => {
      const asked = params(sent);
      const offset = Number(asked.get("offset") ?? 0);
      const limit = Number(asked.get("limit") ?? 100);
      if (books) {
        return {
          body: {
            query: asked.get("query") ?? "",
            offset,
            limit,
            total: count,
            results: list.slice(offset, offset + limit),
          },
        };
      }
      const results = Array.from(
        { length: Math.min(limit, Math.max(0, count - offset)) },
        (_, i) => ({
          id: offset + i + 1,
          kind: "lorebook",
          nsfw: false,
          lorebook: {
            name: `Book ${offset + i + 1}`,
            entryCount: (offset + i + 1) * 3,
          },
          tags: [
            { names: ["sea"], category: "default", usages: 10 },
            { names: ["fantasy"], category: "theme", usages: 20 },
          ],
          creationTime: "2026-12-01T12:00:00Z",
          lastEditTime: "2026-12-10T12:00:00Z",
        }),
      );
      return {
        body: {
          query: asked.get("query") ?? "",
          offset,
          limit,
          total: count,
          results,
        },
      };
    },
  });
}

describe("Lorebooks table list", () => {
  it("requests lorebook fields only in Lorebooks and renders columns, category-ordered tags and fallback creationTime", async () => {
    const sent = lorebookListSite({
      books: [
        {
          id: 1,
          kind: "lorebook",
          nsfw: false,
          lorebook: { name: "Gullrock", entryCount: 42 },
          tags: [
            { names: ["sea"], category: "default", usages: 19 },
            { names: ["ashwyn"], category: "creator", usages: 5 },
            { names: ["setting"], category: "theme", usages: 24 },
          ],
          creationTime: "2026-12-01T12:00:00Z",
          lastEditTime: "2026-12-21T12:00:00Z",
        },
        {
          id: 2,
          kind: "lorebook",
          nsfw: false,
          lorebook: { name: "Harbour law", entryCount: 18 },
          tags: [{ names: ["rules"], category: "default", usages: 9 }],
          creationTime: "2026-11-15T12:00:00Z",
          lastEditTime: null,
        },
      ],
    });

    renderApp("/lorebooks");
    const table = await screen.findByRole("table");
    await within(table).findByRole("link", { name: "Gullrock" });
    const headers = within(table)
      .getAllByRole("columnheader")
      .map((cell) => cell.textContent);
    expect(headers).toEqual(["Name", "Entries", "Tags", "Edited"]);

    // List request asks for lorebook + tags + creationTime + lastEditTime
    const listReq = sent.find(
      (one) =>
        one.path.startsWith("/posts?") &&
        !one.aborted &&
        params(one).get("fields") !== "id,tags,nsfw",
    );
    expect(params(listReq as Sent).get("fields")).toBe(
      "id,kind,nsfw,lorebook,tags,creationTime,lastEditTime",
    );

    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(2);
    const firstCells = within(rows[0] as HTMLElement).getAllByRole("cell");
    expect(
      within(firstCells[0] as HTMLElement).getByRole("link", { name: "Gullrock" }),
    ).toHaveAttribute("href", "/posts/1?pos=0");
    expect(firstCells[1]).toHaveTextContent("42");
    // Tags ordered by site category order: creator -> theme -> default
    expect(firstCells[2]).toHaveTextContent("ashwyn, setting, sea");
    expect(firstCells[3]).toHaveTextContent("21 Dec 2026");

    // Never-edited book falls back to creationTime
    const secondCells = within(rows[1] as HTMLElement).getAllByRole("cell");
    expect(secondCells[3]).toHaveTextContent("15 Nov 2026");

    // Tag menu is present and mobile toggle button says "Tags" (no Filters)
    const tagRegion = await screen.findByRole("region", { name: "Tags" });
    expect(await within(tagRegion).findByText("setting")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Tags" })).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Tile size" })).toBeNull();
  });

  it("hides NSFW lorebook names and creator tags under nsfwHidesNames and reveals on Show", async () => {
    lorebookListSite({
      nsfwHidesNames: true,
      books: [
        {
          id: 7,
          kind: "lorebook",
          nsfw: true,
          lorebook: { name: "Secret Ledger", entryCount: 9 },
          tags: [
            { names: ["secret_author"], category: "creator", usages: 3 },
            { names: ["mystery"], category: "theme", usages: 12 },
          ],
          creationTime: "2026-12-01T12:00:00Z",
          lastEditTime: null,
        },
      ],
    });

    renderApp("/lorebooks");
    const user = userEvent.setup();
    const table = await screen.findByRole("table");
    await within(table).findByRole("link", { name: "NSFW lorebook" });
    const row = within(table).getAllByRole("row")[1] as HTMLElement;

    expect(
      within(row).getByRole("link", { name: "NSFW lorebook" }),
    ).toBeInTheDocument();
    expect(row).not.toHaveTextContent("Secret Ledger");
    expect(row).not.toHaveTextContent("secret_author");
    expect(row).toHaveTextContent("mystery");

    const showBtn = within(row).getByRole("button", { name: "Show" });
    await user.click(showBtn);

    expect(
      within(row).getByRole("link", { name: "Secret Ledger" }),
    ).toBeInTheDocument();
    expect(row).toHaveTextContent("secret_author, mystery");
    expect(within(row).queryByRole("button", { name: "Show" })).toBeNull();
  });

  it("shows NSFW lorebook name and creator tags when nsfwHidesNames is off", async () => {
    lorebookListSite({
      nsfwHidesNames: false,
      books: [
        {
          id: 8,
          kind: "lorebook",
          nsfw: true,
          lorebook: { name: "Open Spicy Book", entryCount: 4 },
          tags: [{ names: ["spicy_maker"], category: "creator", usages: 2 }],
          creationTime: "2026-12-01T12:00:00Z",
          lastEditTime: null,
        },
      ],
    });

    renderApp("/lorebooks");
    const table = await screen.findByRole("table");
    await within(table).findByRole("link", { name: "Open Spicy Book" });
    const row = within(table).getAllByRole("row")[1] as HTMLElement;
    expect(
      within(row).getByRole("link", { name: "Open Spicy Book" }),
    ).toBeInTheDocument();
    expect(row).toHaveTextContent("spicy_maker");
    expect(within(row).queryByRole("button", { name: "Show" })).toBeNull();
  });

  it("works in both auto load (with jump and resize) and page mode", async () => {
    const sent = lorebookListSite({ total: 500 });
    const view = renderApp("/lorebooks");
    const user = userEvent.setup();

    const table = await screen.findByRole("table");
    await waitFor(() =>
      expect(within(table).getByRole("link", { name: "Book 1" })).toBeInTheDocument(),
    );
    expect(table).toHaveAttribute("aria-rowcount", "501");

    // Jump far down in auto load: asks for the batch there, draws spacer rows
    await act(async () => {
      window.scrollTo({ top: 300 * LOREBOOK_ROW_DESKTOP });
    });
    await waitFor(() =>
      expect(within(table).getByRole("link", { name: "Book 301" })).toBeInTheDocument(),
    );
    expect(screen.getByText("301 of 500")).toBeInTheDocument();

    // Resizing below md switches to mobile row height and keeps row in view
    await act(async () => {
      setWindowWidth(390);
    });
    await waitFor(() =>
      expect(window.scrollY).toBeCloseTo(300 * LOREBOOK_ROW_MOBILE, 0),
    );
    await waitFor(() =>
      expect(view.router.state.matches.at(-1)?.search).toMatchObject({ at: 300 }),
    );

    // Switch to 50 per page
    await user.selectOptions(screen.getByLabelText("Per page"), "50");
    await waitFor(() =>
      expect(within(screen.getByRole("table")).getAllByRole("row")).toHaveLength(51),
    );
    expect(view.router.state.matches.at(-1)?.search).toMatchObject({ at: 300 });
    expect(
      sent.some(
        (one) =>
          one.path.startsWith("/posts?") &&
          params(one).get("limit") === "50" &&
          params(one).get("offset") === "300",
      ),
    ).toBe(true);
  });
});
