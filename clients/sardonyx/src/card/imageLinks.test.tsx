import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CARD, cardSite } from "@/card/fixtures";
import { POST } from "@/post/fixtures";
import { INFO, renderApp, type Sent } from "@/test-utils";
import { ARCHIVE_POLL_MS, truncateMiddle } from "./CardImageLinksTab";

const TOKEN = "f5a2c0de-0000-4000-8000-000000000002";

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

const ARCHIVED_POST = {
  id: 41,
  thumbnailUrl: "/data/generated-thumbnails/41.jpg",
  contentUrl: "/data/posts/41.png",
  mimeType: "image/png",
};

const REF_POST = {
  id: 42,
  thumbnailUrl: "/data/generated-thumbnails/42.jpg",
  contentUrl: "/data/posts/42.png",
  mimeType: "image/png",
};

describe("Image links tab", () => {
  afterEach(() => {
    sessionStorage.clear();
    vi.useRealTimers();
  });

  it("truncates long URLs in the middle", () => {
    const short = "https://img.example/a.png";
    expect(truncateMiddle(short, 72)).toBe(short);
    const long = `https://cdn.example.org/very/long/path/with/many/segments/${"a".repeat(40)}/portrait.png`;
    const cut = truncateMiddle(long, 50);
    expect(cut.length).toBe(50);
    expect(cut).toContain("…");
    expect(cut.startsWith("https://cdn.example.org/")).toBe(true);
    expect(cut.endsWith("portrait.png")).toBe(true);
  });

  it("hides the tab when there are no links, references, or untracked links, and on version views", async () => {
    const v0 = makeVersion(0, "Original");
    cardSite({
      card: { ...CARD, links: [], references: [], untrackedLinks: 0 },
      versions: { results: [v0], total: 1 },
    });
    const first = renderApp("/posts/5");
    await screen.findByRole("tab", { name: "Overview" });
    expect(screen.queryByRole("tab", { name: /Image links/ })).toBeNull();
    first.unmount();

    // Version views never show the Image links tab even if the current card has links.
    cardSite({
      card: {
        ...CARD,
        links: [
          {
            url: "https://img.example/a.png",
            status: "new",
            reason: null,
            attempts: 0,
            lastAttemptTime: null,
            post: null,
          },
        ],
        references: [],
        untrackedLinks: 0,
      },
      versions: { results: [v0], total: 1 },
      routes: {
        "GET /modules/cards/post/5/document-version/0": {
          body: { version: v0, card: CARD },
        },
      },
    });
    renderApp("/posts/5?version=0");
    await screen.findByRole("region", { name: "Viewing version 0" });
    expect(screen.queryByRole("tab", { name: /Image links/ })).toBeNull();
  });

  it("shows link statuses, failure reasons, attempts, thumbnails, references, and untracked count", async () => {
    const longUrl = `https://files.example.org/cards/assets/extremely-long-segment/${"x".repeat(40)}/banner.png`;
    cardSite({
      card: {
        ...CARD,
        links: [
          {
            url: "https://files.example.org/new.png",
            status: "new",
            reason: null,
            attempts: 0,
            lastAttemptTime: null,
            post: null,
          },
          {
            url: longUrl,
            status: "archived",
            reason: null,
            attempts: 1,
            lastAttemptTime: "2026-11-10T12:00:00Z",
            post: ARCHIVED_POST,
          },
          {
            url: "https://files.example.org/fail-dl.png",
            status: "failed",
            reason: "failed",
            attempts: 2,
            lastAttemptTime: "2026-11-11T12:00:00Z",
            post: null,
          },
          {
            url: "https://files.example.org/fail-big.png",
            status: "failed",
            reason: "too-large",
            attempts: 1,
            lastAttemptTime: null,
            post: null,
          },
          {
            url: "https://files.example.org/fail-html.png",
            status: "failed",
            reason: "not-media",
            attempts: 1,
            lastAttemptTime: null,
            post: null,
          },
          {
            url: "https://files.example.org/fail-gone.png",
            status: "failed",
            reason: "unavailable",
            attempts: 3,
            lastAttemptTime: null,
            post: null,
          },
        ],
        references: [
          { id: 42, post: REF_POST },
          { id: 99, post: null },
        ],
        untrackedLinks: 7,
      },
      relations: [
        {
          id: 1,
          type: "archived-from",
          label: null,
          post: {
            id: 41,
            thumbnailUrl: "/data/generated-thumbnails/41.jpg",
            contentUrl: "/data/posts/41.png",
            nsfw: false,
          },
        },
      ],
    });

    renderApp("/posts/5?q=sea&at=50&tab=image-links");

    // Tab order: Image links (8) comes right after Images (1).
    await screen.findByRole("tab", { name: "Images (1)" });
    const tabs = screen.getAllByRole("tab");
    const labels = tabs.map((tab) => tab.textContent);
    expect(labels.indexOf("Image links (8)")).toBe(labels.indexOf("Images (1)") + 1);

    // Long URL is plain text (not a link), truncated in the middle, full in title.
    const truncated = screen.getByTitle(longUrl);
    expect(truncated.closest("a")).toBeNull();
    expect(truncated.textContent).toBe(truncateMiddle(longUrl));

    // All statuses and failure reasons in words.
    expect(screen.getByText("Not archived yet")).toBeInTheDocument();
    expect(screen.getByText("Archived")).toBeInTheDocument();
    expect(screen.getByText("Failed: could not be downloaded")).toBeInTheDocument();
    expect(screen.getByText("Failed: too large")).toBeInTheDocument();
    expect(screen.getByText("Failed: not a picture or video")).toBeInTheDocument();
    expect(screen.getByText("Failed: unavailable")).toBeInTheDocument();

    // Attempts shown only when > 0.
    expect(screen.getByText(/2 attempts/)).toBeInTheDocument();
    expect(screen.getByText(/3 attempts/)).toBeInTheDocument();

    // Archived post and visible reference have thumbnail links; missing reference says Post not available.
    const post41Link = screen.getByRole("link", { name: "Post 41" });
    expect(post41Link).toHaveAttribute("href", "/posts/41");
    expect(
      within(post41Link).getByRole("presentation", { hidden: true }),
    ).toHaveAttribute(
      "src",
      expect.stringContaining("/data/generated-thumbnails/41.jpg"),
    );
    const post42Link = screen.getByRole("link", { name: "Post 42" });
    expect(post42Link).toHaveAttribute("href", "/posts/42");
    expect(screen.getAllByText("Lithica reference")).toHaveLength(2);
    expect(screen.getByText("Post not available")).toBeInTheDocument();

    // Untracked links line.
    expect(
      screen.getByText("7 more links are not tracked (500 at most per card)."),
    ).toBeInTheDocument();
  });

  it("gates Archive images on both privileges and labels Retry failed when only failed links remain", async () => {
    const failedLinks = [
      {
        url: "https://files.example.org/broken.png",
        status: "failed",
        reason: "failed",
        attempts: 1,
        lastAttemptTime: null,
        post: null,
      },
    ];
    // Missing uploads:create -> hidden.
    cardSite({
      card: { ...CARD, links: failedLinks, references: [], untrackedLinks: 0 },
      info: {
        config: {
          ...INFO.config,
          privileges: {
            ...INFO.config.privileges,
            "posts:edit:typedRelations": "regular",
            "uploads:create": "power",
          },
        },
      },
      routes: logInAs("regular"),
    });
    const first = renderApp("/posts/5?tab=image-links");
    await screen.findByText("Failed: could not be downloaded");
    expect(screen.queryByRole("button", { name: /Archive|Retry/ })).toBeNull();
    first.unmount();

    // Both privileges -> shown as "Retry failed" (failed links, no new links).
    cardSite({
      card: { ...CARD, links: failedLinks, references: [], untrackedLinks: 0 },
      info: {
        config: {
          ...INFO.config,
          privileges: {
            ...INFO.config.privileges,
            "posts:edit:typedRelations": "regular",
            "uploads:create": "regular",
          },
        },
      },
      routes: logInAs("regular"),
    });
    renderApp("/posts/5?q=sea&at=50&tab=image-links");
    expect(await screen.findByRole("button", { name: "Retry failed" })).toBeEnabled();
  });

  it("sends archive_card_images, reports already running, and polls every 5 s while archiveQueued is true", async () => {
    let queued = false;
    let pollsWhileQueued = 0;
    let archiveCalls = 0;
    let cardFetches = 0;
    let sentBody: unknown = null;

    cardSite({
      info: {
        config: {
          ...INFO.config,
          privileges: {
            ...INFO.config.privileges,
            "posts:edit:typedRelations": "regular",
            "uploads:create": "regular",
          },
        },
      },
      routes: {
        ...logInAs("regular"),
        "GET /modules/cards/post/5": () => {
          cardFetches += 1;
          if (queued) {
            pollsWhileQueued += 1;
            if (pollsWhileQueued >= 2) {
              queued = false;
            }
          }
          const stillQueued = queued;
          return {
            body: {
              ...CARD,
              archiveQueued: stillQueued,
              links: [
                {
                  url: "https://files.example.org/pic.png",
                  status: stillQueued ? "new" : "archived",
                  reason: null,
                  attempts: stillQueued ? 0 : 1,
                  lastAttemptTime: null,
                  post: stillQueued ? null : ARCHIVED_POST,
                },
              ],
              references: [],
              untrackedLinks: 0,
            },
          };
        },
        "POST /modules/cards/post/5/archive": (req: Sent) => {
          sentBody = req.body;
          archiveCalls += 1;
          if (archiveCalls === 1) {
            return { body: { queued: false } };
          }
          queued = true;
          pollsWhileQueued = 0;
          return { body: { queued: true } };
        },
      },
    });

    const user = userEvent.setup();
    renderApp("/posts/5?q=sea&at=50&tab=image-links");

    const button = await screen.findByRole("button", { name: "Archive images" });
    await user.click(button);
    expect(sentBody).toEqual({ retryFailed: true });
    expect(
      await screen.findByText("Archiving is already running for this card."),
    ).toBeInTheDocument();

    // Second click starts archiving: button becomes disabled "Archiving…".
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await user.click(screen.getByRole("button", { name: "Archive images" }));
    const busy = await screen.findByRole("button", { name: "Archiving…" });
    expect(busy).toBeDisabled();

    const fetchesBeforePoll = cardFetches;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ARCHIVE_POLL_MS);
    });
    expect(cardFetches).toBeGreaterThan(fetchesBeforePoll);

    // Once archiveQueued turns false, polling stops.
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Archive images" })).toBeEnabled(),
    );
    const fetchesAfterDone = cardFetches;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ARCHIVE_POLL_MS * 2);
    });
    expect(cardFetches).toBe(fetchesAfterDone);
  });

  it("stops polling when switching away from the Image links tab", async () => {
    let cardFetches = 0;
    cardSite({
      info: {
        config: {
          ...INFO.config,
          privileges: {
            ...INFO.config.privileges,
            "posts:edit:typedRelations": "regular",
            "uploads:create": "regular",
          },
        },
      },
      routes: {
        ...logInAs("regular"),
        "GET /modules/cards/post/5": () => {
          cardFetches += 1;
          return {
            body: {
              ...CARD,
              archiveQueued: true,
              links: [
                {
                  url: "https://files.example.org/pic.png",
                  status: "new",
                  reason: null,
                  attempts: 0,
                  lastAttemptTime: null,
                  post: null,
                },
              ],
              references: [],
              untrackedLinks: 0,
            },
          };
        },
      },
    });

    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderApp("/posts/5?q=sea&at=50&tab=image-links");

    expect(await screen.findByRole("button", { name: "Archiving…" })).toBeDisabled();
    await user.click(screen.getByRole("tab", { name: "Overview" }));
    const fetchesOnLeave = cardFetches;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ARCHIVE_POLL_MS * 2);
    });
    expect(cardFetches).toBe(fetchesOnLeave);
  });

  it("confirms and replaces archived links, showing Replaced N links and Nothing to replace, and handles 409", async () => {
    let replaced = false;
    let mode: "replace" | "noop" | "conflict" = "replace";
    let sentBody: unknown = null;
    const v0 = makeVersion(0, "Original");
    const v1 = makeVersion(1, "Archived links replaced with Lithica references.");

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
            total: replaced ? 2 : 1,
            results: replaced ? [v1, v0] : [v0],
          },
        }),
        "GET /modules/cards/post/5": () => ({
          body: {
            ...CARD,
            links: replaced
              ? []
              : [
                  {
                    url: "https://files.example.org/a.png",
                    status: "archived",
                    reason: null,
                    attempts: 1,
                    lastAttemptTime: null,
                    post: ARCHIVED_POST,
                  },
                ],
            references: replaced ? [{ id: 41, post: ARCHIVED_POST }] : [],
            untrackedLinks: 0,
          },
        }),
        "POST /modules/cards/post/5/archived-links/replace": (req: Sent) => {
          sentBody = req.body;
          if (mode === "conflict") {
            replaced = true;
            return {
              status: 409,
              body: {
                name: "IntegrityError",
                title: "Conflict",
                description: "Someone else modified this document.",
              },
            };
          }
          if (mode === "noop") {
            return { body: { post: POST, replaced: 0 } };
          }
          replaced = true;
          return { body: { post: POST, replaced: 2 } };
        },
      },
    });

    const user = userEvent.setup();
    renderApp("/posts/5?q=sea&at=50&tab=image-links");

    // 1) Noop -> "Nothing to replace."
    mode = "noop";
    await user.click(
      await screen.findByRole("button", { name: "Use Lithica references" }),
    );
    const dialog = screen.getByRole("alertdialog", {
      name: "Confirm replacing archived links",
    });
    expect(dialog).toHaveTextContent(
      "Replace the archived links in the card text with Lithica references? This makes a new version; the current text stays in Versions.",
    );
    await user.click(within(dialog).getByRole("button", { name: "Confirm replace" }));
    expect(sentBody).toEqual({ version: 0 });
    expect(await screen.findByText("Nothing to replace.")).toBeInTheDocument();

    // 2) Replace -> "Replaced 2 links." and refetches post, card, versions.
    mode = "replace";
    await user.click(screen.getByRole("button", { name: "Use Lithica references" }));
    await user.click(screen.getByRole("button", { name: "Confirm replace" }));
    expect(await screen.findByText("Replaced 2 links.")).toBeInTheDocument();
    expect(
      sent.filter((r) => r.path.startsWith("/post/5?")).length,
    ).toBeGreaterThanOrEqual(2);
    expect(
      sent.filter((r) => r.path === "/modules/cards/post/5").length,
    ).toBeGreaterThanOrEqual(2);
    expect(
      sent.filter((r) => r.path.startsWith("/post/5/document-versions")).length,
    ).toBeGreaterThanOrEqual(2);
  });

  it("shows This card changed meanwhile on 409 when replacing links and reloads versions", async () => {
    let conflicted = false;
    const v0 = makeVersion(0, "Original");
    const v1 = makeVersion(1, "Edited meanwhile");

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
            total: conflicted ? 2 : 1,
            results: conflicted ? [v1, v0] : [v0],
          },
        }),
        "GET /modules/cards/post/5": {
          body: {
            ...CARD,
            links: [
              {
                url: "https://files.example.org/a.png",
                status: "archived",
                reason: null,
                attempts: 1,
                lastAttemptTime: null,
                post: ARCHIVED_POST,
              },
            ],
            references: [],
            untrackedLinks: 0,
          },
        },
        "POST /modules/cards/post/5/archived-links/replace": () => {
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
    renderApp("/posts/5?q=sea&at=50&tab=image-links");
    await user.click(
      await screen.findByRole("button", { name: "Use Lithica references" }),
    );
    await user.click(screen.getByRole("button", { name: "Confirm replace" }));
    expect(await screen.findByText("This card changed meanwhile.")).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole("tab", { name: "Versions (2)" })).toBeInTheDocument(),
    );
  });
});
