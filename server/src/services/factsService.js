// Reference facts for catalog articles (admin request, Dec 2026: articles full of correct, current numbers).
// Before an article is written, its title is looked up on English Wikipedia (free, no key) and the introduction plus
// the sentences with figures go into the prompt. A model alone gives few numbers, old ones, or wrong ones.
// DECISION: Wikipedia instead of a paid web search: about 40,000 titles, and only facts are used, never its wording.
// Only the public article title and its sub category are sent. A failed lookup never stops an article: the prompt then
// allows only figures the model is certain of.
import { logger } from '../logger.js';

const API = 'https://en.wikipedia.org/w/api.php';
const TIMEOUT_MS = 8000;
const INTRO_CHARS = 1800;
const FACT_CHARS = 4000;
const MAX_PAGES = 2;
const GOOD_SCORE = 3.4; // a page this close needs no second search
const MIN_SCORE = 2.4;
const MAX_WAIT_MS = 65_000;

let fetcher = (...a) => fetch(...a);
/** Tests replace the network. */
export const setFactsFetch = (fn) => {
  fetcher = fn;
};
let gapMs = 1000;
let sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** Tests skip the waiting. */
export const setFactsPace = (gap, fn) => {
  gapMs = gap;
  sleep = fn;
};

const STOP = new Set(
  'a an and are as at by for from how in into is it its of on or the their to vs what when where which who why with your you'.split(
    ' ',
  ),
);
const words = (s) =>
  String(s ?? '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 1 && !STOP.has(w))
    .map((w) => (w.length > 3 ? w.replace(/(ies|es|s)$/, '') : w));

// DECISION: one request at a time with a short pause, and the wait Wikipedia asks for on 429: its limits for programs
// without an account are low. A batch job of 100 titles needs a few minutes more; it is written in the background.
let queue = Promise.resolve();
function query(params) {
  const run = queue.then(() => request(params));
  queue = run.catch(() => {}).then(() => sleep(gapMs));
  return run;
}

async function request(params) {
  const url = `${API}?${new URLSearchParams({ action: 'query', format: 'json', formatversion: '2', ...params })}`;
  for (let attempt = 1; ; attempt++) {
    const res = await fetcher(url, {
      headers: { 'User-Agent': 'EducationalArticleFacts/1.0', Accept: 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.status === 429 && attempt < 3) {
      const asked = Number(res.headers?.get?.('retry-after')) * 1000;
      await sleep(Math.min(MAX_WAIT_MS, asked > 0 ? asked : 10_000 * attempt));
      continue;
    }
    if (!res.ok) throw new Error(`wikipedia ${res.status}`);
    const data = await res.json();
    if (data.error) throw new Error(`wikipedia ${data.error.code}`);
    return data.query?.pages ?? [];
  }
}

const search = (q, limit) =>
  query({
    generator: 'search',
    gsrsearch: q.slice(0, 280),
    gsrlimit: String(limit),
    prop: 'extracts|pageprops',
    ppprop: 'disambiguation',
    exintro: '1',
    explaintext: '1',
    exlimit: String(limit),
  });

/** How well a page fits: its name inside the title counts most, then the title's words in its introduction. */
export function scorePage(page, title, subcategory) {
  if (page.pageprops && 'disambiguation' in page.pageprops) return 0;
  const name = words(page.title);
  const want = new Set(words(title));
  if (!name.length || !want.size) return 0;
  const intro = new Set(words(page.extract).concat(name));
  const share = (list, set) => (list.length ? list.filter((w) => set.has(w)).length / list.length : 0);
  return (
    2 * share(name, want) +
    2 * share([...want], intro) +
    share(words(subcategory), intro) -
    0.05 * (page.index ?? 1)
  );
}

/**
 * The most useful sentences with figures: recent years, measures and money first, then back in page order (a long
 * page would otherwise give only its first chapter).
 */
export function factSentences(text, max = FACT_CHARS) {
  const body = String(text ?? '').split(
    /\n=+ ?(?:See also|References|Notes|Further reading|External links)/,
  )[0];
  const all = [];
  for (const line of body.split('\n')) {
    if (line.startsWith('=')) continue;
    for (const s of line.split(/(?<=[a-z0-9)%"][.!])\s+(?=[A-Z])/)) {
      const t = s.trim();
      if (t.length < 30 || t.length > 320 || !/\d/.test(t)) continue;
      const weight =
        (/\b202\d\b/.test(t) ? 3 : 0) +
        (/%|percent|million|billion|trillion|\bkm|kilomet|\bmet(re|er)s?\b|tonnes|[$€£]/i.test(t) ? 2 : 0) +
        (/\b(built|founded|invented|discovered|designed|workers|soldiers|labou?rers|bricks|died|population)\b/i.test(
          t,
        )
          ? 2
          : 0) +
        (/largest|longest|highest|first|oldest|most|record|average/i.test(t) ? 1 : 0);
      all.push({ t, weight, at: all.length });
    }
  }
  let used = 0;
  return all
    .sort((a, b) => b.weight - a.weight || a.at - b.at)
    .filter(({ t }) => (used + t.length > max ? false : ((used += t.length), true)))
    .sort((a, b) => a.at - b.at)
    .map(({ t }) => t);
}

/**
 * Reference text for one title, or null when nothing fits.
 * @returns {Promise<{ pages: string[], text: string } | null>}
 */
export async function findFacts({ title, subcategory }) {
  try {
    // "Italy: The Boot of Europe" is about Italy; "What Is Inflation?" about inflation.
    const main = title
      .split(/: | – | - /)[0]
      .replace(/^(what|who|why|how|when|where) (is|are|was|were|do|does|did) /i, '');
    const rank = (pages) =>
      [...new Map(pages.map((p) => [p.pageid, p])).values()]
        .map((p) => ({
          ...p,
          score: Math.max(scorePage(p, title, subcategory), scorePage(p, main, subcategory)),
        }))
        .filter((p) => p.score >= MIN_SCORE)
        .sort((a, b) => b.score - a.score);
    let found = await search(main, 4);
    let best = rank(found);
    if ((best[0]?.score ?? 0) < GOOD_SCORE) {
      found = found.concat(await search(`${title} ${subcategory ?? ''}`, 4));
      best = rank(found);
    }
    best = best.slice(0, MAX_PAGES);
    if (!best.length) return null;
    // Full text of the best page only (one request per page); the second page gives its introduction.
    const [full] = await query({ pageids: String(best[0].pageid), prop: 'extracts', explaintext: '1' });
    const parts = best.map((p, i) => {
      const intro = String(p.extract ?? '');
      const facts = i ? [] : factSentences(String(full?.extract ?? '').slice(intro.length));
      return `[${p.title}]\n${intro.slice(0, INTRO_CHARS)}${facts.length ? `\nMore figures:\n- ${facts.join('\n- ')}` : ''}`;
    });
    return { pages: best.map((p) => p.title), text: parts.join('\n\n') };
  } catch (err) {
    logger.warn({ err: err.message }, 'article facts: lookup failed, writing without them');
    return null;
  }
}
