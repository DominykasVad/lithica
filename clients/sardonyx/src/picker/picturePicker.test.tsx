import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StrictMode, useRef, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NsfwProvider } from "@/app/nsfw";
import { SettingsProvider } from "@/app/settings";
import { AuthProvider } from "@/auth/AuthProvider";
import { fakeSite, INFO, type Sent } from "@/test-utils";
import { FakeXhr } from "@/upload/fixtures";
import { ACCEPTED, file } from "@/upload/uploadSite";
import { PicturePicker } from "./PicturePicker";

const post = (id: number, more: Record<string, unknown> = {}) => ({
  id,
  kind: "media",
  mimeType: "image/png",
  contentUrl: `data/posts/${id}.png`,
  thumbnailUrl: `data/generated-thumbnails/${id}.jpg`,
  nsfw: false,
  ...more,
});
const failure = {
  status: 500,
  body: { name: "InternalError", title: "Broken", description: "Not now." },
};

/** Pages of a Library with the posts 1 to `total`, the newest first. */
const library =
  (total: number) =>
  ({ path }: Sent) => {
    const params = new URLSearchParams(path.split("?")[1]);
    const offset = Number(params.get("offset"));
    const count = Math.max(0, Math.min(Number(params.get("limit")), total - offset));
    return {
      body: {
        total,
        results: Array.from({ length: count }, (_, i) => post(total - offset - i)),
      },
    };
  };

function Page({ onInsert }: { onInsert(picture: unknown, description: string): void }) {
  const [shown, setShown] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button ref={opener} type="button" onClick={() => setShown(true)}>
        Open
      </button>
      {shown ? (
        <PicturePicker
          card={5}
          batch={{ safety: "sketchy", tags: ["lewd"] }}
          onInsert={onInsert}
          onClose={() => setShown(false)}
          returnFocus={() => opener.current?.focus()}
        />
      ) : null}
    </>
  );
}

