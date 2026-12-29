import {
  createContext,
  type ReactNode,
  useContext,
  useState,
  useSyncExternalStore,
} from "react";
import { api } from "@/api/client";
import { unwrap } from "@/api/errors";

/*
 * The viewer's settings: one list of them, and one store that holds them.
 * localStorage keeps this browser's copy, for the next visit and for use
 * without an account: one key each, the setting's name; the default is
 * kept by removing the key. When logged in, the account keeps them too,
 * under the same names (`/user/{name}/settings`), and the account's win.
 */

export const THEMES = ["light", "dark", "dracula", "system"] as const;
export type Theme = (typeof THEMES)[number];

/** How the library lists results: pages of 50 or 100, or loading as one scrolls. */
export const PER_PAGE_CHOICES = [50, 100, "auto"] as const;
export type PerPage = (typeof PER_PAGE_CHOICES)[number];

/** Tile sizes in Library and Cards lists. */
export const TILE_SIZES = ["small", "medium", "large"] as const;
export type TileSize = (typeof TILE_SIZES)[number];

/** The ways card text can be shown (src/text/CardText.tsx). */
export const TEXT_MODE_IDS = ["readable", "styled", "source"] as const;
export type TextMode = (typeof TEXT_MODE_IDS)[number];

/** How the tag edit field shows tags: as clouds with remove buttons, or as plain text. */
export const TAG_FIELD_MODES = ["clouds", "text"] as const;
export type TagFieldMode = (typeof TAG_FIELD_MODES)[number];

interface Setting<T> {
  /** the localStorage key */
  name: string;
  default: T;
  /** the value, if this is one the setting can have */
  check(value: unknown): T | undefined;
  /** the value of what localStorage holds, if it is one */
  fromStored(stored: string): T | undefined;
}

/** The longest text a setting may be: the server refuses a longer one. */
const MAX_TEXT = 256;

/** Whether the server takes this text as a setting's value; it counts code points. */
export const fitsSetting = (text: string): boolean => [...text].length <= MAX_TEXT;

function oneOf<T>(values: readonly T[]): (value: unknown) => T | undefined {
  return (value) => values.find((one) => one === value);
}

// what the card text mode was called before, read as the mode it is now
const RENAMED_TEXT_MODES: Record<string, TextMode> = {
  formatted: "readable",
  plain: "source",
};

export interface Settings {
  theme: Theme;
  showNsfw: boolean;
  perPage: PerPage;
  tileSize: TileSize;
  cardText: TextMode;
  tagField: TagFieldMode;
  /** the macros added to the large editor, a name per line (src/editor/macros.ts) */
  macros: string;
}
export type SettingName = keyof Settings;

export const SETTINGS: { [K in SettingName]: Setting<Settings[K]> } = {
  theme: {
    name: "sardonyx.theme",
    default: "system",
    check: oneOf(THEMES),
    fromStored: oneOf(THEMES),
  },
  showNsfw: {
    name: "sardonyx.showNsfw",
    default: false,
    check: oneOf([true, false]),
    fromStored: (stored) => stored === "true" || undefined,
  },
  perPage: {
    name: "sardonyx.perPage",
    default: "auto",
    check: oneOf(PER_PAGE_CHOICES),
    fromStored: (stored) =>
      oneOf(PER_PAGE_CHOICES)(/^\d+$/.test(stored) ? Number(stored) : stored),
  },
  tileSize: {
    name: "sardonyx.tileSize",
    default: "large",
    check: oneOf(TILE_SIZES),
    fromStored: oneOf(TILE_SIZES),
  },
  cardText: {
    name: "sardonyx.cardText",
    default: "readable",
    check: oneOf(TEXT_MODE_IDS),
    fromStored: (stored) => oneOf(TEXT_MODE_IDS)(stored) ?? RENAMED_TEXT_MODES[stored],
  },
  tagField: {
    name: "sardonyx.tagField",
    default: "clouds",
    check: oneOf(TAG_FIELD_MODES),
    fromStored: oneOf(TAG_FIELD_MODES),
  },
  macros: {
    name: "sardonyx.macros",
    default: "",
    check: (value) =>
      typeof value === "string" && fitsSetting(value) ? value : undefined,
    fromStored: (stored) => (fitsSetting(stored) ? stored : undefined),
  },
};

const NAMES = Object.keys(SETTINGS) as SettingName[];

// Storage can be missing or refuse (a private window, blocked site data):
// then a setting lasts as long as the page.
function readStored<K extends SettingName>(name: K): Settings[K] | undefined {
  try {
    const stored = localStorage.getItem(SETTINGS[name].name);
    return stored === null ? undefined : SETTINGS[name].fromStored(stored);
  } catch {
    return undefined;
  }
}

function writeStored<K extends SettingName>(name: K, value: Settings[K]): void {
  const { name: key, default: fallback } = SETTINGS[name];
  try {
    if (value === fallback) {
      localStorage.removeItem(key);
    } else {
      localStorage.setItem(key, String(value));
    }
  } catch {
    // not kept; it lasts as long as the page
  }
}

