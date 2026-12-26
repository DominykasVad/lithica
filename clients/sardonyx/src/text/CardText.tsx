import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import Markdown, { type Components } from "react-markdown";
import rehypeSanitize from "rehype-sanitize";
import { cn } from "@/lib/utils";
import {
  archivedImages,
  htmlAsText,
  imagesAsText,
  isWebUrl,
  linksWithUrl,
  MACRO_CLASS,
  macros,
  SANITIZE_SCHEMA,
  splitMacros,
} from "./rehype";
import { StyledFrame } from "./StyledFrame";
import { needsFrame } from "./styled";

/**
 * The ways card text can be shown, in the switch's order: Readable
 * (sanitised Markdown, HTML as its text), Styled (the card's HTML and CSS
 * as written, in a sandboxed frame) and Source (the text as written). A
 * mode is one entry here and one renderer below.
 */
export const TEXT_MODES = [
  { id: "readable", label: "Readable" },
  { id: "styled", label: "Styled" },
  { id: "source", label: "Source" },
] as const;

export type TextMode = (typeof TEXT_MODES)[number]["id"];

const STORAGE_KEY = "sardonyx.cardText";
const DEFAULT: TextMode = "readable";
// what the setting was called before, read as the mode it is now
const RENAMED: Record<string, TextMode> = { formatted: "readable", plain: "source" };

function isMode(value: string | null): value is TextMode {
  return TEXT_MODES.some((one) => one.id === value);
}

function stored(): TextMode {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    return isMode(value) ? value : (RENAMED[value ?? ""] ?? DEFAULT);
  } catch {
    // storage may be blocked
    return DEFAULT;
  }
}

/** The choice of this browser, kept in localStorage. */
export function useTextMode(): [TextMode, (next: TextMode) => void] {
  const [mode, setMode] = useState<TextMode>(stored);
  const choose = (next: TextMode) => {
    setMode(next);
    try {
      if (next === DEFAULT) {
        localStorage.removeItem(STORAGE_KEY);
      } else {
        localStorage.setItem(STORAGE_KEY, next);
      }
    } catch {
      // not kept; it lasts as long as the page
    }
  };
  return [mode, choose];
}

const TextModeContext = createContext<TextMode>(DEFAULT);

/** The mode every CardText inside shows its text in. */
export function TextModeProvider({
  mode,
  children,
}: {
  mode: TextMode;
  children: ReactNode;
}) {
  return <TextModeContext value={mode}>{children}</TextModeContext>;
}

/** The current card text mode from TextModeProvider. */
export function useCurrentTextMode(): TextMode {
  return useContext(TextModeContext);
}

export type CardImageMap = ReadonlyMap<string, string>;

export const EMPTY_IMAGE_MAP: CardImageMap = new Map();

const CardImageMapContext = createContext<CardImageMap>(EMPTY_IMAGE_MAP);

/** Archived and referenced images of the current card, keyed by card-text URL. */
export function CardImageMapProvider({
  images,
  children,
}: {
  images: CardImageMap;
  children: ReactNode;
}) {
  return <CardImageMapContext value={images}>{children}</CardImageMapContext>;
}

/** The current card's archived-image map (empty on version views and lorebooks). */
export function useCardImageMap(): CardImageMap {
  return useContext(CardImageMapContext);
}

// the order matters: what the sanitiser would drop is made text first,
// mapped images are rewritten before imagesAsText turns the rest to text,
// and the macros' spans come after sanitize, which would take their classes
function rehypePluginsFor(images: CardImageMap) {
  return [
    htmlAsText,
    [archivedImages, images] as const,
    imagesAsText,
    linksWithUrl,
    [rehypeSanitize, SANITIZE_SCHEMA] as const,
    macros,
  ];
}

const COMPONENTS: Components = {
  a({ href, children }) {
    // only http(s) links are left as links (linksWithUrl); checked again
    return href && isWebUrl(href) ? (
      <a href={href} target="_blank" rel="noopener noreferrer nofollow ugc">
        {children}
      </a>
    ) : (
      children
    );
  },
};

// Markdown's elements, readable without a typography plugin. A line break
// in a paragraph is kept: cards are written line by line.
const MARKDOWN_CLASS = cn(
  "flex flex-col gap-3",
  "[&_p]:whitespace-pre-line",
  "[&_a]:text-link [&_a]:underline",
  "[&_em]:italic [&_strong]:font-semibold",
  "[&_ul]:list-disc [&_ul]:pl-6 [&_ol]:list-decimal [&_ol]:pl-6",
  "[&_blockquote]:border-l-2 [&_blockquote]:pl-4 [&_blockquote]:text-muted-foreground",
  "[&_code]:font-mono [&_code]:text-[0.875em] [&_pre]:overflow-x-auto [&_pre]:whitespace-pre-wrap",
  "[&_h1]:font-semibold [&_h1]:text-xl",
  "[&_h2]:font-semibold [&_h2]:text-lg",
  "[&_h3]:font-semibold [&_h4]:font-semibold [&_h5]:font-semibold [&_h6]:font-semibold",
  "[&_hr]:border-border",
  "[&_img]:h-auto [&_img]:max-w-full",
);

/** Text with its macros styled, every character as it is. */
export function WithMacros({ text }: { text: string }) {
  return splitMacros(text).map((piece, i) =>
    i % 2 ? (
      // biome-ignore lint/suspicious/noArrayIndexKey: the pieces of one text, in order
      <span key={i} data-macro="" className={MACRO_CLASS}>
        {piece}
      </span>
    ) : (
      piece
    ),
  );
}

