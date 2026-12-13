// Build-time machine translation of missing UI strings (CLAUDE.md 2C): en.json is the source.
// Uses the server's Gemini key from server/.env (never shipped to the client bundle).
// Usage: npm run i18n:translate -w client [-- --lang=hi]
// Existing strings are never overwritten, so native-speaker fixes are kept.
import { readFileSync, writeFileSync } from 'node:fs';
import { loadAll, unflatten, placeholders, I18N_DIR } from './i18nUtils.mjs';

const envFile = new URL('../../server/.env', import.meta.url);
const env = Object.fromEntries(
  readFileSync(envFile, 'utf8')
    .split(/\r?\n/)
    .map((l) => l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*(#.*)?$/))
    .filter(Boolean)
    .map((m) => [m[1], m[2]]),
);
const KEY = env.GEMINI_API_KEY;
const MODEL = env.GEMINI_MODEL_CHAT;
if (!KEY || !MODEL) {
  console.error('Set GEMINI_API_KEY and GEMINI_MODEL_CHAT in server/.env first.');
  process.exit(1);
}

const NAMES = {
  si: 'Sinhala',
  ta: 'Tamil',
  hi: 'Hindi',
  bn: 'Bengali',
  ur: 'Urdu',
  ar: 'Arabic',
  es: 'Spanish',
  pt: 'Portuguese',
  fr: 'French',
  zh: 'Simplified Chinese',
  ja: 'Japanese',
  ko: 'Korean',
  vi: 'Vietnamese',
  th: 'Thai',
  id: 'Indonesian',
  ms: 'Malay',
  fil: 'Filipino',
  ru: 'Russian',
  de: 'German',
};

const only = process.argv.find((a) => a.startsWith('--lang='))?.split('=')[1];
const all = loadAll();
const en = all.en;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Free Gemini keys allow ~15 requests a minute: pace calls and wait out 429/5xx (up to 6 tries).
const PACE_MS = 4500;
let last = 0;

async function translate(lang, batch, attempt = 1) {
  await sleep(Math.max(0, last + PACE_MS - Date.now()));
  last = Date.now();
  const prompt = `Translate the JSON values from English to ${NAMES[lang]} for a mobile app UI called LifeLamp.
Rules: keep keys unchanged; keep {{placeholders}} exactly; keep "LifeLamp", "Pi", "Pi Browser" and "AI" untranslated;
short, natural, friendly wording; respond with JSON only.
${JSON.stringify(batch)}`;
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': KEY },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: { responseMimeType: 'application/json', temperature: 0.2 },
      }),
    },
  );
  if ((res.status === 429 || res.status >= 500) && attempt < 6) {
    const text = await res.text();
    const wait = Number(text.match(/retry in ([\d.]+)s/)?.[1] ?? 20) * 1000 + 1000;
    console.log(`  ${res.status}: waiting ${Math.round(wait / 1000)} s (try ${attempt + 1}/6)`);
    await sleep(wait);
    return translate(lang, batch, attempt + 1);
  }
  if (!res.ok) throw new Error(`Gemini ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const data = await res.json();
  try {
    return JSON.parse(data.candidates[0].content.parts[0].text);
  } catch {
    if (attempt < 6) return translate(lang, batch, attempt + 1);
    throw new Error('Gemini returned invalid JSON');
  }
}

for (const lang of Object.keys(all).filter((l) => l !== 'en' && (!only || l === only))) {
  const have = all[lang];
  const missing = Object.fromEntries(Object.entries(en).filter(([k]) => !(k in have)));
  const keys = Object.keys(missing);
  if (!keys.length) continue;
  console.log(`${lang}: translating ${keys.length} strings…`);
  for (let i = 0; i < keys.length; i += 60) {
    const batch = Object.fromEntries(keys.slice(i, i + 60).map((k) => [k, missing[k]]));
    const out = await translate(lang, batch);
    for (const [k, v] of Object.entries(out)) {
      if (k in batch && typeof v === 'string' && placeholders(v) === placeholders(en[k])) have[k] = v;
    }
    // Save after every batch so an interrupted run keeps its progress.
    writeFileSync(new URL(`${lang}.json`, I18N_DIR), JSON.stringify(unflatten(have), null, 2) + '\n');
  }
}
console.log('Done. Run npm run i18n:check -w client to verify.');
