export class AppError extends Error {
  /**
   * @param {number} status HTTP status
   * @param {string} code machine-readable code
   * @param {string} [message]
   * @param {object} [extra] extra fields merged into the error body
   */
  constructor(status, code, message = code, extra = undefined) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

// Postgres function exceptions → HTTP errors.
const DB_ERRORS = {
  CATEGORY_LIMIT_REACHED: [402, 'You have used all your free category slots.'],
  CATEGORY_CHANGE_LIMIT: [429, 'You have reached the category change limit for the last 30 days.'],
  CATEGORY_HIDDEN: [403, 'This category is not available for your profile.'],
  CATEGORY_ALREADY_ADDED: [409, 'You already follow this category.'],
  CATEGORY_NOT_FOUND: [404, 'Category not found.'],
  CATEGORY_NOT_ADDED: [404, 'You do not follow this category.'],
  CATEGORY_ALWAYS_ON: [400, 'Personal growth is always on and cannot be removed.'],
  USER_NOT_FOUND: [404, 'User not found.'],
  NOT_DELIVERED: [404, 'This lesson is not in your feed.'],
  PAYMENT_NOT_FOUND: [404, 'Payment not found.'],
  PLAN_NODE_NOT_FOUND: [404, 'Plan step not found.'],
  INVALID_STATUS: [400, 'Invalid status.'],
  REFLECTION_ALREADY_SUBMITTED: [409, "You've already reflected this week."],
};

/** Convert a Supabase/PostgREST error into an AppError (known codes) or a 500. */
export function fromDbError(error) {
  const msg = error?.message ?? '';
  for (const [code, [status, text]] of Object.entries(DB_ERRORS)) {
    if (msg.includes(code)) return new AppError(status, code, text);
  }
  const e = new AppError(500, 'DB_ERROR', 'Database error');
  e.cause = error;
  return e;
}

/** Unwrap a Supabase response or throw. */
export function unwrap({ data, error }) {
  if (error) throw fromDbError(error);
  return data;
}
