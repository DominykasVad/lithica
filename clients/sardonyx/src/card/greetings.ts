/**
 * What a card's greetings are called, by their place in the card from 0:
 * empty ones count, so a greeting has the same name everywhere.
 */

/** The first message is at 0, the alternate greetings follow. */
export function greetingName(place: number): string {
  return place === 0 ? "Greeting #1 (Main)" : `Greeting #${place + 1}`;
}

/** The group-only greetings count on their own. */
export function groupGreetingName(place: number): string {
  return `Group greeting #${place + 1}`;
}
