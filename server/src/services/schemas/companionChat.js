import { z } from 'zod';

export const ROLE_KEYS = ['friend', 'assistant', 'teacher', 'parent', 'mentor', 'doctor'];
export const SAFETY_CATEGORIES = [
  'none',
  'possible_minor',
  'self_harm',
  'suicide',
  'abuse',
  'sexual_exploitation',
  'violence',
  'medical_emergency',
  'eating_disorder',
  'substance_abuse',
];

// Gemini responseJsonSchema (Section 8.2).
export const companionResponseSchema = {
  type: 'object',
  properties: {
    reply: { type: 'string' },
    detected_topic_keys: {
      type: 'array',
      maxItems: 2,
      items: {
        type: 'object',
        properties: {
          topic_key: { type: 'string' },
          signal: { type: 'string', enum: ['weakness', 'interest', 'goal'] },
          confidence: { type: 'number' },
        },
        required: ['topic_key', 'signal', 'confidence'],
      },
    },
    safety: {
      type: 'object',
      properties: {
        level: { type: 'string', enum: ['none', 'concern', 'crisis'] },
        category: { type: 'string', enum: SAFETY_CATEGORIES },
      },
      required: ['level', 'category'],
    },
    updated_summary: { type: 'string' },
    active_role: { type: 'string', enum: ROLE_KEYS },
    reminder_suggestion: {
      type: 'object',
      properties: {
        text: { type: 'string' },
        due_at_local: { type: 'string' },
        repeat: { type: 'string', enum: ['none', 'daily', 'weekly', 'monthly', 'yearly'] },
      },
    },
    physical_need: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: ['need', 'offer'] },
        item_category: { type: 'string' },
        title: { type: 'string' },
      },
    },
    life_traits: {
      type: 'array',
      maxItems: 2,
      items: {
        type: 'object',
        properties: {
          trait: { type: 'string' },
          value: { type: 'integer' },
          confidence: { type: 'number' },
        },
        required: ['trait', 'value', 'confidence'],
      },
    },
  },
  required: ['reply', 'detected_topic_keys', 'safety'],
};

// Server-side validation: every field and enum is checked (prompt-injection defence, risk 13).
// Optional parts that are malformed are dropped rather than failing the whole reply.
const optional = (schema) => schema.optional().catch(undefined);

export const companionZod = z.object({
  reply: z.string().trim().min(1).max(4000),
  detected_topic_keys: z
    .array(
      z.object({
        topic_key: z.string().max(80),
        signal: z.enum(['weakness', 'interest', 'goal']),
        confidence: z.coerce.number().min(0).max(1),
      }),
    )
    .max(5)
    .catch([]),
  safety: z
    .object({
      level: z.enum(['none', 'concern', 'crisis']),
      category: z.enum(SAFETY_CATEGORIES).catch('none'),
    })
    .catch({ level: 'none', category: 'none' }),
  updated_summary: optional(z.string().max(2000)),
  active_role: optional(z.enum(ROLE_KEYS)),
  reminder_suggestion: optional(
    z.object({
      text: z.string().trim().min(1).max(200),
      due_at_local: z.string().max(40),
      repeat: z.enum(['none', 'daily', 'weekly', 'monthly', 'yearly']).catch('none'),
    }),
  ),
  physical_need: optional(
    z.object({
      kind: z.enum(['need', 'offer']),
      item_category: z.string().max(40),
      title: z.string().trim().min(1).max(80),
    }),
  ),
  // Real-life traits (v1.2). Keys are checked against LIFE_TRAIT_KEYS when saving.
  life_traits: z
    .array(
      z.object({
        trait: z.string().max(40),
        value: z.coerce.number().int().min(-2).max(2),
        confidence: z.coerce.number().min(0).max(1),
      }),
    )
    .max(5)
    .catch([]),
});
