// Imports supabase/data/lifelamp_all_categories.txt into categories / subcategories / article_titles
// (tables from migration 0013). Safe to re-run: upserts by category code, sub code and (sub, position).
// Usage: npm run db:import-titles -w server [-- --file=path] [-- --check]   (needs server/.env)
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, '').split('=')));
const file = args.file || path.join(here, '../../supabase/data/lifelamp_all_categories.txt');
const checkOnly = 'check' in args;

const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY } = process.env;
if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
  console.error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required (server/.env).');
  process.exit(1);
}
const db = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });

/** Parses the text file into [{ code, name_en, name_si, subs: [{ code, name_en, name_si, titles: [] }] }]. */
export function parseCatalog(text) {
  const cats = [];
  const split = (s) => {
    const [en, ...si] = s.split(' | ');
    return { name_en: en.trim(), name_si: si.join(' | ').trim() || null };
  };
  text.split(/\r?\n/).forEach((line, i) => {
    let m;
    if ((m = line.match(/^CATEGORY (\d+): (.+)$/))) {
      cats.push({ code: m[1], ...split(m[2]), subs: [] });
    } else if ((m = line.match(/^ {2}SUB (\d+\.\d+): (.+)$/))) {
      if (!cats.length) throw new Error(`line ${i + 1}: SUB before any CATEGORY`);
      cats.at(-1).subs.push({ code: m[1], ...split(m[2]), titles: [] });
    } else if ((m = line.match(/^ {4}- (.+)$/))) {
      const sub = cats.at(-1)?.subs.at(-1);
      if (!sub) throw new Error(`line ${i + 1}: title before any SUB`);
      sub.titles.push(m[1].trim());
    } else if (line.trim()) {
      throw new Error(`line ${i + 1}: unrecognised line: ${line.slice(0, 80)}`);
    }
  });
  return cats;
}

async function must(promise, what) {
  const { data, error } = await promise;
  if (error) throw new Error(`${what}: ${error.message}`);
  return data;
}

async function count(table) {
  const { count: n, error } = await db.from(table).select('id', { count: 'exact', head: true });
  if (error || n == null) {
    throw new Error(`count ${table}: ${error?.message || 'table not found. Run migration 0013_title_catalog.sql first'}`);
  }
  return n;
}

async function main() {
  const cats = parseCatalog(readFileSync(file, 'utf8'));
  const subs = cats.flatMap((c) => c.subs);
  const titles = subs.reduce((n, s) => n + s.titles.length, 0);
  console.log(`File: ${cats.length} categories, ${subs.length} subcategories, ${titles} titles`);

  if (!checkOnly) {
    const catRows = await must(
      db.from('categories')
        .upsert(cats.map((c, i) => ({ code: c.code, name_en: c.name_en, name_si: c.name_si, sort_order: i + 1 })),
          { onConflict: 'code' })
        .select('id, code'),
      'upsert categories',
    );
    const catId = new Map(catRows.map((r) => [r.code, r.id]));

    const subRows = [];
    for (const c of cats) {
      c.subs.forEach((s, i) => subRows.push({
        category_id: catId.get(c.code), code: s.code, name_en: s.name_en, name_si: s.name_si, sort_order: i + 1,
      }));
    }
    const subIds = new Map();
    for (let i = 0; i < subRows.length; i += 500) {
      const rows = await must(
        db.from('subcategories').upsert(subRows.slice(i, i + 500), { onConflict: 'code' }).select('id, code'),
        'upsert subcategories',
      );
      rows.forEach((r) => subIds.set(r.code, r.id));
    }

    const titleRows = subs.flatMap((s) =>
      s.titles.map((title, i) => ({ subcategory_id: subIds.get(s.code), title, sort_order: i + 1 })));
    for (let i = 0; i < titleRows.length; i += 1000) {
      await must(
        db.from('article_titles').upsert(titleRows.slice(i, i + 1000), { onConflict: 'subcategory_id,sort_order' }),
        'upsert article_titles',
      );
      process.stdout.write(`\rTitles: ${Math.min(i + 1000, titleRows.length)}/${titleRows.length}`);
    }
    console.log();
  }

  const db_ = { categories: await count('categories'), subcategories: await count('subcategories'),
    article_titles: await count('article_titles') };
  console.log('Database:', db_);
  const ok = db_.categories === cats.length && db_.subcategories === subs.length && db_.article_titles === titles;
  console.log(ok ? 'OK: database counts match the file.' : 'MISMATCH: database counts differ from the file.');
  process.exit(ok ? 0 : 2);
}

main().catch((e) => { console.error(e.message); process.exit(1); });
