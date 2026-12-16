import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { useTestConfig } from './helpers/testConfig.js';
import { fakeDb } from './helpers/fakeDb.js';

useTestConfig({ PEXELS_API_KEY: 'pexels-key', UNSPLASH_ACCESS_KEY: 'unsplash-key' });

let fake;
let saved;
let state;
vi.mock('../src/db.js', () => ({ db: () => fake.client }));
vi.mock('../src/services/settingsService.js', () => ({
  getSetting: vi.fn(async (k, d) => ({ article_photos_per_article: 3 })[k] ?? d),
}));

const { queryFromTitle, fillArticlePhotos, photosFor, _resetPhotoPauses } =
  await import('../src/services/photoService.js');

const pexelsPhoto = (id) => ({
  id,
  width: 1200,
  height: 800,
  alt: `Pexels ${id}`,
  photographer: 'Ana',
  photographer_url: 'https://www.pexels.com/@ana',
  url: `https://www.pexels.com/photo/${id}/`,
  src: { large: `https://images.pexels.com/photos/${id}/p.jpeg?h=650` },
});
const unsplashPhoto = (id) => ({
  id,
  width: 1200,
  height: 800,
  alt_description: `Unsplash ${id}`,
  user: { name: 'Ben', links: { html: 'https://unsplash.com/@ben' } },
  urls: { regular: `https://images.unsplash.com/photo-${id}?w=1080` },
  links: {
    html: `https://unsplash.com/photos/${id}`,
    download_location: `https://api.unsplash.com/photos/${id}/download`,
  },
});

function makeDb({ title = 'Why the Sky Is Blue', language = 'en', existing = [] } = {}) {
  saved = [];
  state = [];
  fake = fakeDb({
    tables: {
      articles_library: () => ({ data: { id: 'a1', title, topic_key: 'light', language } }),
      taxonomy_topics: () => ({ data: { labels: { en: 'Light and Colour' } } }),
      article_photos: (ops) => {
        const ins = ops.find((o) => o[0] === 'insert');
        if (ins) saved.push(...ins[1]);
        return { data: ops.some((o) => o[0] === 'select') ? existing : null };
      },
      article_photo_state: (ops) => {
        const up = ops.find((o) => o[0] === 'upsert');
        if (up) state.push(up[1]);
        return { data: null };
      },
    },
    rpc: { feed_card_categories: () => ({ data: [{ labels: { en: 'Universe and Space' } }] }) },
  });
}

let fetchMock;
function stubFetch(handler) {
  fetchMock = vi.fn(async (url) => {
    const r = handler(String(url));
    return new Response(JSON.stringify(r.body ?? {}), { status: r.status ?? 200 });
  });
  vi.stubGlobal('fetch', fetchMock);
}

beforeEach(() => _resetPhotoPauses());
afterEach(() => vi.unstubAllGlobals());

describe('photo search query', () => {
  it('keeps up to 4 meaningful words of the title', () => {
    expect(queryFromTitle('Why the Sky Is Blue: Rayleigh Scattering Explained Simply')).toBe(
      'sky blue rayleigh scattering',
    );
    expect(queryFromTitle('')).toBe('');
  });
});

describe('fillArticlePhotos', () => {
  it('takes Pexels first, tops up from Unsplash, saves credit links and tells Unsplash the photo is used', async () => {
    makeDb();
    stubFetch((url) => {
      if (url.startsWith('https://api.pexels.com/'))
        return { body: { photos: [pexelsPhoto(1), pexelsPhoto(2)] } };
      if (url.startsWith('https://api.unsplash.com/search'))
        return { body: { results: [unsplashPhoto('u1')] } };
      return { body: {} };
    });
    expect(await fillArticlePhotos('a1')).toBe(3);
    expect(saved.map((p) => p.provider)).toEqual(['pexels', 'pexels', 'unsplash']);
    expect(saved.map((p) => p.position)).toEqual([1, 2, 3]);
    expect(saved[0]).toMatchObject({
      url: 'https://images.pexels.com/photos/1/p.jpeg?h=650',
      photographer: 'Ana',
      photographer_url: 'https://www.pexels.com/@ana',
      query: 'sky blue',
    });
    expect(saved[2].photographer_url).toBe(
      'https://unsplash.com/@ben?utm_source=lifelamp&utm_medium=referral',
    );
    expect(state.at(-1)).toMatchObject({ article_id: 'a1', status: 'done' });
    const pexelsCall = fetchMock.mock.calls.find(([u]) => String(u).includes('api.pexels.com'));
    expect(pexelsCall[1].headers.Authorization).toBe('pexels-key');
    await new Promise((r) => setTimeout(r, 0));
    expect(fetchMock.mock.calls.some(([u]) => String(u).endsWith('/photos/u1/download'))).toBe(true);
  });

  it('drops photos whose image is not on the provider CDN', async () => {
    makeDb();
    stubFetch((url) =>
      url.startsWith('https://api.pexels.com/')
        ? { body: { photos: [{ ...pexelsPhoto(9), src: { large: 'https://evil.example.com/x.jpg' } }] } }
        : { body: { results: [] } },
    );
    expect(await fillArticlePhotos('a1')).toBe(0);
    expect(saved).toHaveLength(0);
    expect(state.at(-1)).toMatchObject({ status: 'none' });
  });

  it('falls back to the sub category name when the title finds nothing', async () => {
    makeDb();
    stubFetch((url) =>
      url.includes('light%20colour') && url.includes('pexels')
        ? { body: { photos: [pexelsPhoto(5)] } }
        : { body: { photos: [], results: [] } },
    );
    expect(await fillArticlePhotos('a1')).toBe(1);
    expect(saved[0].query).toBe('light colour');
  });

  it('records an error (retried later) and pauses a provider after 429', async () => {
    makeDb();
    stubFetch(() => ({ status: 429 }));
    expect(await fillArticlePhotos('a1')).toBe(0);
    expect(state.at(-1)).toMatchObject({ status: 'error', attempts: 1 });
    const calls = fetchMock.mock.calls.length;
    await fillArticlePhotos('a1');
    expect(fetchMock.mock.calls.length).toBe(calls); // both providers paused: no new requests
  });

  it('searches nothing without API keys', async () => {
    useTestConfig({ PEXELS_API_KEY: '', UNSPLASH_ACCESS_KEY: '' });
    makeDb();
    stubFetch(() => ({ body: {} }));
    expect(await fillArticlePhotos('a1')).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
    useTestConfig({ PEXELS_API_KEY: 'pexels-key', UNSPLASH_ACCESS_KEY: 'unsplash-key' });
  });
});

describe('photosFor', () => {
  it('groups photos per article and adds the provider link', async () => {
    fake = fakeDb({
      tables: {
        article_photos: () => ({
          data: [
            {
              article_id: 'a1',
              position: 1,
              provider: 'unsplash',
              url: 'https://images.unsplash.com/p',
              photographer: 'Ben',
            },
            {
              article_id: 'a1',
              position: 2,
              provider: 'pexels',
              url: 'https://images.pexels.com/p',
              photographer: 'Ana',
            },
          ],
        }),
      },
    });
    const m = await photosFor(['a1', 'a1', null]);
    expect(m.get('a1')).toHaveLength(2);
    expect(m.get('a1')[0].providerUrl).toBe('https://unsplash.com/?utm_source=lifelamp&utm_medium=referral');
    expect(m.get('a1')[1].providerUrl).toBe('https://www.pexels.com');
  });
});
