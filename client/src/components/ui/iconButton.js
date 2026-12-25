// Round grey icon button of the top bar (bell, theme, profile): 40px circle, easy to tap.
export const ICON_BUTTON =
  'relative inline-flex size-10 items-center justify-center rounded-full bg-chip text-ink transition hover:brightness-95 dark:hover:brightness-125';

// Drop-down menus and pop-overs: 8px corners and a deep shadow, no border.
export const MENU_PANEL = 'rounded-2xl bg-card p-2 text-ink shadow-menu dark:ring-1 dark:ring-line';

// The same round button on the navy header: soft navy-white icon on a faint white circle. Phones: a 32px
// circle with an 18px icon; the invisible ::after keeps the tap area bigger (38 x 48px).
export const HEADER_ICON_BUTTON =
  "relative inline-flex size-8 items-center justify-center rounded-full bg-white/10 text-navy-soft transition hover:bg-white/20 sm:size-10 max-sm:after:absolute max-sm:after:-inset-x-[3px] max-sm:after:-inset-y-2 max-sm:after:content-[''] max-sm:[&>svg]:size-4.5";
