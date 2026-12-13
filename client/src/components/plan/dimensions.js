// Shared look for the six dimensions (Objective 4). Literal class names so Tailwind keeps them.
export const DIMENSION_ORDER = ['language', 'thinking', 'attitude', 'knowledge', 'skills', 'values'];

export const DIM_STYLE = {
  language: {
    bar: 'bg-sky-500',
    chip: 'bg-sky-100 text-sky-900 dark:bg-sky-900/40 dark:text-sky-100',
    border: 'border-s-sky-500',
    hex: '#0ea5e9',
  },
  thinking: {
    bar: 'bg-violet-500',
    chip: 'bg-violet-100 text-violet-900 dark:bg-violet-900/40 dark:text-violet-100',
    border: 'border-s-violet-500',
    hex: '#8b5cf6',
  },
  attitude: {
    bar: 'bg-amber-500',
    chip: 'bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-100',
    border: 'border-s-amber-500',
    hex: '#f59e0b',
  },
  knowledge: {
    bar: 'bg-emerald-500',
    chip: 'bg-emerald-100 text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-100',
    border: 'border-s-emerald-500',
    hex: '#10b981',
  },
  skills: {
    bar: 'bg-rose-500',
    chip: 'bg-rose-100 text-rose-900 dark:bg-rose-900/40 dark:text-rose-100',
    border: 'border-s-rose-500',
    hex: '#f43f5e',
  },
  values: {
    bar: 'bg-teal-500',
    chip: 'bg-teal-100 text-teal-900 dark:bg-teal-900/40 dark:text-teal-100',
    border: 'border-s-teal-500',
    hex: '#14b8a6',
  },
};

/** Flowchart columns: the life story from what's done, to now, to next steps, to the horizon. */
export const COLUMNS = ['done', 'now', 'next', 'horizon'];
export const columnOf = (status) =>
  status === 'completed' ? 'done' : status === 'active' ? 'now' : status === 'horizon' ? 'horizon' : 'next';

/** Nodes of one column, ordered by dimension then template order. */
export function sortNodes(nodes) {
  return [...nodes].sort(
    (a, b) =>
      DIMENSION_ORDER.indexOf(a.dimension) - DIMENSION_ORDER.indexOf(b.dimension) ||
      a.sortOrder - b.sortOrder,
  );
}
