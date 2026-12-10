/**
 * The default discount off a club's card processing fees on its settlement
 * statement — the ONE owner. The admin "new statement" form starts from it and
 * `adminInvoices.issue/preview/supersede` fall back to it when no discount is
 * sent.
 *
 * NO discount by default (Mandy 2026-12-10, 8513: "I wouldn't reduce the 20p,
 * permanent either, as a discount"; Michael agreed the same night). Until then
 * every statement took 20p per card payment off the club's card fees. The
 * discount stays an INPUT on each statement, so an admin can still give one
 * deliberately, and past statements keep whatever they were issued with.
 */
export const DEFAULT_STATEMENT_DISCOUNT = {
  mode: 'perTransaction',
  value: 0,
  label: 'Remi discount',
} as const satisfies { mode: 'perTransaction' | 'percent' | 'fixed'; value: number; label: string };
