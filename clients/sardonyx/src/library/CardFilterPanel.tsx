import { useId, useState } from "react";
import { Select } from "@/components/Select";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  type Control,
  type FilterName,
  type FilterValues,
  FORMATS,
  type Format,
  type Lorebook,
  readFilters,
  SPECS,
  type Spec,
  writeFilter,
} from "@/search/cardFilters";

function Custom({ control }: { control: Control<unknown> }) {
  return control.state === "custom" ? (
    <span className="w-fit rounded bg-macro px-1 font-normal text-[11px] text-macro-foreground">
      custom
    </span>
  ) : null;
}

/** A compact row text field that writes its filter on blur or Enter. */
function TextFilter({
  label,
  control,
  shown,
  placeholder,
  type = "text",
  onCommit,
}: {
  label: string;
  control: Control<unknown>;
  shown: string;
  placeholder: string;
  type?: "text" | "number";
  onCommit(text: string): void;
}) {
  const id = useId();
  const [text, setText] = useState(shown);
  // the query text changed elsewhere: show what it says now
  const [was, setWas] = useState(shown);
  if (shown !== was) {
    setWas(shown);
    setText(shown);
  }
  const commit = () => {
    if (text !== shown) {
      onCommit(text);
    }
  };
  return (
    <>
      <label htmlFor={id} className="text-muted-foreground">
        {label}
      </label>
      <div className="flex min-w-0 flex-col gap-1">
        <Input
          id={id}
          type={type}
          min={type === "number" ? 0 : undefined}
          placeholder={control.state === "custom" ? "custom" : placeholder}
          value={text}
          onChange={(event) => setText(event.target.value)}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              commit();
            }
          }}
          className="h-10 bg-background px-2 text-base shadow-none md:h-7 md:text-xs dark:bg-background"
        />
        <Custom control={control} />
      </div>
    </>
  );
}

function Choices<T extends string>({
  legend,
  control,
  options,
  labels,
  onChange,
}: {
  legend: string;
  control: Control<T[]>;
  options: readonly T[];
  labels: Record<T, string>;
  onChange(next: T[]): void;
}) {
  const id = useId();
  const chosen = control.state === "set" ? control.value : [];
  return (
    <>
      <span className="text-muted-foreground">{legend}</span>
      {/* biome-ignore lint/a11y/useSemanticElements: compact horizontal row inside the filters grid */}
      <div
        role="group"
        aria-label={legend}
        className="flex min-h-10 flex-wrap items-center gap-x-2.5 gap-y-1 md:min-h-[22px]"
      >
        {options.map((option) => (
          <div key={option} className="flex items-center gap-1">
            <Checkbox
              id={`${id}-${option}`}
              checked={chosen.includes(option)}
              onCheckedChange={(checked) =>
                onChange(
                  options.filter((one) =>
                    one === option ? checked === true : chosen.includes(one),
                  ),
                )
              }
            />
            <Label
              htmlFor={`${id}-${option}`}
              className="font-normal text-sm md:text-xs"
            >
              {labels[option]}
            </Label>
          </div>
        ))}
        <Custom control={control} />
      </div>
    </>
  );
}

const SPEC_LABELS: Record<Spec, string> = { v1: "V1", v2: "V2", v3: "V3" };
const FORMAT_LABELS: Record<Format, string> = { png: "PNG", charx: "CHARX" };
const LOREBOOK_OPTIONS: readonly [Lorebook, string][] = [
  ["yes", "With lorebook"],
  ["no", "Without"],
];

/**
 * The card filters. They read the query text and write into it: changing
 * one replaces only the tokens it owns, and is a new search.
 */
export function CardFilterPanel({
  query,
  onChange,
}: {
  query: string;
  onChange(next: string): void;
}) {
  const id = useId();
  const filters = readFilters(query);
  const set = <Name extends FilterName>(
    filter: Name,
    value: FilterValues[Name] | null,
  ) => onChange(writeFilter(query, filter, value));

  const lorebookValue =
    filters.lorebook.state === "custom"
      ? "custom"
      : filters.lorebook.state === "set"
        ? filters.lorebook.value
        : "";

  return (
    <aside
      aria-label="Card filters"
      className="grid grid-cols-[62px_minmax(0,1fr)] items-center gap-x-2 gap-y-1.5 py-2.5"
    >
      <h2 className="col-span-full font-semibold text-[13px] text-foreground">
        Filters
      </h2>
      <TextFilter
        label="Creator"
        placeholder="any"
        control={filters.creator}
        shown={filters.creator.state === "set" ? filters.creator.value : ""}
        onCommit={(text) => set("creator", text.trim() ? text : null)}
      />
      <Choices
        legend="Spec"
        control={filters.spec}
        options={SPECS}
        labels={SPEC_LABELS}
        onChange={(next) => set("spec", next)}
      />
      <Choices
        legend="File"
        control={filters.format}
        options={FORMATS}
        labels={FORMAT_LABELS}
        onChange={(next) => set("format", next)}
      />
      <label htmlFor={`${id}-lorebook`} className="text-muted-foreground">
        Lorebook
      </label>
      <Select
        id={`${id}-lorebook`}
        value={lorebookValue}
        onChange={(event) => {
          const value = event.target.value;
          if (value !== "custom") {
            set("lorebook", value === "yes" || value === "no" ? value : null);
          }
        }}
        wrapperClassName="block w-full"
        className="h-10 bg-background text-base md:h-7 md:text-xs"
      >
        {filters.lorebook.state === "custom" ? (
          <option value="custom" disabled>
            Custom
          </option>
        ) : null}
        <option value="">Any</option>
        {LOREBOOK_OPTIONS.map(([value, label]) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </Select>
      <TextFilter
        label="Greetings"
        placeholder="at least"
        type="number"
        control={filters.greetings}
        shown={filters.greetings.state === "set" ? String(filters.greetings.value) : ""}
        onCommit={(text) => {
          const count = Number.parseInt(text, 10);
          set("greetings", Number.isFinite(count) && count > 0 ? count : null);
        }}
      />
    </aside>
  );
}
