import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import {
  collectMenuTags,
  excludedTags,
  groupMenuTags,
  searchTagOnly,
  tagState,
  toggleAddTag,
  toggleExcludeTag,
} from "@/search/tagMenu";
import { fakeSite, INFO, renderApp, type Sent } from "@/test-utils";
import type { Post } from "./posts";

const CATEGORIES = {
  results: [
    { name: "creator", color: "#e3b866", order: 0, default: false },
    { name: "general", color: "#8fb8d3", order: 1, default: false },
    { name: "default", color: "default", order: 2, default: true },
  ],
};

function makeTag(
  names: string[],
  category: string,
  usages: number,
): NonNullable<Post["tags"]>[number] {
  return { names, category, usages };
}

describe("tag menu query helpers", () => {
  it("adds, excludes, replaces opposites, and toggles off across case and aliases", () => {
    const aliases = ["lighthouse", "beacon"];
    expect(toggleAddTag("sea", aliases)).toBe("sea lighthouse");
    expect(toggleAddTag("sea LIGHTHOUSE", aliases)).toBe("sea");
    expect(toggleAddTag("sea BEACON", aliases)).toBe("sea");
    expect(toggleAddTag("sea -beacon sort:area", aliases)).toBe(
      "sea lighthouse sort:area",
    );

    expect(toggleExcludeTag("sea", aliases)).toBe("sea -lighthouse");
    expect(toggleExcludeTag("sea -BEACON", aliases)).toBe("sea");
    expect(toggleExcludeTag("sea Beacon sort:area", aliases)).toBe(
      "sea -lighthouse sort:area",
    );

    expect(tagState("BEACON", aliases)).toEqual({ added: true, excluded: false });
    expect(tagState("-Beacon", aliases)).toEqual({ added: false, excluded: true });
    expect(tagState("sea", aliases)).toEqual({ added: false, excluded: false });
  });

  it("escapes special characters and keeps sorting when searching a single tag", () => {
    expect(toggleAddTag("sea", ["re:zero"])).toBe("sea re\\:zero");
    expect(toggleExcludeTag("sea", ["a*b,c..d"])).toBe("sea -a\\*b\\,c\\.\\.d");
    expect(toggleAddTag("sea re\\:zero", ["re:zero"])).toBe("sea");
    expect(toggleExcludeTag("sea -re\\:zero", ["re:zero"])).toBe("sea");
    expect(searchTagOnly("sea -nsfw card-spec:v2 sort:area", "re:zero")).toBe(
      "re\\:zero sort:area",
    );
    expect(searchTagOnly("sea -nsfw", "lighthouse")).toBe("lighthouse");
  });

  it("reads only plain negated tag names for the Excluded group", () => {
    expect(
      excludedTags(
        "sea -nsfw -re\\:zero -type:video -card-spec:v2 -sea* -a,b -1..2 - -NSFW",
      ),
    ).toEqual(["nsfw", "re:zero"]);
  });

  it("ranks by frequency in the 100 posts, then total usages, then name, capped at 40", () => {
    const posts: Post[] = Array.from({ length: 50 }, (_, i) => ({
      id: i + 1,
      tags: [
        makeTag([`tag_${String(i).padStart(2, "0")}`], "default", 10 + i),
        ...(i < 3 ? [makeTag(["top_freq"], "general", 5)] : []),
        ...(i < 2 ? [makeTag(["tie_high_use"], "general", 200)] : []),
        ...(i < 2 ? [makeTag(["tie_alpha_b"], "general", 100)] : []),
        ...(i < 2 ? [makeTag(["tie_alpha_a"], "general", 100)] : []),
      ],
    }));
    const collected = collectMenuTags(posts);
    expect(collected).toHaveLength(40);
    expect(collected.slice(0, 4).map((one) => one.name)).toEqual([
      "top_freq",
      "tie_high_use",
      "tie_alpha_a",
      "tie_alpha_b",
    ]);
  });

  it("groups in site category order and falls back to carried category names", () => {
    const tags = collectMenuTags([
      {
        id: 1,
        tags: [
          makeTag(["sea"], "default", 50),
          makeTag(["ashwyn"], "creator", 10),
          makeTag(["sky"], "general", 80),
        ],
      },
    ]);
    expect(groupMenuTags(tags, CATEGORIES.results).map((g) => g.name)).toEqual([
      "creator",
      "general",
      "default",
    ]);
    expect(groupMenuTags(tags, undefined).map((g) => g.name)).toEqual([
      "general",
      "default",
      "creator",
    ]);
  });
});

