import { z } from 'zod';

export const ITEM_CATEGORIES = [
  'books',
  'clothing',
  'furniture',
  'electronics',
  'school_supplies',
  'kitchen',
  'toys',
  'tools',
  'sports',
  'help_repair',
  'help_tutoring',
  'help_moving',
  'help_computer',
  'help_language',
  'other',
];
export const HELP_CATEGORIES = ITEM_CATEGORIES.filter((c) => c.startsWith('help_'));

export const PROHIBITED_CATEGORIES = [
  'weapons',
  'drugs',
  'medicines',
  'alcohol_tobacco',
  'adult',
  'live_animals',
  'counterfeit',
  'stolen',
  'financial',
  'identity_documents',
  'hazardous',
  'unsafe_products',
  'food',
  'risky_services',
  'hate_extremism',
  'surveillance',
  'restricted_property',
  'data_electronics',
];

// Section 8.4
export const moderationResponseSchema = {
  type: 'object',
  properties: {
    decision: { type: 'string', enum: ['approve', 'review', 'reject'] },
    violated_categories: { type: 'array', items: { type: 'string' } },
    contains_personal_info: { type: 'boolean' },
    contains_person_face: { type: 'boolean' },
    reason: { type: 'string' },
  },
  required: ['decision', 'violated_categories', 'contains_personal_info', 'contains_person_face', 'reason'],
};
export const moderationZod = z.object({
  decision: z.enum(['approve', 'review', 'reject']),
  violated_categories: z.array(z.string()).max(10),
  contains_personal_info: z.boolean(),
  contains_person_face: z.boolean(),
  reason: z.string().max(300),
});

export const whereToFindResponseSchema = {
  type: 'object',
  properties: {
    intro: { type: 'string' },
    place_types: {
      type: 'array',
      maxItems: 6,
      items: {
        type: 'object',
        properties: { place: { type: 'string' }, tip: { type: 'string' } },
        required: ['place', 'tip'],
      },
    },
    safety_note: { type: 'string' },
  },
  required: ['intro', 'place_types', 'safety_note'],
};
export const whereToFindZod = z.object({
  intro: z.string().max(400),
  place_types: z.array(z.object({ place: z.string().max(80), tip: z.string().max(200) })).max(6),
  safety_note: z.string().max(300),
});
