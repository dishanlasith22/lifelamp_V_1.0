import { z } from 'zod';

export const planPersonalizeResponseSchema = {
  type: 'object',
  properties: {
    intro: { type: 'string' },
    steps: { type: 'array', maxItems: 3, items: { type: 'string' } },
  },
  required: ['intro', 'steps'],
};

export const planPersonalizeZod = z.object({
  intro: z.string().trim().min(1).max(400),
  steps: z.array(z.string().trim().min(1).max(200)).max(3),
});