function open(routes: Record<string, unknown> = {}) {
  const sent = fakeSite({
    "GET /info": { body: INFO },
    "GET /posts": library(2),
    "GET /tags": { body: { total: 0, results: [] } },
    "GET /post/5/typed-relations": { body: { results: [] } },
    ...routes,
  } as never);
  const onInsert = vi.fn();
  const router = createRouter({
    routeTree: createRootRoute({ component: () => <Page onInsert={onInsert} /> }),
    history: createMemoryHistory(),
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <StrictMode>
      <SettingsProvider>
        <QueryClientProvider client={client}>
          <AuthProvider>
            <NsfwProvider>
              <RouterProvider router={router as never} />
            </NsfwProvider>
          </AuthProvider>
        </QueryClientProvider>
      </SettingsProvider>
    </StrictMode>,
  );
  const user = userEvent.setup();
  return { sent, onInsert, user };
}

async function opened(routes?: Record<string, unknown>) {
  const site = open(routes);
  await site.user.click(await screen.findByRole("button", { name: "Open" }));
  await screen.findByRole("dialog", { name: "Insert a picture" });
  return site;
}

const button = (name: string) => screen.getByRole("button", { name });
const tile = (id: number) => screen.findByRole("button", { name: `#${id}` });
const tiles = () =>
  within(screen.getByRole("list"))
    .getAllByRole("button")
    .map((one) => one.getAttribute("aria-label"));
const queries = (sent: Sent[]) =>
  sent
    .filter((one) => one.path.startsWith("/posts?") && !one.aborted)
    .map((one) => {
      const params = new URLSearchParams(one.path.split("?")[1]);
      return [params.get("query"), params.get("offset"), params.get("limit")];
    });

describe("the Library", () => {
  it("starts with the newest pictures, and gives back the one chosen", async () => {
    const { sent, onInsert, user } = await opened();
    await user.click(await tile(2));
    expect(queries(sent)[0]).toEqual(["kind:media type:image,animation", "0", "60"]);
    expect(await tile(2)).toHaveAttribute("aria-pressed", "true");
    await user.click(await tile(1));
    expect(await tile(2)).toHaveAttribute("aria-pressed", "false");
    await user.type(screen.getByRole("textbox", { name: /^Description/ }), "A [[lamp]");
    await user.click(button("Insert"));
    expect(onInsert).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ id: 1, contentUrl: "data/posts/1.png" }),
      "A [lamp]",
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(button("Open")).toHaveFocus());
  });

  it.each([
    ["sea  listed:any ", "sea  listed:any kind:media type:image,animation"],
    ["kind:card", "kind:card kind:media type:image,animation"],
    ["-type:image a,b", "-type:image a,b kind:media type:image,animation"],
    ["re\\:zero & 100%", "re\\:zero & 100% kind:media type:image,animation"],
  ])("sends %j with what it always asks for, on Enter", async (typed, asked) => {
    const { sent, onInsert, user } = await opened();
    await user.click(await tile(2));
    const field = screen.getByRole("combobox", { name: "Search query" });
    fireEvent.change(field, { target: { value: typed } });
    await user.type(field, "{Enter}");
    await waitFor(() => expect(queries(sent).at(-1)).toEqual([asked, "0", "60"]));
    // it only searched, and what was chosen stays
    expect(onInsert).not.toHaveBeenCalled();
    expect(button("Insert")).toBeEnabled();
  });

  it("shows more, each picture once, and asks again for what failed", async () => {
    let fail = true;
    const { sent, user } = await opened({
      "GET /posts": (one: Sent) => {
        if (!one.path.includes("offset=60")) {
          return library(70)(one);
        }
        // one was added meanwhile: the last of the page before comes again
        return fail
          ? failure
          : { body: { total: 71, results: library(71)(one).body.results } };
      },
    });
    await user.click(await tile(70));
    expect(tiles()).toHaveLength(60);
    await user.click(button("Show more"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Not now.");
    expect(tiles()).toHaveLength(60);
    expect(button("Insert")).toBeEnabled();
    fail = false;
    await user.click(button("Try again"));
    await tile(1);
    expect(tiles()).toHaveLength(70);
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
    expect(queries(sent).at(-1)?.slice(1)).toEqual(["60", "60"]);
  });

  it("says when nothing is found", async () => {
    await opened({ "GET /posts": library(0) });
    expect(await screen.findByText("No pictures found.")).toBeInTheDocument();
    expect(button("Insert")).toBeDisabled();
  });

  it("lets a hidden NSFW picture be chosen only once it is revealed", async () => {
    const { user } = await opened({
      "GET /posts": { body: { total: 1, results: [post(3, { nsfw: true })] } },
    });
    const hidden = await tile(3);
    expect(hidden).toBeDisabled();
    await user.click(hidden);
    expect(button("Insert")).toBeDisabled();
    await user.click(button("Show this post"));
    expect(hidden).toHaveFocus();
    expect(hidden).toHaveAttribute("aria-pressed", "false");
    await user.click(hidden);
    expect(button("Insert")).toBeEnabled();
  });

  it("closes the suggested tags with the first Escape, itself with the next", async () => {
    const { user } = await opened({
      "GET /tags": {
        body: {
          total: 1,
          results: [{ names: ["lamp"], category: "default", usages: 1 }],
        },
      },
    });
    await user.type(screen.getByRole("combobox", { name: "Search query" }), "la");
    await screen.findByRole("option", { name: /lamp/ });
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("option", { name: /lamp/ })).toBeNull();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(button("Open")).toHaveFocus());
  });
});

