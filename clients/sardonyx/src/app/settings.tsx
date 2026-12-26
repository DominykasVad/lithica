import {
  createContext,
  type ReactNode,
  useContext,
  useState,
  useSyncExternalStore,
} from "react";

/*
 * The viewer's settings: one list of them, and one store that holds them.
 * localStorage keeps this browser's copy, for the next visit and for use
 * without an account: one key each, the setting's name; the default is
 * kept by removing the key.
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

interface Setting<T> {
  /** the localStorage key */
  name: string;
  default: T;
  /** the value, if this is one the setting can have */
  check(value: unknown): T | undefined;
  /** the value of what localStorage holds, if it is one */
  fromStored(stored: string): T | undefined;
}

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
};

function withValue<K extends SettingName>(
  values: Settings,
  name: K,
  value: Settings[K],
): Settings {
  return { ...values, [name]: value };
}

/** The settings of this page: what is shown, and this browser's copy. */
export class SettingsStore {
  private values: Settings;
  private listeners = new Set<() => void>();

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

  /** A change made here: shown at once and kept in this browser. */
  set<K extends SettingName>(name: K, value: Settings[K]): void {
    this.values = withValue(this.values, name, value);
    writeStored(name, value);
    this.emit();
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
