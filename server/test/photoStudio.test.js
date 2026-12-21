import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import sharp from 'sharp';
import { useTestConfig } from './helpers/testConfig.js';
import { fakeDb } from './helpers/fakeDb.js';

useTestConfig({ RUNPOD_API_KEY: 'rp-key', GEMINI_API_KEY: 'g', GEMINI_MODEL_CHAT: 'gemini-chat' });

let fake;
let uploads;
let removed;
let styleSaved;
vi.mock('../src/db.js', () => ({
  db: () => ({
    ...fake.client,
    storage: {
      from: () => ({
        upload: async (path, buf, opts) => {
          uploads.push({ path, size: buf.length, opts });
          return { error: null };
        },
        getPublicUrl: (path) => ({
          data: { publicUrl: `https://x.supabase.co/storage/v1/object/public/article-images/${path}` },
        }),
        remove: async (paths) => {
          removed.push(...paths);
          return { error: null };
        },
      }),
    },
  }),
}));
const generateJson = vi.fn();
const assertAiAllowed = vi.fn(async () => {});
vi.mock('../src/services/geminiService.js', () => ({
  generateJson: (...a) => generateJson(...a),
  assertAiAllowed: (...a) => assertAiAllowed(...a),
  AiUnavailableError: class AiUnavailableError extends Error {},
}));
vi.mock('../src/services/settingsService.js', () => ({ getSetting: vi.fn(async (_k, d) => d) }));

const rp = await import('../src/services/runpodClient.js');
const { processItem, buildFinalPrompt, toFeedJpeg } = await import('../src/services/admin/photoWorker.js');
const { catalogArticleZod } = await import('../src/services/schemas/article.js');

const jpeg = await sharp({ create: { width: 64, height: 36, channels: 3, background: '#88aaff' } })
  .jpeg()
  .toBuffer();

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

