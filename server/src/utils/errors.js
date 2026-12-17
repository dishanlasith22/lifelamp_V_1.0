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
  HOROSCOPE_EDIT_LIMIT: [429, 'You have used all the corrections for your chart.'],
  NOT_DELIVERED: [404, 'This lesson is not in your feed.'],
  SUBCATEGORY_MIN_ONE: [400, 'Keep at least one sub category ticked.'],
  BAD_REPEAT: [400, 'Choose week or month.'],
  PAYMENT_NOT_FOUND: [404, 'Payment not found.'],
  PLAN_NODE_NOT_FOUND: [404, 'Plan step not found.'],
  INVALID_STATUS: [400, 'Invalid status.'],
  REFLECTION_ALREADY_SUBMITTED: [409, "You've already reflected this week."],
  // Matching (M6)
  ACCOUNT_UNDER_REVIEW: [
    403,
    'Matching is paused while your account is reviewed (LifeLamp is for adults 18+).',
  ],
  ACCOUNT_RESTRICTED: [403, 'Matching is not available for this account.'],
  MATCHING_SUSPENDED: [403, 'Matching is paused for your account for a while.'],
  PROFILE_INCOMPLETE: [400, 'Please finish your profile (country) first.'],
  REPUTATION_TOO_LOW: [403, 'You cannot create new posts until your account is reviewed.'],
  INTENT_DAILY_LIMIT: [429, 'You can create up to 3 posts per day.'],
  INTENT_NOT_FOUND: [404, 'Post not found.'],
  INTENT_NOT_ACTIVE: [409, 'This post is not active.'],
  NOT_A_MATCH: [400, 'These posts cannot be matched.'],
  USER_UNAVAILABLE: [409, 'This person is not available for matching.'],
  ALREADY_REQUESTED: [409, 'A request for these posts already exists.'],
  REQUEST_NOT_FOUND: [404, 'Request not found.'],
  REQUEST_NOT_PENDING: [409, 'This request is no longer pending.'],
  ROOM_NOT_FOUND: [404, 'Chat not found.'],
  ROOM_NOT_OPEN: [409, 'This chat is closed.'],
  ROOM_NOT_COMPLETED: [409, 'You can leave feedback after the exchange is marked complete.'],
  FEEDBACK_ALREADY_GIVEN: [409, 'You already left feedback.'],
  INVALID_RATING: [400, 'Invalid rating.'],
  CANNOT_BLOCK_SELF: [400, 'You cannot block yourself.'],
  CANNOT_REPORT_SELF: [400, 'You cannot report yourself.'],
  INVALID_TARGET: [400, 'Invalid report target.'],
  REPORT_TARGET_NOT_FOUND: [404, 'Nothing to report was found.'],
  // Admin (M7)
  REPORT_NOT_FOUND: [404, 'Report not found.'],
  REPORT_ALREADY_RESOLVED: [409, 'This report is already resolved.'],
  INVALID_DECISION: [400, 'Invalid decision.'],
  INVALID_DAYS: [400, 'Days must be between 0 and 365.'],
  INVALID_AMOUNT: [400, 'Invalid amount.'],
  AGE_GROUP_IN_USE: [
    409,
    "This band is used by users or articles: its age range can't change. Create a new band and deactivate this one.",
  ],
  SAME_BAND: [400, 'Choose two different age bands.'],
  AGE_GROUP_NOT_FOUND: [404, 'Age band not found.'],
};

/** Convert a Supabase/PostgREST error into an AppError (known codes) or a 500. */
// Postgres constraint errors (admin editors) → clear 4xx instead of a 500.
const PG_CODES = {
  23505: [409, 'DUPLICATE', 'A row with this key already exists.'],
  23503: [409, 'IN_USE', 'This row is referenced elsewhere (or a referenced row does not exist).'],
  23514: [400, 'INVALID_VALUE', 'A value is not allowed.'],
  23502: [400, 'MISSING_VALUE', 'A required value is missing.'],
  '23P01': [409, 'OVERLAP', 'This overlaps an existing active row (e.g. age band ranges).'],
  '22P02': [400, 'INVALID_VALUE', 'A value has the wrong format.'],
};

export function fromDbError(error) {
  const msg = error?.message ?? '';
  for (const [code, [status, text]] of Object.entries(DB_ERRORS)) {
    if (msg.includes(code)) return new AppError(status, code, text);
  }
  const pg = PG_CODES[error?.code];
  if (pg) return new AppError(pg[0], pg[1], pg[2]);
  const e = new AppError(500, 'DB_ERROR', 'Database error');
  e.cause = error;
  return e;
}

/** Unwrap a Supabase response or throw. */
export function unwrap({ data, error }) {
  if (error) throw fromDbError(error);
  return data;
}
