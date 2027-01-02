import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { POST } from "@/post/fixtures";
import { INFO, renderApp, type Sent } from "@/test-utils";
import { LINKS_REST_MS, SWAP_REST_MS } from "./EditImageLinks";
import { CARD, cardSite } from "./fixtures";
import { ARCHIVE_POLL_MS } from "./useImageLinks";

beforeAll(() => Promise.all([import("./EditCardPage"), import("@/post/PostPage")]));
afterEach(() => vi.useRealTimers());

const A = "https://files.example.org/a.png";
const B = "https://files.example.org/b.png?x=1&y=2";
const ASSET = "https://files.example.org/icon.png";
const DRAFT = "sardonyx.draft.5.ada";

const RAW = {
  spec: "chara_card_v3",
  spec_version: "3.0",
  data: {
    name: "Mira Vell",
    creator_notes: "Notes.\r\nTwo lines.",
    description: `One\r\n![a](${A})\r\nLast`,
    personality: "Dry.\r\nPatient.",
    first_mes: `Hello ![b](${B})`,
    alternate_greetings: ["No picture"],
    group_only_greetings: [`![a](${A})`],
    extensions: { fav: true, depth_prompt: { prompt: `![a](${A})`, depth: 4 } },
    assets: [{ type: "icon", uri: ASSET, name: "main", ext: "png" }],
  },
};

const DOWNLOAD = {
  "posts:edit:typedRelations": "regular",
  "uploads:create": "regular",
};
const SWAP = { "posts:edit:document": "regular" };

const imagePost = (id: number) => ({
  id,
  thumbnailUrl: `/data/generated-thumbnails/${id}.jpg`,
  contentUrl: `/data/posts/${id}.png`,
  mimeType: "image/png",
});

interface Body {
  texts: string[];
  swap: boolean;
}

/** A site that reads Markdown pictures as the server does, and downloads them. */
function site({
  privileges = { ...DOWNLOAD, ...SWAP } as Record<string, string>,
  /** the posts of what is downloaded, or would be */
  posts = { [A]: 41, [B]: 42, [ASSET]: 43 } as Record<string, number>,
  downloaded = [] as string[],
  references = [] as unknown[],
  polls = 1,
  /** holds an answer of image-links back */
  before = async (_body: Body, _number: number): Promise<void> => {},
} = {}) {
  sessionStorage.setItem(
    "sardonyx.session",
    JSON.stringify({ user: "ada", token: "f5a2c0de" }),
  );
  const state = {
    done: new Set(downloaded),
    failed: new Set<string>(),
    queued: 0,
    reads: 0,
  };
  let asked: string[] = [];
  const linkOf = (url: string) => {
    const id = posts[url];
    return state.done.has(url) && id
      ? { url, status: "archived", attempts: 1, post: imagePost(id) }
      : { url, status: state.failed.has(url) ? "failed" : "new", post: null };
  };
  const sent = cardSite({
    info: { config: { ...INFO.config, privileges } },
    routes: {
      "GET /user/ada": { body: { name: "ada", rank: "regular" } },
      "GET /post/5": {
        body: {
          ...POST,
          kind: "card",
          version: 3,
          nsfw: false,
          card: { name: "Mira Vell", creator: "", spec: "v3", format: "charx" },
        },
      },
      "GET /post/5/document": {
        body: {
          kind: "card",
          version: 7,
          data: { spec: "v3", card: RAW, lorebooks: [], avatar: null },
        },
      },
      "GET /modules/cards/post/5": () => {
        const waiting = state.queued > 0;
        if (waiting) {
          state.queued -= 1;
        } else {
          for (const url of asked) {
            (posts[url] ? state.done : state.failed).add(url);
          }
          asked = [];
        }
        return {
          body: {
            ...CARD,
            links: [A, B, ASSET].map(linkOf),
            references,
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
      "POST /modules/cards/post/5/image-links": async (one: Sent) => {
        const body = one.body as Body;
        const all = body.texts.join("\n");
        const urls = new Set(
          [...all.matchAll(/!\[\w*\]\((https:[^)]*)\)/g)].map(
            (match) => match[1] ?? "",
          ),
        );
        const ids = new Set(
          [...all.matchAll(/!\[\w*\]\(lithica:post\/(\d+)\)/g)].map((m) =>
            Number(m[1]),
          ),
        );
        const links = [...urls].map(linkOf);
        let replaced = 0;
        const texts = body.texts.map((text) =>
          text.replace(/(!\[\w*\]\()(https:[^)]*)\)/g, (whole, start, url) => {
            const link = linkOf(url);
            if (!body.swap || !link.post) {
              return whole;
            }
            replaced += 1;
            return `${start}lithica:post/${link.post.id})`;
          }),
        );
        await before(body, ++state.reads);
        return {
          body: {
            links,
            references: [...ids].map((id) => ({
              id,
              post: imagePost(id),
              originalUrls: Object.keys(posts).filter((url) => posts[url] === id),
            })),
            untrackedLinks: 0,
            texts,
            replaced,
          },
        };
      },
      "PUT /modules/cards/post/5": (one: Sent) => ({
        body: { post: { ...POST, kind: "card" }, version: 8, changed: Boolean(one) },
      }),
    },
  });
  return { sent, state };
}

const reads = (sent: Sent[]) =>
  sent
    .filter((one) => one.path.endsWith("/image-links"))
    .map((one) => one.body as Body);
const saved = (sent: Sent[]) =>
  (sent.find((one) => one.method === "PUT")?.body as { card: typeof RAW } | undefined)
    ?.card.data;
const field = (name: string | RegExp) => screen.findByRole("textbox", { name });
const type = (input: HTMLElement, value: string) =>
  fireEvent.change(input, { target: { value } });
const tab = (name: string | RegExp) => screen.getByRole("tab", { name });

function start() {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  return userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
}
const pass = (time: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(time);
  });

