/**
 * The Kennel & Progeny Groups page (regional shows): its one address and its
 * one name. The show menu, the reminders and every "see the groups" link use
 * this, so the page is called the same thing wherever a secretary meets it
 * (Mandy, 22 Dec 2026: "we need a way to make it really clear that's where
 * the secretary finds this").
 */
export const GROUPS_SECTION = {
  path: '/groups',
  label: 'Kennel & Progeny Groups',
} as const;

export function groupsHref(showId: string): string {
  return `/secretary/shows/${showId}${GROUPS_SECTION.path}`;
}