function ReadableText({
  text,
  className,
  images,
}: {
  text: string;
  className?: string;
  images: CardImageMap;
}) {
  const plugins = useMemo(() => rehypePluginsFor(images), [images]);
  return (
    <div
      data-text="readable"
      className={cn("max-w-[75ch] break-words", MARKDOWN_CLASS, className)}
    >
      <Markdown rehypePlugins={plugins as never} components={COMPONENTS}>
        {text}
      </Markdown>
    </div>
  );
}

export const COPY_FEEDBACK_MS = 2_000;

/**
 * Copy button for Source blocks: copies text verbatim (macros and line ends
 * intact), announces "Copied" briefly, and reports refused or unavailable
 * clipboard access.
 */
export function CopyTextButton({ text, label }: { text: string; label: string }) {
  const [status, setStatus] = useState<"idle" | "copied" | "unavailable" | "refused">(
    "idle",
  );
  const [seenText, setSeenText] = useState(text);
  if (text !== seenText) {
    setSeenText(text);
    if (status !== "idle") {
      setStatus("idle");
    }
  }

  useEffect(() => {
    if (status !== "copied") {
      return;
    }
    const timer = window.setTimeout(() => setStatus("idle"), COPY_FEEDBACK_MS);
    return () => window.clearTimeout(timer);
  }, [status]);

  const copy = async () => {
    const clipboard =
      typeof navigator !== "undefined" ? navigator.clipboard : undefined;
    if (!clipboard || typeof clipboard.writeText !== "function") {
      setStatus("unavailable");
      return;
    }
    try {
      await clipboard.writeText(text);
      setStatus("copied");
    } catch {
      setStatus("refused");
    }
  };

  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      {status === "unavailable" ? (
        <span role="status" className="text-destructive text-xs">
          Clipboard unavailable here
        </span>
      ) : status === "refused" ? (
        <span role="status" className="text-destructive text-xs">
          Could not copy to clipboard
        </span>
      ) : (
        <span role="status" className="sr-only">
          {status === "copied" ? "Copied" : ""}
        </span>
      )}
      <button
        type="button"
        aria-label={label}
        onClick={() => {
          void copy();
        }}
        className="inline-flex min-h-10 cursor-pointer items-center rounded-md border border-control-border bg-card px-2.5 text-foreground text-sm hover:bg-accent hover:text-accent-foreground focus-visible:outline-2 focus-visible:outline-ring md:h-6 md:min-h-0 md:text-xs"
      >
        {status === "copied" ? "Copied" : "Copy"}
      </button>
    </span>
  );
}

/**
 * Text of a card, as the browser's choice says: readable (Markdown, sanitised,
 * HTML as its text, reading width), Styled (sandboxed frame) or Source
 * (monospace full-width code block, every character as written).
 */
export function CardText({ text, className }: { text: string; className?: string }) {
  const mode = useContext(TextModeContext);
  const images = useCardImageMap();
  if (mode === "source") {
    return (
      <pre
        data-text="source"
        className="m-0 w-full whitespace-pre-wrap wrap-anywhere rounded-md border border-border bg-card px-3 py-2.5 font-mono text-card-foreground text-xs leading-relaxed"
      >
        <code className="font-[inherit]">
          <WithMacros text={text} />
        </code>
      </pre>
    );
  }
  if (mode === "styled" && needsFrame(text)) {
    return <StyledFrame text={text} className={className} />;
  }
  return <ReadableText text={text} className={className} images={images} />;
}

/** The switch between the modes of card text. */
export function TextModeSwitch({
  mode,
  onChange,
  compact = false,
}: {
  mode: TextMode;
  onChange(next: TextMode): void;
  compact?: boolean;
}) {
  if (compact) {
    return (
      // biome-ignore lint/a11y/useSemanticElements: a group of toggle buttons, not a form's fieldset
      <div
        role="group"
        aria-label="Card text"
        className="inline-flex overflow-hidden rounded-md border border-control-border"
      >
        {TEXT_MODES.map((one, i) => (
          <button
            key={one.id}
            type="button"
            aria-pressed={mode === one.id}
            onClick={() => onChange(one.id)}
            className={cn(
              "min-h-10 px-2.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset md:h-6 md:min-h-0 md:text-xs",
              i > 0 && "border-control-border border-l",
              mode === one.id
                ? "bg-primary font-semibold text-primary-foreground"
                : "bg-card text-foreground hover:bg-muted",
            )}
          >
            {one.label}
          </button>
        ))}
      </div>
    );
  }
  return (
    // biome-ignore lint/a11y/useSemanticElements: a group of toggle buttons, not a form's fieldset
    <div role="group" aria-label="Card text" className="flex rounded-lg border p-0.5">
      {TEXT_MODES.map((one) => (
        <button
          key={one.id}
          type="button"
          aria-pressed={mode === one.id}
          onClick={() => onChange(one.id)}
          className={cn(
            "rounded-md px-3 py-1 text-sm",
            mode === one.id
              ? "bg-accent font-semibold text-accent-foreground"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          {one.label}
        </button>
      ))}
    </div>
  );
}

/** Splits example messages into the dialogues their `<START>` lines begin. */
export function examples(text: string): string[] {
  return text
    .split(/^[ \t]*<START>[ \t]*$/im)
    .map((one) => one.replace(/^\n+|\n+$/g, ""))
    .filter((one) => one.trim());
}
