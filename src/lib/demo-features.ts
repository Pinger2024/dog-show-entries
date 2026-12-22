/**
 * What is on the demo but not live yet - the ONE owner.
 *
 * A finished screen that is waiting on an answer from Mandy or Michael ships
 * with its code but stays out of sight on the live site, so the demo and live
 * never drift apart again (by 22 Dec 2026 the demo was 114 commits ahead).
 *
 * To put one live: delete its line here and the check at each place that asks.
 * The demo turns them all on with NEXT_PUBLIC_DEMO_FEATURES=on (.env.demo); the
 * live site never sets it. The variable is read at BUILD time in the browser.
 */
export const DEMO_FEATURES = {
  /** "Start from a previous schedule" / "Same classes as" - Mandy 8469: breed
   *  order, and whether CC breeds are ticked only when asked. */
  copyClasses: 'Set up an all-breed show from an earlier schedule',
  /** Mandy 8408: refunds, a withdrawn dog entered again, late postal entries. */
  lateEntryCharge: 'An extra charge on entries made after a date',
  /** The live list has not been loaded - Michael's word needed first. */
  clubsToContact: 'Clubs to contact',
} as const;

export type DemoFeature = keyof typeof DEMO_FEATURES;

export function demoFeatureOn(_feature: DemoFeature): boolean {
  return process.env.NEXT_PUBLIC_DEMO_FEATURES === 'on';
}