let fetchMock;
beforeEach(() => {
  uploads = [];
  removed = [];
  generateJson.mockReset();
  assertAiAllowed.mockReset();
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe('runpodClient', () => {
  it('reads the image from every common output shape', () => {
    expect(rp.pickImage({ image_url: 'https://image.runpod.ai/a.png', cost: 0.002 })).toEqual({
      url: 'https://image.runpod.ai/a.png',
    });
    expect(
      rp.pickImage({ cost: 0.003, result: 'https://image.runpod.ai/wavespeed-flux-schnell/x/result.jpeg' }),
    ).toEqual({
      url: 'https://image.runpod.ai/wavespeed-flux-schnell/x/result.jpeg',
    });
    expect(rp.pickImage({ images: [{ data: 'data:image/png;base64,QUJD' }] })).toEqual({ base64: 'QUJD' });
    expect(rp.pickImage(['https://a.example/x.jpg'])).toEqual({ url: 'https://a.example/x.jpg' });
    expect(rp.pickImage({ image_url: 'http://insecure/x.png' })).toBeNull();
    expect(rp.pickCost({ cost: 0.0025 })).toBe(0.0025);
    expect(rp.priceFor('black-forest-labs-flux-1-schnell', 1152, 768)).toBe(0.003); // flat: it returns 1024 x 1024
    expect(rp.priceFor('black-forest-labs-flux-1-dev', 1000, 1000)).toBeCloseTo(0.02, 6);
    expect(rp.priceFor('p-image-t2i', 1152, 768)).toBe(0.005);
    expect(rp.priceFor('my-own-endpoint', 1024, 576)).toBeNull();
  });

  it('sends each model the size in the form it takes', () => {
    const p = { prompt: 'a tree', width: 1152, height: 768, steps: 4 };
    expect(rp.buildInput('p-image-t2i', p)).toEqual({ prompt: 'a tree', aspect_ratio: '3:2', seed: -1 });
    expect(rp.buildInput('z-image-turbo', p)).toMatchObject({ size: '1024*768' });
    const p43 = { ...p, width: 1024, height: 768 };
    expect(rp.buildInput('p-image-t2i', p43)).toMatchObject({ aspect_ratio: '4:3' });
    expect(rp.buildInput('z-image-turbo', p43)).toMatchObject({ size: '1024*768' });
    expect(rp.buildInput('z-image-turbo', { ...p, width: 1280, height: 704 })).toMatchObject({
      size: '1280*720',
    });
    expect(rp.buildInput('black-forest-labs-flux-1-schnell', p)).toMatchObject({ width: 1152, height: 768 });
    expect(rp.buildInput('my-own-endpoint', { ...p, negativePrompt: 'text' })).toMatchObject({
      width: 1152,
      height: 768,
      size: '1152*768',
      negative_prompt: 'text',
    });
  });

  it('sends the input with the key and follows a queued job', async () => {
    fetchMock.mockResolvedValueOnce(json({ id: 'j1', status: 'IN_QUEUE' })).mockResolvedValueOnce(
      json({
        id: 'j1',
        status: 'COMPLETED',
        output: { image_url: 'https://image.runpod.ai/x.jpg', cost: 0.0014 },
      }),
    );
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    const p = rp.generateImage({
      endpoint: 'black-forest-labs-flux-1-schnell',
      prompt: 'a tree',
      width: 1024,
      height: 576,
    });
    await vi.advanceTimersByTimeAsync(3000);
    const out = await p;
    vi.useRealTimers();
    expect(out).toMatchObject({ id: 'j1', image: { url: 'https://image.runpod.ai/x.jpg' }, cost: 0.0014 });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.runpod.ai/v2/black-forest-labs-flux-1-schnell/runsync');
    expect(init.headers.Authorization).toBe('Bearer rp-key');
    expect(JSON.parse(init.body).input).toMatchObject({
      prompt: 'a tree',
      width: 1024,
      height: 576,
      num_inference_steps: 4,
    });
    expect(fetchMock.mock.calls[1][0]).toBe(
      'https://api.runpod.ai/v2/black-forest-labs-flux-1-schnell/status/j1',
    );
  });

  it('marks a 429 as a rate limit and a FAILED job as not retryable', async () => {
    fetchMock.mockResolvedValueOnce(json({ error: 'slow down' }, 429));
    const e1 = await rp
      .generateImage({ endpoint: 'abc-def', prompt: 'x', width: 512, height: 512 })
      .catch((e) => e);
    expect(e1).toMatchObject({ name: 'RunpodError', rateLimited: true, retryable: true });
    fetchMock.mockResolvedValueOnce(
      json({ id: 'j', status: 'FAILED', error: 'width must be divisible by 64' }),
    );
    const e2 = await rp
      .generateImage({ endpoint: 'abc-def', prompt: 'x', width: 512, height: 512 })
      .catch((e) => e);
    expect(e2).toMatchObject({ retryable: false, message: 'width must be divisible by 64' });
  });
});

describe('article schema', () => {
  it('keeps the image prompt the article model wrote, and drops an unusable one', () => {
    const base = {
      insufficient_theory: false,
      title: 'Why leaves turn red',
      summary: 'Leaves turn red because ...',
      body_md: 'x'.repeat(250),
      theory_name: 'Plant pigments',
      discipline: 'science',
      source_refs: [{ title: 'Botany', author_or_org: 'Raven', type: 'textbook' }],
      confidence: 'high',
      dimension_tags: ['knowledge'],
    };
    expect(
      catalogArticleZod.parse({
        ...base,
        image_prompt: '  A close-up of red maple leaves  in soft morning light. ',
      }).image_prompt,
    ).toBe('A close-up of red maple leaves in soft morning light.');
    expect(catalogArticleZod.parse({ ...base, image_prompt: 'leaf' }).image_prompt).toBeNull();
    expect(catalogArticleZod.parse(base).image_prompt).toBeNull();
  });
});

describe('photo worker', () => {
  const job = {
    id: 'job1',
    endpoint: 'black-forest-labs-flux-1-schnell',
    common_prompt: 'Warm documentary photo.',
    negative_prompt: 'text',
    width: 1024,
    height: 576,
    steps: 4,
    guidance: '3.5',
    replace_stock: false,
    overwrite_ai: false,
  };
  let inserted;
  let promptSaved;
  function makeDb({
    prompt = 'Must show: a small tree. Hands planting a small tree in a garden',
    style = 'blend',
    photos = [],
  } = {}) {
    inserted = [];
    promptSaved = null;
    fake = fakeDb({
      tables: {
        articles: (ops) => {
          const up = ops.find((o) => o[0] === 'update');
          if (up) {
            promptSaved = up[1].image_prompt;
            styleSaved = up[1].image_prompt_style;
            return { data: null };
          }
          return {
            data: {
              id: 'a1',
              title: 'How trees clean the air',
              summary: 's',
              body_md: 'b',
              image_prompt: prompt,
              image_prompt_style: style,
              status: 'published',
              categories: { name_en: 'Nature' },
              subcategories: { name_en: 'Trees' },
            },
          };
        },
        article_photos: (ops) => {
          const ins = ops.find((o) => o[0] === 'insert');
          if (ins) inserted.push(...ins[1]);
          const aiOnly = ops.some((o) => o[0] === 'eq' && o[1] === 'provider');
          return { data: aiOnly ? photos.filter((p) => p.provider === 'ai') : photos };
        },
        article_photo_state: () => ({ data: null }),
        ai_call_log: () => ({ data: null }),
      },
    });
  }

  it('builds the prompt: article description first, then the common style', () => {
    expect(buildFinalPrompt('A tree in rain.', 'Soft light')).toBe('A tree in rain. Soft light');
    expect(buildFinalPrompt('A tree', '')).toBe('A tree.');
  });

  it('makes the photo, stores it in our bucket and puts it first before kept stock photos', async () => {
    makeDb({
      photos: [
        { position: 1, provider: 'pexels', url: 'https://images.pexels.com/p/1.jpg', photographer: 'Ana' },
      ],
    });
    fetchMock
      .mockResolvedValueOnce(
        json({
          id: 'j',
          status: 'COMPLETED',
          output: { image_url: 'https://image.runpod.ai/o.jpg', cost: 0.0014 },
        }),
      )
      .mockResolvedValueOnce(new Response(jpeg, { status: 200 }));
    const r = await processItem(job, { id: 'i1', article_id: 'a1', attempts: 1 });
    expect(r.status).toBe('done');
    expect(r.cost).toBeCloseTo(0.0014, 6);
    expect(r.prompt).toMatch(
      /^a small tree, each clearly visible, whole, sharp and recognisable\. Hands planting a small tree in a garden\. Warm documentary photo\. One single continuous photograph/,
    );
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).input.negative_prompt).toBe('text');
    expect(uploads).toHaveLength(1);
    expect(uploads[0].path).toMatch(/^a1\/.+\.jpg$/);
    expect(inserted.map((p) => [p.position, p.provider])).toEqual([
      [1, 'ai'],
      [2, 'pexels'],
    ]);
    expect(inserted[0].url).toMatch(/\/storage\/v1\/object\/public\/article-images\/a1\//);
    expect(generateJson).not.toHaveBeenCalled();
  });

  it('writes the description again for another style, but keeps a typed one', async () => {
    makeDb({ style: 'simple' });
    generateJson.mockResolvedValueOnce({
      ok: true,
      data: {
        image_prompt:
          'Must show: an oak leaf. Layout: one subject. Centre: a sharp young oak leaf. Background: a misty green forest.',
      },
    });
    fetchMock
      .mockResolvedValueOnce(
        json({ id: 'j', status: 'COMPLETED', output: { result: 'https://image.runpod.ai/o.jpg' } }),
      )
      .mockResolvedValueOnce(new Response(jpeg, { status: 200 }));
    const r = await processItem(
      { ...job, params: { style: 'blend' } },
      { id: 'i1', article_id: 'a1', attempts: 1 },
    );
    expect(r.status).toBe('done');
    expect(generateJson.mock.calls[0][0].systemPrompt).toMatch(/MUST SHOW/);
    expect(generateJson.mock.calls[0][0].userContent).toMatch(/SUB CATEGORY: Trees/);
    expect(styleSaved).toBe('blend');

    generateJson.mockClear();
    makeDb({ style: 'manual', prompt: 'Hands planting a small tree in a garden' });
    fetchMock
      .mockResolvedValueOnce(
        json({ id: 'j', status: 'COMPLETED', output: { result: 'https://image.runpod.ai/o.jpg' } }),
      )
      .mockResolvedValueOnce(new Response(jpeg, { status: 200 }));
    const k = await processItem(
      { ...job, params: { style: 'simple' } },
      { id: 'i2', article_id: 'a1', attempts: 1 },
    );
    expect(k.status).toBe('done');
    expect(generateJson).not.toHaveBeenCalled();
    expect(k.prompt).toMatch(
      /^Hands planting a small tree in a garden\. Warm documentary photo\. Everything in sharp focus/,
    );
  });

  it('crops a square image to the job shape before storing it', async () => {
    const square = await sharp({ create: { width: 1024, height: 1024, channels: 3, background: '#fff' } })
      .jpeg()
      .toBuffer();
    const out = await toFeedJpeg(square, { width: 1152, height: 768 });
    expect([out.width, out.height]).toEqual([1024, 683]);
    const f43 = await toFeedJpeg(square, { width: 1024, height: 768 });
    expect([f43.width, f43.height]).toEqual([1024, 768]);
    const same = await toFeedJpeg(square);
    expect([same.width, same.height]).toEqual([1024, 1024]);
  });

  it('writes the description again when the job asks for it', async () => {
    makeDb({});
    generateJson.mockResolvedValueOnce({
      ok: true,
      data: { image_prompt: 'A bright close-up of fresh green tea leaves.' },
    });
    fetchMock
      .mockResolvedValueOnce(
        json({
          id: 'j',
          status: 'COMPLETED',
          output: { result: 'https://image.runpod.ai/o.jpg', cost: 0.003 },
        }),
      )
      .mockResolvedValueOnce(new Response(jpeg, { status: 200 }));
    const r = await processItem(
      { ...job, params: { rewrite_prompts: true } },
      { id: 'i1', article_id: 'a1', attempts: 1 },
    );
    expect(r.status).toBe('done');
    expect(generateJson).toHaveBeenCalledTimes(1);
    // A blend description without its "Must show:" start gets the article title as the thing to show.
    expect(r.prompt).toMatch(
      /, each clearly visible, whole, sharp and recognisable\. A bright close-up of fresh green tea leaves\. /,
    );
    expect(r.prompt).not.toMatch(/Must show/);
  });

  it('turns the layout labels into places in one scene (no corner boxes)', async () => {
    const { forImageModel } = await import('../src/services/prompts/imagePrompt.v4.js');
    expect(
      forImageModel(
        'Must show: a horse. Layout: one continuous photograph, not a collage. Centre: a horse. Top left: a saddle. Background: hills. Blend: light.',
      ),
    ).toBe(
      'a horse, each clearly visible, whole, sharp and recognisable. One continuous photograph, not a collage. In the centre: a horse. In the upper left, further back, part of the same scene: a saddle. Behind everything: hills. All of it joined by light.',
    );
  });

  it('never asks for a blurred background', async () => {
    const ip = await import('../src/services/prompts/imagePrompt.v4.js');
    const out = ip.forImageModel(
      'Must show: a ship. Centre: a ship on a sea with a blurred background and soft bokeh. Blend: gentle double-exposure fades and shallow depth of field, edges melt softly.',
    );
    expect(out).not.toMatch(/blur|bokeh|double[- ]exposure|shallow|softly/i);
    expect(out).toMatch(/deep depth of field/);
    for (const style of ip.PHOTO_STYLES) {
      expect(ip.STYLE_SUFFIX[style]).toMatch(/sharp focus from front to back/);
      expect(ip.systemPrompt(style)).toMatch(/SHARP EVERYWHERE/);
      expect(ip.systemPrompt(style)).not.toMatch(/mist and|double-exposure fades/);
    }
  });

  it('writes a v3 blend description (no "Must show:") again', async () => {
    makeDb({ prompt: 'A seamless double-exposure photo montage. Front: a tree.' });
    generateJson.mockResolvedValueOnce({
      ok: true,
      data: { image_prompt: 'Must show: a train. Layout: one subject. Centre: a red train.' },
    });
    fetchMock
      .mockResolvedValueOnce(
        json({ id: 'j', status: 'COMPLETED', output: { result: 'https://image.runpod.ai/o.jpg' } }),
      )
      .mockResolvedValueOnce(new Response(jpeg, { status: 200 }));
    const r = await processItem(job, { id: 'i1', article_id: 'a1', attempts: 1 });
    expect(r.status).toBe('done');
    expect(generateJson).toHaveBeenCalledTimes(1);
    expect(promptSaved).toBe('Must show: a train. Layout: one subject. Centre: a red train.');
  });

  it('writes and saves a missing description once, then uses it', async () => {
    makeDb({ prompt: null });
    generateJson.mockResolvedValueOnce({
      ok: true,
      data: { image_prompt: 'Rows of green trees beside a busy road' },
    });
    fetchMock
      .mockResolvedValueOnce(
        json({
          id: 'j',
          status: 'COMPLETED',
          output: { image_url: 'https://image.runpod.ai/o.jpg', cost: 0.001 },
        }),
      )
      .mockResolvedValueOnce(new Response(jpeg, { status: 200 }));
    const r = await processItem(job, { id: 'i1', article_id: 'a1', attempts: 1 });
    expect(r.status).toBe('done');
    expect(promptSaved).toMatch(/^Must show: .+\. Rows of green trees beside a busy road$/);
    expect(generateJson.mock.calls[0][0]).toMatchObject({ purpose: 'image_prompt', model: 'gemini-chat' });
  });

  it('skips an article that already has an AI photo unless the job overwrites', async () => {
    makeDb({ photos: [{ position: 1, provider: 'ai', url: 'u' }] });
    expect((await processItem(job, { id: 'i', article_id: 'a1', attempts: 1 })).status).toBe('skipped');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('pauses the job on a RunPod rate limit and retries on a server error', async () => {
    makeDb();
    fetchMock.mockResolvedValueOnce(json({ error: 'too many' }, 429));
    expect(await processItem(job, { id: 'i', article_id: 'a1', attempts: 1 })).toMatchObject({
      status: 'pause',
    });
    fetchMock.mockResolvedValueOnce(json({ error: 'oops' }, 502));
    expect(await processItem(job, { id: 'i', article_id: 'a1', attempts: 1 })).toMatchObject({
      status: 'retry',
    });
  });
});

describe('photo worker: Personal growth lessons (0037)', () => {
  it('loads a chat lesson from articles_library, writes its description there and makes the photo', async () => {
    let librarySaved = null;
    const inserted = [];
    fake = fakeDb({
      tables: {
        articles: () => ({ data: null }), // not a catalog article
        articles_library: (ops) => {
          const up = ops.find((o) => o[0] === 'update');
          if (up) {
            librarySaved = up[1];
            return { data: null };
          }
          return {
            data: {
              id: 'g1',
              title: 'Calming down when angry',
              summary: 's',
              body_md: 'b',
              image_prompt: null,
              image_prompt_style: null,
              status: 'approved',
              topic_key: 'anger_management',
              catalog_mirror: false,
              translated_from_id: null,
              deleted_at: null,
            },
          };
        },
        taxonomy_topics: () => ({ data: { labels: { en: 'Anger management' } } }),
        article_photos: (ops) => {
          const ins = ops.find((o) => o[0] === 'insert');
          if (ins) inserted.push(...ins[1]);
          return { data: [] };
        },
        article_photo_state: () => ({ data: null }),
        ai_call_log: () => ({ data: null }),
      },
    });
    generateJson.mockResolvedValueOnce({
      ok: true,
      data: { image_prompt: 'Must show: a cup of tea. A calm table by a bright window with a cup of tea.' },
    });
    fetchMock
      .mockResolvedValueOnce(
        json({ id: 'j', status: 'COMPLETED', output: { result: 'https://image.runpod.ai/o.jpg' } }),
      )
      .mockResolvedValueOnce(new Response(jpeg, { status: 200 }));
    const r = await processItem(
      {
        id: 'job2',
        endpoint: 'black-forest-labs-flux-1-schnell',
        common_prompt: 'Bright photo.',
        width: 1024,
        height: 768,
        steps: 4,
        guidance: '3.5',
        replace_stock: true,
        overwrite_ai: false,
        params: { style: 'blend' },
      },
      { id: 'i1', article_id: 'g1', attempts: 1 },
    );
    expect(r.status).toBe('done');
    const content = generateJson.mock.calls[0][0].userContent;
    expect(content).toMatch(/Personal growth/);
    expect(content).toMatch(/SUB CATEGORY: Anger management/);
    expect(librarySaved).toMatchObject({ image_prompt_style: 'blend' });
    expect(librarySaved.image_prompt).toMatch(/cup of tea/);
    expect(inserted[0]).toMatchObject({ article_id: 'g1', position: 1, provider: 'ai' });
  });

  it('skips a translation or a catalog mirror (only master chat lessons get photos)', async () => {
    fake = fakeDb({
      tables: {
        articles: () => ({ data: null }),
        articles_library: () => ({
          data: {
            id: 'g2',
            status: 'approved',
            catalog_mirror: false,
            translated_from_id: 'g1',
            deleted_at: null,
          },
        }),
      },
    });
    const r = await processItem({ id: 'job3', overwrite_ai: false }, { id: 'i2', article_id: 'g2' });
    expect(r).toMatchObject({ status: 'skipped' });
  });
});
