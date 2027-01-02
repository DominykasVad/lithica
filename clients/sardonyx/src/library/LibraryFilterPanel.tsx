import { useId } from "react";
import { Select } from "@/components/Select";
import {
  type LibraryFilterName,
  type LibraryFilterValues,
  type MediaType,
  readLibraryFilters,
  type Safety,
  writeLibraryFilter,
} from "@/search/libraryFilters";
import { CardFilter } from "./CardFilter";

const TYPE_OPTIONS: readonly [MediaType, string][] = [
  ["image", "Images"],
  ["animation", "Animations"],
  ["video", "Videos"],
];

const SAFETY_OPTIONS: readonly [Safety, string][] = [
  ["safe", "Safe"],
  ["sketchy", "Sketchy"],
  ["unsafe", "Unsafe"],
];

/**
 * The Library filters (Type, Safety and, with the cards module, Card). They read the search line and write
 * into it: changing one replaces only the tokens it owns, and is a new search.
 */
export function LibraryFilterPanel({
  query,
  hasCards,
  onChange,
}: {
  query: string;
  hasCards: boolean;
  onChange(next: string): void;
}) {
  const id = useId();
  const filters = readLibraryFilters(query);
  const set = <Name extends LibraryFilterName>(
    filter: Name,
    value: LibraryFilterValues[Name] | null,
  ) => onChange(writeLibraryFilter(query, filter, value));

  const typeValue =
    filters.type.state === "custom"
      ? "custom"
      : filters.type.state === "set"
        ? filters.type.value
        : "";
  const safetyValue =
    filters.safety.state === "custom"
      ? "custom"
      : filters.safety.state === "set"
        ? filters.safety.value
        : "";

  return (
    <aside
      aria-label="Library filters"
      className="grid grid-cols-[62px_minmax(0,1fr)] items-center gap-x-2 gap-y-1.5 py-2.5"
    >
      <h2 className="col-span-full font-semibold text-[13px] text-foreground">
        Filters
      </h2>
      <label htmlFor={`${id}-type`} className="text-muted-foreground">
        Type
      </label>
      <Select
        id={`${id}-type`}
        value={typeValue}
        onChange={(event) => {
          const value = event.target.value;
          if (value !== "custom") {
            set("type", value ? (value as MediaType) : null);
          }
        }}
        wrapperClassName="block w-full"
        className="h-10 bg-background text-base md:h-7 md:text-xs"
      >
        {filters.type.state === "custom" ? (
          <option value="custom" disabled>
            Custom
          </option>
        ) : null}
        <option value="">Any</option>
        {TYPE_OPTIONS.map(([value, label]) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </Select>
      <label htmlFor={`${id}-safety`} className="text-muted-foreground">
        Safety
      </label>
      <Select
        id={`${id}-safety`}
        value={safetyValue}
        onChange={(event) => {
          const value = event.target.value;
          if (value !== "custom") {
            set("safety", value ? (value as Safety) : null);
          }
        }}
        wrapperClassName="block w-full"
        className="h-10 bg-background text-base md:h-7 md:text-xs"
      >
        {filters.safety.state === "custom" ? (
          <option value="custom" disabled>
            Custom
          </option>
        ) : null}
        <option value="">Any</option>
        {SAFETY_OPTIONS.map(([value, label]) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </Select>
      {hasCards ? (
        <CardFilter control={filters.card} onChange={(card) => set("card", card)} />
      ) : null}
    </aside>
  );
}
