import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StrictMode } from "react";
import { describe, expect, it } from "vitest";
import { AuthProvider, useAuth } from "@/auth/AuthProvider";
import { usePerPage } from "@/library/perPage";
import { useTileSize } from "@/library/tileSize";
import { useTagFieldMode } from "@/tags/TagField";
import { fakeSite, INFO, renderApp, type Sent } from "@/test-utils";
import { useTextMode } from "@/text/CardText";
import { NsfwProvider, useShowNsfw } from "./nsfw";
import { SettingsProvider, useSetting } from "./settings";
import { ThemeProvider, useTheme } from "./theme";

const SESSION = JSON.stringify({ user: "ada", token: "token-of-ada", tokenId: 7 });
const SETTINGS_PATH = "/user/ada/settings";

const INVALID_TOKEN = {
  status: 403,
  body: {
    name: "InvalidTokenError",
    title: "Authentication error",
    description: "Invalid token.",
  },
};

type Values = Record<string, unknown>;

// An answer the test lets go of when it wants.
function held<T>() {
  let release: (value: T) => void = () => {};
  const promise = new Promise<T>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

function site(routes: Record<string, unknown> = {}) {
  return fakeSite({
    "GET /info": { body: INFO },
    "POST /user-token/ada": {
      body: { id: 7, user: { name: "ada" }, token: "token-of-ada", version: 1 },
    },
    "DELETE /user-token/ada/7": { body: {} },
    [`PUT ${SETTINGS_PATH}`]: { body: { values: {} } },
    ...routes,
  } as never);
}

function settingsAsked(sent: Sent[]): Sent[] {
  return sent.filter((one) => one.method === "GET" && one.path === SETTINGS_PATH);
}

function saved(sent: Sent[]): Values[] {
  return sent
    .filter((one) => one.method === "PUT" && one.path === SETTINGS_PATH)
    .map((one) => (one.body as { values: Values }).values);
}

// What the hooks give, read by the test: the settings and the session.
interface Seen {
  auth: ReturnType<typeof useAuth>;
  theme: ReturnType<typeof useTheme>;
  showNsfw: ReturnType<typeof useShowNsfw>;
  perPage: ReturnType<typeof usePerPage>;
  tileSize: ReturnType<typeof useTileSize>;
  cardText: ReturnType<typeof useTextMode>;
  tagField: ReturnType<typeof useTagFieldMode>;
  macros: ReturnType<typeof useSetting<"macros">>;
}
let seen: Seen;

function Probe() {
  seen = {
    auth: useAuth(),
    theme: useTheme(),
    showNsfw: useShowNsfw(),
    perPage: usePerPage(),
    tileSize: useTileSize(),
    cardText: useTextMode(),
    tagField: useTagFieldMode(),
    macros: useSetting("macros"),
  };
  return null;
}

// The app's providers as main.tsx has them, with only the probe inside.
function renderProbe() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <StrictMode>
      <SettingsProvider>
        <ThemeProvider>
          <QueryClientProvider client={client}>
            <AuthProvider>
              <NsfwProvider>
                <Probe />
              </NsfwProvider>
            </AuthProvider>
          </QueryClientProvider>
        </ThemeProvider>
      </SettingsProvider>
    </StrictMode>,
  );
}

function current() {
  return {
    theme: seen.theme.theme,
    showNsfw: seen.showNsfw[0],
    perPage: seen.perPage[0],
    tileSize: seen.tileSize[0],
    cardText: seen.cardText[0],
    tagField: seen.tagField[0],
  };
}

async function logIn() {
  await act(() => seen.auth.logIn("ada", "secret!", false));
}

// Each setting: its name on the server, a value to choose, and its default.
const CASES = [
  {
    name: "sardonyx.theme",
    choose: (value: unknown) => seen.theme.setTheme(value as never),
    chosen: "dark",
    fallback: "system",
  },
  {
    name: "sardonyx.showNsfw",
    choose: (value: unknown) => seen.showNsfw[1](value as never),
    chosen: true,
    fallback: false,
  },
  {
    name: "sardonyx.perPage",
    choose: (value: unknown) => seen.perPage[1](value as never),
    chosen: 100,
    fallback: "auto",
  },
  {
    name: "sardonyx.tileSize",
    choose: (value: unknown) => seen.tileSize[1](value as never),
    chosen: "small",
    fallback: "large",
  },
  {
    name: "sardonyx.cardText",
    choose: (value: unknown) => seen.cardText[1](value as never),
    chosen: "styled",
    fallback: "readable",
  },
  {
    name: "sardonyx.tagField",
    choose: (value: unknown) => seen.tagField[1](value as never),
    chosen: "text",
    fallback: "clouds",
  },
  {
    name: "sardonyx.macros",
    choose: (value: unknown) => seen.macros[1](value as never),
    chosen: "scenario\nrandom:a,b",
    fallback: "",
  },
];