describe("the editor's Image links tab", () => {
  it("lists the draft's links with their texts, and what is only in the assets", async () => {
    const user = start();
    const { sent } = site({ downloaded: [ASSET] });
    renderApp("/posts/5/edit");
    await field("Creator notes");
    // closed: nothing is asked, and no number is known
    await pass(LINKS_REST_MS * 2);
    expect(reads(sent)).toEqual([]);
    const names = screen.getAllByRole("tab").map((one) => one.textContent);
    expect(names.slice(-2)).toEqual(["Image links", "Other data"]);

    await user.click(tab("Image links"));
    const list = await screen.findByRole("list", { name: "Image links" });
    expect(
      within(list)
        .getAllByRole("listitem")
        .map((one) => one.textContent),
    ).toEqual([
      `${A}In Description, Group greeting #1, Character’s NoteNot downloaded`,
      `${B}In Greeting #1 (Main)Not downloaded`,
    ]);
    expect(tab("Image links (2)")).toBeInTheDocument();
    expect(
      screen.getByText("Links in the card’s assets are on the card page."),
    ).toBeInTheDocument();
    expect(screen.queryByTitle(ASSET)).toBeNull();
    expect(screen.getByRole("button", { name: "Download and swap (2)" })).toBeEnabled();
    expect(reads(sent)[0]).toEqual({
      swap: false,
      texts: [
        "Mira Vell",
        "Notes.\nTwo lines.",
        `One\n![a](${A})\nLast`,
        "Dry.\nPatient.",
        `Hello ![b](${B})`,
        "No picture",
        `![a](${A})`,
        `![a](${A})`,
      ],
    });
  });

  it("isn't there without posts:edit:document", async () => {
    site({ privileges: { ...DOWNLOAD, "posts:edit:source": "regular" } });
    renderApp("/posts/5/edit");
    await screen.findByRole("tab", { name: "Details" });
    expect(screen.queryByRole("tab", { name: /Image links/ })).toBeNull();
  });

  it("only swaps for who may not download", async () => {
    site({ privileges: SWAP, downloaded: [A] });
    renderApp("/posts/5/edit?tab=image-links");
    expect(await screen.findByRole("button", { name: "Swap links (1)" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: /^Download|^Try/ })).toBeNull();
  });

  it("downloads, then swaps in the draft alone, which Save keeps", async () => {
    const user = start();
    const { sent } = site();
    renderApp("/posts/5/edit?tab=image-links");
    await user.click(
      await screen.findByRole("button", { name: "Download and swap (2)" }),
    );
    expect(await screen.findByRole("button", { name: "Downloading…" })).toBeDisabled();
    expect(sent.find((one) => one.path.endsWith("/archive"))?.body).toEqual({
      urls: [A, B],
      retryFailed: true,
    });
    await pass(ARCHIVE_POLL_MS);
    expect(await screen.findByText("Swapped 4 links. Save keeps it.")).toHaveAttribute(
      "role",
      "status",
    );
    expect(screen.getByRole("link", { name: "Now post 41" })).toBeInTheDocument();
    expect(screen.getByTitle(A)).toBeInTheDocument();
    // the site's card is as it was
    expect(sent.some((one) => one.path.includes("/replace"))).toBe(false);
    expect(sent.some((one) => one.method === "PUT")).toBe(false);

    // the preview shows it before it is saved
    await user.click(tab("Description"));
    const preview = screen.getByRole("region", { name: "Preview of Description" });
    expect(within(preview).getByRole("img", { name: "a" })).toHaveAttribute(
      "src",
      "/data/posts/41.png",
    );

    await user.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText("Saved as version 8.");
    expect(saved(sent)).toEqual({
      ...RAW.data,
      description: "One\r\n![a](lithica:post/41)\r\nLast",
      first_mes: "Hello ![b](lithica:post/42)",
      group_only_greetings: ["![a](lithica:post/41)"],
      extensions: {
        fav: true,
        depth_prompt: { prompt: "![a](lithica:post/41)", depth: 4 },
      },
    });
  });

  it("goes on in another tab, keeps what is typed meanwhile, and swaps there too", async () => {
    const user = start();
    let hold: (() => void) | null = null;
    const { sent } = site({
      // the first swap's answer waits until something was typed
      before: ({ swap }) =>
        swap && !hold
          ? new Promise((resolve) => {
              hold = resolve;
            })
          : Promise.resolve(),
    });
    renderApp("/posts/5/edit?tab=image-links");
    await user.click(
      await screen.findByRole("button", { name: "Download and swap (2)" }),
    );
    await user.click(tab("Description"));
    const description = (await field("Description")) as HTMLTextAreaElement;
    // while it downloads
    type(description, `One\n![a](${A})\nLast, and more`);
    await pass(ARCHIVE_POLL_MS);
    await waitFor(() => expect(hold).not.toBeNull());
    // and while the swap is answered
    type(description, `One\n![a](${A})\nLast, and more, and yet more`);
    description.focus();
    description.setSelectionRange(3, 3);
    await act(async () => hold?.());
    await waitFor(() =>
      expect(description).toHaveValue(
        "One\n![a](lithica:post/41)\nLast, and more, and yet more",
      ),
    );
    // the cursor stays where it was
    expect(description.selectionStart).toBe(3);
    await user.click(tab(/^Greetings/));
    expect(await field("Greeting #1 (Main)")).toHaveValue(
      "Hello ![b](lithica:post/42)",
    );
    await user.click(tab(/^Image links/));
    expect(await screen.findByText("Swapped 4 links. Save keeps it.")).toBeVisible();
    expect(reads(sent).filter((one) => one.swap)).toHaveLength(3);
  });

  it("asks again only once the typing rests", async () => {
    const user = start();
    let hold: (() => void) | null = null;
    const { sent } = site({
      downloaded: [A, B],
      before: ({ swap }) =>
        swap && !hold
          ? new Promise((resolve) => {
              hold = resolve;
            })
          : Promise.resolve(),
    });
    renderApp("/posts/5/edit?tab=image-links");
    await user.click(await screen.findByRole("button", { name: "Swap links (2)" }));
    await user.click(tab("Description"));
    await waitFor(() => expect(hold).not.toBeNull());
    const swaps = () => reads(sent).filter((one) => one.swap).length;
    const description = await field("Description");
    type(description, `![a](${A}) 0`);
    await act(async () => hold?.());
    for (let i = 1; i <= 5; i++) {
      await pass(SWAP_REST_MS - 100);
      type(description, `![a](${A}) ${i}`);
    }
    expect(swaps()).toBe(1);
    await pass(SWAP_REST_MS * 2);
    await waitFor(() => expect(description).toHaveValue("![a](lithica:post/41) 5"));
  });

  it("swaps nothing once the page is left, and offers the swap on return", async () => {
    const user = start();
    const { sent } = site();
    const view = renderApp("/posts/5/edit?tab=image-links");
    await screen.findByRole("button", { name: "Download and swap (2)" });
    await user.click(tab("Description"));
    type(await field("Scenario"), "Typed.");
    await user.click(tab(/^Image links/));
    await user.click(screen.getByRole("button", { name: "Download and swap (2)" }));
    await screen.findByRole("button", { name: "Downloading…" });
    await user.click(screen.getByRole("link", { name: "Back to card" }));
    await screen.findByRole("link", { name: "Edit" });
    await pass(ARCHIVE_POLL_MS * 2);
    expect(reads(sent).some((one) => one.swap)).toBe(false);
    expect(localStorage.getItem(DRAFT)).toContain("Typed.");
    expect(localStorage.getItem(DRAFT)).not.toContain("lithica:post/");
    view.unmount();

    renderApp("/posts/5/edit?tab=image-links");
    await user.click(await screen.findByRole("button", { name: "Keep editing" }));
    expect(await screen.findByRole("button", { name: "Swap links (2)" })).toBeEnabled();
    await user.click(tab("Description"));
    expect(await field("Scenario")).toHaveValue("Typed.");
  });

  it("says how many could not be downloaded, and swaps the others", async () => {
    const user = start();
    site({ posts: { [A]: 41 }, polls: 0 });
    renderApp("/posts/5/edit?tab=image-links");
    await user.click(
      await screen.findByRole("button", { name: "Download and swap (2)" }),
    );
    expect(
      await screen.findByText(
        "Swapped 3 links. 1 could not be downloaded. Save keeps it.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Try failed ones again (1)" }),
    ).toBeEnabled();
  });

  it("only downloads when asked to, and leaves the draft alone", async () => {
    const user = start();
    const { sent } = site({ polls: 0 });
    renderApp("/posts/5/edit?tab=image-links");
    await user.click(await screen.findByRole("button", { name: "Download only (2)" }));
    expect(await screen.findByText("Downloaded 2 pictures.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Swap links (2)" })).toBeEnabled();
    expect(screen.getByText("No changes")).toBeInTheDocument();
    expect(reads(sent).some((one) => one.swap)).toBe(false);
  });

  it("reads the links again 1 s after a text changed, and drops a late answer", async () => {
    const user = start();
    let late: (() => void) | null = null;
    const { sent } = site({
      downloaded: [A, B],
      before: (_body, number) =>
        number === 1
          ? new Promise((resolve) => {
              late = resolve;
            })
          : Promise.resolve(),
    });
    // StrictMode asks twice as the tab opens: the first answer comes last
    renderApp("/posts/5/edit?tab=image-links");
    await user.click(await screen.findByRole("button", { name: "Swap links (2)" }));
    await screen.findByText("Swapped 4 links. Save keeps it.");
    await act(async () => late?.());
    await pass(LINKS_REST_MS * 2);
    expect(screen.getByRole("link", { name: "Now post 41" })).toBeInTheDocument();
    expect(screen.queryByText("Downloaded, not swapped")).toBeNull();

    // the swap has read them itself; a change from outside the tab is read once
    const before = reads(sent).length;
    vi.spyOn(window, "confirm").mockReturnValue(true);
    await user.click(screen.getByRole("button", { name: "Discard changes" }));
    expect(reads(sent)).toHaveLength(before);
    await pass(LINKS_REST_MS);
    expect(await screen.findByRole("button", { name: "Swap links (2)" })).toBeEnabled();
    expect(reads(sent)).toHaveLength(before + 1);
    await pass(LINKS_REST_MS * 3);
    expect(reads(sent)).toHaveLength(before + 1);
  });

  it("previews the pictures of a kept draft the saved card doesn't have", async () => {
    const user = start();
    const first = site({ downloaded: [A, B] });
    const view = renderApp("/posts/5/edit?tab=image-links");
    await user.click(await screen.findByRole("button", { name: "Swap links (2)" }));
    await screen.findByText("Swapped 4 links. Save keeps it.");
    await user.click(tab("Creator notes"));
    await pass(1_000);
    expect(first.sent.length).toBeGreaterThan(0);
    view.unmount();

    const { sent } = site({ downloaded: [A, B] });
    renderApp("/posts/5/edit?tab=description");
    await user.click(await screen.findByRole("button", { name: "Keep editing" }));
    const preview = await screen.findByRole("region", {
      name: "Preview of Description",
    });
    expect(await within(preview).findByRole("img", { name: "a" })).toHaveAttribute(
      "src",
      "/data/posts/41.png",
    );
    await pass(LINKS_REST_MS * 2);
    expect(reads(sent)).toHaveLength(1);
  });

  it("counts the outside pictures below a text, and leads to the tab", async () => {
    const user = start();
    site();
    const { router } = renderApp("/posts/5/edit?q=sea&tab=description");
    const description = await field("Description");
    const line = await screen.findByText(/outside picture/);
    expect(line).toHaveTextContent("1 outside picture in this text");
    // the same address in another spelling is the same picture
    type(description, `![a](${B}) <img src="${B.replace("&", "&amp;")}"> ![a](${A})`);
    expect(line).toHaveTextContent("1 outside picture in this text");
    expect(
      await screen.findByText(/^2 outside pictures in this text/),
    ).toBeInTheDocument();
    type(description, "![a](lithica:post/41) https://files.example.org/plain.png");
    await waitFor(() => expect(screen.queryByText(/outside picture/)).toBeNull());

    type(description, `![a](${A})`);
    await screen.findByText(/1 outside picture/);
    await user.click(screen.getByRole("button", { name: "Preview" }));
    expect(screen.queryByText(/outside picture/)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Write" }));
    await user.click(screen.getByRole("link", { name: "Image links" }));
    expect(router.state.location.href).toBe("/posts/5/edit?q=sea&tab=image-links");
    expect(tab(/^Image links/)).toHaveAttribute("aria-selected", "true");
  });

  it("shows why the links could not be read", async () => {
    site({
      before: () => Promise.reject(new Error("offline")),
    });
    renderApp("/posts/5/edit?tab=image-links");
    expect(await screen.findByRole("alert")).toBeInTheDocument();
  });
});
