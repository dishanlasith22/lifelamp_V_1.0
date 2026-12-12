import jwt from 'jsonwebtoken';
import { getConfig } from '../config.js';

/** Issue the app's own short-lived JWT. Only the user id and role go in it. */
export function signAppToken(user) {
  const { JWT_SECRET, JWT_TTL_MINUTES } = getConfig();
  return jwt.sign({ role: user.role }, JWT_SECRET, {
    subject: user.id,
    expiresIn: `${JWT_TTL_MINUTES}m`,
    algorithm: 'HS256',
    issuer: 'lifelamp',
  });
}

/** @returns {{ sub: string, role: string }} */
export function verifyAppToken(token) {
  return jwt.verify(token, getConfig().JWT_SECRET, { algorithms: ['HS256'], issuer: 'lifelamp' });
}
