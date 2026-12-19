// Admin: add a job for My Stars job matching with AI. The result is saved as a DRAFT (source 'ai'): users see it
// only after an admin checks it in the Jobs table and sets it active. Unknown traits / fields / styles are dropped.
import { z } from 'zod';
import { db } from '../../db.js';
import { getConfig } from '../../config.js';
import { AppError, unwrap } from '../../utils/errors.js';
import { AiUnavailableError, generateJson } from '../geminiService.js';
import { logAudit } from '../auditService.js';
import { TRAIT_KEYS } from '../astro/traits.js';
import { FIELD_KEYS } from '../astro/careerConfig.js';
import { WORK_STYLES } from '../astro/jobMatchConfig.js';
import * as prompt from '../prompts/jobProfile.v1.js';

const zod = z.object({
  key: z.string().max(80),
  label_en: z.string().trim().max(120),
  label_si: z.string().trim().max(120),
  label_ta: z.string().trim().max(120),
  traits: z.array(z.object({ trait: z.string().max(40), weight: z.coerce.number().int() })).max(12),
  fields: z.array(z.string().max(40)).max(8),
  work_styles: z.array(z.string().max(40)).max(8),
  unsuitable: z.boolean().catch(false),
});

const snake = (s) =>
  String(s ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/^(\d)/, 'j_$1')
    .slice(0, 60);

/** Clean the model's answer into a job_profiles row (pure, for tests). Returns null when nothing usable. */
export function cleanJob(d) {
  const traits = {};
  for (const t of d.traits ?? []) {
    if (TRAIT_KEYS.includes(t.trait) && !traits[t.trait] && Object.keys(traits).length < 6)
      traits[t.trait] = Math.min(3, Math.max(1, t.weight));
  }
  const key = snake(d.key || d.label_en);
  if (d.unsuitable || !key || key.length < 2 || !d.label_en || !Object.keys(traits).length) return null;
  const labels = { en: d.label_en };
  if (d.label_si) labels.si = d.label_si;
  if (d.label_ta) labels.ta = d.label_ta;
  return {
    key,
    labels,
    traits,
    fields: [...new Set(d.fields.filter((f) => FIELD_KEYS.includes(f)))].slice(0, 3),
    work_styles: [...new Set(d.work_styles.filter((f) => WORK_STYLES.includes(f)))].slice(0, 3),
  };
}

/** POST /admin/jobs/ai { name } */
export async function draftJobWithAi(actor, body) {
  const { name } = z
    .object({ name: z.string().trim().min(2).max(80) })
    .strict()
    .parse(body);
  let r;
  try {
    r = await generateJson({
      purpose: 'job_profile',
      model: getConfig().articleModel,
      systemPrompt: prompt.SYSTEM_PROMPT,
      userContent: `<job>${name.replace(/[<>]/g, '')}</job>`,
      responseSchema: prompt.responseSchema,
      zodSchema: zod,
      userId: actor.id,
      promptVersion: prompt.PROMPT_VERSION,
      timeoutMs: 60_000,
    });
  } catch (err) {
    if (err instanceof AiUnavailableError) throw new AppError(503, 'AI_RESTING', 'AI is paused. Try again later.');
    throw err;
  }
  if (!r.ok) throw new AppError(502, 'AI_FAILED', 'The AI could not describe this job. Please try again.');
  const job = cleanJob(r.data);
  if (!job) throw new AppError(422, 'NOT_A_JOB', 'The AI did not accept this as a job.');
  const exists = unwrap(await db().from('job_profiles').select('key').eq('key', job.key).maybeSingle());
  if (exists) throw new AppError(409, 'DUPLICATE', `A job with the key "${job.key}" already exists.`);
  const max = unwrap(
    await db().from('job_profiles').select('sort_order').order('sort_order', { ascending: false }).limit(1),
  );
  const row = unwrap(
    await db()
      .from('job_profiles')
      .insert({ ...job, status: 'draft', source: 'ai', sort_order: (max?.[0]?.sort_order ?? 0) + 10 })
      .select('*')
      .single(),
  );
  await logAudit(actor.id, 'job.ai_draft', 'job_profile', row.key, { name });
  return { job: row };
}
