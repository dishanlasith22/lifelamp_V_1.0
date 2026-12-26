// Manual check of the catalog article prompt on real titles (never part of npm test; calls the real AI, saves no article).
//   npm run eval:articles -w server -- [--model=claude-haiku-5-5] [--titles="Italy: The Boot of Europe|What Is Inflation?"] [--full]
// Prints, per title: words, figures, years, which figures are also in the reference facts, and rule breaks.
import { getConfig } from '../src/config.js';
import { db } from '../src/db.js';
import { buildGenerateRequest } from '../src/services/catalogArticleService.js';
import { generateJson } from '../src/services/geminiService.js';
import { PROMPT_VERSION } from '../src/services/prompts/articleGenerate.v2.js';
import { catalogArticleZod } from '../src/services/schemas/article.js';

const arg = (k) => process.argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
const full = process.argv.includes('--full');
const model = arg('model') ?? getConfig().articleModel;
const titles = (
  arg('titles') ??
  'The Great Wall of China|Italy: The Boot of Europe|What Is Inflation?|Inflation and Real Returns|Lifestyle Inflation'
).split('|');

const numbers = (s) => [...new Set((s.match(/\d[\d,.]*\d|\d/g) ?? []).map((n) => n.replace(/,/g, '')))];

console.log(`Article eval · ${PROMPT_VERSION} · ${model}\n`);
const run = async (title) => {
  const { data } = await db()
    .from('article_titles')
    .select('id')
    .eq('title', title)
    .is('article_id', null)
    .limit(1);
  if (!data?.length) return `## ${title}\nno pending title with this name\n`;
  const req = await buildGenerateRequest(data[0].id);
  if (req.status !== 'ready') return `## ${title}\n${req.status}\n`;
  const r = await generateJson({
    purpose: 'prompt_eval',
    model,
    systemPrompt: req.systemPrompt,
    userContent: req.userContent,
    responseSchema: req.responseSchema,
    zodSchema: catalogArticleZod,
    noThinking: true,
    timeoutMs: 60_000,
    promptVersion: PROMPT_VERSION,
  });
  if (!r.ok || r.data.insufficient_theory)
    return `## ${title}\nFAILED ${r.reason ?? 'refused'} ${r.status ?? ''}\n`;
  const a = r.data;
  const reference = req.userContent.split('<reference>')[1] ?? '';
  const inRef = new Set(numbers(reference));
  const found = numbers(a.body_md).filter((n) => n.length > 1);
  const notInRef = found.filter((n) => !inRef.has(n));
  const problems = [
    a.body_md.includes('?') && 'has a question mark',
    /^#{1,2} /m.test(a.body_md) && 'has a top heading',
    !/^### /m.test(a.body_md) && 'no sub-headings on their own line',
    / \d+ mi\b|\bmiles\b/.test(a.body_md) && 'not metric only',
  ].filter(Boolean);
  return [
    `## ${title}`,
    `words ${a.body_md.split(/\s+/).length} · figures ${found.length} · reference ${reference ? `yes (${found.length - notInRef.length} of them in it)` : 'NONE'}`,
    `not in the reference (check by hand): ${notInRef.join(' ') || '-'}`,
    `sources: ${a.source_refs.map((s) => `${s.title} / ${s.author_or_org} ${s.year ?? ''}`).join('; ')}`,
    ...(problems.length ? [`PROBLEMS: ${problems.join(', ')}`] : []),
    ...(full ? ['', a.body_md] : []),
    '',
  ].join('\n');
};
const out = await Promise.all(titles.map(run));
console.log(out.join('\n'));
