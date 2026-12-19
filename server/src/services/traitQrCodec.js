// Trait QR payload (admin decision, Dec 2026): compact binary, sealed with AES-256-GCM, base64url text.
// Other QR scanners see only random-looking text; changing one character makes it unreadable (GCM tag).
//
// Layout:  [format 1B][key id 1B][IV 12B][ciphertext][tag 16B]   (format + key id are authenticated as AAD)
// Plain:   [share id 16B][birth year 2B][month 1B][day 1B][rules version 1B][count 1B] + count × [trait code 1B][rating 1B]
// The birth date lives ONLY here (never in the database or logs). Trait numbers: astro/traitCodes.js.
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { getConfig } from '../config.js';

const FORMAT = 1;
const KEY_ID = 1; // bump with a new key (keep the old one to read old QRs)
const IV_LEN = 12;
const TAG_LEN = 16;

let keyCache = null;
function key() {
  const c = getConfig();
  const marker = `${c.TRAIT_QR_KEY}|${c.JWT_SECRET}`;
  if (keyCache?.marker === marker) return keyCache.key;
  // DECISION: without TRAIT_QR_KEY the key is derived from JWT_SECRET (HKDF), so no new secret is needed to start.
  // Setting TRAIT_QR_KEY later makes QRs made before it unreadable (they are short-lived: 30 days by default).
  const k = c.TRAIT_QR_KEY
    ? Buffer.from(c.TRAIT_QR_KEY, 'base64')
    : Buffer.from(hkdfSync('sha256', c.JWT_SECRET, 'lifelamp', 'trait-qr-v1', 32));
  keyCache = { marker, key: k };
  return k;
}

const uuidToBytes = (id) => Buffer.from(id.replace(/-/g, ''), 'hex');
const bytesToUuid = (b) => {
  const h = b.toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
};

/**
 * @param {{shareId: string, birthDate: {year:number, month:number, day:number}, rulesVersion: number,
 *          traits: Array<[number, number]>}} p  traits = [trait code, rating 1..5]
 * @returns {string} base64url text for the QR
 */
export function encodeTraitQr({ shareId, birthDate, rulesVersion, traits }) {
  if (traits.length > 255) throw new Error('too many traits');
  const plain = Buffer.alloc(22 + traits.length * 2);
  uuidToBytes(shareId).copy(plain, 0);
  plain.writeUInt16BE(birthDate.year, 16);
  plain.writeUInt8(birthDate.month, 18);
  plain.writeUInt8(birthDate.day, 19);
  plain.writeUInt8(rulesVersion & 0xff, 20);
  plain.writeUInt8(traits.length, 21);
  traits.forEach(([code, rating], i) => {
    plain.writeUInt8(code, 22 + i * 2);
    plain.writeUInt8(rating, 23 + i * 2);
  });
  const head = Buffer.from([FORMAT, KEY_ID]);
  const iv = randomBytes(IV_LEN);
  const cipher = createCipheriv('aes-256-gcm', key(), iv);
  cipher.setAAD(head);
  const body = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([head, iv, body, cipher.getAuthTag()]).toString('base64url');
}

/** @returns {null | {shareId, birthDate, rulesVersion, traits: Array<[number, number]>}} null = not ours / changed */
export function decodeTraitQr(text) {
  if (typeof text !== 'string') return null;
  const clean = text.trim();
  if (!/^[A-Za-z0-9_-]{60,1200}$/.test(clean)) return null;
  const buf = Buffer.from(clean, 'base64url');
  if (buf.length < 2 + IV_LEN + 22 + TAG_LEN || buf[0] !== FORMAT || buf[1] !== KEY_ID) return null;
  try {
    const iv = buf.subarray(2, 2 + IV_LEN);
    const tag = buf.subarray(buf.length - TAG_LEN);
    const decipher = createDecipheriv('aes-256-gcm', key(), iv);
    decipher.setAAD(buf.subarray(0, 2));
    decipher.setAuthTag(tag);
    const plain = Buffer.concat([
      decipher.update(buf.subarray(2 + IV_LEN, buf.length - TAG_LEN)),
      decipher.final(),
    ]);
    const count = plain.readUInt8(21);
    if (plain.length !== 22 + count * 2) return null;
    const traits = [];
    for (let i = 0; i < count; i++) traits.push([plain.readUInt8(22 + i * 2), plain.readUInt8(23 + i * 2)]);
    return {
      shareId: bytesToUuid(plain.subarray(0, 16)),
      birthDate: { year: plain.readUInt16BE(16), month: plain.readUInt8(18), day: plain.readUInt8(19) },
      rulesVersion: plain.readUInt8(20),
      traits,
    };
  } catch {
    return null; // wrong key, changed text or not a LifeLamp QR
  }
}
