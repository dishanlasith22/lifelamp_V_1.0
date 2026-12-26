import { z } from 'zod';

export const DIMENSIONS = ['language', 'thinking', 'attitude', 'knowledge', 'skills', 'values'];

/** Disciplines whose articles always need admin approval (Section 2, Objective 1). */
export const SENSITIVE_DISCIPLINES = ['health', 'mental_health', 'law', 'safety', 'finance'];

const quizItemJson = {
  type: 'object',
  properties: {
    q: { type: 'string' },
    options: { type: 'array', items: { type: 'string' }, minItems: 2, maxItems: 4 },
    answer_index: { type: 'integer' },
    explain: { type: 'string' },
  },
  required: ['q', 'options', 'answer_index', 'explain'],
};

/** Gemini responseJsonSchema for article generation (Section 8.3). */
export const articleResponseSchema = {
  type: 'object',
  properties: {
    insufficient_theory: { type: 'boolean' },
    title: { type: 'string' },
    summary: { type: 'string' },
    body_md: { type: 'string' },
    theory_name: { type: 'string' },
    discipline: { type: 'string' },
    source_refs: {
      type: 'array',
      maxItems: 4,
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          author_or_org: { type: 'string' },
          year: { type: 'integer' },
          type: { type: 'string', enum: ['book', 'paper', 'guideline', 'law', 'textbook', 'other'] },
        },
        required: ['title', 'author_or_org', 'type'],
      },
    },
    confidence: { type: 'string', enum: ['high', 'medium'] },
    quiz: { type: 'array', maxItems: 3, items: quizItemJson },
    action_step: { type: 'string' },
    dimension_tags: { type: 'array', maxItems: 3, items: { type: 'string', enum: DIMENSIONS } },
  },
  required: ['insufficient_theory'],
};

export const quizItem = z
  .object({
    q: z.string().trim().min(3).max(300),
    options: z.array(z.string().trim().min(1).max(200)).min(2).max(4),
    answer_index: z.number().int().min(0),
    explain: z.string().trim().max(400).catch(''),
  })
  .refine((x) => x.answer_index < x.options.length, 'answer_index out of range');

/** One written lesson (shared by the topic-lesson and the catalog-title generators). */
const articleObject = z.object({
  insufficient_theory: z.literal(false).catch(false),
  title: z.string().trim().min(3).max(140),
  summary: z.string().trim().min(10).max(400),
  body_md: z.string().trim().min(200).max(10000), // up to ~800 words with lists and emojis (content studio word range)
  theory_name: z.string().trim().min(3).max(160),
  discipline: z.string().trim().min(2).max(40),
  source_refs: z
    .array(
      z.object({
        title: z.string().trim().min(2).max(200),
        author_or_org: z.string().trim().min(2).max(160),
        year: z.number().int().min(1500).max(2100).optional().catch(undefined),
        type: z.string().max(20).catch('other'),
      }),
    )
    .min(1)
    .max(4),
  confidence: z.enum(['high', 'medium']),
  quiz: z.array(quizItem).min(1).max(3),
  action_step: z.string().trim().min(5).max(300),
  dimension_tags: z.array(z.enum(DIMENSIONS)).min(1).max(3),
});

/** Strict validation: anything missing → the output is discarded, never saved half-valid. */
export const articleZod = z.union([
  z.object({ insufficient_theory: z.literal(true) }).passthrough(),
  articleObject,
]);

/** Catalog article (content studio v2): the same lesson plus 3-6 short tags. */
// No quiz and no action step (admin decision, Dec 2026): the model is not asked for them.
const { quiz: _quiz, action_step: _action, ...catalogProps } = articleResponseSchema.properties;
export const catalogArticleResponseSchema = {
  ...articleResponseSchema,
  properties: {
    // Written first, never saved: the facts it will use and the sums of the example, so the text is not calculated
    // while it is being written (Haiku got a savings example wrong that way, Dec 2026).
    notes: { type: 'string' },
    ...catalogProps,
    tags: { type: 'array', maxItems: 6, items: { type: 'string' } },
    image_prompt: { type: 'string' },
  },
};

/** An image prompt from the model: kept when it is a usable length, else null (the photo worker writes one). */
export const imagePromptZod = z
  .string()
  .trim()
  .transform((s) => s.replace(/\s+/g, ' '))
  .pipe(z.string().min(20).max(1200))
  .nullable()
  .optional()
  .catch(null)
  .transform((s) => s ?? null);
export const catalogArticleZod = z.union([
  z.object({ insufficient_theory: z.literal(true) }).passthrough(),
  articleObject.extend({
    quiz: z.array(quizItem).max(3).catch([]).default([]),
    action_step: z.string().trim().max(300).catch('').default(''),
    tags: z.array(z.string().trim().toLowerCase().min(2).max(40)).max(6).catch([]).default([]),
    image_prompt: imagePromptZod,
  }),
]);

/** Translation output: only the text fields; theory name, sources, tags are copied from the master. */
export const translationResponseSchema = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    summary: { type: 'string' },
    body_md: { type: 'string' },
    quiz: { type: 'array', maxItems: 3, items: quizItemJson },
    action_step: { type: 'string' },
  },
  required: ['title', 'summary', 'body_md', 'quiz', 'action_step'],
};

export const translationZod = z.object({
  title: z.string().trim().min(2).max(200),
  summary: z.string().trim().min(5).max(600),
  body_md: z.string().trim().min(100).max(12000), // translations into long scripts (si, ta) need more characters
  quiz: z.array(quizItem).max(3),
  action_step: z.string().trim().max(400),
});
