// Manual only (never in npm test): write the My Stars guide for a few sample charts with each model and save the
// outputs, to compare quality, speed and cost. Real API calls (purpose 'prompt_eval', caps and kill switch apply).
//   node --env-file=.env scripts/evalStarsGuide.mjs --out=<folder> [--models=a,b] [--lang=si] [--only=1]
// Sample births are made up (not real people).
import { writeFileSync, mkdirSync } from 'node:fs';
import { computeChart } from '../src/services/astro/chart.js';
import { buildGuideInput, cleanGuide, guideModelOptions } from '../src/services/horoscopeGuideService.js';
import { generateJson } from '../src/services/geminiService.js';
import { horoscopeGuideResponseSchema, horoscopeGuideZod } from '../src/services/schemas/horoscopeGuide.js';
import { PROMPT_VERSION } from '../src/services/prompts/horoscopeGuide.v1.js';
import { db } from '../src/db.js';

const arg = (n, d) => process.argv.find((a) => a.startsWith(`--${n}=`))?.split('=')[1] ?? d;
const out = arg('out', 'stars-eval');
const lang = arg('lang', 'si');
const models = arg('models', guideModelOptions().join(',')).split(',');
const only = arg('only', null);

const COLOMBO = { lat: 6.9271, lon: 79.8612, timezone: 'Asia/Colombo' };
const KANDY = { lat: 7.2906, lon: 80.6337, timezone: 'Asia/Colombo' };
const CASES = [
  {
    id: 1,
    date: { year: 1995, month: 6, day: 10 },
    time: { hour: 14, minute: 30 },
    acc: 'exact',
    place: COLOMBO,
    situation: 'working',
  },
  {
    id: 2,
    date: { year: 2001, month: 11, day: 23 },
    time: { hour: 5, minute: 10 },
    acc: 'about',
    place: KANDY,
    situation: 'studying',
  },
  {
    id: 3,
    date: { year: 1978, month: 2, day: 3 },
    time: null,
    acc: 'unknown',
    place: COLOMBO,
    situation: 'self_employed',
  },
];

const { data: bands } = await db()
  .from('age_groups')
  .select('id, key')
  .eq('active', true)
  .order('sort_order');
mkdirSync(out, { recursive: true });
const summary = [];
for (const c of CASES.filter((x) => !only || String(x.id) === only)) {
  const chart = computeChart({ date: c.date, time: c.time, timeAccuracy: c.acc, place: c.place });
  const user = {
    id: null,
    preferred_language: lang,
    age_group_id: bands[Math.min(c.id, bands.length - 1)]?.id,
    life_situation: c.situation,
    country: 'LK',
  };
  const input = await buildGuideInput(user, chart);
  writeFileSync(`${out}/case${c.id}-features.json`, JSON.stringify(input.features, null, 2));
  for (const model of models) {
    const t0 = Date.now();
    let usage = { input: 0, output: 0, cost: 0 };
    const r = await generateJson({
      purpose: 'prompt_eval',
      model,
      systemPrompt: input.systemPrompt,
      userContent: input.userContent,
      responseSchema: horoscopeGuideResponseSchema,
      zodSchema: horoscopeGuideZod,
      promptVersion: PROMPT_VERSION,
      timeoutMs: 180_000,
      onUsage: (u) =>
        (usage = {
          input: usage.input + u.input,
          output: usage.output + u.output,
          cost: usage.cost + u.cost,
        }),
    });
    const secs = ((Date.now() - t0) / 1000).toFixed(1);
    const line = { case: c.id, model, ok: r.ok, reason: r.ok ? null : r.reason, secs, ...usage };
    summary.push(line);
    console.log(JSON.stringify(line));
    if (r.ok)
      writeFileSync(
        `${out}/case${c.id}-${model}.json`,
        JSON.stringify(cleanGuide(r.data, input.features, input.categories), null, 2),
      );
  }
}
writeFileSync(`${out}/summary.json`, JSON.stringify(summary, null, 2));
