import { z } from 'zod';
import { db } from '../../db.js';
import { AppError, fromDbError } from '../../utils/errors.js';
import { selectAll } from '../../utils/selectAll.js';
import { logAudit } from '../auditService.js';
import { RESOURCES, REF_SOURCES, buildSchema, hasRole, resourceMeta } from './resources.js';

const res = ({ data, error, count }) => {
  if (error) throw fromDbError(error);
  return { data, count };
};

// Loaded on demand: keeps this module light and independent of those services.
const CLEARERS = {
  lookup: async () => (await import('../lookupService.js')).clearLookupCache(),
  rules: async () => (await import('../moderationService.js')).clearRulesCache(),
  taxonomy: async () => (await import('../growthKeyService.js')).clearTaxonomyCache(),
};

export function getResource(name, role, need = 'view') {
  const r = Object.hasOwn(RESOURCES, name) ? RESOURCES[name] : null;
  if (!r) throw new AppError(404, 'NOT_FOUND', 'Unknown resource');
  if (!hasRole(role, need === 'edit' ? r.edit : r.view)) throw new AppError(403, 'FORBIDDEN', 'Not allowed');
  return r;
}

export function listMeta(role) {
  return Object.entries(RESOURCES)
    .filter(([, r]) => hasRole(role, r.view))
    .map(([name, r]) => resourceMeta(name, r, role));
}

/** Composite primary keys travel as one path segment: values joined with "~". */
const rowId = (r, row) => r.pk.map((k) => row[k]).join('~');
function pkMatch(r, id) {
  const parts = String(id).split('~');
  if (parts.length !== r.pk.length || parts.some((p) => !p))
    throw new AppError(400, 'INVALID_ID', 'Invalid id');
  return Object.fromEntries(
    r.pk.map((k, i) => {
      const f = r.fields.find((x) => x.name === k);
      return [k, f?.type === 'int' ? Number(parts[i]) : parts[i]];
    }),
  );
}
const applyPk = (query, match) => Object.entries(match).reduce((q, [k, v]) => q.eq(k, v), query);

// Search text: letters, digits, spaces, "-" and "_" only, so it can go into a PostgREST "or" filter safely.
const cleanSearch = (s) =>
  String(s ?? '')
    .replace(/[^\p{L}\p{N} _-]/gu, '')
    .trim()
    .slice(0, 60);

