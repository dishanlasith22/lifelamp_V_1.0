// My Stars, job matching: rules only, no AI, free. Numbers in jobMatchConfig.js.
// Input is what is already saved: chart trait ratings, the career-guess result and the chat-learned traits.
import { GRAHA_FIELDS } from './careerConfig.js';
import { JOB_MATCH, WORK_STYLES } from './jobMatchConfig.js';
import { TRAIT_KEYS, traitMeta } from './traits.js';

/**
 * Keys the chat may save as real-life traits: work styles + the chart trait keys. "travel" is both (liking travel
 * is the same either way): it is saved once and treated as a work style.
 */
export const LIFE_TRAIT_KEYS = [...new Set([...WORK_STYLES, ...TRAIT_KEYS])];

const pct = (x) => Math.round(100 * x);
const sum = (xs) => xs.reduce((t, x) => t + x, 0);

/** Part 1: chart traits against the job's needed traits. */
function traitPart(job, ratings, life) {
  const rows = Object.entries(job.traits ?? {})
    .filter(([k]) => ratings.has(k))
    .map(([k, w]) => {
      const rating = ratings.get(k);
      const lifeValue = life.get(k)?.value ?? 0;
      return {
        trait: k,
        weight: Number(w),
        rating,
        tendency: traitMeta(k).tendency,
        fit: (rating - 1) / 4,
        gap:
          (rating <= JOB_MATCH.gapRating || lifeValue <= -JOB_MATCH.lifeCancelsGap) &&
          lifeValue < JOB_MATCH.lifeCancelsGap,
      };
    });
  if (!rows.length) return { score: null, rows };
  const score = pct(sum(rows.map((r) => r.weight * r.fit)) / sum(rows.map((r) => r.weight)));
  return { score, rows: rows.sort((a, b) => b.weight - a.weight || a.rating - b.rating) };
}

/** Part 2: the 10 career methods. Each available method counts by its agreement %. */
function methodPart(job, career) {
  const jobFields = new Set(job.fields ?? []);
  const hits = (g) => (GRAHA_FIELDS[g] ?? []).filter((f) => jobFields.has(f));
  const rows = (career?.methods ?? [])
    .filter((m) => m.available)
    .map((m) => {
      const main = hits(m.graha);
      const second = (m.secondary ?? []).flatMap(hits);
      const match = main.length ? JOB_MATCH.methodMain : second.length ? JOB_MATCH.methodSecondary : 0;
      return {
        key: m.key,
        graha: m.graha,
        agreement: m.agreement ?? 50,
        match,
        fields: [...new Set(main.length ? main : second)],
      };
    });
  if (!rows.length) return { score: null, matched: 0, available: 0, rows };
  const w = sum(rows.map((r) => r.agreement));
  return {
    score: w ? pct(sum(rows.map((r) => r.agreement * r.match)) / w) : 0,
    matched: rows.filter((r) => r.match > 0).length,
    available: rows.length,
    rows,
  };
}

/** Part 3: what the chat learned (likes / dislikes of kinds of work, traits shown in real life). */
function lifePart(job, life) {
  const styles = new Set(job.work_styles ?? []);
  const rows = [];
  for (const [k, t] of life) {
    if (WORK_STYLES.includes(k)) {
      if (styles.has(k)) rows.push({ trait: k, kind: 'style', value: t.value, weight: JOB_MATCH.styleWeight });
    } else if (job.traits?.[k]) {
      rows.push({ trait: k, kind: 'trait', value: t.value, weight: Number(job.traits[k]) });
    }
  }
  if (!rows.length) return { score: null, rows };
  const score = pct(0.5 + (0.5 * sum(rows.map((r) => (r.weight * r.value) / 2))) / sum(rows.map((r) => r.weight)));
  return { score, rows };
}

/**
 * Match one job.
 * @param {object} job job_profiles row (key, traits, fields, work_styles)
 * @param {{ratings: Map<string,number>, career: object|null, life: Map<string,{value:number}>}} me
 */
export function matchJob(job, me) {
  const traits = traitPart(job, me.ratings, me.life);
  const methods = methodPart(job, me.career);
  const life = lifePart(job, me.life);
  const parts = { traits, methods, life };
  const used = Object.entries(JOB_MATCH.weights).filter(([k]) => parts[k].score !== null);
  const w = sum(used.map(([, x]) => x));
  const total = w ? Math.round(sum(used.map(([k, x]) => parts[k].score * x)) / w) : null;
  return {
    key: job.key,
    total,
    parts,
    gaps: traits.rows.filter((r) => r.gap).map((r) => r.trait),
  };
}

/** Every job, best first (jobs with no score last). */
export function rankJobs(jobs, me) {
  return jobs
    .map((j) => matchJob(j, me))
    .sort((a, b) => (b.total ?? -1) - (a.total ?? -1) || a.key.localeCompare(b.key));
}

/**
 * Topics for gap lessons. Gap traits are taken by need (job weight, summed over jobs), then weakest first; each
 * trait gives its first unused topic, then a second round gives second topics, until `limit`.
 * @param {object[]} matches matchJob results (with parts.traits.rows)
 * @param {Record<string,string[]>} map trait → topic keys
 * @param {Set<string>} usable active topics not already fed from elsewhere
 */
export function gapTopics(matches, map, usable, limit) {
  const need = new Map();
  for (const m of matches) {
    for (const r of m.parts.traits.rows) {
      if (!r.gap || r.tendency) continue;
      const cur = need.get(r.trait) ?? { trait: r.trait, weight: 0, rating: r.rating };
      cur.weight += r.weight;
      need.set(r.trait, cur);
    }
  }
  const order = [...need.values()].sort((a, b) => b.weight - a.weight || a.rating - b.rating);
  const out = [];
  for (let round = 0; round < 2; round++) {
    for (const g of order) {
      if (out.length >= limit) return out;
      const k = (map[g.trait] ?? []).filter((t) => usable.has(t))[round];
      if (k && !out.includes(k)) out.push(k);
    }
  }
  return out;
}