const DEFAULTS: Settings = {
  theme: SETTINGS.theme.default,
  showNsfw: SETTINGS.showNsfw.default,
  perPage: SETTINGS.perPage.default,
  tileSize: SETTINGS.tileSize.default,
  cardText: SETTINGS.cardText.default,
  tagField: SETTINGS.tagField.default,
  macros: SETTINGS.macros.default,
};

function withValue<K extends SettingName>(
  values: Settings,
  name: K,
  value: Settings[K],
): Settings {
  return { ...values, [name]: value };
}

/**
 * The settings of this page: what is shown, this browser's copy, and the
 * account's while logged in.
 */
export class SettingsStore {
  private values: Settings;
  private listeners = new Set<() => void>();
  /** the account changes are saved to, or null */
  private user: string | null = null;
  /** changed here and not yet sent to the account, the last value of each */
  private pending: Partial<Settings> = {};
  private sending = false;
  /** changed here since the account's settings were asked for */
  private changed = new Set<SettingName>();
  /** counts the accounts followed, so an answer for an earlier one is dropped */
  private generation = 0;

  constructor() {
    let values = DEFAULTS;
    for (const name of NAMES) {
      const stored = readStored(name);
      if (stored !== undefined) {
        values = withValue(values, name, stored);
      }
    }
    this.values = values;
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  readonly get = (): Settings => this.values;

  /**
   * A change made here: shown at once, kept in this browser and, when
   * logged in, saved to the account in the background.
   */
  set<K extends SettingName>(name: K, value: Settings[K]): void {
    this.values = withValue(this.values, name, value);
    writeStored(name, value);
    this.changed.add(name);
    if (this.user !== null) {
      // the default too, as its value: an account without the setting
      // would take another browser's old one
      this.pending = { ...this.pending, [name]: value };
      void this.send();
    }
    this.emit();
  }

  /**
   * Follow an account: ask for its settings and take them, and save to it
   * those it does not have and this browser has stored. A failed request
   * leaves this browser's settings as they are. Never throws.
   */
  async load(user: string, signal?: AbortSignal): Promise<void> {
    const generation = ++this.generation;
    this.user = user;
    this.pending = {};
    this.changed.clear();
    let account: Record<string, unknown>;
    try {
      const answer = await unwrap(
        api.GET("/user/{user_name}/settings", {
          params: { path: { user_name: user } },
          signal,
        }),
      );
      account = answer.values ?? {};
    } catch {
      return;
    }
    if (generation !== this.generation || signal?.aborted) {
      return;
    }
    for (const name of NAMES) {
      this.take(name, account);
    }
    this.emit();
    void this.send();
  }

  private take<K extends SettingName>(name: K, account: Record<string, unknown>): void {
    // a change made here while the answer was on its way stays
    if (this.changed.has(name)) {
      return;
    }
    const { name: key, check } = SETTINGS[name];
    if (Object.hasOwn(account, key)) {
      // a value this version does not know is left alone, here and there
      const value = check(account[key]);
      if (value !== undefined) {
        this.values = withValue(this.values, name, value);
        writeStored(name, value);
      }
      return;
    }
    const stored = readStored(name);
    if (stored !== undefined) {
      this.pending = { ...this.pending, [name]: stored };
    }
  }

  /** Stop following the account: nothing more is saved to it. */
  leave(): void {
    this.generation++;
    this.user = null;
    this.pending = {};
    this.changed.clear();
  }

  /**
   * Logging out: every setting back to its default, this browser's copies
   * removed, and nothing of it, nor any change still waiting, sent.
   */
  reset(): void {
    this.leave();
    this.values = DEFAULTS;
    for (const name of NAMES) {
      writeStored(name, DEFAULTS[name]);
    }
    this.emit();
  }

  // One request at a time: what changes meanwhile goes in the next one, so
  // a slow older request never overwrites a newer choice. A failed save is
  // not repeated; the choice holds in this browser.
  private async send(): Promise<void> {
    const user = this.user;
    const names = Object.keys(this.pending) as SettingName[];
    if (this.sending || user === null || names.length === 0) {
      return;
    }
    const batch = this.pending;
    this.pending = {};
    this.sending = true;
    try {
      await api.PUT("/user/{user_name}/settings", {
        params: { path: { user_name: user } },
        body: {
          values: Object.fromEntries(
            names.map((name) => [SETTINGS[name].name, batch[name]]),
          ),
        },
      });
    } catch {
      // not saved to the account
    } finally {
      this.sending = false;
    }
    void this.send();
  }

  private emit(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }
}

const SettingsContext = createContext<SettingsStore | null>(null);

/** Holds the settings; read from this browser's copy when it is mounted. */
export function SettingsProvider({ children }: { children: ReactNode }) {
  const [store] = useState(() => new SettingsStore());
  return <SettingsContext value={store}>{children}</SettingsContext>;
}

export function useSettingsStore(): SettingsStore {
  const store = useContext(SettingsContext);
  if (!store) {
    throw new Error("useSettingsStore outside of SettingsProvider");
  }
  return store;
}

/** One setting, and the way to change it. */
export function useSetting<K extends SettingName>(
  name: K,
): [Settings[K], (next: Settings[K]) => void] {
  const store = useSettingsStore();
  const values = useSyncExternalStore(store.subscribe, store.get);
  return [values[name], (next) => store.set(name, next)];
}
