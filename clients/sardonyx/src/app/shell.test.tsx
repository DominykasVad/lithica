import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { CARD, cardSite, lorebookSite } from "@/card/fixtures";
import { CATEGORIES, POST } from "@/post/fixtures";
import { fakeSite, INFO, renderApp } from "@/test-utils";

describe("the app shell", () => {
  it("carries the name and the mark of Sardonyx", async () => {
    fakeSite({ "GET /info": { body: INFO }, "GET /posts": { body: { total: 0 } } });
    renderApp("/");
    const banner = await screen.findByRole("banner");
    expect(banner).toHaveClass(
      "bg-header",
      "text-header-foreground",
      "border-header-border",
    );
    const brand = within(banner).getByRole("link", { name: "Sardonyx" });
    expect(brand).toHaveClass("font-serif", "focus-visible:ring-header-foreground");
    expect(banner.querySelector("svg")).not.toBeNull();
  });

  it("on a site with cards, shows what is about cards", async () => {
    const sent = fakeSite({
      "GET /info": { body: INFO },
      "GET /posts": { body: { total: 12, results: [] } },
    });
    renderApp("/");
    expect(await screen.findByText("12 cards on this site")).toBeInTheDocument();
    expect(sent.map((one) => one.path)).toContain(
      "/posts?query=card-spec%3Av1%2Cv2%2Cv3&limit=1&fields=id",
    );
    const nav = within(screen.getByRole("navigation", { name: "Main" }));
    expect(nav.getAllByRole("link").map((one) => one.textContent)).toEqual([
      "Home",
      "Library",
      "Cards",
      "Lorebooks",
    ]);
    // the old "Character cards" pill is gone
    expect(
      within(screen.getByRole("banner")).queryByText("Character cards"),
    ).toBeNull();
  });

  it("on a site without cards, shows nothing of them and asks nothing about them", async () => {
    const sent = fakeSite({ "GET /info": { body: { ...INFO, modules: [] } } });
    renderApp("/");
    expect(
      await screen.findByRole("heading", { name: "My cards" }),
    ).toBeInTheDocument();
    const nav = within(screen.getByRole("navigation", { name: "Main" }));
    expect(nav.getAllByRole("link").map((one) => one.textContent)).toEqual([
      "Home",
      "Library",
    ]);
    expect(
      screen.queryByText(/card/i, { selector: "span, h2, p, [data-slot=card-title]" }),
    ).toBeNull();
    expect(screen.queryByText("Character cards")).toBeNull();
    expect(sent.map((one) => one.path)).toEqual(["/info"]);
  });

  it("asks GET /info once at the start, whatever the page", async () => {
    const sent = fakeSite({
      "GET /info": { body: INFO },
      "GET /posts": { body: { total: 0 } },
    });
    renderApp("/login");
    await waitFor(() => expect(sent.map((one) => one.path)).toContain("/info"));
    expect(sent.filter((one) => one.path === "/info")).toHaveLength(1);
    const nav = within(screen.getByRole("navigation", { name: "Main" }));
    expect(await nav.findByRole("link", { name: "Cards" })).toBeInTheDocument();
  });

  it("shows a page that is not there as such", async () => {
    fakeSite({ "GET /info": { body: INFO } });
    renderApp("/no/such/page");
    expect(
      await screen.findByRole("heading", { name: "Not found" }),
    ).toBeInTheDocument();
  });

  it("switches between light, dark and the system's theme, and keeps the choice", async () => {
    fakeSite({ "GET /info": { body: INFO }, "GET /posts": { body: { total: 0 } } });
    renderApp("/");
    const user = userEvent.setup();
    expect(document.documentElement).not.toHaveClass("dark");

    await user.click(await screen.findByRole("button", { name: "Display" }));
    await user.click(await screen.findByRole("menuitemradio", { name: "Dark" }));
    expect(document.documentElement).toHaveClass("dark");
    expect(localStorage.getItem("sardonyx.theme")).toBe("dark");

    await user.click(screen.getByRole("button", { name: "Display" }));
    await user.click(
      await screen.findByRole("menuitemradio", { name: "As the system" }),
    );
    expect(document.documentElement).not.toHaveClass("dark");
    expect(localStorage.getItem("sardonyx.theme")).toBeNull();
  });

  it("has Dracula, a dark theme in its own colours, kept as the others", async () => {
    fakeSite({ "GET /info": { body: INFO }, "GET /posts": { body: { total: 0 } } });
    const view = renderApp("/");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Display" }));
    await user.click(await screen.findByRole("menuitemradio", { name: "Dracula" }));
    expect(document.documentElement).toHaveClass("dark", "dracula");
    expect(localStorage.getItem("sardonyx.theme")).toBe("dracula");
    view.unmount();

    // the next visit starts in it; another choice leaves it
    renderApp("/");
    await user.click(await screen.findByRole("button", { name: "Display" }));
    expect(
      await screen.findByRole("menuitemradio", { name: "Dracula" }),
    ).toHaveAttribute("aria-checked", "true");
    await user.click(screen.getByRole("menuitemradio", { name: "Light" }));
    expect(document.documentElement).not.toHaveClass("dark");
    expect(document.documentElement).not.toHaveClass("dracula");
  });

  it("folds the navigation into a menu below md, with the same entries in order", async () => {
    sessionStorage.setItem(
      "sardonyx.session",
      JSON.stringify({ user: "ada", token: "f5a2c0de-0000-4000-8000-000000000001" }),
    );
    fakeSite({
      "GET /info": {
        body: {
          ...INFO,
          config: {
            ...INFO.config,
            privileges: {
              "tags:list": "regular",
              "uploads:create": "regular",
              "posts:create:identified": "regular",
            },
          },
        },
      },
      "GET /user/ada": { body: { name: "ada", rank: "regular" } },
      "GET /posts": { body: { total: 0, results: [] } },
    });
    const view = renderApp("/");
    const user = userEvent.setup();
    const banner = await screen.findByRole("banner");
    const menu = within(banner).getByRole("button", { name: "Menu" });
    // the stylesheet shows one or the other: the menu below md, the links from md on
    expect(menu).toHaveClass("md:hidden");
    const links = within(banner).getByRole("navigation", { name: "Main" });
    const expected = ["Home", "Library", "Cards", "Lorebooks", "Tags", "Upload"];
    await waitFor(() =>
      expect(
        within(links)
          .getAllByRole("link")
          .map((one) => one.textContent),
      ).toEqual(expected),
    );
    for (const name of expected) {
      const link = within(links).getByRole("link", { name });
      expect(link).toHaveClass(
        "max-md:hidden",
        "font-semibold",
        "text-sm",
        "hover:bg-header-hover",
        "focus-visible:ring-header-foreground",
        "aria-[current=page]:bg-header-current",
        "aria-[current=page]:text-header-current-foreground",
        "aria-[current=page]:hover:bg-header-current",
        "aria-[current=page]:hover:text-header-current-foreground",
      );
    }
    expect(menu).toHaveClass(
      "size-10",
      "hover:bg-header-hover",
      "data-[state=open]:bg-header-hover",
      "focus-visible:ring-header-foreground",
    );
    expect(within(banner).getByRole("button", { name: "Display" })).toHaveClass(
      "size-10",
      "md:size-8",
      "hover:bg-header-hover",
      "data-[state=open]:bg-header-hover",
      "focus-visible:ring-header-foreground",
    );
    expect(within(banner).getByRole("button", { name: "ada" })).toHaveClass(
      "h-10",
      "md:h-8",
      "hover:bg-header-hover",
      "data-[state=open]:bg-header-hover",
      "focus-visible:ring-header-foreground",
    );
    for (const kept of [
      within(banner).getByRole("link", { name: "Sardonyx" }),
      within(banner).getByRole("button", { name: "Display" }),
      within(banner).getByRole("button", { name: "ada" }),
    ]) {
      expect(kept.className).not.toMatch(/(^|\s)(max-md:)?hidden/);
    }

    await user.click(menu);
    const items = await screen.findAllByRole("menuitem");
    expect(items.map((one) => one.textContent)).toEqual(expected);
    for (const item of items) {
      expect(item).toHaveClass(
        "aria-[current=page]:bg-accent",
        "aria-[current=page]:text-accent-foreground",
        "focus:bg-secondary",
        "focus:ring-ring",
      );
    }
    expect(screen.getByRole("menuitem", { name: "Home" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await user.click(screen.getByRole("menuitem", { name: "Library" }));
    await waitFor(() => expect(view.router.state.location.pathname).toBe("/library"));
  });

  it("marks the post's section with aria-current on card, lorebook and media post pages", async () => {
    // Card post -> Cards
    cardSite({ post: { kind: "card" }, card: CARD });
    const cardView = renderApp("/posts/5");
    await screen.findByRole("heading", { name: "Mira Vell", level: 1 });
    const cardNav = within(screen.getByRole("navigation", { name: "Main" }));
    expect(cardNav.getByRole("link", { name: "Cards" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(cardNav.getByRole("link", { name: "Library" })).not.toHaveAttribute(
      "aria-current",
    );
    expect(cardNav.getByRole("link", { name: "Lorebooks" })).not.toHaveAttribute(
      "aria-current",
    );
    cardView.unmount();

    // Lorebook post -> Lorebooks
    lorebookSite();
    const bookView = renderApp("/posts/12");
    await screen.findByRole("heading", { name: "The Gullrock Ledger", level: 1 });
    const bookNav = within(screen.getByRole("navigation", { name: "Main" }));
    expect(bookNav.getByRole("link", { name: "Lorebooks" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(bookNav.getByRole("link", { name: "Cards" })).not.toHaveAttribute(
      "aria-current",
    );
    bookView.unmount();

    // Media post -> Library
    fakeSite({
      "GET /info": { body: INFO },
      "GET /post/7": { body: { ...POST, id: 7, kind: "media" } },
      "GET /post/7/around": { body: { prev: null, next: null } },
      "GET /tag-categories": { body: CATEGORIES },
    });
    const mediaView = renderApp("/posts/7");
    await screen.findByRole("heading", { name: "Post 7" });
    const mediaNav = within(screen.getByRole("navigation", { name: "Main" }));
    expect(mediaNav.getByRole("link", { name: "Library" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(mediaNav.getByRole("link", { name: "Cards" })).not.toHaveAttribute(
      "aria-current",
    );
    mediaView.unmount();

    // Card post when cards module is off -> Library
    cardSite({ modules: [], post: { kind: "card" } });
    renderApp("/posts/5");
    await screen.findByRole("heading", { name: "Post 5" });
    const offNav = within(screen.getByRole("navigation", { name: "Main" }));
    expect(offNav.getByRole("link", { name: "Library" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  it("gives way with a long user name, and with nothing else", async () => {
    const name = "a-user-whose-name-is-31-letters";
    sessionStorage.setItem(
      "sardonyx.session",
      JSON.stringify({ user: name, token: "f5a2c0de-0000-4000-8000-000000000001" }),
    );
    fakeSite({ "GET /info": { body: INFO }, "GET /posts": { body: { total: 0 } } });
    renderApp("/");
    const banner = await screen.findByRole("banner");
    const account = await within(banner).findByRole("button", { name });
    // the account button shrinks, and its name is cut short
    expect(account).toHaveClass("min-w-0", "shrink");
    expect(account).not.toHaveClass("shrink-0");
    expect(within(account).getByText(name)).toHaveClass("min-w-0", "truncate");
    // the mark, the menu and the theme keep their size
    for (const kept of [
      within(banner).getByRole("link", { name: "Sardonyx" }),
      within(banner).getByRole("button", { name: "Menu" }),
      within(banner).getByRole("button", { name: "Display" }),
    ]) {
      expect(kept).toHaveClass("shrink-0");
    }
    // nor does the navigation shrink below the menu it holds
    expect(within(banner).getByRole("navigation", { name: "Main" })).not.toHaveClass(
      "min-w-0",
    );
  });

  it("draws the logout error box in page foreground colours, not the title bar's", async () => {
    sessionStorage.setItem(
      "sardonyx.session",
      JSON.stringify({ user: "ada", token: "tok", tokenId: 42 }),
    );
    fakeSite({
      "GET /info": { body: INFO },
      "GET /user/ada": { body: { name: "ada", rank: "regular" } },
      "GET /posts": { body: { total: 0, results: [] } },
      "DELETE /user-token/ada/42": {
        status: 500,
        body: {
          name: "ServerError",
          title: "Server error",
          description: "The site could not delete the token.",
        },
      },
    });
    renderApp("/");
    const user = userEvent.setup();
    const banner = await screen.findByRole("banner");
    await user.click(await within(banner).findByRole("button", { name: "ada" }));
    await user.click(await screen.findByRole("menuitem", { name: "Log out" }));
    const close = await screen.findByRole("button", { name: "Close" });
    expect(close.parentElement).toHaveClass("text-foreground");
  });
});
