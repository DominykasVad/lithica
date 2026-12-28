/**
 * What a card's greetings are called, everywhere they are shown: by their
 * place in the card (from 0), empty ones counted.
 */

/** The first message is place 0, the alternate greetings follow it. */
export function greetingName(place: number): string {
  return place === 0 ? "Greeting #1 (Main)" : `Greeting #${place + 1}`;
}

/** A greeting only for group chats; these are counted on their own. */
export function groupGreetingName(place: number): string {
  return `Group greeting #${place + 1}`;
}
