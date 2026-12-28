import { ArrowLeft, ChevronLeft, ChevronRight, Search } from "lucide-react";
import { RadioGroup as RadioGroupPrimitive } from "radix-ui";
import {
  type ReactNode,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { NSFW_CARD_NAME, useIsNsfwHidden, useIsNsfwNamesHidden } from "@/app/nsfw";
import { ApiErrorMessage } from "@/components/ApiErrorMessage";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { AskedCard } from "./askTags";
import { CardPicture, useCardPictures } from "./CardPictures";
import { TagFields } from "./TagFields";
import {
  type Choice,
  fieldsOf,
  isNsfw,
  move,
  showCard,
  showTogether,
  skipped,
} from "./tagChoice";

// the narrowest a card gets in the row of cards, and the space between two
const CARD_WIDTH = 144;
const CARD_GAP = 8;

/** With more tags than this, there is a box to find one. */
export const SEARCH_ABOVE = 30;

interface ShownCard {
  id: number;
  name: string;
  creator: string;
  tagCount: number;
  url: string | undefined;
  covered: boolean;
}

/** The files whose tags are not known here, in a line. */
function Unreadable({ names }: { names: readonly string[] }) {
  if (!names.length) {
    return null;
  }
  const more = names.length - 2;
  const listed =
    more > 1 ? `${names.slice(0, 2).join(", ")} and ${more} more` : names.join(", ");
  return (
    <p className="break-words text-sm text-warn">
      The tags of {listed} can't be read here: the site adds them all.
    </p>
  );
}

/** Small pictures of the cards with their names, on at most two lines. */
function CardRow({
  cards,
  onMore,
  moreRef,
}: {
  cards: readonly ShownCard[];
  onMore(): void;
  moreRef: React.Ref<HTMLButtonElement>;
}) {
  const list = useRef<HTMLUListElement>(null);
  const [columns, setColumns] = useState(5);
  useLayoutEffect(() => {
    const element = list.current;
    if (!element) {
      return;
    }
    const measure = () => {
      if (element.clientWidth) {
        setColumns(
          Math.max(
            1,
            Math.floor((element.clientWidth + CARD_GAP) / (CARD_WIDTH + CARD_GAP)),
          ),
        );
      }
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const places = columns * 2;
  const shown = cards.length > places ? cards.slice(0, places - 1) : cards;
  return (
    <ul
      ref={list}
      aria-label="Cards"
      className="grid shrink-0"
      style={{
        gap: CARD_GAP,
        gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
      }}
    >
      {shown.map((card) => (
        <li key={card.id} className="flex min-w-0 items-center gap-2">
          <CardPicture url={card.url} covered={card.covered} className="h-12 w-9" />
          <span className="line-clamp-2 min-w-0 break-words text-xs">{card.name}</span>
        </li>
      ))}
      {shown.length < cards.length ? (
        <li>
          <Button
            ref={moreRef}
            type="button"
            variant="outline"
            className="h-12 w-full"
            onClick={onMore}
          >
            {cards.length - shown.length} more
          </Button>
        </li>
      ) : null}
    </ul>
  );
}

/** Every card, in place of the fields: choosing one shows its tags. */
function AllCards({
  cards,
  onChoose,
  onBack,
}: {
  cards: readonly ShownCard[];
  onChoose(at: number): void;
  onBack(): void;
}) {
  return (
    <div className="flex min-h-48 flex-1 flex-col gap-2">
      <Button
        type="button"
        variant="ghost"
        autoFocus
        className="h-10 self-start md:h-9"
        onClick={onBack}
      >
        <ArrowLeft />
        Back to the tags
      </Button>
      <ul
        aria-label="All cards"
        className="grid min-h-0 flex-1 grid-cols-3 content-start gap-2 overflow-y-auto overscroll-contain p-1 md:grid-cols-6"
      >
        {cards.map((card, at) => (
          <li key={card.id} className="min-w-0">
            <button
              type="button"
              onClick={() => onChoose(at)}
              className="flex w-full cursor-pointer flex-col gap-1 rounded-md border bg-card p-1.5 text-left outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
            >
              <CardPicture
                url={card.url}
                covered={card.covered}
                className="aspect-3/4 w-full"
              />
              <span className="w-full truncate font-medium text-xs">{card.name}</span>{" "}
              <span className="text-[11px] text-muted-foreground">
                {card.tagCount} {card.tagCount === 1 ? "tag" : "tags"}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The one card shown: its picture, name, creator and place among the others. */
function OneCard({
  card,
  at,
  count,
  children,
}: {
  card: ShownCard;
  at: number;
  count: number;
  children?: ReactNode;
}) {
  return (
    <section
      aria-label="Card"
      className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2"
    >
      <CardPicture url={card.url} covered={card.covered} className="h-20 w-[60px]" />
      <div aria-live="polite" className="flex min-w-0 flex-1 basis-40 flex-col">
        <span className="line-clamp-2 break-words font-semibold">{card.name}</span>
        {card.creator ? (
          <span className="truncate text-muted-foreground text-sm">
            by {card.creator}
          </span>
        ) : null}
        {count > 1 ? (
          <span className="text-muted-foreground text-xs">
            card {at + 1} of {count}
          </span>
        ) : null}
      </div>
      {children}
    </section>
  );
}

const MODE_CLASS =
  "h-10 flex-1 cursor-pointer rounded px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring data-[state=checked]:bg-background data-[state=checked]:font-medium data-[state=checked]:shadow-xs md:h-8 md:flex-none";

function LinkedPicturesOption({
  checked,
  onChange,
  linkedNames,
  totalCards,
}: {
  checked: boolean;
  onChange(checked: boolean): void;
  linkedNames: readonly string[];
  totalCards: number;
}) {
  const id = useId();
  if (!linkedNames.length) {
    return null;
  }
  const detail =
    linkedNames.length === 1
      ? linkedNames[0]
      : `${linkedNames.length} of ${totalCards} cards have some`;
  return (
    <div className="flex shrink-0 items-start gap-2 rounded-md border bg-muted/40 px-3 py-2">
      <Checkbox
        id={id}
        checked={checked}
        onCheckedChange={(value) => onChange(value === true)}
        className="mt-0.5"
      />
      <div className="flex min-w-0 flex-col">
        <Label htmlFor={id} className="font-medium text-sm">
          Download linked pictures into Lithica
        </Label>
        <span className="truncate text-muted-foreground text-xs">{detail}</span>
      </div>
    </div>
  );
}

function linkedCardNames(
  asked: readonly AskedCard[],
  choice: Choice | null,
  areNamesHidden: (post: { nsfw: boolean }) => boolean,
): string[] {
  return asked
    .filter((card) => card.hasLinkedPictures)
    .map((card) => {
      const inChoice = choice?.cards.find((one) => one.id === card.id);
      const nsfw = card.nsfw || (choice && inChoice ? isNsfw(choice, inChoice) : false);
      return areNamesHidden({ nsfw }) ? NSFW_CARD_NAME : card.name;
    });
}

function PicturesOnly({
  asked,
  unreadable,
  downloadLinkedPictures,
  onDownloadChange,
  onUpload,
  onCancel,
}: {
  asked: readonly AskedCard[];
  unreadable: readonly string[];
  downloadLinkedPictures: boolean;
  onDownloadChange(checked: boolean): void;
  onUpload(skip: Map<number, string[]>, downloadLinkedPictures: boolean): void;
  onCancel(): void;
}) {
  const [allCards, setAllCards] = useState(false);
  const isHidden = useIsNsfwHidden();
  const areNamesHidden = useIsNsfwNamesHidden();
  const more = useRef<HTMLButtonElement>(null);
  const focusMore = useRef(false);

  const linked = useMemo(() => asked.filter((card) => card.hasLinkedPictures), [asked]);
  const urls = useCardPictures(linked);
  const cards = linked.map((card): ShownCard => {
    const post = { nsfw: card.nsfw };
    const nameless = areNamesHidden(post);
    return {
      id: card.id,
      name: nameless ? NSFW_CARD_NAME : card.name,
      creator: nameless ? "" : card.creator,
      tagCount: 0,
      url: urls.get(card.id),
      covered: isHidden(post),
    };
  });
  const linkedNames = cards.map((card) => card.name);

  useLayoutEffect(() => {
    if (focusMore.current && more.current) {
      focusMore.current = false;
      more.current.focus();
    }
  });

  return (
    <>
      <Unreadable names={unreadable} />
      {allCards ? (
        <div className="flex min-h-48 flex-1 flex-col gap-2">
          <Button
            type="button"
            variant="ghost"
            autoFocus
            className="h-10 self-start md:h-9"
            onClick={() => {
              focusMore.current = true;
              setAllCards(false);
            }}
          >
            <ArrowLeft />
            Back
          </Button>
          <ul
            aria-label="All cards"
            className="grid min-h-0 flex-1 grid-cols-3 content-start gap-2 overflow-y-auto overscroll-contain p-1 md:grid-cols-6"
          >
            {cards.map((card) => (
              <li
                key={card.id}
                className="flex min-w-0 flex-col gap-1 rounded-md border bg-card p-1.5"
              >
                <CardPicture
                  url={card.url}
                  covered={card.covered}
                  className="aspect-3/4 w-full"
                />
                <span className="w-full truncate font-medium text-xs">{card.name}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : cards.length === 1 && cards[0] ? (
        <OneCard card={cards[0]} at={0} count={1} />
      ) : (
        <CardRow cards={cards} moreRef={more} onMore={() => setAllCards(true)} />
      )}
      <LinkedPicturesOption
        checked={downloadLinkedPictures}
        onChange={onDownloadChange}
        linkedNames={linkedNames}
        totalCards={asked.length}
      />
      <DialogFooter className="shrink-0 flex-row flex-wrap items-center justify-end">
        <DialogDescription className="min-w-0 flex-1 basis-64 text-xs">
          Linked pictures are saved in Lithica without changing the card&rsquo;s text.
        </DialogDescription>
        <Button
          type="button"
          variant="outline"
          className="h-10 md:h-9"
          onClick={onCancel}
        >
          Cancel
        </Button>
        <Button
          type="button"
          className="h-10 md:h-9"
          onClick={() => onUpload(new Map(), downloadLinkedPictures)}
        >
          Upload
        </Button>
      </DialogFooter>
    </>
  );
}

function Chooser({
  start,
  asked,
  unreadable,
  canArchive,
  downloadLinkedPictures,
  onDownloadChange,
  onUpload,
  onCancel,
}: {
  start: Choice;
  asked: readonly AskedCard[];
  unreadable: readonly string[];
  canArchive: boolean;
  downloadLinkedPictures: boolean;
  onDownloadChange(checked: boolean): void;
  onUpload(skip: Map<number, string[]>, downloadLinkedPictures: boolean): void;
  onCancel(): void;
}) {
  const [choice, setChoice] = useState(start);
  const [allCards, setAllCards] = useState(false);
  const [text, setText] = useState("");
  const isHidden = useIsNsfwHidden();
  const areNamesHidden = useIsNsfwNamesHidden();
  const more = useRef<HTMLButtonElement>(null);
  const nextCard = useRef<HTMLButtonElement>(null);
  // where the focus goes once what had it is gone
  const focusNext = useRef<"more" | "card" | null>(null);

  // the same list as long as the cards are the same: moving tags is not
  // a reason to make the pictures again
  const files = useMemo(
    () => asked.filter((one) => start.cards.some((card) => card.id === one.id)),
    [asked, start],
  );
  const urls = useCardPictures(files);
  const cards = choice.cards.map((card): ShownCard => {
    const file = files.find((one) => one.id === card.id);
    const post = { nsfw: file?.nsfw || isNsfw(choice, card) };
    const nameless = areNamesHidden(post);
    return {
      id: card.id,
      name: nameless ? NSFW_CARD_NAME : (file?.name ?? ""),
      creator: nameless ? "" : (file?.creator ?? ""),
      tagCount: card.tags.length,
      url: urls.get(card.id),
      covered: isHidden(post),
    };
  });

  useLayoutEffect(() => {
    const target = focusNext.current === "more" ? more : nextCard;
    if (focusNext.current && target.current) {
      focusNext.current = null;
      target.current.focus();
    }
  });

  const several = cards.length > 1;
  const single = !several || choice.mode === "single";
  const shown = single ? cards[choice.at] : undefined;
  const last = choice.at === cards.length - 1;
  const { on, out } = fieldsOf(choice);
  const searchable = on.length + out.length > SEARCH_ABOVE;

  // what is typed is about the tags in view: others start unfiltered
  const change = (next: (current: Choice) => Choice) => {
    setText("");
    setAllCards(false);
    setChoice(next);
  };
  const go = (at: number) => {
    if (at >= 0 && at < cards.length) {
      change((current) => showCard(current, at));
    }
  };

  return (
    <>
      {several || searchable ? (
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {several ? (
            <RadioGroupPrimitive.Root
              aria-label="Choose tags for"
              value={choice.mode}
              onValueChange={(mode) => {
                change((current) =>
                  mode === "single" ? showCard(current, 0) : showTogether(current),
                );
              }}
              className="flex shrink-0 gap-1 rounded-md bg-muted p-1 max-md:w-full"
            >
              <RadioGroupPrimitive.Item value="together" className={MODE_CLASS}>
                All cards together
              </RadioGroupPrimitive.Item>
              <RadioGroupPrimitive.Item value="single" className={MODE_CLASS}>
                One by one
              </RadioGroupPrimitive.Item>
            </RadioGroupPrimitive.Root>
          ) : null}
          {searchable && !allCards ? (
            <div className="relative min-w-48 flex-1">
              <Search
                aria-hidden
                className="absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
              />
              {/* 16 px, or iOS zooms in */}
              <Input
                type="text"
                inputMode="search"
                aria-label="Find a tag"
                placeholder="Find a tag"
                autoComplete="off"
                value={text}
                onChange={(event) => setText(event.target.value)}
                onKeyDown={(event) => {
                  // Escape empties the box first; the dialog closes on the next
                  if (event.key === "Escape") {
                    setText("");
                  }
                }}
                className="h-10 pl-8 text-base md:text-base"
              />
            </div>
          ) : null}
        </div>
      ) : null}
      <Unreadable names={unreadable} />
      {allCards ? (
        <AllCards
          cards={cards}
          onChoose={(at) => {
            focusNext.current = "card";
            go(at);
          }}
          onBack={() => {
            focusNext.current = "more";
            setAllCards(false);
          }}
        />
      ) : (
        <>
          {shown ? (
            <OneCard card={shown} at={choice.at} count={cards.length}>
              {several ? (
                <div className="flex gap-2 max-md:w-full">
                  {/* not `disabled`, which would lose the focus */}
                  <Button
                    type="button"
                    variant="outline"
                    aria-disabled={choice.at === 0}
                    className="h-10 aria-disabled:opacity-50 max-md:flex-1 md:h-9"
                    onClick={() => go(choice.at - 1)}
                  >
                    <ChevronLeft />
                    Previous card
                  </Button>
                  <Button
                    ref={nextCard}
                    type="button"
                    variant="outline"
                    aria-disabled={last}
                    className="h-10 aria-disabled:opacity-50 max-md:flex-1 md:h-9"
                    onClick={() => go(choice.at + 1)}
                  >
                    Next card
                    <ChevronRight />
                  </Button>
                </div>
              ) : null}
            </OneCard>
          ) : (
            <CardRow cards={cards} moreRef={more} onMore={() => setAllCards(true)} />
          )}
          <TagFields
            // another card starts at the top of its lists
            key={shown?.id ?? "together"}
            on={on}
            out={out}
            search={searchable ? text : ""}
            cardCount={single ? null : cards.length}
            onMove={(keys, toCard) =>
              setChoice((current) => move(current, keys, toCard))
            }
          />
        </>
      )}
      {canArchive ? (
        <LinkedPicturesOption
          checked={downloadLinkedPictures}
          onChange={onDownloadChange}
          linkedNames={linkedCardNames(asked, choice, areNamesHidden)}
          totalCards={asked.length}
        />
      ) : null}
      <DialogFooter className="shrink-0 flex-row flex-wrap items-center justify-end">
        <DialogDescription className="min-w-0 flex-1 basis-64 text-xs">
          New tags you leave out aren't created. The creator is always added.
        </DialogDescription>
        <Button
          type="button"
          variant="outline"
          className="h-10 md:h-9"
          onClick={onCancel}
        >
          Cancel
        </Button>
        <Button
          type="button"
          className="h-10 md:h-9"
          onClick={() =>
            onUpload(skipped(choice), canArchive && downloadLinkedPictures)
          }
        >
          {shown && !last ? "Use the same for the rest" : "Upload"}
        </Button>
      </DialogFooter>
    </>
  );
}

/**
 * Asked before cards are uploaded: which of their tags go on them. Tags the
 * site has start on the card, new ones left out. `onUpload` gets the names
 * left out by file; closing it any other way is `onCancel`.
 */
export function CardTagsDialog({
  cards,
  unreadable,
  choice,
  error,
  canArchive = false,
  retrying,
  onRetry,
  onUpload,
  onCancel,
  returnFocus,
}: {
  cards: readonly AskedCard[];
  /** names of card files whose tags could not be read here */
  unreadable: readonly string[];
  /** null: no tags to choose (when `error` is null), or lookup failed */
  choice: Choice | null;
  error: unknown;
  /** whether the user may archive linked pictures into Lithica */
  canArchive?: boolean;
  retrying: boolean;
  onRetry(): void;
  onUpload(skip: Map<number, string[]>, downloadLinkedPictures: boolean): void;
  onCancel(): void;
  /** the dialog is gone: put the focus back where it was opened from */
  returnFocus(): void;
}) {
  const [downloadLinkedPictures, setDownloadLinkedPictures] = useState(true);
  const areNamesHidden = useIsNsfwNamesHidden();
  const hasLinked = canArchive && cards.some((card) => card.hasLinkedPictures);
  const picturesOnly = choice === null && error === null;
  const count = choice ? choice.cards.length : cards.length;
  const title = picturesOnly
    ? "Linked pictures"
    : count === 1
      ? "Tags of this card"
      : `Tags of ${count} cards`;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) {
          onCancel();
        }
      }}
    >
      <DialogContent
        // a click beside it would throw the choice away
        onInteractOutside={(event) => event.preventDefault()}
        // Escape in a search box with text empties it (see there)
        onEscapeKeyDown={(event) => {
          if (event.target instanceof HTMLInputElement && event.target.value) {
            event.preventDefault();
          }
        }}
        // not on a button: the key that opened it could press that one too
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          (event.currentTarget as HTMLElement).focus();
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          returnFocus();
        }}
        className={
          choice
            ? "flex h-[calc(100dvh-1rem)] max-w-[calc(100%-1rem)] flex-col gap-3 overflow-y-auto p-4 sm:max-w-[min(820px,calc(100%-1rem))] md:h-[min(86dvh,44rem)] md:p-5"
            : "flex max-h-[86dvh] max-w-[calc(100%-1rem)] flex-col gap-3 overflow-y-auto p-4 sm:max-w-lg md:p-5"
        }
      >
        <DialogTitle className="shrink-0 pr-8">{title}</DialogTitle>
        {choice ? (
          <Chooser
            start={choice}
            asked={cards}
            unreadable={unreadable}
            canArchive={hasLinked}
            downloadLinkedPictures={downloadLinkedPictures}
            onDownloadChange={setDownloadLinkedPictures}
            onUpload={onUpload}
            onCancel={onCancel}
          />
        ) : picturesOnly ? (
          <PicturesOnly
            asked={cards}
            unreadable={unreadable}
            downloadLinkedPictures={downloadLinkedPictures}
            onDownloadChange={setDownloadLinkedPictures}
            onUpload={onUpload}
            onCancel={onCancel}
          />
        ) : (
          <>
            <DialogDescription>
              The site could not be asked which of these tags it has.
            </DialogDescription>
            <ApiErrorMessage error={error} />
            <Unreadable names={unreadable} />
            {hasLinked ? (
              <LinkedPicturesOption
                checked={downloadLinkedPictures}
                onChange={setDownloadLinkedPictures}
                linkedNames={linkedCardNames(cards, null, areNamesHidden)}
                totalCards={cards.length}
              />
            ) : null}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={onCancel}>
                Cancel
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => onUpload(new Map(), hasLinked && downloadLinkedPictures)}
              >
                Upload with all tags
              </Button>
              <Button type="button" aria-disabled={retrying} onClick={onRetry}>
                {retrying ? "Trying again…" : "Try again"}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
