import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { fakeSite, INFO, renderApp, type Sent } from "@/test-utils";
import {
  countLibraryFilters,
  readLibraryFilters,
  writeLibraryFilter,
} from "./libraryFilters";

describe("library filters in the query text", () => {
  it("reads canonical values and server aliases", () => {
    expect(readLibraryFilters("")).toEqual({
      type: { state: "none" },
      safety: { state: "none" },
    });
    expect(readLibraryFilters("type:image safety:safe")).toEqual({
      type: { state: "set", value: "image" },
      safety: { state: "set", value: "safe" },
    });
    for (const alias of ["animation", "anim", "animated", "gif", "GIF"]) {
      expect(readLibraryFilters(`type:${alias}`).type).toEqual({
        state: "set",
        value: "animation",
      });
    }
    for (const alias of ["video", "webm", "WEBM"]) {
      expect(readLibraryFilters(`type:${alias}`).type).toEqual({
        state: "set",
        value: "video",
      });
    }
    expect(readLibraryFilters("safety:questionable").safety).toEqual({
      state: "set",
      value: "sketchy",
    });
    expect(readLibraryFilters("rating:sketchy").safety).toEqual({
      state: "set",
      value: "sketchy",
    });
    expect(readLibraryFilters("RATING:questionable").safety).toEqual({
      state: "set",
      value: "sketchy",
    });
    expect(readLibraryFilters("rating:unsafe").safety).toEqual({
      state: "set",
      value: "unsafe",
    });
  });

  it("reads negated, multi-value, repeated, or unknown values as custom", () => {
    for (const query of [
      "-type:image",
      "type:image,video",
      "type:image type:video",
      "type:flash",
      "type:swf",
      "type:im*",
    ]) {
      expect(readLibraryFilters(query).type).toEqual({ state: "custom" });
    }
    for (const query of [
      "-safety:unsafe",
      "-rating:safe",
      "safety:safe,sketchy",
      "safety:safe rating:unsafe",
      "safety:other",
    ]) {
      expect(readLibraryFilters(query).safety).toEqual({ state: "custom" });
    }
  });

  it("writes only its own key, replaces aliases and repeated tokens, and leaves others untouched", () => {
    expect(writeLibraryFilter("sea  -nsfw", "type", "video")).toBe(
      "sea  -nsfw type:video",
    );
    expect(writeLibraryFilter("sea  type:gif  -nsfw", "type", "image")).toBe(
      "sea  type:image  -nsfw",
    );
    expect(writeLibraryFilter("sea type:flash type:video -nsfw", "type", null)).toBe(
      "sea -nsfw",
    );
    // rating: belongs to safety and is replaced with canonical safety:
    expect(
      writeLibraryFilter("sea rating:questionable safety:unsafe", "safety", "safe"),
    ).toBe("sea safety:safe");
    expect(
      writeLibraryFilter("sea -rating:unsafe -type:gif", "safety", "sketchy"),
    ).toBe("sea safety:sketchy -type:gif");
    expect(writeLibraryFilter("rating:safe sea", "safety", null)).toBe("sea");
  });

  it("counts active and custom filters", () => {
    expect(countLibraryFilters("sea -nsfw sort:area")).toBe(0);
    expect(countLibraryFilters("type:gif")).toBe(1);
    expect(countLibraryFilters("type:flash rating:questionable")).toBe(2);
    expect(countLibraryFilters("safety:safe rating:unsafe")).toBe(1);
  });
});

function site(cards = true) {
  return fakeSite({
    "GET /info": { body: cards ? INFO : { ...INFO, modules: [] } },
    "GET /posts": (sent: Sent) => {
      const asked = new URLSearchParams(sent.path.split("?")[1] ?? "");
      return {
        body: {
          query: asked.get("query") ?? "",
          offset: 0,
          limit: 100,
          total: 1,
          results: [
            {
              id: 1,
              kind: "media",
              type: "image",
              thumbnailUrl: "data/generated-thumbnails/1.jpg",
              nsfw: false,
            },
          ],
        },
      };
    },
  });
}

describe("Library filters panel", () => {
  it("works in Library even when the cards module is off", async () => {
    site(false);
    const view = renderApp("/library?q=sea%20rating%3Aquestionable");
    const user = userEvent.setup();
    const panel = await screen.findByRole("complementary", {
      name: "Library filters",
    });
    expect(within(panel).getByLabelText("Type")).toHaveValue("");
    expect(within(panel).getByLabelText("Safety")).toHaveValue("sketchy");

    await user.selectOptions(within(panel).getByLabelText("Type"), "animation");
    await waitFor(() =>
      expect(view.router.state.location.search).toEqual({
        q: "sea rating:questionable type:animation",
      }),
    );

    await user.selectOptions(within(panel).getByLabelText("Safety"), "");
    await waitFor(() =>
      expect(view.router.state.location.search).toEqual({
        q: "sea type:animation",
      }),
    );
  });

  it("shows Custom for unsupported tokens and replaces them when changed", async () => {
    site(true);
    const view = renderApp("/library?q=type%3Aflash%20-safety%3Aunsafe");
    const user = userEvent.setup();
    const panel = await screen.findByRole("complementary", {
      name: "Library filters",
    });
    const typeSelect = within(panel).getByLabelText("Type") as HTMLSelectElement;
    const safetySelect = within(panel).getByLabelText("Safety") as HTMLSelectElement;
    expect(typeSelect.value).toBe("custom");
    expect(safetySelect.value).toBe("custom");

    await user.selectOptions(typeSelect, "video");
    await waitFor(() =>
      expect(view.router.state.location.search).toEqual({
        q: "type:video -safety:unsafe",
      }),
    );
  });

  it("does not appear on Cards or Lorebooks", async () => {
    site(true);
    const cards = renderApp("/cards");
    await screen.findByRole("complementary", { name: "Card filters" });
    expect(screen.queryByRole("complementary", { name: "Library filters" })).toBeNull();
    cards.unmount();

    site(true);
    renderApp("/lorebooks");
    await screen.findByRole("search");
    expect(screen.queryByRole("complementary", { name: "Library filters" })).toBeNull();
    expect(screen.queryByRole("complementary", { name: "Card filters" })).toBeNull();
  });
});
