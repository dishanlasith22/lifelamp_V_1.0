// Machine translation of the policy pages: client/src/legal/en.json → the other 19 languages.
// Usage: npm run legal:translate -w client [-- --lang=de,fr] [--gemini] [--fix]
//   default   Claude (ANTHROPIC_API_KEY): Sonnet for Sinhala and Tamil, Haiku for the rest
//   --gemini  Gemini (GEMINI_MODEL_CHAT) instead; it slips more often, so read the result
//   --fix     keep the texts that pass the checks, ask only for the others
// Sinhala is hand-written: it is translated only with --lang=si. Keys come from server/.env.
import { readFileSync, writeFileSync } from 'node:fs';
import { flatten } from './i18nUtils.mjs';

const env = Object.fromEntries(
  readFileSync(new URL('../../server/.env', import.meta.url), 'utf8')
    .split(/\r?\n/)
    .map((l) => l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*(#.*)?$/))
    .filter(Boolean)
    .map((m) => [m[1], m[2]]),
);
const flags = new Set(process.argv.slice(2));
const GEMINI = flags.has('--gemini');
const KEY = GEMINI ? env.GEMINI_API_KEY : env.ANTHROPIC_API_KEY;
if (!KEY) {
  console.error('Set the AI key in server/.env first.');
  process.exit(1);
}

const DIR = new URL('../src/legal/', import.meta.url);
const LANGS = 'si ta hi bn ur ar es pt fr zh ja ko vi th id ms fil ru de'.split(' ');
const only = process.argv
  .find((a) => a.startsWith('--lang='))
  ?.split('=')[1]
  .split(',');
const name = new Intl.DisplayNames(['en'], { type: 'language' });
const source = JSON.parse(readFileSync(new URL('en.json', DIR), 'utf8'));
const { updated, ...texts } = source;
const paths = Object.keys(flatten(texts));
const flat = flatten(texts);

/** The source again, with every text replaced (keeps the lists as lists). */
const rebuild = (node, tr, path = '') =>
  typeof node === 'string'
    ? tr[path]
    : Array.isArray(node)
      ? node.map((v, i) => rebuild(v, tr, `${path}.${i}`))
      : Object.fromEntries(
          Object.entries(node).map(([k, v]) => [k, rebuild(v, tr, path ? `${path}.${k}` : k)]),
        );

// A letter of any other script in a translation means the model slipped: that part is asked for again.
const SCRIPTS = {
  si: 'Sinhala',
  ta: 'Tamil',
  hi: 'Devanagari',
  bn: 'Bengali',
  ur: 'Arabic',
  ar: 'Arabic',
  zh: 'Han',
  ja: 'Han}\\p{Script=Hiragana}\\p{Script=Katakana',
  ko: 'Hangul',
  th: 'Thai',
  ru: 'Cyrillic',
};
const foreign = (lang) =>
  new RegExp(
    `[^\\P{L}\\p{Script=Latin}\\p{Script=Common}${SCRIPTS[lang] ? `\\p{Script=${SCRIPTS[lang]}}` : ''}]`,
    'u',
  );
const numbers = (s) => (s.match(/\p{Nd}+/gu) ?? []).map((n) => [...n].map((c) => digitValue(c)).join(''));
/** Every number of the English text must be there; "one" .. "six" may become digits, nothing else. */
const numbersDiffer = (en, out) => {
  const a = numbers(en);
  const b = numbers(out);
  return a.some((n) => !b.includes(n)) || b.some((n) => !a.includes(n) && Number(n) > 6);
};
/** Any script's decimal digit → 0-9 (each script's digits are ten code points in a row). */
function digitValue(c) {
  let zero = c.codePointAt(0);
  while (/\p{Nd}/u.test(String.fromCodePoint(zero - 1)) && c.codePointAt(0) - zero < 9) zero -= 1;
  return c.codePointAt(0) - zero;
}
const problem = (lang, en, out) => {
  if (typeof out !== 'string' || !out.trim()) return 'missing';
  if (foreign(lang).test(out)) return 'letters of another script';
  if (numbersDiffer(en, out)) return 'numbers differ';
  if (en.includes('{{date}}') !== out.includes('{{date}}')) return 'date placeholder';
  return null;
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let running = 0;
const MAX_CALLS = 8;
const usage = { in: 0, out: 0 };

function askClaude(lang, content) {
  return fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': KEY, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({
      model: ['si', 'ta'].includes(lang) ? 'claude-sonnet-5-5' : 'claude-haiku-5-5',
      max_tokens: 16000,
      output_config: { effort: 'low' },
      messages: [{ role: 'user', content }],
    }),
  });
}
let nextGemini = 0;
async function askGemini(text) {
  const now = Date.now();
  nextGemini = Math.max(now, nextGemini + 4500); // free keys: ~15 requests a minute
  await sleep(nextGemini - now);
  return fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${env.GEMINI_MODEL_CHAT}:generateContent`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': KEY },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text }] }],
        generationConfig: { responseMimeType: 'application/json' },
      }),
    },
  );
}

async function call(lang, keys, attempt = 1) {
  while (running >= MAX_CALLS) await sleep(200);
  running += 1;
  const prompt = `Translate these texts (privacy policy, terms and token policy of an app called LifeLamp) from English to ${lang === 'zh' ? 'Simplified Chinese' : name.of(lang)}.
Rules: the exact same meaning, nothing added, softened or left out ("may", "only", "not", numbers and days must stay right);
simple modern everyday language that an ordinary reader understands, polite form; no old literary words;
"tokens" are the app's credits; a "match" is another user you were matched with to give or get an item;
keep the numbers of headings and {{date}} exactly, with digits 0-9;
keep LifeLamp, Pi, Pi Network, My Stars, QR, AI, company names and web addresses in Latin letters;
write only in the script of the target language otherwise.
${lang === 'si' ? 'Page names: “What LifeLamp knows about me” = “LifeLamp මා ගැන දන්නා දේ”; Report = වාර්තා කරන්න; tokens = ටෝකන; terms = නියමයන්; privacy = පෞද්ගලිකත්වය.' : 'Translate the page name “What LifeLamp knows about me” the same way each time.'}
Answer with one JSON object only, with the same keys.
${JSON.stringify(Object.fromEntries(keys.map((k) => [k, flat[k]])))}`;
  let res;
  try {
    res = await (GEMINI ? askGemini(prompt) : askClaude(lang, prompt));
  } finally {
    running -= 1;
  }
  if (attempt > 5) throw new Error(`${lang}: gave up on ${keys.join(', ')}`);
  if (res.status === 429 || res.status >= 500) {
    await sleep(8000 * attempt);
    return call(lang, keys, attempt + 1);
  }
  if (!res.ok) throw new Error(`AI ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const data = await res.json();
  usage.in += data.usage?.input_tokens ?? data.usageMetadata?.promptTokenCount ?? 0;
  usage.out += data.usage?.output_tokens ?? data.usageMetadata?.candidatesTokenCount ?? 0;
  let out = {};
  try {
    const text = GEMINI
      ? data.candidates[0].content.parts[0].text
      : data.content.find((b) => b.type === 'text').text;
    out = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
  } catch {
    /* broken JSON: every text is asked for again */
  }
  const good = {};
  const again = [];
  for (const k of keys) {
    const why = problem(lang, flat[k], out[k]);
    if (why) {
      again.push(k);
      if (attempt > 2) console.log(`${lang} ${k}: ${why}: ${out[k]}`);
    } else good[k] = out[k];
  }
  return again.length ? { ...good, ...(await call(lang, again, attempt + 1)) } : good;
}

const SIZE = 25;
const results = await Promise.allSettled(
  LANGS.filter((l) => (only ? only.includes(l) : l !== 'si')).map(async (lang) => {
    const have = {};
    if (flags.has('--fix')) {
      const old = flatten(JSON.parse(readFileSync(new URL(`${lang}.json`, DIR), 'utf8')));
      for (const p of paths) if (!problem(lang, flat[p], old[p])) have[p] = old[p];
    }
    const todo = paths.filter((p) => !(p in have));
    const parts = [];
    for (let i = 0; i < todo.length; i += SIZE) parts.push(call(lang, todo.slice(i, i + SIZE)));
    const doc = rebuild(texts, Object.assign(have, ...(await Promise.all(parts))));
    writeFileSync(new URL(`${lang}.json`, DIR), JSON.stringify({ updated, ...doc }, null, 2) + '\n');
    console.log(`${lang}: done (${todo.length} translated)`);
  }),
);
const failed = results.filter((r) => r.status === 'rejected');
failed.forEach((r) => console.error(String(r.reason)));
console.log(`Tokens: ${usage.in} in, ${usage.out} out`);
process.exit(failed.length ? 1 : 0);
