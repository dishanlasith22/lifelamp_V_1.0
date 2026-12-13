import { randomUUID } from 'node:crypto';
import { db } from '../db.js';
import { getConfig } from '../config.js';
import { logger } from '../logger.js';
import { AppError } from '../utils/errors.js';

// Private bucket; photos are only ever shown through short-lived signed URLs (Section 4).
const bucket = () => db().storage.from(getConfig().SUPABASE_STORAGE_BUCKET);

export async function uploadIntentPhoto(userId, jpegBuffer) {
  const path = `${userId}/${randomUUID()}.jpg`;
  const { error } = await bucket().upload(path, jpegBuffer, { contentType: 'image/jpeg', upsert: false });
  if (error) {
    logger.error({ err: error.message }, 'photo upload failed');
    throw new AppError(502, 'PHOTO_UPLOAD_FAILED', 'The photo could not be saved. Please try again.');
  }
  return path;
}

/** @returns {Promise<Map<string, string>>} path → signed URL (1 hour) */
export async function signedUrls(paths) {
  const unique = [...new Set(paths.filter(Boolean))];
  if (!unique.length) return new Map();
  const { data, error } = await bucket().createSignedUrls(unique, 3600);
  if (error) {
    logger.warn({ err: error.message }, 'signed URL creation failed');
    return new Map();
  }
  return new Map((data ?? []).filter((d) => d.signedUrl).map((d) => [d.path, d.signedUrl]));
}

export async function removePhotos(paths) {
  const list = paths.filter(Boolean);
  if (!list.length) return;
  const { error } = await bucket().remove(list);
  if (error) logger.warn({ err: error.message }, 'photo removal failed');
}
