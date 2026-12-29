import { describe, expect, it } from "vitest";
import type { ArchivedLink } from "@/post/queries";
import {
  downloadOutcome,
  offersFor,
  swapOutcome,
  textsOf,
  textsWithAddress,
  textsWithPost,
} from "./imageLinks";

const POST = { id: 1 };

describe("where a link is", () => {
  it("names the texts by the place of a greeting, empty ones counted", () => {
    const texts = textsOf({
      name: "Mira",
      description: "",
      firstMessage: "![](https://a.example/1.png)",
      alternateGreetings: ["", "![](https://a.example/1.png)"],
      groupOnlyGreetings: ["![](https://a.example/1.png)"],
      characterNote: { prompt: "![](https://a.example/1.png)" },
    } as never);
    expect(textsWithAddress(texts, "https://a.example/1.png")).toEqual([
      "Greeting #1 (Main)",
      "Greeting #3",
      "Group greeting #1",
      "Character’s Note",
    ]);
  });

  it("finds an address written with &amp; too", () => {
    const texts = [
      { name: "One", text: "![](https://a.example/?a=1&b=2)" },
      { name: "Two", text: '<img src="https://a.example/?a=1&amp;b=2">' },
      { name: "Three", text: "https://a.example/?a=1" },
    ];
    expect(textsWithAddress(texts, "https://a.example/?a=1&b=2")).toEqual([
      "One",
      "Two",
    ]);
  });

  it("tells post 1 from post 12", () => {
    const texts = [
      { name: "One", text: "![](lithica:post/1)" },
      { name: "Twelve", text: "![](lithica:post/12)" },
      { name: "Both", text: "![](lithica:post/12) ![](lithica:post/1)" },
    ];
    expect(textsWithPost(texts, 1)).toEqual(["One", "Both"]);
    expect(textsWithPost(texts, 12)).toEqual(["Twelve", "Both"]);
  });
});

it("asks for at most 500 addresses", () => {
  const links: ArchivedLink[] = Array.from({ length: 510 }, (_, i) => ({
    url: `https://a.example/${i}.png`,
    status: "new",
  }));
  const offers = offersFor(links, { canDownload: true, canSwap: true });
  expect(offers.swap?.urls).toHaveLength(500);
});

it("says what came of it", () => {
  expect(swapOutcome(5, 2)).toBe("Swapped 5 links. 2 could not be downloaded.");
  expect(swapOutcome(1, 0)).toBe("Swapped 1 link.");
  const links: ArchivedLink[] = [
    { url: "a", status: "failed" },
    { url: "b", status: "archived", post: POST },
  ];
  expect(downloadOutcome(["a"], links)).toBe("1 could not be downloaded.");
  expect(downloadOutcome(["b"], links)).toBe("Downloaded 1 picture.");
});
