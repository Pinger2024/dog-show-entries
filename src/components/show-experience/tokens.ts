/* ============================================================
 * Show Experience (green) — plain, server-safe design tokens.
 *
 * Deliberately NOT 'use client'. kit.tsx (the presentational component
 * kit) is 'use client', which means anything importing a value from it
 * receives a client-reference proxy when that import happens inside a
 * Server Component — clsx/twMerge/cn then silently drop it, because the
 * proxy doesn't stringify the way a plain string does. That bug shipped
 * SE_H-less headings on every server-rendered page (homepage, about,
 * features, pricing, help, reviews, terms, privacy, for-secretaries, and
 * more) even though the source looked correct.
 *
 * Token-only values with no React/hooks/client dependencies live here
 * instead, so both Server and Client Components get the real string.
 * kit.tsx re-exports from this module for back-compat.
 * ============================================================ */

/* ─── SE_H ───────────────────────────────────────── */
/* The design's unoverridden heading recipe (H = { fontWeight: 800,
 * letterSpacing: -0.015em } under the "friendly"/Hanken Grotesk fontset).
 * Compose per-heading overrides on top, e.g. cn(SE_H, 'text-2xl'). */

export const SE_H = 'font-extrabold tracking-[-0.015em]';

// Shared "checked" state styling for the green-tick checkboxes used across
// the cart/sundry/declaration steps — each call site still supplies its own
// base size/rounding classes. The `[&_svg]:animate-in` tick (POLISH #7,
// 140ms scale-in) works for free here: Radix's Checkbox.Indicator only
// mounts the tick svg into the DOM once checked, so a plain entrance
// animation on it fires exactly on every check, no `data-state` gating
// needed. `duration-[140ms]` composes with tw-animate-css's `animate-in`
// the same way the shadcn dialog/dropdown already do in this codebase.
export const SE_CHECKED_CHECKBOX_CLASS =
  'data-[state=checked]:border-se-green data-[state=checked]:bg-se-green data-[state=checked]:text-white [&_svg]:animate-in [&_svg]:zoom-in-50 [&_svg]:duration-[140ms] motion-reduce:[&_svg]:animate-none';
