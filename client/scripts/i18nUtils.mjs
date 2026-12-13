import { readFileSync, readdirSync } from 'node:fs';

export const I18N_DIR = new URL('../src/i18n/', import.meta.url);

/** Flatten nested JSON to { 'a.b.c': 'text' }. */
export function flatten(obj, prefix = '', out = {}) {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object') flatten(v, key, out);
    else out[key] = v;
  }
  return out;
}

export function unflatten(flat) {
  const out = {};
  for (const [path, v] of Object.entries(flat)) {
    const parts = path.split('.');
    let node = out;
    parts.slice(0, -1).forEach((p) => (node = node[p] ??= {}));
    node[parts.at(-1)] = v;
  }
  return out;
}

export const placeholders = (s) =>
  [...String(s).matchAll(/\{\{\s*(\w+)\s*\}\}/g)]
    .map((m) => m[1])
    .sort()
    .join(',');

export function loadAll() {
  const files = readdirSync(I18N_DIR).filter((f) => f.endsWith('.json'));
  return Object.fromEntries(
    files.map((f) => [
      f.replace('.json', ''),
      flatten(JSON.parse(readFileSync(new URL(f, I18N_DIR), 'utf8'))),
    ]),
  );
}
