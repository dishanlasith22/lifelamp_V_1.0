import { shouldRenewToken, verifyAppToken } from '../services/tokenService.js';
import { AppError } from '../utils/errors.js';

// DECISION: bearer token (Authorization header) instead of a cookie. The Pi Browser loads the
// app inside a webview where third-party cookies to a separate API host are unreliable.
export function requireAuth(req, _res, next) {
  const header = req.headers.authorization ?? '';
  const [scheme, token] = header.split(' ');
  if (scheme !== 'Bearer' || !token) return next(new AppError(401, 'UNAUTHENTICATED', 'Sign in required'));
  try {
    const claims = verifyAppToken(token);
    req.auth = { userId: claims.sub, role: claims.role, renew: shouldRenewToken(claims) };
    next();
  } catch {
    next(new AppError(401, 'UNAUTHENTICATED', 'Session expired, please sign in again'));
  }
}
