import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CARD, cardSite } from "@/card/fixtures";
import { POST } from "@/post/fixtures";
import { INFO, renderApp, type Sent } from "@/test-utils";
import { truncateMiddle } from "./imageLinks";
import { ARCHIVE_POLL_MS } from "./useImageLinks";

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
          {
            id: 42,
            post: REF_POST,
            originalUrls: ["https://files.example.org/old.png"],
          },
          { id: 43, post: { ...REF_POST, id: 43 }, originalUrls: [] },
          { id: 99, post: null, originalUrls: [] },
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

    // Tab order: Image links (9) comes right after Images (1).
    await screen.findByRole("tab", { name: "Images (1)" });
    const tabs = screen.getAllByRole("tab");
    const labels = tabs.map((tab) => tab.textContent);
    expect(labels.indexOf("Image links (9)")).toBe(labels.indexOf("Images (1)") + 1);

    // Long URL is plain text (not a link), truncated in the middle, full in title.
    const truncated = screen.getByTitle(longUrl);
    expect(truncated.closest("a")).toBeNull();
    expect(truncated.textContent).toBe(truncateMiddle(longUrl));

    // All states and failure reasons in words.
    expect(screen.getByText("Not downloaded")).toBeInTheDocument();
    expect(screen.getByText("Downloaded, not swapped")).toBeInTheDocument();
    expect(screen.getAllByText("Download failed")).toHaveLength(4);
    expect(screen.getByText("could not be downloaded")).toBeInTheDocument();
    expect(screen.getByText("too large")).toBeInTheDocument();
    expect(screen.getByText("not a picture or video")).toBeInTheDocument();
    expect(screen.getByText("unavailable")).toBeInTheDocument();

    // Tries shown only for failed ones.
    expect(screen.getByText(/2 tries · /)).toBeInTheDocument();
    expect(screen.getByText("3 tries")).toBeInTheDocument();

    // Every visible post has a link in words and a thumbnail beside it.
    const row = (name: string) => {
      const link = screen.getByRole("link", { name });
      return { link, item: link.closest("li") as HTMLElement };
    };
    const downloaded = row("Post 41");
    expect(downloaded.link).toHaveAttribute("href", "/posts/41");
    expect(downloaded.item.querySelector("img")).toHaveAttribute(
      "src",
      expect.stringContaining("/data/generated-thumbnails/41.jpg"),
    );
    const swapped = row("Now post 42");
    expect(swapped.link).toHaveAttribute("href", "/posts/42");
    expect(swapped.item).toHaveTextContent("https://files.example.org/old.png");
    expect(swapped.item).toHaveTextContent("Swapped");
    expect(row("Post 43").item).toHaveTextContent("From the Library");
    expect(screen.getByText("Post not available")).toBeInTheDocument();
    // no outside address is loaded
    for (const image of document.querySelectorAll("img")) {
      expect(image.getAttribute("src")).not.toContain("files.example.org");
    }

    // Untracked links line.
    expect(
      screen.getByText("7 more links are not tracked (500 at most per card)."),
    ).toBeInTheDocument();
  });

  const link = (name: string, more: Record<string, unknown> = {}) => ({
    url: `https://files.example.org/${name}.png`,
    status: "new",
    reason: null,
    attempts: 0,
    lastAttemptTime: null,
    post: null,
    ...more,
  });
  const archived = { status: "archived", attempts: 1, post: ARCHIVED_POST };
  const failed = { status: "failed", reason: "failed", attempts: 1 };
  const url = (name: string) => link(name).url;

  const DOWNLOAD = {
    "posts:edit:typedRelations": "regular",
    "uploads:create": "regular",
  };
  const SWAP = { "posts:edit:document": "regular" };

  const conflict = {
    status: 409,
    body: {
      name: "IntegrityError",
      title: "Conflict",
      description: "Someone else modified this document.",
    },
  };

  /** A site that downloads `outcomes` in `polls` readings of the card. */
  function linkSite({
    privileges = { ...DOWNLOAD, ...SWAP } as Record<string, string>,
    links = [link("a")] as Record<string, unknown>[],
    /** what becomes of a link once it is downloaded */
    outcomes = {} as Record<string, Record<string, unknown>>,
    polls = 1,
    queued = false,
    replace = (_body: { version: number }): { status?: number; body: unknown } | null =>
      null,
  } = {}) {
    const state = { links, queued: queued ? Number.POSITIVE_INFINITY : 0, version: 0 };
    let asked: string[] = [];
    const settle = () => {
      state.links = state.links.map((one) =>
        asked.includes(String(one.url))
          ? { ...one, ...archived, ...outcomes[String(one.url)] }
          : one,
      );
      asked = [];
    };
    const sent = cardSite({
      info: {
        config: {
          ...INFO.config,
          privileges: { ...INFO.config.privileges, ...privileges },
        },
      },
      routes: {
        ...logInAs("regular"),
        "GET /post/5/document-versions": () => ({
          body: {
            query: "",
            offset: 0,
            limit: 100,
            total: state.version + 1,
            results: Array.from({ length: state.version + 1 }, (_, i) =>
              makeVersion(state.version - i),
            ),
          },
        }),
        "GET /modules/cards/post/5": () => {
          const waiting = state.queued > 0;
          if (waiting) {
            state.queued -= 1;
          } else {
            settle();
          }
          return {
            body: {
              ...CARD,
              description: `![a](${url("a")})`,
              links: state.links,
              references: [],
              untrackedLinks: 0,
              archiveQueued: waiting,
            },
          };
        },
        "POST /modules/cards/post/5/archive": (one: Sent) => {
          asked = (one.body as { urls: string[] }).urls;
          state.queued = polls;
          return { body: { queued: true } };
        },
        "POST /modules/cards/post/5/archived-links/replace": (one: Sent) => {
          const other = replace(one.body as { version: number });
          if (other) {
            return other;
          }
          if ((one.body as { version: number }).version !== state.version) {
            return conflict;
          }
          const ready = state.links.filter((each) => each.post);
          state.links = state.links.filter((each) => !each.post);
          state.version += 1;
          return { body: { post: POST, replaced: ready.length } };
        },
      },
    });
    return { sent, state };
  }

  const posts = (sent: Sent[]) =>
    sent
      .filter((one) => one.method === "POST")
      .map((one) => [one.path.split("/").at(-1), one.body]);
  const button = (name: string | RegExp) => screen.queryByRole("button", { name });
  const open = async () => {
    const view = renderApp("/posts/5?q=sea&at=50&tab=image-links");
    await screen.findByRole("list", { name: "Image links" });
    return view;
  };
  const poll = () =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(ARCHIVE_POLL_MS);
    });

  it("offers each action only to who may do it", async () => {
    const links = [
      link("a"),
      link("b", archived),
      link("c", failed),
      // nothing to swap: the viewer can't see the post
      link("d", { ...archived, post: null }),
    ];
    linkSite({ links });
    const all = await open();
    expect(
      await screen.findByRole("button", { name: "Download and swap (2)" }),
    ).toBeEnabled();
    expect(button("Download only (1)")).toBeEnabled();
    expect(button("Try failed ones again (1)")).toBeEnabled();
    all.unmount();

    linkSite({ links, privileges: SWAP });
    const swapping = await open();
    expect(await screen.findByRole("button", { name: "Swap links (1)" })).toBeEnabled();
    expect(button(/^Download (and|only)|^Try/)).toBeNull();
    swapping.unmount();

    linkSite({ links, privileges: DOWNLOAD });
    const downloading = await open();
    expect(
      await screen.findByRole("button", { name: "Download only (1)" }),
    ).toBeEnabled();
    expect(button("Try failed ones again (1)")).toBeEnabled();
    expect(button(/swap/i)).toBeNull();
    downloading.unmount();

    for (const name of Object.keys(DOWNLOAD)) {
      linkSite({ links, privileges: { ...DOWNLOAD, ...SWAP, [name]: "power" } });
      const view = await open();
      await screen.findByRole("button", { name: "Swap links (1)" });
      expect(button(/^Download (and|only)|^Try/)).toBeNull();
      view.unmount();
    }
  });

  it("says in which text a link is", async () => {
    linkSite({ links: [link("a"), link("b")] });
    await open();
    const [first, second] = within(
      screen.getByRole("list", { name: "Image links" }),
    ).getAllByRole("listitem");
    expect(first).toHaveTextContent("In Description");
    expect(second).not.toHaveTextContent("In ");
  });

  it("downloads only the missing ones, follows them every 5 s and says what came of it", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const { sent } = linkSite({
      links: [link("a"), link("b"), link("c", failed)],
      outcomes: { [url("b")]: { ...failed, post: null } },
      polls: 2,
    });
    await open();
    await user.click(await screen.findByRole("button", { name: "Download only (2)" }));
    expect(await screen.findByRole("button", { name: "Downloading…" })).toBeDisabled();
    expect(button("Try failed ones again (1)")).toBeDisabled();
    expect(posts(sent)).toEqual([
      ["archive", { urls: [url("a"), url("b")], retryFailed: true }],
    ]);
    await poll();
    await poll();
    expect(
      await screen.findByText("Downloaded 1 picture. 1 could not be downloaded."),
    ).toHaveAttribute("role", "status");
    expect(button("Swap links (1)")).toBeEnabled();
    expect(button("Try failed ones again (2)")).toBeEnabled();
    expect(button(/^Download (and|only)/)).toBeNull();

    // done: nothing is asked any more
    const before = sent.length;
    await poll();
    await poll();
    expect(sent).toHaveLength(before);
  });

  it("tries only the failed ones again, and doesn't swap", async () => {
    const { sent } = linkSite({
      links: [link("a", archived), link("c", failed)],
      polls: 0,
    });
    await open();
    await userEvent.click(
      await screen.findByRole("button", { name: "Try failed ones again (1)" }),
    );
    expect(await screen.findByText("Downloaded 1 picture.")).toBeInTheDocument();
    expect(posts(sent)).toEqual([["archive", { urls: [url("c")], retryFailed: true }]]);
    expect(button("Swap links (2)")).toBeEnabled();
  });

  it("follows a download begun elsewhere, until another tab is shown", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const { sent } = linkSite({ queued: true });
    const readings = () =>
      sent.filter((one) => one.path === "/modules/cards/post/5").length;
    await open();
    expect(await screen.findByRole("button", { name: "Downloading…" })).toBeDisabled();
    const before = readings();
    await poll();
    expect(readings()).toBeGreaterThan(before);
    await user.click(screen.getByRole("tab", { name: "Overview" }));
    const onLeave = readings();
    await poll();
    await poll();
    expect(readings()).toBe(onLeave);
  });

  const QUESTION =
    "Swap the links in the card’s text? This makes a new version; the current text stays in Versions.";

  it("asks before it downloads and swaps, then makes a new version", async () => {
    const { sent } = linkSite({
      links: [link("a"), link("b"), link("c", archived)],
      outcomes: { [url("b")]: { ...failed, post: null } },
      polls: 0,
    });
    await open();
    const user = userEvent.setup();
    await user.click(
      await screen.findByRole("button", { name: "Download and swap (3)" }),
    );
    const question = screen.getByRole("alertdialog", {
      name: "Confirm swapping links",
    });
    expect(question).toHaveTextContent(QUESTION);
    expect(button("Cancel")).toHaveFocus();
    expect(posts(sent)).toEqual([]);

    // taken back: nothing happens, and the focus returns
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(button("Download and swap (3)")).toHaveFocus();
    expect(posts(sent)).toEqual([]);

    await user.click(screen.getByRole("button", { name: "Download and swap (3)" }));
    await user.click(screen.getByRole("button", { name: "Confirm swap" }));
    expect(
      await screen.findByText("Swapped 2 links. 1 could not be downloaded."),
    ).toHaveAttribute("role", "status");
    expect(posts(sent)).toEqual([
      ["archive", { urls: [url("a"), url("b")], retryFailed: true }],
      ["replace", { version: 0 }],
    ]);
    expect(
      await screen.findByRole("tab", { name: "Versions (2)" }),
    ).toBeInTheDocument();
  });

  it("swaps without downloading when nothing is missing", async () => {
    const { sent } = linkSite({ links: [link("a", archived)] });
    await open();
    await userEvent.click(
      await screen.findByRole("button", { name: "Swap links (1)" }),
    );
    await userEvent.click(screen.getByRole("button", { name: "Confirm swap" }));
    expect(posts(sent)).toEqual([["replace", { version: 0 }]]);
  });

  it("makes no version when no picture could be downloaded", async () => {
    const { sent } = linkSite({
      outcomes: { [url("a")]: { ...failed, post: null } },
      polls: 0,
    });
    await open();
    await userEvent.click(
      await screen.findByRole("button", { name: "Download and swap (1)" }),
    );
    await userEvent.click(screen.getByRole("button", { name: "Confirm swap" }));
    expect(
      await screen.findByText("No links were swapped. 1 could not be downloaded."),
    ).toBeInTheDocument();
    expect(posts(sent).map(([name]) => name)).toEqual(["archive"]);
  });

  it("swaps nothing over a version that came meanwhile, and lets one ask again", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const { sent, state } = linkSite({ polls: 1 });
    await open();
    await user.click(
      await screen.findByRole("button", { name: "Download and swap (1)" }),
    );
    await user.click(screen.getByRole("button", { name: "Confirm swap" }));
    await screen.findByRole("button", { name: "Downloading…" });
    // someone else saves the card
    state.version = 1;
    await poll();
    expect(
      await screen.findByText(
        "This card changed meanwhile. The pictures are downloaded.",
      ),
    ).toHaveAttribute("role", "alert");
    expect(
      await screen.findByRole("tab", { name: "Versions (2)" }),
    ).toBeInTheDocument();
    expect(posts(sent).at(-1)).toEqual(["replace", { version: 0 }]);

    await user.click(screen.getByRole("button", { name: "Swap links (1)" }));
    await user.click(screen.getByRole("button", { name: "Confirm swap" }));
    await waitFor(() =>
      expect(posts(sent).at(-1)).toEqual(["replace", { version: 1 }]),
    );
  });

  it("goes on in another tab of the card, and ends when the page is left", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const begin = async () => {
      await user.click(
        await screen.findByRole("button", { name: "Download and swap (1)" }),
      );
      await user.click(screen.getByRole("button", { name: "Confirm swap" }));
      await screen.findByRole("button", { name: "Downloading…" });
    };
    const names = (sent: Sent[]) => posts(sent).map(([name]) => name);

    const first = linkSite({ polls: 1 });
    const view = await open();
    await begin();
    await user.click(screen.getByRole("tab", { name: "Overview" }));
    await poll();
    await waitFor(() => expect(names(first.sent)).toEqual(["archive", "replace"]));
    view.unmount();

    const second = linkSite({ polls: 1 });
    const { router } = await open();
    await begin();
    await act(() => router.navigate({ to: "/account" }));
    await poll();
    await poll();
    expect(names(second.sent)).toEqual(["archive"]);
  });

  it("shows why a request was refused", async () => {
    linkSite({
      links: [link("a", archived)],
      replace: () => ({
        status: 403,
        body: { name: "AuthError", title: "Not allowed", description: "No." },
      }),
    });
    await open();
    await userEvent.click(
      await screen.findByRole("button", { name: "Swap links (1)" }),
    );
    await userEvent.click(screen.getByRole("button", { name: "Confirm swap" }));
    expect(await screen.findByText("Not allowed")).toBeInTheDocument();
    expect(button("Swap links (1)")).toBeEnabled();
  });
});
