// Load birth places for My Stars into `places` (migration 0023) from GeoNames dumps (CC BY 4.0, geonames.org).
//
// 1. Download and unzip into one folder (not into the repo; the files are large):
//      https://download.geonames.org/export/dump/cities1000.zip      (every place with 1,000+ people)
//      https://download.geonames.org/export/dump/admin1CodesASCII.txt  (province / state names)
//      https://download.geonames.org/export/dump/LK.zip              (optional: all Sri Lankan villages)
// 2. npm run db:import-places -w server -- <folder>        (needs server/.env; safe to re-run: upserts by id)
//
// Only populated places (feature class P) are loaded; for Sri Lanka the Sinhala / Tamil spellings are kept so
// the search works in those scripts.
import { createReadStream, existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { createClient } from '@supabase/supabase-js';

const dir = process.argv[2];
if (!dir) {
  console.error(
    'Usage: npm run db:import-places -w server -- <folder with cities1000.txt, admin1CodesASCII.txt>',
  );
  process.exit(1);
}
const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY } = process.env;
if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
  console.error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set (server/.env).');
  process.exit(1);
}
const db = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const check = await db.from('places').select('id').limit(1);
if (check.error) {
  console.error(
    `The places table is missing (run migration 0023_horoscope.sql first): ${check.error.message}`,
  );
  process.exit(1);
}

const admin1 = new Map(
  readFileSync(path.join(dir, 'admin1CodesASCII.txt'), 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => l.split('\t'))
    .map(([code, name]) => [code, name]),
);

const SKIP_CODES = new Set(['PPLH', 'PPLQ', 'PPLW', 'PPLCH']); // historical, abandoned, destroyed
const LOCAL_SCRIPT = /[\u0D80-\u0DFF\u0B80-\u0BFF]/; // Sinhala, Tamil

function toRow(cols) {
  const [id, name, ascii, alt, lat, lon, fclass, fcode, cc, , a1, , , , pop, , , tz] = cols;
  if (fclass !== 'P' || SKIP_CODES.has(fcode) || !tz) return null;
  const local =
    cc === 'LK'
      ? [...new Set(alt.split(',').filter((n) => LOCAL_SCRIPT.test(n)))].join(',').slice(0, 500) || null
      : null;
  return {
    id: Number(id),
    name,
    ascii_name: ascii || name,
    alt_names: local,
    country: cc,
    admin1: admin1.get(`${cc}.${a1}`) ?? null,
    lat: Number(Number(lat).toFixed(5)),
    lon: Number(Number(lon).toFixed(5)),
    timezone: tz,
    population: Number(pop) || 0,
  };
}

async function load(file) {
  if (!existsSync(file)) return 0;
  const rl = readline.createInterface({ input: createReadStream(file, 'utf8'), crlfDelay: Infinity });
  let batch = [];
  let n = 0;
  const flush = async () => {
    if (!batch.length) return;
    for (let attempt = 1; ; attempt++) {
      const { error } = await db.from('places').upsert(batch, { onConflict: 'id' });
      if (!error) break;
      if (attempt >= 3) throw new Error(`${path.basename(file)}: ${error.message}`);
      await new Promise((r) => setTimeout(r, 2000 * attempt));
    }
    n += batch.length;
    batch = [];
    process.stdout.write(`\r${path.basename(file)}: ${n}`);
  };
  for await (const line of rl) {
    const row = toRow(line.split('\t'));
    if (row) batch.push(row);
    if (batch.length >= 1000) await flush();
  }
  await flush();
  process.stdout.write('\n');
  return n;
}

const total = (await load(path.join(dir, 'cities1000.txt'))) + (await load(path.join(dir, 'LK.txt')));
const { count } = await db.from('places').select('id', { count: 'exact', head: true });
console.log(`Upserted ${total} rows; places now holds ${count}.`);
