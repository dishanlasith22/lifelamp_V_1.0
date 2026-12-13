import { AppError } from '../utils/errors.js';
import { getAccountStatus } from '../services/accountStatusService.js';

/** After requireAuth: deleted accounts are signed out, banned accounts are refused. */
export async function requireActiveAccount(req, _res, next) {
  try {
    const s = await getAccountStatus(req.auth.userId);
    if (!s || s.deleted) throw new AppError(401, 'UNAUTHENTICATED', 'Sign in required');
    if (s.status === 'banned') throw new AppError(403, 'ACCOUNT_BANNED', 'This account has been banned.');
    next();
  } catch (err) {
    next(err);
  }
}
