// Row colours for the dasha list, after the traditional graha colours (Ravi copper/orange, Chandra white,
// Kuja red, Budha green, Guru yellow, Sikuru white → soft rose so it differs from Chandra, Shani blue/black,
// Rahu smoky grey, Ketu brown). Light tints keep dark text readable (WCAG AA); dark mode uses deep tints.
// Full class names are written out so Tailwind keeps them.
export const GRAHA_ROW = {
  sun: 'bg-orange-100 dark:bg-orange-950/60',
  moon: 'bg-slate-50 dark:bg-slate-800/60',
  mars: 'bg-red-100 dark:bg-red-950/60',
  mercury: 'bg-green-100 dark:bg-green-950/60',
  jupiter: 'bg-yellow-100 dark:bg-yellow-950/60',
  venus: 'bg-rose-50 dark:bg-rose-950/50',
  saturn: 'bg-blue-100 dark:bg-blue-950/60',
  rahu: 'bg-zinc-200 dark:bg-zinc-800/70',
  ketu: 'bg-stone-200 dark:bg-stone-800/70',
};
// Stronger tint for the maha dasha header row.
export const GRAHA_HEAD = {
  sun: 'bg-orange-200 dark:bg-orange-900/70',
  moon: 'bg-slate-200 dark:bg-slate-700/70',
  mars: 'bg-red-200 dark:bg-red-900/70',
  mercury: 'bg-green-200 dark:bg-green-900/70',
  jupiter: 'bg-yellow-200 dark:bg-yellow-900/70',
  venus: 'bg-rose-200 dark:bg-rose-900/60',
  saturn: 'bg-blue-200 dark:bg-blue-900/70',
  rahu: 'bg-zinc-300 dark:bg-zinc-700/80',
  ketu: 'bg-stone-300 dark:bg-stone-700/80',
};
// Small dot (same hue, solid).
export const GRAHA_DOT = {
  sun: 'bg-orange-500',
  moon: 'bg-slate-300',
  mars: 'bg-red-600',
  mercury: 'bg-green-600',
  jupiter: 'bg-yellow-400',
  venus: 'bg-rose-300',
  saturn: 'bg-blue-700',
  rahu: 'bg-zinc-500',
  ketu: 'bg-stone-600',
};
