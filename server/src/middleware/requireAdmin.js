import { AppError } from '../utils/errors.js';
import { getUserById } from '../services/userService.js';

const RANK = { user: 0, reviewer: 1, moderator: 2, admin: 3, super_admin: 4 };

/**
 * Server-side role check. The role is re-read from the database on every admin request,
 * so a demoted admin loses access immediately (not when their JWT expires).
 */
export function requireRole(minRole) {
  return async (req, _res, next) => {
    try {
      const user = await getUserById(req.auth.userId);
      if (!user || (RANK[user.role] ?? 0) < RANK[minRole]) {
        throw new AppError(403, 'FORBIDDEN', 'Not allowed');
      }
      req.user = user;
      next();
    } catch (err) {
      next(err);
    }
  };
}
export const requireAdmin = requireRole('admin');
