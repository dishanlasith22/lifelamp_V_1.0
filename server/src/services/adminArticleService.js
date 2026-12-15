import { z } from 'zod';
import { db } from '../db.js';
import { getConfig } from '../config.js';
import { logger } from '../logger.js';
import { AppError, unwrap } from '../utils/errors.js';
import { estimateCost } from './aiUsageService.js';
import { logAudit } from './auditService.js';
import { generateArticle, translateArticle } from './articleGeneratorService.js';
import { getAgeGroups, getLanguages } from './lookupService.js';
import { SENSITIVE_DISCIPLINES } from './schemas/article.js';

const LIST_COLS =
  'id, topic_key, feed_type, age_group_id, life_situation, country, language, lesson_index, title, summary, ' +
  'discipline, theory_name, confidence, status, machine_translated, translated_from_id, created_at, reviewed_at';

export const listQuery = z.object({
  status: z.enum(['draft', 'approved', 'rejected', 'archived', 'reported', 'all']).default('draft'),
  topicKey: z
    .string()
    .regex(/^[a-z0-9_]{2,60}$/)
    .optional(),
  language: z.string().max(5).optional(),
  discipline: z.string().max(40).optional(),
  categoryId: z.string().uuid().optional(),
  jobId: z.string().uuid().optional(),
  page: z.coerce.number().int().min(1).default(1),
});

/**
 * Review scope (Section 13 + content studio): article reviewers see only the topics of the categories
 * an admin gave them. null = no restriction (moderators and above).
 * @returns {Promise<string[]|null>}
 */
export async function reviewScope(user) {
  if (user.role !== 'reviewer') return null;
  const { data, error } = await db().rpc('reviewer_topic_keys', { p_user: user.id });
  if (error) throw error;
  return data ?? [];
}

async function assertInScope(id, scope) {
  if (!scope) return;
  const a = unwrap(await db().from('articles_library').select('topic_key').eq('id', id).maybeSingle());
  // 404, not 403: a reviewer must not learn which articles exist outside their categories.
  if (!a || !scope.includes(a.topic_key)) throw new AppError(404, 'NOT_FOUND', 'Article not found');
}

async function openReportCounts(ids) {
  if (!ids.length) return new Map();
  const rows = unwrap(
    await db()
      .from('reports')
      .select('target_id')
      .eq('target_type', 'article')
      .in('status', ['open', 'reviewing'])
      .in('target_id', ids),
  );
  const m = new Map();
  for (const r of rows) m.set(r.target_id, (m.get(r.target_id) ?? 0) + 1);
  return m;
}

/** Views = users the article was delivered to (user_delivered_articles). */
async function viewCounts(ids) {
  if (!ids.length) return new Map();
  const { data, error } = await db().rpc('admin_article_views', { p_ids: ids });
  if (error) throw error;
  return new Map((data ?? []).map((r) => [r.article_id, Number(r.views)]));
}

export async function listArticles(params, scope = null) {
  const p = listQuery.parse(Object.fromEntries(Object.entries(params).filter(([, v]) => v !== '')));
  const PAGE = 25;
  let q = db().from('articles_library').select(LIST_COLS, { count: 'exact' }).is('deleted_at', null);
  let keys = scope;
  if (p.categoryId) {
    const inCat = unwrap(
      await db().from('category_topics').select('topic_key').eq('category_id', p.categoryId),
    ).map((r) => r.topic_key);
    keys = keys ? keys.filter((k) => inCat.includes(k)) : inCat;
  }
  if (keys) {
    if (!keys.length) return { articles: [], total: 0, page: p.page, pageSize: PAGE };
    q = q.in('topic_key', keys);
  }
  if (p.topicKey) {
    if (keys && !keys.includes(p.topicKey)) return { articles: [], total: 0, page: p.page, pageSize: PAGE };
    q = q.eq('topic_key', p.topicKey);
  }
  if (p.jobId) q = q.eq('generation_job_id', p.jobId);
  if (p.status === 'reported') {
    const reported = unwrap(
      await db()
        .from('reports')
        .select('target_id')
        .eq('target_type', 'article')
        .in('status', ['open', 'reviewing'])
        .limit(1000),
    );
    const ids = [...new Set(reported.map((r) => r.target_id))];
    if (!ids.length) return { articles: [], total: 0, page: p.page, pageSize: PAGE };
    q = q.in('id', ids);
  } else if (p.status !== 'all') q = q.eq('status', p.status);
  if (p.language) q = q.eq('language', p.language);
  if (p.discipline) q = q.eq('discipline', p.discipline);
  const { data, error, count } = await q
    .order('created_at', { ascending: p.status === 'draft' })
    .range((p.page - 1) * PAGE, p.page * PAGE - 1);
  if (error) throw error;
  const [reports, views, bands] = await Promise.all([
    openReportCounts(data.map((a) => a.id)),
    viewCounts(data.map((a) => a.id)),
    getAgeGroups(),
  ]);
  return {
    articles: data.map((a) => ({
      ...a,
      // Catalog articles (0016) have no band: they serve every adult band.
      age_band: a.age_group_id ? (bands.find((b) => b.id === a.age_group_id)?.key ?? '?') : 'all',
      sensitive: SENSITIVE_DISCIPLINES.includes(a.discipline),
      open_reports: reports.get(a.id) ?? 0,
      views: views.get(a.id) ?? 0,
    })),
    total: count ?? 0,
    page: p.page,
    pageSize: PAGE,
  };
}

