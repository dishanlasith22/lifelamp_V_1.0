// One-off: writes src/i18n/<lang>.json for the 17 non-priority languages from coreTranslations.mjs,
// merging into any existing file (existing keys win, so machine/native translations are kept).
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { CORE, toNested } from './coreTranslations.mjs';

const merge = (base, extra) => {
  for (const [k, v] of Object.entries(extra)) {
    if (v && typeof v === 'object') base[k] = merge(base[k] ?? {}, v);
    else if (base[k] === undefined) base[k] = v;
  }
  return base;
};

for (const [lang, values] of Object.entries(CORE)) {
  const file = new URL(`../src/i18n/${lang}.json`, import.meta.url);
  const existing = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
  writeFileSync(file, JSON.stringify(merge(existing, toNested(values)), null, 2) + '\n');
}
console.log(`Wrote ${Object.keys(CORE).length} language files`);