describe("this card's pictures", () => {
  it("are those related to it, each once, and no videos", async () => {
    const relation = (type: string, other: unknown) => ({ type, post: other });
    const { user, sent } = await opened({
      "GET /post/5/typed-relations": {
        body: {
          results: [
            relation("avatar-of", post(21)),
            relation("gallery-of", post(22)),
            relation("gallery-of", post(23, { mimeType: "video/webm" })),
            relation("embedded-in", post(21)),
            relation("something-new", post(24, { mimeType: "image/gif" })),
          ],
        },
      },
    });
    await user.click(await tile(2));
    await user.click(button("This card's"));
    await tile(21);
    expect(tiles()).toEqual(["#21", "#22", "#24"]);
    expect(sent.some((one) => one.path.includes("direction=in"))).toBe(true);
    // the choice stays, until another one is made
    expect(screen.getByText("Chosen: #2")).toBeInTheDocument();
    await user.click(await tile(24));
    await user.click(button("Library"));
    expect(await tile(2)).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByText("Chosen: #24")).toBeInTheDocument();
  });

  it("can be none, or fail to load", async () => {
    let answer: unknown = failure;
    const { user } = await opened({ "GET /post/5/typed-relations": () => answer });
    await user.click(button("This card's"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Not now.");
    answer = { body: { results: [] } };
    await user.click(button("Try again"));
    expect(
      await screen.findByText("This card has no pictures yet."),
    ).toBeInTheDocument();
  });
});

describe("a new file", () => {
  beforeEach(() => {
    FakeXhr.all = [];
    vi.stubGlobal("XMLHttpRequest", FakeXhr);
  });
  afterEach(() => vi.unstubAllGlobals());

  const created = (id: number, more = {}) => ({ body: { id, type: "image", ...more } });
  const duplicate = (id: number) => ({
    status: 409,
    body: {
      name: "PostAlreadyUploadedError",
      title: "Post already uploaded",
      description: `Post already uploaded (${id})`,
      otherPostId: id,
    },
  });

  /** The dialog at Upload, for a user who may. */
  async function atUpload(routes: Record<string, unknown> = {}) {
    sessionStorage.setItem(
      "sardonyx.session",
      JSON.stringify({ user: "ada", token: "f5a2c0de" }),
    );
    const privileges = {
      "uploads:create": "regular",
      "posts:create:identified": "regular",
    };
    const info = {
      ...INFO,
      maxUploadSize: 1000,
      acceptedTypes: [
        ...ACCEPTED,
        { mime: ["application/json"], extensions: ["json"] },
        { mime: ["video/webm"], extensions: ["webm"] },
      ],
      config: { ...INFO.config, privileges },
    };
    const site = await opened({
      "GET /info": { body: info },
      "GET /user/ada": { body: { name: "ada", rank: "regular" } },
      "POST /posts": created(12),
      "GET /post/12": { body: post(12) },
      ...routes,
    });
    await site.user.click(await screen.findByRole("button", { name: "Upload" }));
    return site;
  }
  const choose = (...files: File[]) =>
    fireEvent.change(screen.getByTestId("picture-file"), { target: { files } });
  /** The file is put up; the post is made next. */
  const arrive = async (count = 1) => {
    await waitFor(() => expect(FakeXhr.all).toHaveLength(count));
    act(() => FakeXhr.all.at(-1)?.respond(200, { token: "t1" }));
  };
  const made = (sent: Sent[]) =>
    sent.filter((one) => one.method === "POST").map((one) => one.body);

  it("isn't offered to who may not upload", async () => {
    await opened();
    await tile(2);
    expect(screen.queryByRole("button", { name: "Upload" })).toBeNull();
  });

  it("gets the card's safety and tags, and is chosen", async () => {
    const { sent, user, onInsert } = await atUpload();
    choose(file("lamp.png"));
    expect(button("Cancel upload")).toHaveFocus();
    await waitFor(() => expect(FakeXhr.all).toHaveLength(1));
    act(() => FakeXhr.all[0]?.progress(1, 4));
    expect(
      screen.getByRole("progressbar", { name: "lamp.png: Sending, 25%" }),
    ).toBeInTheDocument();
    await arrive();
    expect(await screen.findByText("Added as #12.")).toBeInTheDocument();
    expect(await tile(12)).toHaveAttribute("aria-pressed", "true");
    expect(made(sent)).toEqual([
      { safety: "sketchy", tags: ["lewd"], contentToken: "t1" },
    ]);
    expect(button("Choose a file")).toHaveFocus();
    await user.click(button("Insert"));
    expect(onInsert).toHaveBeenCalledWith(expect.objectContaining({ id: 12 }), "");
  });

  it("can be dropped, one at a time", async () => {
    await atUpload();
    const field = screen.getByRole("region", { name: "File" });
    fireEvent.drop(field, {
      dataTransfer: { files: [file("a.png"), file("b.png")] },
    });
    expect(screen.getByRole("alert")).toHaveTextContent("One picture at a time.");
    expect(FakeXhr.all).toHaveLength(0);
    fireEvent.drop(field, { dataTransfer: { files: [file("a.png")] } });
    await arrive();
    expect(await tile(12)).toHaveAttribute("aria-pressed", "true");
  });

  it("is the site's own picture when that has it", async () => {
    await atUpload({ "POST /posts": duplicate(12) });
    choose(file("lamp.png"));
    await arrive();
    expect(await screen.findByText("Already in Lithica as #12.")).toBeInTheDocument();
    expect(await tile(12)).toHaveAttribute("aria-pressed", "true");
  });

  it.each([
    ["added", created(12), "This file was added as card #12, not as a picture."],
    [
      "known",
      duplicate(12),
      "This file is already in Lithica as card #12, not as a picture.",
    ],
  ])("is not chosen when it is a card (%s)", async (_name, answer, text) => {
    await atUpload({
      "POST /posts": answer,
      "GET /post/12": { body: post(12, { kind: "card" }) },
    });
    choose(file("mira.png"));
    await arrive();
    expect(await screen.findByRole("alert")).toHaveTextContent(text);
    const link = screen.getByRole("link", { name: "card #12" });
    expect(link).toHaveAttribute("href", "/posts/12");
    expect(link).toHaveAttribute("target", "_blank");
    expect(button("Insert")).toBeDisabled();
  });

  it.each([
    [file("mira.charx"), "Not sent: A .charx file is not a picture."],
    [file("mira.json"), "Not sent: A .json file is not a picture."],
    [file("sea.webm"), "Not sent: A .webm file is not a picture."],
    [file("sea", "x", "video/mp4"), "Not sent: This is not a picture."],
    [file("notes.txt"), "Not sent: This site does not take .txt files."],
    [
      file("big.png", "x".repeat(1001)),
      "Not sent: It is larger than this site takes (1000 bytes).",
    ],
  ])("isn't sent when it surely is none or refused", async (one, text) => {
    await atUpload();
    choose(one);
    expect(screen.getByRole("alert")).toHaveTextContent(text);
    expect(FakeXhr.all).toHaveLength(0);
  });

  it("can be refused by the site, and keeps what was chosen", async () => {
    const { user } = await atUpload({
      "POST /posts": {
        status: 400,
        body: { name: "InvalidPostContentError", title: "Refused", description: "No." },
      },
    });
    await user.click(button("Library"));
    await user.click(await tile(2));
    await user.click(button("Upload"));
    choose(file("lamp.png"));
    await arrive();
    expect(await screen.findByRole("alert")).toHaveTextContent("Refused");
    expect(screen.getByText("Chosen: #2")).toBeInTheDocument();
  });

  it("can fail and be sent again", async () => {
    let answer: unknown = failure;
    const { user } = await atUpload({ "POST /posts": () => answer });
    choose(file("lamp.png"));
    await arrive();
    expect(await screen.findByRole("alert")).toHaveTextContent("Not now.");
    answer = created(12);
    await user.click(button("Try again"));
    await arrive(2);
    expect(await tile(12)).toHaveAttribute("aria-pressed", "true");
  });

  it("can be cancelled, and is when the dialog is closed", async () => {
    const { user, sent } = await atUpload();
    choose(file("lamp.png"));
    await waitFor(() => expect(FakeXhr.all).toHaveLength(1));
    await user.click(button("Cancel upload"));
    expect(FakeXhr.all[0]?.aborted).toBe(true);
    expect(await screen.findByText("Cancelled.")).toBeInTheDocument();
    await user.click(button("Try again"));
    await waitFor(() => expect(FakeXhr.all).toHaveLength(2));
    await user.click(button("Cancel"));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(FakeXhr.all[1]?.aborted).toBe(true);
    expect(made(sent)).toEqual([]);
  });

  it("leaves a picture alone that was chosen meanwhile", async () => {
    const { user } = await atUpload();
    choose(file("lamp.png"));
    await waitFor(() => expect(FakeXhr.all).toHaveLength(1));
    await user.click(button("Library"));
    await user.click(await tile(1));
    await arrive();
    await user.click(button("Upload"));
    expect(await tile(12)).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByText("Chosen: #1")).toBeInTheDocument();
  });
});