export async function getArticle(id, scope = null) {
  await assertInScope(id, scope);
  const a = unwrap(
    await db().from('articles_library').select('*').eq('id', id).is('deleted_at', null).maybeSingle(),
  );
  if (!a) throw new AppError(404, 'NOT_FOUND', 'Article not found');
  const reports = unwrap(
    await db()
      .from('reports')
      .select('reason, details, status, created_at')
      .eq('target_type', 'article')
      .eq('target_id', id)
      .order('created_at', { ascending: false })
      .limit(50),
  );
  const { search_tsv: _omit, ...rest } = a;
  return { ...rest, reports };
}

export const editSchema = z
  .object({
    title: z.string().trim().min(3).max(140),
    summary: z.string().trim().min(10).max(400),
    body_md: z.string().trim().min(50).max(6000),
    theory_name: z.string().trim().min(3).max(160),
    action_step: z.string().trim().max(300),
  })
  .partial()
  .strict();

export async function editArticle(actorId, id, input, scope = null) {
  const patch = editSchema.parse(input);
  await assertInScope(id, scope);
  const a = unwrap(
    await db()
      .from('articles_library')
      .update(patch)
      .eq('id', id)
      .is('deleted_at', null)
      .select('id')
      .maybeSingle(),
  );
  if (!a) throw new AppError(404, 'NOT_FOUND', 'Article not found');
  await logAudit(actorId, 'article.edit', 'article', id, { fields: Object.keys(patch) });
  return getArticle(id);
}

/**
 * Approve or reject. Approving dismisses open reports; rejecting actions them.
 * For a master article the same decision applies to its draft translations.
 */
export async function reviewArticle(actorId, id, decision, scope = null) {
  await assertInScope(id, scope);
  const status = decision === 'approve' ? 'approved' : 'rejected';
  const a = unwrap(
    await db()
      .from('articles_library')
      .update({ status, reviewed_by: actorId, reviewed_at: new Date().toISOString() })
      .eq('id', id)
      .is('deleted_at', null)
      .select('id, translated_from_id')
      .maybeSingle(),
  );
  if (!a) throw new AppError(404, 'NOT_FOUND', 'Article not found');
  let translations = 0;
  if (!a.translated_from_id) {
    const { data, error } = await db().rpc('cascade_article_review', {
      p_master: id,
      p_status: status,
      p_actor: actorId,
    });
    if (error) throw error;
    translations = Number(data ?? 0);
  }
  unwrap(
    await db()
      .from('reports')
      .update({
        status: status === 'approved' ? 'dismissed' : 'actioned',
        resolved_by: actorId,
        resolved_at: new Date().toISOString(),
      })
      .eq('target_type', 'article')
      .eq('target_id', id)
      .in('status', ['open', 'reviewing']),
  );
  await logAudit(actorId, `article.${decision}`, 'article', id, translations ? { translations } : undefined);
  return { id, status, translations };
}

/**
 * Deactivate (status archived: never served) or activate an article.
 * DECISION: activating sends it back to the review queue as a draft instead of straight to approved,
 * so an archived article is always checked again before users see it (Section 1, rule 4 / review queue).
 */
export async function setArticleActive(actorId, id, active) {
  const a = unwrap(
    await db()
      .from('articles_library')
      .update(active ? { status: 'draft' } : { status: 'archived' })
      .eq('id', id)
      .is('deleted_at', null)
      .in('status', active ? ['archived'] : ['draft', 'approved', 'rejected'])
      .select('id, status')
      .maybeSingle(),
  );
  if (!a) throw new AppError(404, 'NOT_FOUND', 'Article not found or already in that state');
  await logAudit(actorId, active ? 'article.activate' : 'article.deactivate', 'article', id);
  return a;
}

/** Remove = soft delete (deleted_at). Its cache key becomes free, so the lesson can be generated again. */
export async function removeArticle(actorId, id) {
  const a = unwrap(
    await db()
      .from('articles_library')
      .update({ deleted_at: new Date().toISOString() })
      .eq('id', id)
      .is('deleted_at', null)
      .select('id')
      .maybeSingle(),
  );
  if (!a) throw new AppError(404, 'NOT_FOUND', 'Article not found');
  await logAudit(actorId, 'article.remove', 'article', id);
  return { id, status: 'removed' };
}

/** Bulk approve drafts — refuses sensitive disciplines, which must be reviewed one by one. */
export async function bulkApprove(actorId, ids, scope = null) {
  const rows = unwrap(
    await db().from('articles_library').select('id, topic_key, discipline, status').in('id', ids),
  );
  const ok = rows
    .filter((r) => r.status === 'draft' && !SENSITIVE_DISCIPLINES.includes(r.discipline))
    .filter((r) => !scope || scope.includes(r.topic_key))
    .map((r) => r.id);
  for (const id of ok) await reviewArticle(actorId, id, 'approve', scope);
  return { approved: ok.length, skipped: ids.length - ok.length };
}

