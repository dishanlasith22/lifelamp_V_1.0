import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { z } from 'zod';
import { db } from '../../db.js';
import { logger } from '../../logger.js';
import { AppError, unwrap } from '../../utils/errors.js';
import { logAudit } from '../auditService.js';
import { fillArticlePhotos, photoProvidersConfigured, photosFor } from '../photoService.js';

// Category pictures (the "profile picture" of feed cards). Public bucket: not personal data.
const BUCKET = 'category-images';
const bucket = () => db().storage.from(BUCKET);
const UUID = z.string().uuid();
const MAX_BYTES = 6 * 1024 * 1024;

export async function listCategoryImages() {
  const rows = unwrap(
    await db()
      .from('life_categories')
      .select('id, key, labels, icon, image_url, sort_order')
      .eq('active', true)
      .is('deleted_at', null)
      .order('sort_order'),
  );
  return {
    categories: rows.map((c) => ({
      id: c.id,
      key: c.key,
      labels: c.labels,
      icon: c.icon,
      imageUrl: c.image_url,
    })),
  };
}

/** Square, metadata-free JPEG (EXIF dropped by re-encoding), 512 px. */
async function processImage(base64) {
  const input = Buffer.from(String(base64 ?? ''), 'base64');
  if (!input.length || input.length > MAX_BYTES) {
    throw new AppError(400, 'IMAGE_INVALID', 'The picture must be an image under 6 MB.');
  }
  try {
    const meta = await sharp(input).metadata();
    if (!['jpeg', 'png', 'webp', 'heif', 'avif'].includes(meta.format)) throw new Error('format');
    return await sharp(input)
      .rotate()
      .resize(512, 512, { fit: 'cover', position: 'attention' })
      .jpeg({ quality: 82, mozjpeg: true })
      .toBuffer();
  } catch {
    throw new AppError(400, 'IMAGE_INVALID', 'The picture could not be read. Please try another image.');
  }
}

const ourPath = (url) => {
  const m = String(url ?? '').match(new RegExp(`/storage/v1/object/public/${BUCKET}/(.+)$`));
  return m ? decodeURIComponent(m[1]) : null;
};

async function getCategory(id) {
  const c = unwrap(
    await db().from('life_categories').select('id, key, image_url').eq('id', UUID.parse(id)).maybeSingle(),
  );
  if (!c) throw new AppError(404, 'CATEGORY_NOT_FOUND', 'Category not found.');
  return c;
}

export async function setCategoryImage(actor, id, body) {
  const { imageBase64 } = z.object({ imageBase64: z.string().min(10).max(9_000_000) }).parse(body);
  const cat = await getCategory(id);
  const jpeg = await processImage(imageBase64);
  const path = `${cat.id}/${randomUUID()}.jpg`;
  const { error } = await bucket().upload(path, jpeg, { contentType: 'image/jpeg', upsert: false });
  if (error) {
    logger.error({ err: error.message }, 'category image upload failed');
    throw new AppError(502, 'IMAGE_UPLOAD_FAILED', 'The picture could not be saved. Please try again.');
  }
  const url = bucket().getPublicUrl(path).data.publicUrl;
  unwrap(await db().from('life_categories').update({ image_url: url }).eq('id', cat.id));
  const old = ourPath(cat.image_url);
  if (old)
    await bucket()
      .remove([old])
      .catch(() => {});
  await logAudit(actor.id, 'category.image_set', 'life_category', cat.id, { key: cat.key });
  return { id: cat.id, imageUrl: url };
}

export async function removeCategoryImage(actor, id) {
  const cat = await getCategory(id);
  unwrap(await db().from('life_categories').update({ image_url: null }).eq('id', cat.id));
  const old = ourPath(cat.image_url);
  if (old)
    await bucket()
      .remove([old])
      .catch(() => {});
  await logAudit(actor.id, 'category.image_remove', 'life_category', cat.id, { key: cat.key });
  return { id: cat.id, imageUrl: null };
}

/** Photos belong to the master article; a translation shows its master's photos. */
async function masterId(articleId) {
  const a = unwrap(
    await db()
      .from('articles_library')
      .select('id, translated_from_id')
      .eq('id', UUID.parse(articleId))
      .is('deleted_at', null)
      .maybeSingle(),
  );
  if (!a) throw new AppError(404, 'NOT_FOUND', 'Article not found.');
  return a.translated_from_id ?? a.id;
}

export async function getArticlePhotos(articleId) {
  const id = await masterId(articleId);
  const [photos, state] = await Promise.all([
    photosFor([id]),
    db()
      .from('article_photo_state')
      .select('status, tried_at, error')
      .eq('article_id', id)
      .maybeSingle()
      .then(unwrap),
  ]);
  const rows =
    unwrap(await db().from('article_photos').select('position').eq('article_id', id).order('position')) ?? [];
  return {
    articleId: id,
    configured: photoProvidersConfigured(),
    state: state ?? null,
    photos: (photos.get(id) ?? []).map((p, i) => ({ ...p, position: rows[i]?.position ?? i + 1 })),
  };
}

export async function refreshArticlePhotos(actor, articleId) {
  if (!photoProvidersConfigured()) {
    throw new AppError(
      400,
      'PHOTOS_NOT_CONFIGURED',
      'Add PEXELS_API_KEY or UNSPLASH_ACCESS_KEY to server/.env to find photos.',
    );
  }
  const id = await masterId(articleId);
  const n = await fillArticlePhotos(id, { replace: true });
  await logAudit(actor.id, 'article.photos_refresh', 'article', id, { photos: n });
  return getArticlePhotos(id);
}

export async function removeArticlePhoto(actor, articleId, position) {
  const id = await masterId(articleId);
  const pos = z.coerce.number().int().min(1).max(4).parse(position);
  unwrap(await db().from('article_photos').delete().eq('article_id', id).eq('position', pos));
  // Keep the state 'done' so autofill does not put a removed photo back.
  unwrap(
    await db()
      .from('article_photo_state')
      .upsert({ article_id: id, status: 'done', tried_at: new Date().toISOString(), attempts: 1 }),
  );
  await logAudit(actor.id, 'article.photo_remove', 'article', id, { position: pos });
  return getArticlePhotos(id);
}
