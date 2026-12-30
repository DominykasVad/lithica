import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import { fakeSite } from "@/test-utils";
import {
  LorebookChanged,
  LorebookExists,
  NOTHING_DONE,
  type Progress,
  runSeparation,
  type Separation,
} from "./runSeparation";
import { BROKEN, CONFLICT, separationState, written } from "./separationSite";

const [SEA, FOG, GULL] = [{ id: 1, x: [1] }, { id: 2 }, { id: 3 }];
const BOOK = { name: "Tides", scan_depth: 4, entries: [SEA, "odd", FOG, GULL] };
const NEW_BOOK = {
  name: "Ebb",
  description: "",
  scan_depth: 4,
  extensions: {},
  entries: [SEA, GULL],
};
const TASK: Separation = {
  move: true,
  id: 12,
  version: 7,
  places: new Set([0, 3]),
  name: "Ebb",
  cardIds: [5, 6],
  postFieldNames: "id",
  canUnlist: true,
};
const CARDS = { 5: [404, 12, 8], 6: [12] };

const POSTED = [
  "POST /modules/cards/lorebooks",
  {
    book: NEW_BOOK,
    spec: "v3",
    safety: "sketchy",
    tags: ["sea", "nsfw"],
    note: "Separated from lorebook 12.",
  },
];
const linked = (id: number, lorebooks: number[], version = 2) => [
  `PUT /modules/cards/post/${id}`,
  { version, lorebooks, note: "Linked lorebook 30." },
];
const TAKEN = [
  "PUT /modules/cards/lorebook/12",
  {
    version: 7,
    book: { ...BOOK, entries: ["odd", FOG] },
    note: "Entries moved to lorebook 30.",
  },
];

function site(options: Partial<Parameters<typeof separationState>[0]> = {}) {
  const { state, routes, listed } = separationState({
    book: BOOK,
    cards: CARDS,
    ...options,
  });
  const sent = fakeSite({
    ...routes,
    "GET /post/12": {
      body: {
        id: 12,
        safety: "sketchy",
        listed,
        tags: [{ names: ["sea", "ocean"] }, { names: ["nsfw"] }],
      },
    },
  });
  let progress: Progress = NOTHING_DONE;
  const client = new QueryClient();
  /** A try, going on from the last one. */
  const run = (task: Partial<Separation> = {}) =>
    runSeparation(client, { ...TASK, ...task }, progress, (now) => {
      progress = now;
    });
  return { state, sent, run, now: () => progress, writes: () => written(sent) };
}