// ---------------------------------------------------------------------------
// Pre-generation (Section 8.6): lesson N for a category's topics × age bands in one language.
// ---------------------------------------------------------------------------
export const pregenSchema = z.object({
  categoryKey: z.string().min(2).max(60),
  ageGroupIds: z.array(z.string().uuid()).max(20).optional(),
  language: z.string().min(2).max(5).default('en'),
  lessonIndex: z.number().int().min(1).max(12).default(1),
  max: z.number().int().min(1).max(30).default(10),
  dryRun: z.boolean().default(true),
});

// Rough token sizes of one article generation, for the cost preview.
const EST_IN = 700;
const EST_OUT = 900;

let pregenRunning = false;

export async function pregenerate(actorId, input) {
  const p = pregenSchema.parse(input);
  const [cat, bands, languages] = await Promise.all([
    db().from('life_categories').select('id, key').eq('key', p.categoryKey).maybeSingle().then(unwrap),
    getAgeGroups(),
    getLanguages(),
  ]);
  if (!cat) throw new AppError(404, 'NOT_FOUND', 'Category not found');
  if (!languages.some((l) => l.code === p.language))
    throw new AppError(400, 'BAD_LANGUAGE', 'Unknown language');
  const targetBands = p.ageGroupIds?.length ? bands.filter((b) => p.ageGroupIds.includes(b.id)) : bands;

  const topics = unwrap(
    await db()
      .from('category_topics')
      .select('topic_key, sort_order, taxonomy_topics!inner(topic_key, active, country_sensitive, min_age)')
      .eq('category_id', cat.id)
      .eq('active', true)
      .order('sort_order'),
  ).filter((t) => t.taxonomy_topics.active && !t.taxonomy_topics.country_sensitive);

  // Existing rows (any status) at the GLOBAL/'any' keys, in the target language and in English (masters).
  const existing = unwrap(
    await db()
      .from('articles_library')
      .select('id, topic_key, age_group_id, language, status')
      .in(
        'topic_key',
        topics.map((t) => t.topic_key),
      )
      .eq('country', 'GLOBAL')
      .eq('life_situation', 'any')
      .eq('lesson_index', p.lessonIndex)
      .is('deleted_at', null),
  );

  const plan = [];
  for (const b of targetBands) {
    for (const t of topics) {
      if (t.taxonomy_topics.min_age > b.min_age) continue;
      const same = existing.filter((e) => e.topic_key === t.topic_key && e.age_group_id === b.id);
      if (same.some((e) => e.language === p.language)) continue;
      const master = same.find((e) => e.status === 'approved');
      plan.push({ topicKey: t.topic_key, ageGroupId: b.id, band: b.key, translateFrom: master?.id ?? null });
      if (plan.length >= p.max) break;
    }
    if (plan.length >= p.max) break;
  }

  const genCount = plan.filter((x) => !x.translateFrom).length;
  const cfg = getConfig();
  const genCost = (await estimateCost(cfg.GEMINI_MODEL_ARTICLE, EST_IN, EST_OUT)) ?? null;
  const trCost = (await estimateCost(cfg.GEMINI_MODEL_CHAT, EST_OUT, EST_OUT)) ?? null;
  const estimatedUsd =
    genCost == null || trCost == null
      ? null
      : Number((genCount * genCost + (plan.length - genCount) * trCost).toFixed(4));

  const summary = {
    planned: plan.length,
    generations: genCount,
    translations: plan.length - genCount,
    estimatedUsd,
    items: plan.map(({ topicKey, band, translateFrom }) => ({
      topicKey,
      band,
      translate: Boolean(translateFrom),
    })),
  };
  if (p.dryRun || !plan.length) return { ...summary, started: false };
  if (pregenRunning) throw new AppError(409, 'PREGEN_RUNNING', 'A pre-generation run is already in progress');

  await logAudit(actorId, 'articles.pregenerate', 'category', p.categoryKey, {
    language: p.language,
    lessonIndex: p.lessonIndex,
    planned: plan.length,
  });
  pregenRunning = true;
  (async () => {
    const results = {};
    try {
      for (const item of plan) {
        const r = item.translateFrom
          ? await translateArticle(item.translateFrom, p.language)
          : await generateArticle({
              topicKey: item.topicKey,
              ageGroupId: item.ageGroupId,
              lifeSituation: 'any',
              country: 'GLOBAL',
              language: p.language,
              lessonIndex: p.lessonIndex,
            });
        results[r.status] = (results[r.status] ?? 0) + 1;
      }
    } catch (err) {
      logger.error({ err }, 'pre-generation stopped');
    } finally {
      pregenRunning = false;
      logger.info({ results }, 'pre-generation finished');
    }
  })();
  return { ...summary, started: true };
}

export const isPregenRunning = () => pregenRunning;
