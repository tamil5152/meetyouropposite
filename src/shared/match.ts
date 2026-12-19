import { differences } from "./cards.ts";

export interface Person { gid: string; lang: string; answers: string; since: number }

/** Waiting times (ms) at which the search gets less picky. */
export const STEPS = [5_000, 10_000, 15_000];

/**
 * How good a match two people are right now, or -1 if they should keep waiting.
 * The longer of the two waits decides how picky to be, so whoever has waited
 * 15 seconds is matched with the next person who arrives.
 */
export function score(a: Person, b: Person, now: number): number {
  if (a.gid === b.gid) return -1;
  const wait = now - Math.min(a.since, b.since);
  const diff = differences(a.answers, b.answers).length;
  const sameLang = a.lang === b.lang;
  if (wait < STEPS[0] && (diff < 2 || !sameLang)) return -1;
  if (wait < STEPS[1] && !sameLang) return -1;
  if (wait < STEPS[2] && diff < 1) return -1;
  return diff * 2 + (sameLang ? 3 : 0);
}