describe("a setting changed", () => {
  it.each(CASES)("$name, when logged in, is saved by that name only", async (one) => {
    const sent = site();
    renderProbe();
    await logIn();
    act(() => one.choose(one.chosen));
    await waitFor(() => expect(saved(sent)).toEqual([{ [one.name]: one.chosen }]));
    expect(localStorage.getItem(one.name)).toBe(String(one.chosen));
  });

  it.each(CASES)("$name, when not logged in, stays in this browser", async (one) => {
    const sent = site();
    renderProbe();
    act(() => one.choose(one.chosen));
    expect(localStorage.getItem(one.name)).toBe(String(one.chosen));
    // given time to go out, nothing does
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(sent).toEqual([]);
  });

  it.each(CASES)("$name, back to the default, is saved as its value", async (one) => {
    const sent = site();
    renderProbe();
    await logIn();
    act(() => one.choose(one.chosen));
    await waitFor(() => expect(saved(sent)).toHaveLength(1));
    act(() => one.choose(one.fallback));
    await waitFor(() =>
      expect(saved(sent)).toEqual([
        { [one.name]: one.chosen },
        { [one.name]: one.fallback },
      ]),
    );
    // here the default is kept by removing the key, as before
    expect(localStorage.getItem(one.name)).toBeNull();
  });

  it("while a save is on its way, goes in the next one with its last value", async () => {
    const first = held<{ body: unknown }>();
    let puts = 0;
    const sent = site({
      [`PUT ${SETTINGS_PATH}`]: () => {
        puts++;
        return puts === 1 ? first.promise : { body: { values: {} } };
      },
    });
    renderProbe();
    await logIn();
    act(() => seen.theme.setTheme("dark"));
    await waitFor(() => expect(saved(sent)).toHaveLength(1));
    act(() => seen.theme.setTheme("dracula"));
    act(() => seen.theme.setTheme("light"));
    act(() => seen.tileSize[1]("medium"));
    // one request at a time
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(saved(sent)).toHaveLength(1);

    first.release({ body: { values: {} } });
    await waitFor(() =>
      expect(saved(sent)).toEqual([
        { "sardonyx.theme": "dark" },
        { "sardonyx.theme": "light", "sardonyx.tileSize": "medium" },
      ]),
    );
    expect(current().theme).toBe("light");
  });

  it("is kept here when the account cannot save it, and not sent again", async () => {
    const sent = site({
      [`PUT ${SETTINGS_PATH}`]: {
        status: 503,
        body: { name: "HttpError", title: "Unavailable", description: "Down." },
      },
    });
    renderProbe();
    await logIn();
    act(() => seen.perPage[1](50));
    await waitFor(() => expect(saved(sent)).toHaveLength(1));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(saved(sent)).toHaveLength(1);
    expect(current().perPage).toBe(50);
    expect(localStorage.getItem("sardonyx.perPage")).toBe("50");
  });
});

