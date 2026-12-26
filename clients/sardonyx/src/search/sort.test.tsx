import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { fakeSite, INFO, renderApp, type Sent } from "@/test-utils";
import { hasRandomSort, readSort, writeSort } from "./sort";

describe("sort query tokens", () => {
  it("reads every known choice and defaults to Newest", () => {
    expect(readSort("")).toBe("");
    expect(readSort("coastal -nsfw card-spec:v2")).toBe("");
    expect(readSort("sort:id,asc")).toBe("sort:id,asc");
    expect(readSort("sea sort:edit-date")).toBe("sort:edit-date");
    expect(readSort("SORT:AREA")).toBe("sort:area");
    expect(readSort("sort:file-size")).toBe("sort:file-size");
    expect(readSort("sort:tag-count")).toBe("sort:tag-count");
  });

  it("reads unknown, negated, or multiple sort tokens as custom", () => {
    expect(readSort("sort:score")).toBe("custom");
    expect(readSort("sort:random")).toBe("custom");
    expect(readSort("sort:id")).toBe("custom");
    expect(readSort("sort:id,desc")).toBe("custom");
    expect(readSort("-sort:edit-date")).toBe("custom");
    expect(readSort("sort:area sort:file-size")).toBe("custom");
    expect(readSort("sort:id,asc sort:id,asc")).toBe("custom");
  });

  it("writes a choice replacing all sort tokens and leaves everything else untouched", () => {
    expect(writeSort("coastal  -nsfw card-spec:v2", "sort:area")).toBe(
      "coastal  -nsfw card-spec:v2 sort:area",
    );
    expect(writeSort("coastal  sort:edit-date  -nsfw", "sort:file-size")).toBe(
      "coastal  sort:file-size  -nsfw",
    );
    expect(writeSort("coastal sort:score -sort:id -nsfw", "sort:id,asc")).toBe(
      "coastal sort:id,asc -nsfw",
    );
    expect(writeSort("", "sort:tag-count")).toBe("sort:tag-count");
  });

  it("removes all sort tokens for Newest without touching filters or tags", () => {
    expect(writeSort("coastal  sort:area -nsfw", "")).toBe("coastal -nsfw");
    expect(writeSort("sort:id,asc coastal", "")).toBe("coastal");
    expect(writeSort("coastal sort:score sort:area -nsfw", "")).toBe("coastal -nsfw");
    expect(writeSort("coastal  -nsfw", "")).toBe("coastal  -nsfw");
  });

  it("detects sort:random with any case, direction, or negation", () => {
    expect(hasRandomSort("")).toBe(false);
    expect(hasRandomSort("coastal sort:id,asc")).toBe(false);
    expect(hasRandomSort("sort:random")).toBe(true);
    expect(hasRandomSort("coastal SORT:RANDOM kind:media")).toBe(true);
    expect(hasRandomSort("sort:random,asc")).toBe(true);
    expect(hasRandomSort("-sort:random")).toBe(true);
  });
});

function sortSite() {
  return fakeSite({
    "GET /info": { body: INFO },
    "GET /posts": (sent: Sent) => {
      const asked = new URLSearchParams(sent.path.split("?")[1] ?? "");
      return {
        body: {
          query: asked.get("query") ?? "",
          offset: Number(asked.get("offset") ?? 0),
          limit: Number(asked.get("limit") ?? 100),
          total: 200,
          results: [
            {
              id: 1,
              kind: "media",
              type: "image",
              thumbnailUrl: "data/generated-thumbnails/1.jpg",
              nsfw: false,
            },
            {
              id: 2,
              kind: "media",
              type: "image",
              thumbnailUrl: "data/generated-thumbnails/2.jpg",
              nsfw: false,
            },
          ],
        },
      };
    },
  });
}

describe("sort control in Library and Cards", () => {
  it("reads from draft, writes a new search from the start with history, and keeps unsearched words", async () => {
    sortSite();
    const view = renderApp("/library?q=sea&at=50");
    const user = userEvent.setup();
    const sortSelect = () => screen.getByLabelText("Sort") as HTMLSelectElement;
    expect(await screen.findByLabelText("Sort")).toHaveValue("");

    // type extra words without submitting, then pick a sort: typed words are kept
    const box = screen.getByRole("combobox", { name: "Search query" });
    await user.type(box, " -nsfw");
    await user.selectOptions(sortSelect(), "sort:edit-date");

    await waitFor(() =>
      expect(view.router.state.location.search).toEqual({
        q: "sea -nsfw sort:edit-date",
      }),
    );
    expect(box).toHaveValue("sea -nsfw sort:edit-date");
    expect(sortSelect().value).toBe("sort:edit-date");

    // Newest removes the sort token
    await user.selectOptions(sortSelect(), "");
    await waitFor(() =>
      expect(view.router.state.location.search).toEqual({ q: "sea -nsfw" }),
    );
    expect(sortSelect().value).toBe("");

    // back returns through history to the sorted search, then the original
    act(() => view.router.history.back());
    await waitFor(() =>
      expect(view.router.state.location.search).toEqual({
        q: "sea -nsfw sort:edit-date",
      }),
    );
    act(() => view.router.history.back());
    await waitFor(() =>
      expect(view.router.state.matches.at(-1)?.search).toEqual({ q: "sea", at: 50 }),
    );
  });

  it("shows Custom for unsupported sort tokens and replaces them when changed", async () => {
    sortSite();
    const view = renderApp("/cards?q=card-spec%3Av2%20sort%3Ascore");
    const user = userEvent.setup();
    const sortSelect = () => screen.getByLabelText("Sort") as HTMLSelectElement;
    await screen.findByLabelText("Sort");
    expect(sortSelect().value).toBe("custom");
    expect(sortSelect().selectedOptions[0]?.textContent).toBe("Custom");

    await user.selectOptions(sortSelect(), "sort:area");
    await waitFor(() =>
      expect(view.router.state.location.search).toEqual({
        q: "card-spec:v2 sort:area",
      }),
    );
    // Custom option disappears once a standard sort is active
    expect([...sortSelect().options].some((option) => option.value === "custom")).toBe(
      false,
    );
  });

  it("offers the four Lorebooks choices and reads picture/file sorts as Custom", async () => {
    sortSite();
    const view = renderApp("/lorebooks?q=sort%3Aarea");
    const user = userEvent.setup();
    const sortSelect = (await screen.findByLabelText("Sort")) as HTMLSelectElement;
    expect(sortSelect.value).toBe("custom");
    expect(sortSelect.selectedOptions[0]?.textContent).toBe("Custom");
    expect(
      [...sortSelect.options]
        .filter((option) => option.value !== "custom")
        .map((option) => option.textContent),
    ).toEqual(["Newest", "Oldest", "Recently edited", "Most tags"]);

    await user.selectOptions(sortSelect, "sort:tag-count");
    await waitFor(() =>
      expect(view.router.state.location.search).toEqual({
        q: "sort:tag-count",
      }),
    );

    view.unmount();
    sortSite();
    renderApp("/lorebooks?q=sort%3Afile-size");
    const fileSort = (await screen.findByLabelText("Sort")) as HTMLSelectElement;
    expect(fileSort.value).toBe("custom");
  });
});
