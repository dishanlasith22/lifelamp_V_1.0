import { unwrap } from './errors.js';

const PAGE = 1000; // Supabase's default "Max rows": one request never returns more than this.

/**
 * Reads every row of a query page by page. `build()` must return a fresh, ordered query each call
 * (PostgREST caps a single response at max-rows, so a plain select silently drops the rest).
 * @param {() => any} build
 */
export async function selectAll(build) {
  const out = [];
  for (let from = 0; ; from += PAGE) {
    const rows = unwrap(await build().range(from, from + PAGE - 1)) ?? [];
    out.push(...rows);
    if (rows.length < PAGE) return out;
  }
}