describe("logging in", () => {
  it("draws the first page with the account's settings", async () => {
    const sent = site({
      "GET /posts": { body: { total: 0, results: [] } },
      [`GET ${SETTINGS_PATH}`]: {
        body: { values: { "sardonyx.theme": "dark", "sardonyx.tileSize": "small" } },
      },
    });
    renderApp("/");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("link", { name: "Log in" }));
    await user.type(await screen.findByLabelText("User name"), "ada");
    await user.type(screen.getByLabelText("Password"), "secret!");
    await user.click(screen.getByRole("button", { name: "Log in" }));

    const banner = within(await screen.findByRole("banner"));
    await banner.findByRole("button", { name: "ada" });
    // already there when the user counts as logged in
    expect(document.documentElement).toHaveClass("dark");
    expect(localStorage.getItem("sardonyx.theme")).toBe("dark");
    expect(localStorage.getItem("sardonyx.tileSize")).toBe("small");
    expect(settingsAsked(sent)).toHaveLength(1);
    expect(saved(sent)).toEqual([]);
  });

  it("takes the account's values over this browser's", async () => {
    localStorage.setItem("sardonyx.theme", "light");
    localStorage.setItem("sardonyx.perPage", "50");
    const sent = site({
      [`GET ${SETTINGS_PATH}`]: {
        body: {
          values: {
            "sardonyx.theme": "dracula",
            "sardonyx.showNsfw": true,
            "sardonyx.perPage": "auto",
            "sardonyx.tileSize": "medium",
            "sardonyx.cardText": "source",
            "sardonyx.tagField": "text",
            "someone.else": 3,
          },
        },
      },
    });
    renderProbe();
    expect(current().theme).toBe("light");
    await logIn();
    expect(current()).toEqual({
      theme: "dracula",
      showNsfw: true,
      perPage: "auto",
      tileSize: "medium",
      cardText: "source",
      tagField: "text",
    });
    expect(localStorage.getItem("sardonyx.theme")).toBe("dracula");
    expect(localStorage.getItem("sardonyx.showNsfw")).toBe("true");
    expect(localStorage.getItem("sardonyx.perPage")).toBeNull();
    expect(localStorage.getItem("sardonyx.cardText")).toBe("source");
    expect(localStorage.getItem("sardonyx.tagField")).toBe("text");
    expect(saved(sent)).toEqual([]);
  });

  it("gives an account without settings the ones stored here, and no others", async () => {
    localStorage.setItem("sardonyx.tileSize", "small");
    localStorage.setItem("sardonyx.cardText", "plain");
    const sent = site();
    renderProbe();
    await logIn();
    await waitFor(() =>
      expect(saved(sent)).toEqual([
        { "sardonyx.tileSize": "small", "sardonyx.cardText": "source" },
      ]),
    );
    expect(current().tileSize).toBe("small");
  });

  it("leaves a value it does not know alone, here and on the account", async () => {
    localStorage.setItem("sardonyx.theme", "dark");
    const sent = site({
      [`GET ${SETTINGS_PATH}`]: {
        body: { values: { "sardonyx.theme": "neon", "sardonyx.perPage": 75 } },
      },
    });
    renderProbe();
    await logIn();
    expect(current().theme).toBe("dark");
    expect(current().perPage).toBe("auto");
    expect(localStorage.getItem("sardonyx.theme")).toBe("dark");
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(saved(sent)).toEqual([]);
    // until it is changed here
    act(() => seen.theme.setTheme("light"));
    await waitFor(() => expect(saved(sent)).toEqual([{ "sardonyx.theme": "light" }]));
  });

  it("goes on without the settings when they cannot be had", async () => {
    localStorage.setItem("sardonyx.theme", "dark");
    const sent = site({
      [`GET ${SETTINGS_PATH}`]: {
        status: 500,
        body: { name: "HttpError", title: "Error", description: "Broken." },
      },
    });
    renderProbe();
    await logIn();
    expect(seen.auth.user).toBe("ada");
    expect(current().theme).toBe("dark");
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(saved(sent)).toEqual([]);
  });
});

describe("a kept session", () => {
  it("draws this browser's settings first, then the account's", async () => {
    sessionStorage.setItem("sardonyx.session", SESSION);
    localStorage.setItem("sardonyx.theme", "light");
    localStorage.setItem("sardonyx.perPage", "100");
    const answer = held<{ body: unknown }>();
    const sent = site({ [`GET ${SETTINGS_PATH}`]: () => answer.promise });
    renderProbe();
    expect(seen.auth.user).toBe("ada");
    expect(current().theme).toBe("light");
    await waitFor(() => expect(settingsAsked(sent).length).toBeGreaterThan(0));
    // asked once: StrictMode's first mount let go of its request
    expect(settingsAsked(sent).filter((one) => !one.aborted)).toHaveLength(1);

    answer.release({
      body: { values: { "sardonyx.theme": "dark", "sardonyx.perPage": 50 } },
    });
    await waitFor(() => expect(current().theme).toBe("dark"));
    expect(current().perPage).toBe(50);
    expect(document.documentElement).toHaveClass("dark");
    expect(localStorage.getItem("sardonyx.perPage")).toBe("50");
  });

  it("keeps a change made before the account's answer came", async () => {
    sessionStorage.setItem("sardonyx.session", SESSION);
    const answer = held<{ body: unknown }>();
    const sent = site({ [`GET ${SETTINGS_PATH}`]: () => answer.promise });
    renderProbe();
    await waitFor(() => expect(settingsAsked(sent).length).toBeGreaterThan(0));
    act(() => seen.theme.setTheme("dracula"));
    await waitFor(() => expect(saved(sent)).toEqual([{ "sardonyx.theme": "dracula" }]));

    answer.release({
      body: { values: { "sardonyx.theme": "light", "sardonyx.tileSize": "small" } },
    });
    await waitFor(() => expect(current().tileSize).toBe("small"));
    expect(current().theme).toBe("dracula");
    expect(localStorage.getItem("sardonyx.theme")).toBe("dracula");
  });
});

