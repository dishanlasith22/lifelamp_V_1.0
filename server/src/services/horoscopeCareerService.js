// My Stars: the career guess for the saved chart (career.js; rules only, free). Cached in horoscope_career.
// The chart is never worked out again: the saved one is read. Staff (admin+) also get the debug details for their
// OWN chart only (admins never see other people's charts).
import { db } from '../db.js';
import { unwrap } from '../utils/errors.js';
import { hasRole } from './admin/resources.js';
import { requireAccess } from './horoscopeService.js';
import { chartCareer } from './astro/career.js';
import { CAREER_RULES_VERSION } from './astro/careerConfig.js';

// Today's dasha and transits move on: work the result out again after this long.
const MAX_AGE_MS = 7 * 86400_000;

/** Work the result out from the saved chart and cache it. */
async function compute(userId, chart, nowMs) {
  const result = chartCareer(chart, nowMs);
  unwrap(
    await db()
      .from('horoscope_career')
      .upsert(
        {
          user_id: userId,
          rules_version: CAREER_RULES_VERSION,
          result,
          top_fields: result.summary.topFields.flatMap((t) => t.fields),
          work_mode: result.summary.mode,
          computed_at: new Date(nowMs).toISOString(),
        },
        { onConflict: 'user_id' },
      ),
  );
  return result;
}

/** GET /horoscope/career */
export async function getMyCareer(userId, nowMs = Date.now()) {
  const { user } = await requireAccess(userId);
  const row = unwrap(await db().from('horoscope_charts').select('chart').eq('user_id', userId).maybeSingle());
  if (!row) return { career: null };
  const cached = unwrap(
    await db()
      .from('horoscope_career')
      .select('rules_version, result, computed_at')
      .eq('user_id', userId)
      .maybeSingle(),
  );
  const fresh =
    cached &&
    cached.rules_version === CAREER_RULES_VERSION &&
    nowMs - Date.parse(cached.computed_at) < MAX_AGE_MS;
  const result = fresh ? cached.result : await compute(userId, row.chart, nowMs);
  const { debug, ...career } = result;
  const staff = hasRole(user.role, 'admin');
  return {
    career: staff ? career : { ...career, methods: career.methods.map(({ debug: _d, ...m }) => m) },
    ...(staff ? { debug } : {}),
  };
}
