import { z } from 'zod';
import { db } from '../../db.js';
import { AppError, fromDbError } from '../../utils/errors.js';
import { selectAll } from '../../utils/selectAll.js';
import { logAudit } from '../auditService.js';
import { SENSITIVE_DISCIPLINES } from '../schemas/article.js';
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

const newTopicSchema = z
  .object({
    label_en: z.string().trim().min(2).max(120),
    label_si: z.string().trim().max(120).optional(),
  })
  .strict();

// Same as SQL title_catalog_slug(), so sync_title_catalog() maps the sub category to the same topic.
const topicKeyOf = (label) =>
  label
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60)
    .replace(/^_+|_+$/g, '');

/**
 * "+ New sub category": find or create the taxonomy topic for a typed name, so the admin
 * does not have to create the topic first. Feed type and discipline are copied from the
 * category's other sub categories (most common), like the title catalog sync does.
 * An existing topic with the same key is reused unchanged.
 * @returns {Promise<string>} topic_key
 */
async function ensureTopicForSub(actor, categoryId, input) {
  const parsed = newTopicSchema.safeParse(input);
  if (!parsed.success) throw new AppError(400, 'VALIDATION_ERROR', 'Invalid input', parsed.error.issues);
  const { label_en, label_si } = parsed.data;
  const key = topicKeyOf(label_en);
  if (key.length < 2 || !/^[a-z]/.test(key))
    throw new AppError(400, 'INVALID_VALUE', 'The name must start with a Latin letter (English name).');
  const { data: existing } = res(
    await db().from('taxonomy_topics').select('topic_key').eq('topic_key', key).maybeSingle(),
  );
  if (existing) return key;
  const { data: siblings } = res(
    await db()
      .from('category_topics')
      .select('taxonomy_topics(feed_type, discipline)')
      .eq('category_id', categoryId)
      .limit(200),
  );
  const pick = (field, fallback) => {
    const n = new Map();
    for (const s of siblings ?? []) {
      const v = s.taxonomy_topics?.[field];
      if (v) n.set(v, (n.get(v) ?? 0) + 1);
    }
    return [...n].sort((a, b) => b[1] - a[1])[0]?.[0] ?? fallback;
  };
  // DECISION: with no siblings to copy from, a new topic is a general "hobby" / "skills" topic;
  // the admin can change it in Taxonomy afterwards.
  const discipline = pick('discipline', 'skills');
  const row = {
    topic_key: key,
    labels: label_si ? { en: label_en, si: label_si } : { en: label_en },
    feed_type: pick('feed_type', 'hobby'),
    discipline,
    sensitive: SENSITIVE_DISCIPLINES.includes(discipline),
    chat_taggable: false,
    active: true,
  };
  res(await db().from('taxonomy_topics').insert(row));
  await Promise.all(['taxonomy', 'lookup'].map((c) => CLEARERS[c]?.().catch(() => {})));
  await logAudit(actor.id, 'taxonomy.create', 'taxonomy', key, { after: row, via: 'category_topics' });
  return key;
}

/**
 * A sub category added to a category of the imported title catalog also gets a `subcategories`
 * row (next code, e.g. "1.26"), so the Content studio shows it and titles can be added to it.
 * (Without it, sync_title_catalog() would also deactivate the link on the next plan import.)
 */
async function ensureCatalogSub(link, nameHint) {
  const { data: cat } = res(
    await db().from('categories').select('id, code').eq('life_category_id', link.category_id).maybeSingle(),
  );
  if (!cat) return;
  const { data: subs } = res(
    await db().from('subcategories').select('code, sort_order, topic_key').eq('category_id', cat.id),
  );
  if ((subs ?? []).some((x) => x.topic_key === link.topic_key)) return;
  const { data: topic } = res(
    await db()
      .from('taxonomy_topics')
      .select('labels, sensitive')
      .eq('topic_key', link.topic_key)
      .maybeSingle(),
  );
  const minor = (subs ?? []).reduce((m, x) => Math.max(m, Number(String(x.code).split('.')[1]) || 0), 0) + 1;
  const sort = (subs ?? []).reduce((m, x) => Math.max(m, x.sort_order ?? 0), 0) + 1;
  // sync_title_catalog() re-keys every catalog sub from its English name, so the name must slug to the key.
  // DECISION: an older topic whose label does not match its key is linked without a catalog row.
  const named = [nameHint, topic?.labels].find((l) => l?.en && topicKeyOf(l.en) === link.topic_key);
  if (!named) return;
  const nameEn = named.en;
  res(
    await db()
      .from('subcategories')
      .insert({
        category_id: cat.id,
        code: `${Number(cat.code)}.${minor}`,
        name_en: nameEn,
        name_si: named.si || null,
        sort_order: sort,
        topic_key: link.topic_key,
        slug: topicKeyOf(nameEn).replace(/_/g, '-'),
        sensitive: Boolean(topic?.sensitive),
      }),
  );
  // Keep the link's order in step with the catalog (sync_title_catalog uses the sub's sort_order).
  if (!link.sort_order)
    res(
      await db()
        .from('category_topics')
        .update({ sort_order: sort })
        .eq('category_id', link.category_id)
        .eq('topic_key', link.topic_key),
    );
}

export async function createRow(actor, name, body) {
  const r = getResource(name, actor.role, 'edit');
  if (r.create === false) throw new AppError(405, 'NOT_ALLOWED', 'Rows cannot be added here');
  let newTopicName = null;
  if (name === 'category_topics' && body?.new_topic) {
    const { new_topic: newTopic, ...rest } = body;
    if (rest.topic_key)
      throw new AppError(400, 'VALIDATION_ERROR', 'Pick a topic or type a new one, not both.');
    if (!rest.category_id) throw new AppError(400, 'VALIDATION_ERROR', 'category_id is required');
    // Checks the category id format before anything is written.
    const pre = buildSchema(r, 'create').safeParse({ ...rest, topic_key: 'placeholder' });
    if (!pre.success) throw new AppError(400, 'VALIDATION_ERROR', 'Invalid input', pre.error.issues);
    body = { ...rest, topic_key: await ensureTopicForSub(actor, rest.category_id, newTopic) };
    newTopicName = { en: newTopic.label_en?.trim(), si: newTopic.label_si?.trim() };
  }
  const parsed = buildSchema(r, 'create').safeParse(body ?? {});
  if (!parsed.success) throw new AppError(400, 'VALIDATION_ERROR', 'Invalid input', parsed.error.issues);
  const row = Object.fromEntries(
    r.fields.map((f) => [f.name, parsed.data[f.name] ?? f.default]).filter(([, v]) => v !== undefined),
  );
  await validateRow(name, row, null);
  const { data } = res(await db().from(r.table).insert(row).select('*').single());
  if (name === 'category_topics') await ensureCatalogSub(data, newTopicName);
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
  const data = await selectAll(() => {
    const q = db()
      .from(src.table)
      .select([...new Set(cols)].join(', '));
    return (src.inUse ? q.eq('active', true).is('deleted_at', null) : q).order(src.value);
  });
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
