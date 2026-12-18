import { z } from 'zod';

const str = { type: 'string' };
const strList = (max) => ({ type: 'array', maxItems: max, items: str });

export const horoscopeGuideResponseSchema = {
  type: 'object',
  properties: {
    intro: str,
    personality: {
      type: 'object',
      properties: { summary: str, strengths: strList(4), growth: strList(3) },
      required: ['summary', 'strengths', 'growth'],
    },
    career: {
      type: 'object',
      properties: {
        summary: str,
        fields: {
          type: 'array',
          maxItems: 5,
          items: {
            type: 'object',
            properties: { name: str, why: str },
            required: ['name', 'why'],
          },
        },
        work_style: str,
        suggested_categories: strList(3),
      },
      required: ['summary', 'fields', 'work_style', 'suggested_categories'],
    },
    yogas: {
      type: 'array',
      maxItems: 12,
      items: {
        type: 'object',
        properties: { key: str, name: str, meaning: str },
        required: ['key', 'name', 'meaning'],
      },
    },
    strength: {
      type: 'object',
      properties: { summary: str },
      required: ['summary'],
    },
    current_period: {
      type: 'object',
      properties: { summary: str, focus: strList(4), next: str },
      required: ['summary', 'focus', 'next'],
    },
    closing: str,
  },
  required: ['intro', 'personality', 'career', 'yogas', 'strength', 'current_period', 'closing'],
};

const text = (max) => z.string().trim().min(1).max(max);
const items = (n, max) => z.array(text(max)).max(n);

// Limits are generous (Sinhala / Tamil words are long); the prompt asks for much shorter text.
export const horoscopeGuideZod = z.object({
  intro: text(600),
  personality: z.object({ summary: text(2000), strengths: items(4, 300), growth: items(3, 300) }),
  career: z.object({
    summary: text(2000),
    fields: z.array(z.object({ name: text(120), why: text(400) })).max(5),
    work_style: text(600),
    suggested_categories: z.array(z.string().trim()).max(3),
  }),
  yogas: z.array(z.object({ key: z.string().trim(), name: text(120), meaning: text(800) })).max(12),
  strength: z.object({ summary: text(1500) }),
  current_period: z.object({ summary: text(1800), focus: items(4, 300), next: text(600) }),
  closing: text(600),
});