describe("logging out", () => {
  const ALL_STORED: Values = {
    "sardonyx.theme": "dark",
    "sardonyx.showNsfw": "true",
    "sardonyx.perPage": "50",
    "sardonyx.tileSize": "small",
    "sardonyx.cardText": "formatted",
    "sardonyx.tagField": "text",
  };
  const DEFAULTS = {
    theme: "system",
    showNsfw: false,
    perPage: "auto",
    tileSize: "large",
    cardText: "readable",
    tagField: "clouds",
  };

  it("sets the defaults, removes this browser's copies, and saves nothing", async () => {
    sessionStorage.setItem("sardonyx.session", SESSION);
    for (const [key, value] of Object.entries(ALL_STORED)) {
      localStorage.setItem(key, String(value));
    }
    const sent = site({
      [`GET ${SETTINGS_PATH}`]: {
        body: {
          values: {
            "sardonyx.theme": "dark",
            "sardonyx.showNsfw": true,
            "sardonyx.perPage": 50,
            "sardonyx.tileSize": "small",
            "sardonyx.cardText": "readable",
            "sardonyx.tagField": "text",
          },
        },
      },
    });
    renderProbe();
    await waitFor(() => expect(current().cardText).toBe("readable"));
    expect(document.documentElement).toHaveClass("dark");

    let done: Promise<unknown> = Promise.resolve();
    act(() => {
      done = seen.auth.logOut();
    });
    // at once, before the site has answered
    expect(current()).toEqual(DEFAULTS);
    await act(() => done);
    expect(seen.auth.user).toBeNull();
    for (const key of Object.keys(ALL_STORED)) {
      expect(localStorage.getItem(key)).toBeNull();
    }
    expect(document.documentElement).not.toHaveClass("dark");
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(saved(sent)).toEqual([]);
  });

  it("drops a change still waiting to be sent", async () => {
    const first = held<{ body: unknown }>();
    const sent = site({ [`PUT ${SETTINGS_PATH}`]: () => first.promise });
    renderProbe();
    await logIn();
    act(() => seen.theme.setTheme("dark"));
    await waitFor(() => expect(saved(sent)).toHaveLength(1));
    // waits behind the first
    act(() => seen.tileSize[1]("small"));
    await act(() => seen.auth.logOut());
    first.release({ body: { values: {} } });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(saved(sent)).toEqual([{ "sardonyx.theme": "dark" }]);
    expect(current()).toEqual(DEFAULTS);

    // logged out, a change stays here
    act(() => seen.perPage[1](100));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(saved(sent)).toHaveLength(1);
    expect(localStorage.getItem("sardonyx.perPage")).toBe("100");
  });
});

describe("a session that ends by itself", () => {
  it("changes no setting, and saves nothing more to the account", async () => {
    sessionStorage.setItem("sardonyx.session", SESSION);
    const sent = site({
      [`GET ${SETTINGS_PATH}`]: {
        body: { values: { "sardonyx.theme": "dark", "sardonyx.showNsfw": true } },
      },
      "GET /info": (one: Sent) => (one.authorization ? INVALID_TOKEN : { body: INFO }),
    });
    renderProbe();
    await waitFor(() => expect(current().theme).toBe("dark"));
    // the token is refused
    await act(async () => {
      const { api } = await import("@/api/client");
      await api.GET("/info");
    });
    await waitFor(() => expect(seen.auth.user).toBeNull());
    expect(current().theme).toBe("dark");
    expect(current().showNsfw).toBe(true);
    expect(localStorage.getItem("sardonyx.theme")).toBe("dark");
    expect(localStorage.getItem("sardonyx.showNsfw")).toBe("true");

    act(() => seen.tileSize[1]("small"));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(saved(sent)).toEqual([]);
  });
});
