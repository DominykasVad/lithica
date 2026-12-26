import { type PerPage, useSetting } from "@/app/settings";

export { PER_PAGE_CHOICES, type PerPage } from "@/app/settings";

/** How the library lists results, a setting (src/app/settings.tsx). */
export function usePerPage(): [PerPage, (next: PerPage) => void] {
  return useSetting("perPage");
}
