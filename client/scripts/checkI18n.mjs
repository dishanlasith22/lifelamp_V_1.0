// Reports translation coverage and fails on keys missing from en or broken {{placeholders}}.
import { loadAll, placeholders } from './i18nUtils.mjs';

const all = loadAll();
const en = all.en;
const total = Object.keys(en).length;
let problems = 0;

for (const [lang, strings] of Object.entries(all).sort()) {
  if (lang === 'en') continue;
  const keys = Object.keys(strings);
  const extra = keys.filter((k) => !(k in en));
  const badVars = keys.filter((k) => k in en && placeholders(strings[k]) !== placeholders(en[k]));
  const covered = keys.length - extra.length;
  console.log(
    `${lang.padEnd(4)} ${String(Math.round((covered / total) * 100)).padStart(3)}%  (${covered}/${total})`,
  );
  for (const k of extra) console.log(`     ✗ not in en: ${k}`);
  for (const k of badVars) console.log(`     ✗ placeholders differ: ${k}`);
  problems += extra.length + badVars.length;
}
if (problems) {
  console.error(`\n${problems} problem(s) found`);
  process.exit(1);
}
console.log('\nOK: every key exists in en and placeholders match. Missing keys fall back to English.');