function tagMenuSite({
  posts,
  categories = CATEGORIES,
  failTagRequest = false,
  failCategories = false,
  nsfwHidesNames = false,
}: {
  posts: Post[];
  categories?: typeof CATEGORIES;
  failTagRequest?: boolean;
  failCategories?: boolean;
  nsfwHidesNames?: boolean;
}) {
  return fakeSite({
    "GET /info": { body: { ...INFO, nsfwHidesNames } },
    "GET /tag-categories": failCategories
      ? {
          status: 503,
          body: { name: "HttpError", title: "Busy", description: "No categories." },
        }
      : { body: categories },
    "GET /posts": (sent: Sent) => {
      const asked = new URLSearchParams(sent.path.split("?")[1] ?? "");
      const fields = asked.get("fields") ?? "";
      if (fields === "id,tags,nsfw" && failTagRequest) {
        return {
          status: 503,
          body: { name: "HttpError", title: "Busy", description: "Tags down." },
        };
      }
      return {
        body: {
          query: asked.get("query") ?? "",
          offset: Number(asked.get("offset") ?? 0),
          limit: Number(asked.get("limit") ?? 100),
          total: posts.length,
          results: posts,
        },
      };
    },
  });
}

describe("TagMenu component", () => {
  it("requests first 100 posts with id,tags,nsfw, groups by category including default, and stays put on paging", async () => {
    localStorage.setItem("sardonyx.perPage", "50");
    const posts: Post[] = Array.from({ length: 60 }, (_, i) => ({
      id: i + 1,
      kind: "media",
      type: "image",
      thumbnailUrl: `data/generated-thumbnails/${i + 1}.jpg`,
      nsfw: false,
      tags: [
        makeTag(["sea"], "default", 400),
        makeTag(["lighthouse", "beacon"], "general", 33),
        ...(i < 5 ? [makeTag(["ashwyn"], "creator", 12)] : []),
      ],
    }));
    const sent = tagMenuSite({ posts });
    renderApp("/library");
    const user = userEvent.setup();

    const section = await screen.findByRole("region", { name: "Tags" });
    expect(await within(section).findByText("lighthouse")).toBeInTheDocument();

    // headings in site order, default category included
    const headings = within(section)
      .getAllByRole("heading", { level: 3 })
      .map((h) => h.textContent);
    expect(headings).toEqual(["creator", "general", "default"]);

    // verify dedicated tag request
    const tagRequests = () =>
      sent.filter(
        (one) =>
          one.path.startsWith("/posts?") &&
          !one.aborted &&
          new URLSearchParams(one.path.split("?")[1] ?? "").get("fields") ===
            "id,tags,nsfw",
      );
    expect(tagRequests()).toHaveLength(1);
    const asked = new URLSearchParams(tagRequests()[0]?.path.split("?")[1] ?? "");
    expect(asked.get("offset")).toBe("0");
    expect(asked.get("limit")).toBe("100");
    expect(asked.get("query")).toBe("kind:media");

    // paging to page 2 does not re-request the tag menu
    await user.click(screen.getByRole("link", { name: "Page 2" }));
    await waitFor(() => expect(tagRequests()).toHaveLength(1));
  });

  it("supports add, exclude, toggle off, excluded group, single-tag search keeping sort, and draft preservation", async () => {
    const posts: Post[] = [
      {
        id: 1,
        kind: "media",
        type: "image",
        thumbnailUrl: "data/generated-thumbnails/1.jpg",
        nsfw: false,
        tags: [
          makeTag(["lighthouse", "beacon"], "general", 33),
          makeTag(["re:zero"], "default", 19),
        ],
      },
    ];
    tagMenuSite({ posts });
    const view = renderApp("/library?q=BEACON%20-nsfw%20sort%3Aarea");
    const user = userEvent.setup();

    const section = await screen.findByRole("region", { name: "Tags" });
    await within(section).findByText("lighthouse");

    // Excluded group at top with pressed − and no count
    const headings = within(section)
      .getAllByRole("heading", { level: 3 })
      .map((h) => h.textContent);
    expect(headings[0]).toBe("Excluded");
    const excludeNsfw = within(section).getByRole("button", { name: "Exclude nsfw" });
    expect(excludeNsfw).toHaveAttribute("aria-pressed", "true");

    // BEACON matches lighthouse's alias, so Add lighthouse is pressed
    const addLighthouse = within(section).getByRole("button", {
      name: "Add lighthouse",
    });
    expect(addLighthouse).toHaveAttribute("aria-pressed", "true");

    // type unsearched word into draft, then press Add lighthouse again -> removes BEACON and keeps typed word
    const box = screen.getByRole("combobox", { name: "Search query" });
    await user.type(box, " sky");
    await user.click(addLighthouse);
    await waitFor(() =>
      expect(view.router.state.matches.at(-1)?.search).toEqual({
        q: "-nsfw sort:area sky",
      }),
    );

    // un-excluding nsfw removes -nsfw
    await user.click(within(section).getByRole("button", { name: "Exclude nsfw" }));
    await waitFor(() =>
      expect(view.router.state.matches.at(-1)?.search).toEqual({
        q: "sort:area sky",
      }),
    );

    // clicking a tag name with special chars searches that tag alone and keeps sort:area
    await user.click(within(section).getByRole("button", { name: /^re:zero/ }));
    await waitFor(() =>
      expect(view.router.state.matches.at(-1)?.search).toEqual({
        q: "re\\:zero sort:area",
      }),
    );
  });

  it("hides creator tags of unrevealed NSFW posts when nsfwHidesNames is on", async () => {
    const posts: Post[] = [
      {
        id: 1,
        kind: "card",
        type: "image",
        thumbnailUrl: "data/generated-thumbnails/1.jpg",
        nsfw: true,
        card: { name: "Secret", creator: "hidden_maker", spec: "v2", format: "png" },
        tags: [
          makeTag(["hidden_maker"], "creator", 10),
          makeTag(["fantasy"], "general", 50),
        ],
      },
      {
        id: 2,
        kind: "card",
        type: "image",
        thumbnailUrl: "data/generated-thumbnails/2.jpg",
        nsfw: false,
        card: { name: "Public", creator: "open_maker", spec: "v2", format: "png" },
        tags: [makeTag(["open_maker"], "creator", 8)],
      },
    ];
    tagMenuSite({ posts, nsfwHidesNames: true });
    renderApp("/cards");
    const user = userEvent.setup();

    const section = await screen.findByRole("region", { name: "Tags" });
    expect(await within(section).findByText("open_maker")).toBeInTheDocument();
    expect(within(section).getByText("fantasy")).toBeInTheDocument();
    expect(within(section).queryByText("hidden_maker")).toBeNull();

    // revealing post 1 brings its creator tag into the menu
    await user.click(screen.getByRole("button", { name: "Show this post" }));
    expect(await within(section).findByText("hidden_maker")).toBeInTheDocument();
  });

  it("falls back to carried category names when /tag-categories fails", async () => {
    const posts: Post[] = [
      {
        id: 1,
        kind: "media",
        type: "image",
        thumbnailUrl: "data/generated-thumbnails/1.jpg",
        nsfw: false,
        tags: [makeTag(["sea"], "custom_cat", 12)],
      },
    ];
    tagMenuSite({ posts, failCategories: true });
    renderApp("/library");
    const section = await screen.findByRole("region", { name: "Tags" });
    expect(await within(section).findByText("custom_cat")).toBeInTheDocument();
    expect(within(section).getByText("sea")).toBeInTheDocument();
  });

  it("keeps the list working and says tags could not be loaded when the tag request fails", async () => {
    const posts: Post[] = [
      {
        id: 1,
        kind: "media",
        type: "image",
        thumbnailUrl: "data/generated-thumbnails/1.jpg",
        nsfw: false,
        tags: [makeTag(["sea"], "default", 12)],
      },
    ];
    tagMenuSite({ posts, failTagRequest: true });
    renderApp("/library");
    const section = await screen.findByRole("region", { name: "Tags" });
    expect(
      await within(section).findByText("Tags could not be loaded."),
    ).toBeInTheDocument();
    // results list still works
    expect(screen.getByRole("link", { name: "Post 1" })).toBeInTheDocument();
  });
});