const listQuery = z.object({
  q: z.string().optional(),
  sort: z.string().optional(),
  dir: z.enum(['asc', 'desc']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(1000).default(50),
});

export async function listRows(role, name, query) {
  const r = getResource(name, role);
  const p = listQuery.parse({
    q: query.q,
    sort: query.sort,
    dir: query.dir,
    page: query.page,
    pageSize: query.pageSize,
  });
  let qb = db().from(r.table).select('*', { count: 'exact' });
  if (r.softDeleteColumn) qb = qb.is(r.softDeleteColumn, null);
  // Equality filters only on fields marked filterable: f_<field>=value ('null' = is null).
  for (const f of r.fields.filter((x) => x.filter)) {
    const v = query[`f_${f.name}`];
    if (v === undefined || v === '') continue;
    if (v === 'null') qb = qb.is(f.name, null);
    else if (f.type === 'bool') qb = qb.eq(f.name, v === 'true');
    else qb = qb.eq(f.name, String(v).slice(0, 80));
  }
  const s = cleanSearch(p.q);
  if (s && r.search?.length) qb = qb.or(r.search.map((c) => `${c}.ilike.*${s}*`).join(','));
  const sortable = new Set([
    ...r.fields.filter((f) => f.list && !['labels', 'json', 'tags'].includes(f.type)).map((f) => f.name),
    ...r.pk,
  ]);
  const sortCol = sortable.has(p.sort) ? p.sort : r.sort;
  const asc = p.dir ? p.dir === 'asc' : !r.sortDesc;
  qb = qb.order(sortCol, { ascending: asc });
  if (sortCol !== r.pk[0]) qb = qb.order(r.pk[0], { ascending: true });
  const from = (p.page - 1) * p.pageSize;
  const { data, count } = res(await qb.range(from, from + p.pageSize - 1));
  if (r.counts === 'articles' && data.length) {
    const { data: counts } = res(
      await db().rpc('admin_topic_article_counts', { p_keys: [...new Set(data.map((x) => x.topic_key))] }),
    );
    const byKey = new Map((counts ?? []).map((x) => [x.topic_key, Number(x.articles)]));
    for (const row of data) row.article_count = byKey.get(row.topic_key) ?? 0;
  }
  return {
    meta: resourceMeta(name, r, role),
    rows: data.map((row) => ({ _id: rowId(r, row), ...row })),
    total: count ?? data.length,
    page: p.page,
    pageSize: p.pageSize,
  };
}

async function validateRow(name, row, before) {
  if (name === 'prohibited_rules' && typeof row.pattern === 'string' && row.pattern.startsWith('re:')) {
    try {
      new RegExp(row.pattern.slice(3), 'iu');
    } catch {
      throw new AppError(400, 'INVALID_PATTERN', 'This regular expression is not valid.');
    }
  }
  if (name === 'languages' && (before?.code ?? row.code) === 'en' && row.active === false) {
    throw new AppError(
      400,
      'ENGLISH_REQUIRED',
      'English is the fallback language and cannot be deactivated.',
    );
  }
  if (name === 'plan_templates' && row.life_situation && row.life_situation !== 'any') {
    const { data } = res(
      await db().from('life_situations').select('key').eq('key', row.life_situation).maybeSingle(),
    );
    if (!data)
      throw new AppError(400, 'INVALID_VALUE', 'life_situation must be "any" or an existing situation key.');
  }
  if (name === 'age_groups') {
    const min = row.min_age ?? before?.min_age;
    const max = row.max_age === undefined ? before?.max_age : row.max_age;
    if (max != null && min != null && max < min)
      throw new AppError(400, 'INVALID_VALUE', 'max_age must be ≥ min_age.');
  }
}

const afterWrite = (r) => Promise.all((r.clear ?? []).map((c) => CLEARERS[c]?.().catch(() => {})));

/** Changed fields only, for a readable audit trail (and AI prompt version history). */
function diff(before, after) {
  const b = {};
  const a = {};
  for (const k of Object.keys(after)) {
    if (JSON.stringify(before?.[k]) !== JSON.stringify(after[k])) {
      b[k] = before?.[k] ?? null;
      a[k] = after[k];
    }
  }
  return { before: b, after: a };
}

export async function createRow(actor, name, body) {
  const r = getResource(name, actor.role, 'edit');
  if (r.create === false) throw new AppError(405, 'NOT_ALLOWED', 'Rows cannot be added here');
  const parsed = buildSchema(r, 'create').safeParse(body ?? {});
  if (!parsed.success) throw new AppError(400, 'VALIDATION_ERROR', 'Invalid input', parsed.error.issues);
  const row = Object.fromEntries(
    r.fields.map((f) => [f.name, parsed.data[f.name] ?? f.default]).filter(([, v]) => v !== undefined),
  );
  await validateRow(name, row, null);
  const { data } = res(await db().from(r.table).insert(row).select('*').single());
  await afterWrite(r);
  await logAudit(actor.id, `${name}.create`, name, rowId(r, data), { after: row });
  return { _id: rowId(r, data), ...data };
}

export async function updateRow(actor, name, id, body) {
  const r = getResource(name, actor.role, 'edit');
  const match = pkMatch(r, id);
  const parsed = buildSchema(r, 'update').safeParse(body ?? {});
  if (!parsed.success) throw new AppError(400, 'VALIDATION_ERROR', 'Invalid input', parsed.error.issues);
  const patch = Object.fromEntries(Object.entries(parsed.data).filter(([, v]) => v !== undefined));
  if (!Object.keys(patch).length) throw new AppError(400, 'NOTHING_TO_UPDATE', 'Nothing to update');
  const { data: before } = res(await applyPk(db().from(r.table).select('*'), match).maybeSingle());
  if (!before) throw new AppError(404, 'NOT_FOUND', 'Row not found');
  await validateRow(name, patch, before);
  const { data } = res(await applyPk(db().from(r.table).update(patch), match).select('*').single());
  await afterWrite(r);
  const d = diff(before, patch);
  if (Object.keys(d.after).length) await logAudit(actor.id, `${name}.update`, name, id, d);
  return { _id: rowId(r, data), ...data };
}

export async function removeRow(actor, name, id) {
  const r = getResource(name, actor.role, 'edit');
  if (!r.remove) throw new AppError(405, 'NOT_ALLOWED', 'Rows cannot be removed here');
  const match = pkMatch(r, id);
  if (r.remove === 'deactivate') {
    if (name === 'languages' && match.code === 'en')
      throw new AppError(400, 'ENGLISH_REQUIRED', 'English cannot be deactivated.');
    const { data } = res(
      await applyPk(db().from(r.table).update({ active: false }), match)
        .select('*')
        .maybeSingle(),
    );
    if (!data) throw new AppError(404, 'NOT_FOUND', 'Row not found');
    await afterWrite(r);
    await logAudit(actor.id, `${name}.deactivate`, name, id, null);
    return { status: 'deactivated' };
  }
  const { data } = res(await applyPk(db().from(r.table).delete(), match).select('*').maybeSingle());
  if (!data) throw new AppError(404, 'NOT_FOUND', 'Row not found');
  await afterWrite(r);
  await logAudit(actor.id, `${name}.delete`, name, id, { before: data });
  return { status: 'deleted' };
}

/** {value, label} lists for ref fields (active rows first; labels in English for the admin console). */
export async function refOptions(role, ref) {
  if (!hasRole(role, 'moderator')) throw new AppError(403, 'FORBIDDEN', 'Not allowed');
  const src = Object.hasOwn(REF_SOURCES, ref) ? REF_SOURCES[ref] : null;
  if (!src) throw new AppError(404, 'NOT_FOUND', 'Unknown option list');
  if (ref === 'plan_templates') {
    const { data } = res(
      await db()
        .from('plan_templates')
        .select('id, life_situation, country, version, active, age_groups(key)')
        .order('version'),
    );
    return data.map((t) => ({
      value: t.id,
      label: `${t.age_groups?.key ?? '?'} · ${t.life_situation} · ${t.country} · v${t.version}${t.active ? '' : ' (inactive)'}`,
    }));
  }
  const cols = [src.value, src.key, src.labels].filter(Boolean);
  // Paged: the taxonomy has more rows than one Supabase response returns (max rows 1000).
  const data = await selectAll(() =>
    db()
      .from(src.table)
      .select([...new Set(cols)].join(', '))
      .order(src.value),
  );
  return data
    .map((row) => ({
      value: row[src.value],
      label:
        src.labels && row[src.labels]?.en ? `${row[src.labels].en} (${row[src.key]})` : String(row[src.key]),
    }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

/** Change history of one row (e.g. AI role prompt versions), newest first. */
export async function rowHistory(role, name, id) {
  getResource(name, role);
  const { data } = res(
    await db()
      .from('audit_log')
      .select('id, actor_id, action, metadata, created_at')
      .eq('target_type', name)
      .eq('target_id', String(id).slice(0, 200))
      .order('created_at', { ascending: false })
      .limit(50),
  );
  return { history: data };
}
