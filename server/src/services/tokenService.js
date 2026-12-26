import jwt from 'jsonwebtoken';
import { getConfig } from '../config.js';

const RENEW_AFTER_SECONDS = 24 * 60 * 60;

/** Issue the app's own JWT. Only the user id and role go in it. */
export function signAppToken(user) {
  const { JWT_SECRET, JWT_TTL_MINUTES } = getConfig();
  return jwt.sign({ role: user.role }, JWT_SECRET, {
    subject: user.id,
    expiresIn: `${JWT_TTL_MINUTES}m`,
    algorithm: 'HS256',
    issuer: 'lifelamp',
  });
}

/**
 * A token in use is replaced by GET /me once it is a day old (or half-way through a shorter life), so an active
 * user is never signed out; an unused one still expires after JWT_TTL_MINUTES.
 * @param {{ iat: number, exp: number }} claims
 */
export function shouldRenewToken({ iat, exp }, now = Date.now() / 1000) {
  return now - iat >= Math.min(RENEW_AFTER_SECONDS, (exp - iat) / 2);
}

/** @returns {{ sub: string, role: string, iat: number, exp: number }} */
export function verifyAppToken(token) {
  return jwt.verify(token, getConfig().JWT_SECRET, { algorithms: ['HS256'], issuer: 'lifelamp' });
}
