import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderApp, type Sent } from "@/test-utils";
import { lookUpTags, MAX_LOOKUP_NAMES } from "./askTags";
import { charxCard, FakeXhr, pngCard } from "./fixtures";
import * as pictures from "./smallPicture";
import { choose, file, lookupOf, postsSent, row, site } from "./uploadSite";

const made: string[] = [];
const released: string[] = [];

beforeEach(() => {
  FakeXhr.all = [];
  made.length = 0;
  released.length = 0;
  vi.stubGlobal("XMLHttpRequest", FakeXhr);
  URL.createObjectURL = () => {
    made.push(`blob:${made.length}`);
    return `blob:${made.length - 1}`;
  };
  URL.revokeObjectURL = (url) => released.push(url);
  // nothing decodes a picture here
  vi.spyOn(pictures, "smallPicture").mockResolvedValue(new Blob(["small"]));
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const EXISTING = { fantasy: 5, sea: 9, nsfw: 7 };
const card = (name: string, tags: string[], data: object = {}) =>
  file(`${name}.png`, pngCard(tags, "chara", { data: { name, ...data } }));
const MIRA = card("Mira", ["fantasy", "zeal", "oc"], { creator: "Ann" });
const BRAM = card("Bram", ["sea", "oc"]);
const CLEO = card("Cleo", ["fantasy", "zeal"]);

const lookups = (sent: Sent[]) =>
  sent.filter((one) => one.path === "/modules/cards/tag-lookup");
const dialog = () => screen.getByRole("dialog");
const button = (name: string | RegExp) =>
  within(dialog()).getByRole("button", { name });
const field = (name: "On the card" | "Left out") =>
  within(dialog()).getByRole("region", { name: new RegExp(`^${name}`) });
const tagsIn = (name: "On the card" | "Left out") =>
  within(field(name))
    .queryAllByRole("listitem")
    .map((one) => one.querySelector("[title]")?.textContent);

/** The page with these files, "Upload" pressed. */
async function press(files: File[], typed = "") {
  const user = userEvent.setup();
  const view = renderApp("/upload");
  const tags = await screen.findByRole("combobox", { name: /^Tags/ });
  if (typed) {
    await user.type(tags, typed);
  }
  await choose(...files);
  await user.click(screen.getByRole("button", { name: /^Upload \d+ files?$/ }));
  return { user, view };
}

/** Let every file through; what each post was asked with, by file name. */
async function letThrough(sent: Sent[], count: number) {
  for (let i = 0; i < count; i++) {
    await waitFor(() => expect(FakeXhr.all.length).toBeGreaterThan(i));
    await act(async () => FakeXhr.all[i]?.respond(200, { token: `token-${i}` }));
  }
  await waitFor(() => expect(postsSent(sent)).toHaveLength(count));
  return Object.fromEntries(
    postsSent(sent).map(({ body }) => {
      const { contentToken, tags, skipAutoTags } = body as {
        contentToken: string;
        tags: string[];
        skipAutoTags?: string[];
      };
      const name = FakeXhr.all[Number(contentToken.slice(6))]?.file.name;
      return [name, { tags, skipAutoTags }];
    }),
  );
}

describe("when it shows", () => {
  it("not for files without tags to choose: these go at once", async () => {
    const sent = site({ existing: EXISTING });
    await press([
      file("plain.jpg"),
      card("None", []),
      // the site keeps the NSFW tag, and a creator is no choice
      card("Lewd", ["NSFW", "Ann B"], { creator: "Ann B" }),
    ]);
    await waitFor(() => expect(FakeXhr.all).toHaveLength(2));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(await letThrough(sent, 3)).toEqual({
      "plain.jpg": { tags: [], skipAutoTags: undefined },
      "None.png": { tags: [], skipAutoTags: undefined },
      "Lewd.png": { tags: ["nsfw"], skipAutoTags: undefined },
    });
  });

  it("not on a site without cards, which is asked nothing", async () => {
    const sent = site({ modules: [] });
    await press([MIRA]);
    await waitFor(() => expect(FakeXhr.all).toHaveLength(1));
    expect(lookups(sent)).toHaveLength(0);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("before anything is sent; Cancel and Escape leave the list as it was", async () => {
    site({ existing: EXISTING });
    const { user } = await press([MIRA, file("plain.jpg")]);
    for (const close of [
      () => user.click(button("Cancel")),
      () => user.keyboard("{Escape}"),
    ]) {
      expect(await screen.findByRole("dialog")).toHaveAccessibleName(
        "Tags of this card",
      );
      await close();
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(row("Mira.png")).toHaveTextContent("Ready");
      expect(row("plain.jpg")).toHaveTextContent("Ready");
      const again = screen.getByRole("button", { name: "Upload 2 files" });
      await waitFor(() => expect(again).toHaveFocus());
      await user.click(again);
    }
    await screen.findByRole("dialog");
    expect(FakeXhr.all).toHaveLength(0);
  });

  it("with one request for all the cards, each name once", async () => {
    const sent = site({ existing: EXISTING });
    await press([MIRA, BRAM, CLEO], "harbour");
    await screen.findByRole("dialog");
    expect(lookups(sent).map((one) => one.body)).toEqual([
      { names: ["fantasy", "zeal", "oc", "sea", "harbour"] },
    ]);
  });

  it("asks again only above the most names one request takes", async () => {
    const sent = site({ existing: {} });
    const names = Array.from({ length: MAX_LOOKUP_NAMES + 1 }, (_, i) => `t${i}`);
    const signal = new AbortController().signal;
    const results = await lookUpTags([...names, "T0", "x".repeat(1001)], signal);
    expect(results).toHaveLength(names.length);
    expect(
      lookups(sent).map((one) => (one.body as { names: string[] }).names.length),
    ).toEqual([MAX_LOOKUP_NAMES, 1]);
  });
});

describe("one card", () => {
  it("has its tags in two fields, and is sent without those left out", async () => {
    const sent = site({ existing: EXISTING });
    const { user } = await press([MIRA, file("plain.jpg")]);
    await screen.findByRole("dialog");
    expect(dialog()).toHaveTextContent("Mira");
    expect(dialog()).toHaveTextContent("by Ann");
    expect(dialog()).not.toHaveTextContent("card 1 of 1");
    expect(within(dialog()).queryByRole("radio")).toBeNull();
    expect(tagsIn("On the card")).toEqual(["fantasy"]);
    expect(tagsIn("Left out")).toEqual(["oc", "zeal"]);
    expect(field("Left out")).toHaveTextContent("new");
    await user.click(button("Put zeal on the card"));
    await user.click(button("Leave out fantasy"));
    expect(tagsIn("On the card")).toEqual(["zeal"]);
    // the mark stays with the tag
    expect(field("On the card")).toHaveTextContent("new");
    await user.click(button("Upload"));
    expect(await letThrough(sent, 2)).toEqual({
      "Mira.png": { tags: [], skipAutoTags: ["oc", "fantasy"] },
      "plain.jpg": { tags: [], skipAutoTags: undefined },
    });
  });

  it("moves all of a field, but the tags that are fixed", async () => {
    site({ existing: EXISTING });
    const { user } = await press(
      [card("Lewd", ["nsfw", "sea", "oc", "fantasy"])],
      "fantasy mine",
    );
    await screen.findByRole("dialog");
    await user.click(button("Leave all out"));
    expect(tagsIn("On the card")).toEqual(["nsfw", "fantasy", "mine"]);
    expect(field("On the card")).toHaveTextContent("the site keeps this tag");
    expect(field("On the card")).toHaveTextContent("from the Tags field");
    expect(
      within(field("On the card")).queryByRole("button", { name: /^Leave out/ }),
    ).toBeNull();
    // nothing left to move: the button stays, and with it the focus
    expect(button("Leave all out")).toHaveFocus();
    expect(button("Leave all out")).toHaveAttribute("aria-disabled", "true");
    await user.click(button("Put all on"));
    expect(tagsIn("Left out")).toEqual([]);
    expect(within(dialog()).getByRole("status")).toHaveTextContent(
      "2 tags on the card",
    );
  });

  it("moves the focus to the next tag, and says what happened", async () => {
    site({ existing: {} });
    const { user } = await press([card("Mira", ["a", "b", "c"])]);
    await screen.findByRole("dialog");
    const put = (name: string) => button(`Put ${name} on the card`);
    put("b").focus();
    await user.keyboard("{Enter}");
    expect(put("c")).toHaveFocus();
    expect(within(dialog()).getByRole("status")).toHaveTextContent("b: on the card");
    // the last one: the one before it; none left: the button for all
    await user.keyboard("{Enter}");
    expect(put("a")).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(button("Put all on")).toHaveFocus();
  });

  it("shows a stranger's text as text, and the file name for no name", async () => {
    site({ existing: EXISTING });
    const name = "<img src=x onerror=alert(1)>";
    const { user } = await press([
      card("evil", ["sea"], { name, creator: "<b>me</b>" }),
      card("nameless", ["sea"], { name: "" }),
    ]);
    await screen.findByRole("dialog");
    await user.click(within(dialog()).getByRole("radio", { name: "One by one" }));
    expect(within(dialog()).getByText(name)).toBeInTheDocument();
    expect(within(dialog()).getByText("by <b>me</b>")).toBeInTheDocument();
    expect(dialog().querySelector('img[src="x"], b')).toBeNull();
    await user.click(button("Next card"));
    expect(within(dialog()).getByText("nameless.png")).toBeInTheDocument();
    expect(within(dialog()).queryByText(/^by /)).toBeNull();
  });
});

describe("several cards", () => {
  it("together: each tag once, with how many cards have it", async () => {
    const sent = site({ existing: EXISTING });
    const { user } = await press([MIRA, BRAM, CLEO]);
    expect(await screen.findByRole("dialog")).toHaveAccessibleName("Tags of 3 cards");
    expect(
      within(dialog()).getByRole("radio", { name: "All cards together" }),
    ).toBeChecked();
    expect(tagsIn("On the card")).toEqual(["sea", "fantasy"]);
    expect(tagsIn("Left out")).toEqual(["oc", "zeal"]);
    expect(within(field("Left out")).getAllByText("2 of 3 cards")).toHaveLength(2);
    for (const name of ["Mira", "Bram", "Cleo"]) {
      expect(
        within(within(dialog()).getByRole("list", { name: "Cards" })).getByText(name),
      ).toBeInTheDocument();
    }
    await user.click(button("Put zeal on the card"));
    await user.click(button("Upload"));
    expect(await letThrough(sent, 3)).toMatchObject({
      "Mira.png": { skipAutoTags: ["oc"] },
      "Bram.png": { skipAutoTags: ["oc"] },
      "Cleo.png": { skipAutoTags: undefined },
    });
  });

  it("one by one: carries what was decided, and can stop asking", async () => {
    const sent = site({ existing: EXISTING });
    const { user } = await press([MIRA, BRAM, CLEO]);
    await screen.findByRole("dialog");
    await user.click(within(dialog()).getByRole("radio", { name: "One by one" }));
    expect(dialog()).toHaveTextContent("card 1 of 3");
    expect(button("Previous card")).toHaveAttribute("aria-disabled", "true");
    await user.click(button("Put oc on the card"));
    await user.click(button("Next card"));
    expect(dialog()).toHaveTextContent("Bram");
    expect(tagsIn("On the card")).toEqual(["sea", "oc"]);
    await user.click(button("Leave out sea"));
    await user.click(button("Next card"));
    expect(dialog()).toHaveTextContent("card 3 of 3");
    expect(button("Next card")).toHaveAttribute("aria-disabled", "true");
    expect(button("Upload")).toBeInTheDocument();
    await user.click(button("Previous card"));
    await user.click(button("Use the same for the rest"));
    expect(await letThrough(sent, 3)).toMatchObject({
      "Mira.png": { skipAutoTags: ["zeal"] },
      "Bram.png": { skipAutoTags: ["sea"] },
      "Cleo.png": { skipAutoTags: ["zeal"] },
    });
  });

  it("shows two lines of cards, and all of them behind the last place", async () => {
    site({ existing: EXISTING });
    const cards = Array.from({ length: 14 }, (_, i) =>
      card(`Card ${i + 1}`, ["sea", `own${i + 1}`]),
    );
    const { user } = await press(cards);
    await screen.findByRole("dialog");
    // five in a line where nothing is laid out: nine and the button
    await user.click(button("Put own12 on the card"));
    await user.click(button("5 more"));
    const all = within(dialog()).getByRole("list", { name: "All cards" });
    expect(within(all).getAllByRole("listitem")).toHaveLength(14);
    expect(within(all).getByRole("button", { name: /Card 12/ })).toHaveTextContent(
      "2 tags",
    );
    expect(button("Back to the tags")).toHaveFocus();
    await user.click(button("Back to the tags"));
    expect(button("5 more")).toHaveFocus();
    await user.click(button("5 more"));
    await user.click(button(/Card 12/));
    expect(within(dialog()).getByRole("radio", { name: "One by one" })).toBeChecked();
    expect(dialog()).toHaveTextContent("card 12 of 14");
    // with what was chosen for all
    expect(tagsIn("On the card")).toEqual(["sea", "own12"]);
    expect(button("Next card")).toHaveFocus();
  });
});

describe("finding a tag", () => {
  const many = (count: number) => Array.from({ length: count }, (_, i) => `tag_${i}`);
  const box = () => within(dialog()).queryByRole("textbox", { name: "Find a tag" });

  it("has a box only with more than 30 tags", async () => {
    site({ existing: {} });
    const { user, view } = await press([card("Mira", many(30))]);
    await screen.findByRole("dialog");
    expect(box()).toBeNull();
    await user.click(button("Cancel"));
    view.unmount();
    await press([card("Mira", many(31))]);
    await screen.findByRole("dialog");
    expect(box()).toBeInTheDocument();
  });

  it("filters both fields, and moves only what is shown", async () => {
    const sent = site({ existing: { sea: 3, slow_dance: 1 } });
    const { user } = await press([
      card("Mira", [...many(30), "sea", "slow dance", "slow burn"]),
    ]);
    await screen.findByRole("dialog");
    await user.type(box() as HTMLElement, "slow ");
    expect(tagsIn("On the card")).toEqual(["slow_dance"]);
    expect(tagsIn("Left out")).toEqual(["slow_burn"]);
    expect(field("Left out")).toHaveTextContent("1 of 31");
    await user.click(button("Leave these out"));
    expect(field("On the card")).toHaveTextContent("No match here");
    await user.click(button("Put these on"));
    expect(tagsIn("On the card")).toEqual(["slow_dance", "slow_burn"]);
    // Escape empties the box, and only then closes the dialog
    await user.click(box() as HTMLElement);
    await user.keyboard("{Escape}");
    expect(box()).toHaveValue("");
    expect(button("Leave all out")).toBeInTheDocument();
    expect(tagsIn("On the card")).toEqual(["sea", "slow_dance", "slow_burn"]);
    await user.click(button("Upload"));
    const posts = await letThrough(sent, 1);
    expect(posts["Mira.png"]?.skipAutoTags?.toSorted()).toEqual(many(30).toSorted());
  });
});

describe("pictures", () => {
  it("are made once, and released with the dialog", async () => {
    site({ existing: EXISTING });
    const { user } = await press([MIRA, BRAM]);
    await screen.findByRole("dialog");
    await waitFor(() => expect(dialog().querySelectorAll("img")).toHaveLength(2));
    const count = made.length;
    await user.click(button("Put zeal on the card"));
    await user.click(within(dialog()).getByRole("radio", { name: "One by one" }));
    expect(made).toHaveLength(count);
    await user.click(button("Cancel"));
    expect([...released].sort()).toEqual([...made].sort());
  });

  it("have a placeholder where there is none", async () => {
    vi.mocked(pictures.smallPicture).mockResolvedValue(null);
    site({ existing: EXISTING });
    await press([file("a.charx", await charxCard(["sea"]))]);
    await screen.findByRole("dialog");
    expect(within(dialog()).getByTestId("card-picture")).toBeInTheDocument();
    expect(dialog().querySelector("img")).toBeNull();
  });

  it("are covered for a NSFW card, whose name is hidden where the site asks", async () => {
    site({ existing: EXISTING, info: { nsfwHidesNames: true } });
    const { user } = await press([
      card("Secret", ["nsfw", "sea"], { creator: "Somebody" }),
      BRAM,
    ]);
    await screen.findByRole("dialog");
    await waitFor(() => expect(dialog().querySelectorAll("img")).toHaveLength(2));
    const [first, second] = within(dialog()).getAllByTestId("card-picture");
    expect(first?.querySelector("img")).toHaveClass("blur-2xl");
    expect(second?.querySelector("img")).not.toHaveClass("blur-2xl");
    await user.click(within(dialog()).getByRole("radio", { name: "One by one" }));
    expect(dialog()).toHaveTextContent("NSFW card");
    expect(dialog()).not.toHaveTextContent("Secret");
    expect(dialog()).not.toHaveTextContent("Somebody");
  });

  it("are covered by the box too, and shown with Show NSFW", async () => {
    localStorage.setItem("sardonyx.showNsfw", "true");
    site({ existing: EXISTING, info: { nsfwHidesNames: true } });
    const user = userEvent.setup();
    renderApp("/upload");
    await choose(BRAM);
    await user.click(within(row("Bram.png")).getByRole("checkbox", { name: "NSFW" }));
    await user.click(screen.getByRole("button", { name: "Upload 1 file" }));
    await screen.findByRole("dialog");
    await waitFor(() => expect(dialog().querySelector("img")).not.toBeNull());
    expect(dialog().querySelector("img")).not.toHaveClass("blur-2xl");
    await user.click(button("Cancel"));
    await user.click(
      within(screen.getByRole("banner")).getByRole("button", { name: "Display" }),
    );
    await user.click(screen.getByRole("menuitemcheckbox", { name: "Show NSFW" }));
    await user.keyboard("{Escape}");
    await user.click(await screen.findByRole("button", { name: "Upload 1 file" }));
    await screen.findByRole("dialog");
    await waitFor(() => expect(dialog().querySelector("img")).toHaveClass("blur-2xl"));
    // hidden by the box alone, the site's rule for names holds as well
    expect(dialog()).not.toHaveTextContent("Bram");
  });
});

describe("when something fails", () => {
  it("a file tried again keeps its choice, without being asked", async () => {
    const sent = site({ existing: EXISTING });
    const { user } = await press([MIRA]);
    await screen.findByRole("dialog");
    await user.click(button("Put oc on the card"));
    await user.click(button("Upload"));
    await waitFor(() => expect(FakeXhr.all).toHaveLength(1));
    act(() => FakeXhr.all[0]?.fail());
    await user.click(
      await within(row("Mira.png")).findByRole("button", { name: "Try again" }),
    );
    await waitFor(() => expect(FakeXhr.all).toHaveLength(2));
    expect(screen.queryByRole("dialog")).toBeNull();
    await act(async () => FakeXhr.all[1]?.respond(200, { token: "token-1" }));
    await waitFor(() => expect(postsSent(sent)).toHaveLength(1));
    expect(postsSent(sent)[0]?.body).toMatchObject({ skipAutoTags: ["zeal"] });
    expect(lookups(sent)).toHaveLength(1);
  });

  const down = {
    status: 500,
    body: { name: "Oops", title: "Broken", description: "The site is unwell." },
  };

  it("the lookup: the error, and another try", async () => {
    let works = false;
    site({
      lookup: (one) => (works ? lookupOf(EXISTING)(one) : down),
    });
    const { user } = await press([MIRA]);
    await screen.findByRole("dialog");
    expect(within(dialog()).getByRole("alert")).toHaveTextContent(
      "The site is unwell.",
    );
    works = true;
    await user.click(button("Try again"));
    await waitFor(() => expect(tagsIn("On the card")).toEqual(["fantasy"]));
    expect(FakeXhr.all).toHaveLength(0);
  });

  it("the lookup: every tag, as before, or nothing at all", async () => {
    const sent = site({ lookup: () => down });
    const { user } = await press([MIRA]);
    await screen.findByRole("dialog");
    await user.click(button("Cancel"));
    expect(FakeXhr.all).toHaveLength(0);
    await user.click(screen.getByRole("button", { name: "Upload 1 file" }));
    await screen.findByRole("dialog");
    await user.click(button("Upload with all tags"));
    expect(await letThrough(sent, 1)).toEqual({
      "Mira.png": { tags: [], skipAutoTags: undefined },
    });
  });

  it("a card that cannot be read is named; alone, it goes as it is", async () => {
    const damaged = async () =>
      file("huge.charx", await charxCard(["sea"], { declaredSize: 1e8 }));
    site({ existing: EXISTING });
    const { user, view } = await press([MIRA, await damaged()]);
    await screen.findByRole("dialog");
    expect(dialog()).toHaveTextContent(
      "The tags of huge.charx can't be read here: the site adds them all.",
    );
    expect(dialog()).toHaveAccessibleName("Tags of this card");
    await user.click(button("Cancel"));
    view.unmount();
    await press([await damaged()]);
    await waitFor(() => expect(FakeXhr.all).toHaveLength(1));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("downloading linked pictures", () => {
  const ARCHIVE_PRIVS = { "posts:edit:typedRelations": "regular" };
  const linkedCard = (name: string, tags: string[] = ["fantasy"]) =>
    card(name, tags, {
      description: `See ![pic](https://img.example/${name.toLowerCase()}.png)`,
    });
  const archives = (sent: Sent[]) =>
    sent.filter(
      (one) =>
        one.method === "POST" &&
        /^\/modules\/cards\/post\/\d+\/archive$/.test(one.path),
    );
  const createdCard = (sent: Sent) => {
    const token = String((sent.body as { contentToken: string }).contentToken);
    const num = Number(token.slice(6));
    const fileName = FakeXhr.all[num]?.file.name ?? "";
    const isCard = !fileName.startsWith("plain");
    return {
      body: {
        id: 100 + num,
        type: "image",
        thumbnailUrl: "data/x.jpg",
        card: isCard
          ? {
              name: fileName.replace(/\.[^.]+$/, ""),
              spec: "v2",
              format: "png",
              greetingCount: 1,
              lorebookEntryCount: 0,
            }
          : null,
      },
    };
  };

  it("shows the checkbox on by default with the card name for one and count for several", async () => {
    site({ existing: EXISTING, privileges: ARCHIVE_PRIVS });
    const { user, view } = await press([linkedCard("Mira")]);
    await screen.findByRole("dialog");
    const box = within(dialog()).getByRole("checkbox", {
      name: "Download linked pictures into Lithica",
    });
    expect(box).toBeChecked();
    expect(dialog()).toHaveTextContent("Mira");
    await user.click(button("Cancel"));
    view.unmount();

    site({ existing: EXISTING, privileges: ARCHIVE_PRIVS });
    const { user: user2 } = await press([
      linkedCard("Mira"),
      linkedCard("Bram", []),
      card("Cleo", ["fantasy"]),
    ]);
    await screen.findByRole("dialog");
    expect(
      within(dialog()).getByRole("checkbox", {
        name: "Download linked pictures into Lithica",
      }),
    ).toBeChecked();
    expect(dialog()).toHaveTextContent("2 of 3 cards have some");
    // stays one checkbox in One by one too
    await user2.click(within(dialog()).getByRole("radio", { name: "One by one" }));
    expect(
      within(dialog()).getByRole("checkbox", {
        name: "Download linked pictures into Lithica",
      }),
    ).toBeChecked();
  });

  it("opens the dialog without tag fields when there are linked pictures but no tags to choose", async () => {
    const sent = site({
      existing: EXISTING,
      privileges: ARCHIVE_PRIVS,
      created: createdCard,
      routes: {
        "POST /modules/cards/post/100/archive": { body: { queued: true } },
      },
    });
    const { user } = await press([linkedCard("NoTags", [])]);
    expect(await screen.findByRole("dialog")).toHaveAccessibleName("Linked pictures");
    expect(within(dialog()).queryByRole("region", { name: /^On the card/ })).toBeNull();
    expect(within(dialog()).queryByRole("region", { name: /^Left out/ })).toBeNull();
    expect(lookups(sent)).toHaveLength(0);
    expect(
      within(dialog()).getByRole("checkbox", {
        name: "Download linked pictures into Lithica",
      }),
    ).toBeChecked();
    await user.click(button("Upload"));
    await letThrough(sent, 1);
    await waitFor(() => expect(archives(sent)).toHaveLength(1));
    expect(archives(sent)[0]?.path).toBe("/modules/cards/post/100/archive");
  });

  it("sends no dialog and no archive request without ARCHIVE_IMAGES_PRIVILEGES", async () => {
    const sent = site({
      existing: EXISTING,
      // posts:edit:typedRelations missing
      created: createdCard,
    });
    await press([linkedCard("NoPriv", [])]);
    await waitFor(() => expect(FakeXhr.all).toHaveLength(1));
    expect(screen.queryByRole("dialog")).toBeNull();
    await letThrough(sent, 1);
    expect(archives(sent)).toHaveLength(0);
  });

  it("sends no archive request when unchecked", async () => {
    const sent = site({
      existing: EXISTING,
      privileges: ARCHIVE_PRIVS,
      created: createdCard,
    });
    const { user } = await press([linkedCard("Mira")]);
    await screen.findByRole("dialog");
    await user.click(
      within(dialog()).getByRole("checkbox", {
        name: "Download linked pictures into Lithica",
      }),
    );
    await user.click(button("Upload"));
    await letThrough(sent, 1);
    expect(archives(sent)).toHaveLength(0);
  });

  it("queues archiving only for created cards that need it (linked or unreadable), not plain pictures or cards without links", async () => {
    const damaged = file("huge.charx", await charxCard(["sea"], { declaredSize: 1e8 }));
    const sent = site({
      existing: EXISTING,
      privileges: ARCHIVE_PRIVS,
      created: createdCard,
      routes: {
        "POST /modules/cards/post/100/archive": { body: { queued: true } },
        "POST /modules/cards/post/103/archive": { body: { queued: true } },
      },
    });
    const { user } = await press([
      linkedCard("Mira"),
      card("PlainCard", ["fantasy"]),
      file("plain.jpg"),
      damaged,
    ]);
    await screen.findByRole("dialog");
    await user.click(button("Upload"));
    await letThrough(sent, 4);
    await waitFor(() => expect(archives(sent)).toHaveLength(2));
    expect(
      archives(sent)
        .map((one) => one.path)
        .sort(),
    ).toEqual(["/modules/cards/post/100/archive", "/modules/cards/post/103/archive"]);
  });

  it("does not queue archiving for duplicates, refused or cancelled files", async () => {
    let call = 0;
    const sent = site({
      existing: EXISTING,
      privileges: ARCHIVE_PRIVS,
      created: () => {
        call++;
        if (call === 1) {
          return {
            status: 400,
            body: {
              name: "PostAlreadyUploadedError",
              title: "Validation error",
              description: "Duplicate",
              otherPostId: 12,
            },
          };
        }
        return {
          status: 400,
          body: {
            name: "InvalidPostContentError",
            title: "Validation error",
            description: "Bad card",
          },
        };
      },
    });
    const { user } = await press([
      linkedCard("Dup"),
      linkedCard("Refused"),
      linkedCard("Cancelled"),
    ]);
    await screen.findByRole("dialog");
    await user.click(button("Upload"));
    await waitFor(() => expect(FakeXhr.all).toHaveLength(2));
    await user.click(
      within(row("Cancelled.png")).getByRole("button", { name: "Cancel" }),
    );
    await act(async () => FakeXhr.all[0]?.respond(200, { token: "token-0" }));
    await act(async () => FakeXhr.all[1]?.respond(200, { token: "token-1" }));
    expect(
      await within(row("Dup.png")).findByText(/Already on the site/),
    ).toBeInTheDocument();
    expect(await within(row("Refused.png")).findByText(/Refused:/)).toBeInTheDocument();
    expect(within(row("Cancelled.png")).getByText("Cancelled")).toBeInTheDocument();
    expect(archives(sent)).toHaveLength(0);
  });

  it("keeps the created outcome and shows a notice when the archive request fails", async () => {
    const sent = site({
      existing: EXISTING,
      privileges: ARCHIVE_PRIVS,
      created: createdCard,
      routes: {
        "POST /modules/cards/post/100/archive": {
          status: 500,
          body: { name: "ServerError", title: "Error", description: "Boom" },
        },
      },
    });
    const { user } = await press([linkedCard("Mira")]);
    await screen.findByRole("dialog");
    await user.click(button("Upload"));
    await letThrough(sent, 1);
    expect(
      await within(row("Mira.png")).findByRole("link", { name: "Mira" }),
    ).toBeInTheDocument();
    expect(
      await within(row("Mira.png")).findByText(/Image links tab/),
    ).toBeInTheDocument();
  });

  it("keeps the download choice when a failed file is tried again", async () => {
    const sent = site({
      existing: EXISTING,
      privileges: ARCHIVE_PRIVS,
      created: createdCard,
      routes: {
        "POST /modules/cards/post/101/archive": { body: { queued: true } },
      },
    });
    const { user } = await press([linkedCard("Mira")]);
    await screen.findByRole("dialog");
    await user.click(button("Upload"));
    await waitFor(() => expect(FakeXhr.all).toHaveLength(1));
    act(() => FakeXhr.all[0]?.fail());
    await user.click(
      await within(row("Mira.png")).findByRole("button", { name: "Try again" }),
    );
    await waitFor(() => expect(FakeXhr.all).toHaveLength(2));
    expect(screen.queryByRole("dialog")).toBeNull();
    await act(async () => FakeXhr.all[1]?.respond(200, { token: "token-1" }));
    await waitFor(() => expect(archives(sent)).toHaveLength(1));
    expect(archives(sent)[0]?.path).toBe("/modules/cards/post/101/archive");
  });

  it("covers and hides the name of a linked card whose tag implies NSFW in both dialogs", async () => {
    const impliedLookup = (sent: Sent) => ({
      body: {
        results: (sent.body as { names: string[] }).names.map((name) => ({
          name,
          sources: [name],
          tag:
            name in EXISTING || name === "lewd"
              ? { names: [name], category: "default", usages: 5 }
              : null,
          fixed: name === "lewd" || name === "nsfw",
        })),
      },
    });
    const secret = card("Secret", ["lewd"], {
      creator: "HiddenAuthor",
      description: "See ![pic](https://img.example/secret.png)",
    });

    // Alone: only fixed tag -> opens the Linked pictures dialog
    site({
      privileges: ARCHIVE_PRIVS,
      info: { nsfwHidesNames: true },
      lookup: impliedLookup,
    });
    const { user, view } = await press([secret]);
    expect(await screen.findByRole("dialog")).toHaveAccessibleName("Linked pictures");
    await waitFor(() => expect(dialog().querySelector("img")).not.toBeNull());
    expect(dialog().querySelector("img")).toHaveClass("blur-2xl");
    expect(dialog()).not.toHaveTextContent("Secret");
    expect(dialog()).not.toHaveTextContent("HiddenAuthor");
    expect(within(dialog()).getAllByText("NSFW card")).toHaveLength(2);
    await user.click(button("Cancel"));
    view.unmount();

    // Alongside a card with tags to choose -> Tags dialog, checkbox line hides the name
    site({
      privileges: ARCHIVE_PRIVS,
      info: { nsfwHidesNames: true },
      lookup: impliedLookup,
    });
    await press([MIRA, secret]);
    expect(await screen.findByRole("dialog")).toHaveAccessibleName("Tags of this card");
    expect(dialog()).not.toHaveTextContent("Secret");
    expect(dialog()).toHaveTextContent("NSFW card");
  });
});