describe("separating entries", () => {
  it("writes the new book, each card, and the old book last", async () => {
    const { run, writes } = site();
    expect(await run()).toEqual({ newId: 30 });
    expect(writes()).toEqual([
      POSTED,
      linked(5, [404, 12, 30, 8]),
      linked(6, [12, 30]),
      TAKEN,
    ]);
  });

  it("leaves the old book alone when copying, and cards when not asked", async () => {
    const { run, writes, state } = site({ spec: "card_v2" });
    await run({ move: false, cardIds: [] });
    expect(writes()).toEqual([[POSTED[0], { ...(POSTED[1] as object), spec: "v2" }]]);
    expect(state.book).toBe(BOOK);
  });

  it("writes nothing when the lorebook has another version", async () => {
    const { run, writes } = site();
    await expect(run({ version: 6 })).rejects.toBeInstanceOf(LorebookChanged);
    expect(writes()).toEqual([]);
  });

  it("says which post has the same book, and writes nothing else", async () => {
    const { run, writes } = site();
    await run({ move: false, cardIds: [] });
    const again = site();
    again.state.made = NEW_BOOK;
    await expect(again.run()).rejects.toMatchObject({ postId: 30, bookName: "Ebb" });
    await expect(again.run()).rejects.toBeInstanceOf(LorebookExists);
    expect(again.now()).toBe(NOTHING_DONE);
    expect(writes()).toHaveLength(1);
  });

  it("unlists the new book of an unlisted one before a card links it", async () => {
    const { run, writes } = site({ listed: false });
    await run();
    expect(writes().map(([what]) => what)).toEqual([
      POSTED[0],
      "PUT /post/30",
      "PUT /modules/cards/post/5",
      "PUT /modules/cards/post/6",
      TAKEN[0],
    ]);
    expect(writes()[1]).toEqual(["PUT /post/30", { version: 1, listed: false }]);
  });

  it("makes no listed copy of an unlisted book it can't unlist", async () => {
    const { run, writes } = site({ listed: false });
    await expect(run({ canUnlist: false })).rejects.toThrow("Nothing was done");
    expect(writes()).toEqual([]);
  });

  it("asks again for a post whose unlisting got no answer", async () => {
    const { run, writes } = site({
      listed: false,
      fail: { "PUT /post/30": ["lost"] },
    });
    await expect(run()).rejects.toThrow();
    await run();
    const whats = writes().map(([what]) => what);
    expect(whats.filter((what) => what === "PUT /post/30")).toHaveLength(1);
    expect(whats.filter((what) => what === POSTED[0])).toHaveLength(1);
  });

  it("skips a card that has the new one, lost the old one or is gone", async () => {
    const { run, writes } = site({
      cards: { 5: [12, 30], 6: [8], 7: [12], 8: [12] },
      fail: {
        "GET /post/7/document": [{ status: 404, body: { name: "PostNotFoundError" } }],
      },
    });
    await run({ cardIds: [5, 6, 7, 8] });
    expect(writes()).toEqual([POSTED, linked(8, [12, 30]), TAKEN]);
  });

  it("reads a card again on a conflict, once", async () => {
    const put = "PUT /modules/cards/post/5";
    const once = site({ fail: { [put]: [CONFLICT] } });
    await once.run();
    expect(once.writes()).toHaveLength(5);
    const twice = site({ fail: { [put]: [CONFLICT, CONFLICT] } });
    await expect(twice.run()).rejects.toMatchObject({ status: 409 });
    expect(twice.now().linked).toBe(0);
    expect(twice.state.book).toBe(BOOK);
  });

  it("stops at a card that fails, and goes on from it", async () => {
    const { run, writes, now, state } = site({
      fail: { "GET /post/6/document": [{ status: 404, body: null }] },
    });
    // not the site's own word that the card is gone
    await expect(run()).rejects.toMatchObject({ status: 404 });
    expect(now()).toMatchObject({ newId: 30, linked: 1, taking: false });
    expect(state.book).toBe(BOOK);
    await run();
    expect(writes()).toEqual([
      POSTED,
      linked(5, [404, 12, 30, 8]),
      linked(6, [12, 30]),
      TAKEN,
    ]);
  });
});

describe("the old book, after it failed", () => {
  const put = "PUT /modules/cards/lorebook/12";

  it("is sent again when nothing was written", async () => {
    const { run, writes } = site({ fail: { [put]: [BROKEN] } });
    await expect(run()).rejects.toMatchObject({ status: 500 });
    await run();
    expect(writes().slice(-2)).toEqual([TAKEN, TAKEN]);
    expect(writes()).toHaveLength(5);
  });

  it("is not sent again when it was written without an answer", async () => {
    const { run, writes, state } = site({ fail: { [put]: ["lost"] } });
    await expect(run()).rejects.toMatchObject({ status: 500 });
    await run();
    expect(writes()).toHaveLength(4);
    expect(state.version).toBe(8);
  });

  it("changed by someone else, keeps their changes", async () => {
    const { run, state } = site({ fail: { [put]: [CONFLICT] } });
    await expect(run()).rejects.toMatchObject({ status: 409 });
    state.version = 9;
    state.book = { ...BOOK, name: "New", entries: [{ id: 4 }, ...BOOK.entries] };
    await run();
    expect(state.book).toEqual({
      ...BOOK,
      name: "New",
      entries: [{ id: 4 }, "odd", FOG],
    });
  });

  it("keeps all when one of the entries was changed meanwhile", async () => {
    const { run, state, writes } = site({ fail: { [put]: [CONFLICT] } });
    await expect(run()).rejects.toMatchObject({ status: 409 });
    state.version = 9;
    state.book = { ...BOOK, entries: [{ ...SEA, x: 2 }, FOG, GULL] };
    const sent = writes().length;
    await expect(run()).rejects.toThrow("none was taken out");
    expect(writes()).toHaveLength(sent);
  });
});
