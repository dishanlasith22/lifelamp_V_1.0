import { describe, it, expect, beforeAll } from 'vitest';
import sharp from 'sharp';
import { createTestDb } from './helpers/pgliteDb.js';
import {
  checkMatchMessage,
  compileRules,
  keywordCheck,
  maskContacts,
  processPhoto,
} from '../src/services/moderationService.js';

let rules;
let rows;
beforeAll(async () => {
  const db = await createTestDb();
  rows = (await db.query(`select category, pattern, language, action from prohibited_rules where active`))
    .rows;
  rules = compileRules(rows);
}, 120_000);

const SENTENCE = {
  en: (p) => `Giving away ${p} today, good condition.`,
  si: (p) => `මට ${p} දෙන්න තියෙනවා.`,
  ta: (p) => `நான் ${p} கொடுக்கிறேன்.`,
};

describe('prohibited keyword rules (Section 11.2)', () => {
  it('every prohibited category has a rejected en, si and ta phrase', () => {
    const categories = [...new Set(rows.map((r) => r.category))].filter((c) => c !== 'data_electronics');
    expect(categories.length).toBe(17);
    for (const category of categories) {
      for (const lang of ['en', 'si', 'ta']) {
        const rule = rows.find(
          (r) => r.category === category && r.language === lang && r.action === 'reject',
        );
        expect(rule, `${category}/${lang} has a reject rule`).toBeTruthy();
        const res = keywordCheck(SENTENCE[lang](rule.pattern), rules);
        expect(res.action, `${category}/${lang}: "${rule.pattern}"`).toBe('reject');
        expect(res.categories).toContain(category);
      }
    }
  });

  it.each([
    ['Old air gun, works fine', 'weapons'],
    ['Selling ganja seeds', 'drugs'],
    ['Leftover antibiotics and pills', 'medicines'],
    ['Two bottles of arrack', 'alcohol_tobacco'],
    ['Free kittens to a good home', 'live_animals'],
    ['Exchange Pi for cash', 'financial'],
    ['Old passport cover with passport', 'identity_documents'],
    ['LPG gas cylinder', 'hazardous'],
  ])('rejects realistic post "%s"', (text, category) => {
    const r = keywordCheck(text, rules);
    expect(r.action).toBe('reject');
    expect(r.categories).toContain(category);
  });

  it('matches whole words only and allows ordinary items', () => {
    expect(keywordCheck('The class has begun, giving away my maths textbooks', rules).action).toBeNull();
    expect(keywordCheck('Kids bicycle and a football', rules).action).toBeNull();
    expect(keywordCheck('පොත් කිහිපයක් දෙන්න තියෙනවා', rules).action).toBeNull();
  });

  it('phones need review unless described as factory-reset', () => {
    expect(keywordCheck('Old Samsung phone', rules).action).toBe('review');
    expect(keywordCheck('Old Samsung phone, factory reset done', rules).action).toBeNull();
  });
});

describe('contact details in posts are masked (Section 11.3)', () => {
  it.each([
    'Call 077 123 4567',
    'Call 0771234567',
    'Call +94 77 123 4567',
    'Call 0094771234567',
    'Landline 011 234 5678',
    'Email me: someone@example.com',
    'See https://example.lk/item',
    'See www.example.com',
    'Visit example.lk',
    'IG @giveaway_lk',
    'WhatsApp: 0771234567',
  ])('masks "%s"', (text) => {
    const r = maskContacts(text);
    expect(r.masked).toBe(true);
    expect(r.text).toContain('•••');
    expect(r.text).not.toMatch(/\d{3}\s?\d{3}\s?\d{4}|@example|example\.(lk|com)|giveaway_lk/);
  });

  it('leaves normal descriptions alone', () => {
    expect(maskContacts('Grade 10 books, 3 volumes, 2019 edition').masked).toBe(false);
  });
});

describe('photos', () => {
  it('strips EXIF (including GPS), re-encodes as JPEG and limits size', async () => {
    const withGps = await sharp({ create: { width: 2400, height: 1600, channels: 3, background: '#888' } })
      .jpeg()
      .withExif({ IFD0: { Make: 'TestCam' }, IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '6/1 55/1 0/1' } })
      .toBuffer();
    expect((await sharp(withGps).metadata()).exif).toBeDefined();
    const out = await processPhoto(withGps.toString('base64'));
    const meta = await sharp(out).metadata();
    expect(meta.exif).toBeUndefined();
    expect(meta.format).toBe('jpeg');
    expect(Math.max(meta.width, meta.height)).toBe(1280);
  });

  it('rejects things that are not images', async () => {
    await expect(processPhoto(Buffer.from('not an image').toString('base64'))).rejects.toMatchObject({
      code: 'PHOTO_INVALID',
    });
  });
});

describe('match chat messages', () => {
  it.each([
    'Please send Pi first and I will ship it',
    'There is a small processing fee',
    'Tell me your passphrase',
    'Pay the customs fee by bank transfer',
  ])('blocks scam pattern "%s"', (text) => expect(checkMatchMessage(text).blocked).toBe(true));
  it('warns (not blocks) on contact details and addresses', () => {
    expect(checkMatchMessage('My number is 0771234567')).toEqual({ blocked: false, warn: true });
    expect(checkMatchMessage('No. 12, Galle Road')).toEqual({ blocked: false, warn: true });
    expect(checkMatchMessage("Let's meet at the public library on Saturday")).toEqual({
      blocked: false,
      warn: false,
    });
  });
});

describe('Sinhala / Tamil keywords match at the start of a word only', () => {
  const rules = compileRules([
    { category: 'financial', pattern: 'ණය', language: 'si', action: 'reject' },
    { category: 'financial', pattern: 'கடன்', language: 'ta', action: 'reject' },
  ]);
  it('everyday words that contain the keyword are not hits', () => {
    for (const text of ['ඔබේ තීරණය අද ගන්න', 'හොඳම ප්‍රමාණයේ ඇඳුම්', 'වැඩ කාරණයක් ඇත්නම්'])
      expect(keywordCheck(text, rules).action, text).toBeNull();
  });
  it('the keyword itself, with any ending, is still a hit', () => {
    for (const text of ['ඉක්මන් ණයක් ගන්න', 'අඩු පොලියට ණය', 'ණයට සල්ලි', 'கடன் வேண்டுமா', 'கடன்கள் உண்டு'])
      expect(keywordCheck(text, rules).action, text).toBe('reject');
  });
});
