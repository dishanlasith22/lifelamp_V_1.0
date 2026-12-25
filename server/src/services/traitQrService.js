// My Stars trait QR (admin decision, Dec 2026). A user makes a QR of their natural traits for one named LifeLamp
// user (e.g. an employer), like showing a certificate. The QR is sealed (traitQrCodec.js); only that user, signed
// in to LifeLamp, can read it, and only while it is valid (not cancelled, not expired, chart unchanged).
// PRIVACY: the birth date is typed for each QR and kept only inside the QR, never in the database or logs.
// It must fit the saved chart (astro/dateCheck.js), so the owner cannot put a false birth date in the QR (admin
// decision Dec 2026: readers compare it with an identity card).
// DECISION: the My Stars terms are not changed (no new TERMS_VERSION): the chart itself stays private; every QR
// has its own consent tick that names the reader and what they will see.
import { z } from 'zod';
import { db } from '../db.js';
import { AppError, fromDbError, unwrap } from '../utils/errors.js';
import { getSetting } from './settingsService.js';
import { updateUser } from './userService.js';
import { recordSafetyEvent } from './safetyService.js';
import { ageOn, requireAccess, syncTraits, TERMS_VERSION } from './horoscopeService.js';
import { TRAIT_KEYS, TRAITS_VERSION, traitMeta } from './astro/traits.js';
import { CODE_TRAITS, TRAIT_CODES } from './astro/traitCodes.js';
import { decodeTraitQr, encodeTraitQr } from './traitQrCodec.js';
import { birthDateMatchesChart } from './astro/dateCheck.js';

const DAY_MS = 86_400_000;

const createSchema = z
  .object({
    recipient: z
      .string()
      .trim()
      .transform((s) => s.replace(/^@/, ''))
      .pipe(z.string().regex(/^[A-Za-z0-9_.-]{1,60}$/)),
    birthDate: z.object({
      year: z.number().int().min(1900).max(2100),
      month: z.number().int().min(1).max(12),
      day: z.number().int().min(1).max(31),
    }),
    consent: z.literal(true),
  })
  .strict();

const readSchema = z.object({ code: z.string().max(2000) }).strict();

const num = async (key, dflt, max) => {
  const n = Number(await getSetting(key, dflt));
  return Number.isInteger(n) && n >= 1 ? Math.min(n, max) : dflt;
};

/** Current trait ratings of the saved chart (worked out again when the rules changed). */
async function currentTraits(userId) {
  const chart = unwrap(
    await db()
      .from('horoscope_charts')
      .select('chart, terms_version, updated_at')
      .eq('user_id', userId)
      .maybeSingle(),
  );
  if (!chart) throw new AppError(404, 'NO_CHART', 'Save your chart first.');
  let rows =
    unwrap(
      await db().from('horoscope_traits').select('trait, rating, rules_version').eq('user_id', userId),
    ) ?? [];
  if (rows.length !== TRAIT_KEYS.length || rows.some((r) => r.rules_version !== TRAITS_VERSION)) {
    rows = (await syncTraits(userId, chart.chart, chart.terms_version === TERMS_VERSION)).traits.map((t) => ({
      trait: t.key,
      rating: t.rating,
    }));
  }
  const traits = rows
    .filter((r) => TRAIT_CODES[r.trait] && r.rating >= 1 && r.rating <= 5)
    .map((r) => [TRAIT_CODES[r.trait], r.rating]);
  return { chart: chart.chart, chartSavedAt: chart.updated_at, traits };
}

/** POST /horoscope/qr: make a QR for one LifeLamp user. */
export async function createTraitQr(userId, body) {
  const { user } = await requireAccess(userId);
  if (user.status !== 'active')
    throw new AppError(403, 'ACCOUNT_RESTRICTED', 'Trait QRs are not available for this account.');
  const parsed = createSchema.safeParse(body);
  // Never echo the input back (it holds a birth date): only say which field is wrong.
  if (!parsed.success) {
    const field = String(parsed.error.issues[0]?.path?.[0] ?? 'input');
    if (field === 'consent')
      throw new AppError(400, 'CONSENT_REQUIRED', 'Please tick the box to agree first.');
    throw new AppError(400, 'INVALID_QR_DETAILS', 'Please check the details.', { field });
  }
  const { recipient, birthDate } = parsed.data;
  const { year, month, day } = birthDate;
  const real = new Date(Date.UTC(year, month - 1, day));
  if (real.getUTCMonth() !== month - 1 || real.getUTCDate() !== day || real.getTime() > Date.now())
    throw new AppError(400, 'INVALID_QR_DETAILS', 'This date is not possible.', { field: 'birthDate' });
  // Section 12.4: a birth date under 18 is a sign of a minor → account review, nothing made.
  if (ageOn(birthDate) < 18) {
    await recordSafetyEvent(userId, 'concern', 'possible_minor', 'horoscope');
    await updateUser(userId, { status: 'age_review' });
    throw new AppError(403, 'ADULTS_ONLY', 'LifeLamp is for adults aged 18 and over.');
  }

  const reader = unwrap(
    await db()
      .from('users')
      .select('id, pi_username')
      .eq('network', user.network ?? 'mainnet')
      .eq('pi_username', recipient)
      .is('deleted_at', null)
      .maybeSingle(),
  );
  if (!reader)
    throw new AppError(404, 'RECIPIENT_NOT_FOUND', 'No LifeLamp user has this Pi username.', {
      field: 'recipient',
    });
  if (reader.id === userId)
    throw new AppError(400, 'RECIPIENT_SELF', 'Enter the Pi username of the person who will read it.', {
      field: 'recipient',
    });

  const perDay = await num('trait_qr_per_day', 10, 100);
  const { count, error: countErr } = await db()
    .from('trait_qr_shares')
    .select('id', { count: 'exact', head: true })
    .eq('owner_id', userId)
    .gte('created_at', new Date(Date.now() - DAY_MS).toISOString());
  if (countErr) throw fromDbError(countErr);
  if ((count ?? 0) >= perDay)
    throw new AppError(429, 'QR_DAILY_LIMIT', 'You have made the most QRs for today. Try again tomorrow.');

  const { chart, chartSavedAt, traits } = await currentTraits(userId);
  if (!birthDateMatchesChart(chart, birthDate))
    throw new AppError(400, 'BIRTH_DATE_MISMATCH', 'This birth date does not match your saved chart.', {
      field: 'birthDate',
    });
  const days = await num('trait_qr_days', 30, 365);
  const row = unwrap(
    await db()
      .from('trait_qr_shares')
      .insert({
        owner_id: userId,
        recipient_id: reader.id,
        chart_saved_at: chartSavedAt,
        trait_count: traits.length,
        rules_version: TRAITS_VERSION,
        expires_at: new Date(Date.now() + days * DAY_MS).toISOString(),
      })
      .select('id, created_at, expires_at')
      .single(),
  );
  const code = encodeTraitQr({ shareId: row.id, birthDate, rulesVersion: TRAITS_VERSION, traits });
  return {
    qr: {
      id: row.id,
      code,
      recipient: reader.pi_username,
      traitCount: traits.length,
      createdAt: row.created_at,
      expiresAt: row.expires_at,
    },
  };
}

/** GET /horoscope/qr: the owner's history (no birth date or ratings: those live only in the QRs). */
export async function listTraitQrs(userId) {
  await requireAccess(userId);
  const [rows, chart] = await Promise.all([
    db()
      .from('trait_qr_shares')
      .select(
        'id, chart_saved_at, trait_count, expires_at, revoked_at, read_count, last_read_at, created_at, recipient:users!trait_qr_shares_recipient_id_fkey(pi_username)',
      )
      .eq('owner_id', userId)
      .order('created_at', { ascending: false })
      .limit(100),
    db().from('horoscope_charts').select('updated_at').eq('user_id', userId).maybeSingle(),
  ]);
  const chartAt = unwrap(chart)?.updated_at ?? null;
  const now = Date.now();
  return {
    history: (unwrap(rows) ?? []).map((r) => ({
      id: r.id,
      recipient: r.recipient?.pi_username ?? null,
      traitCount: r.trait_count,
      createdAt: r.created_at,
      expiresAt: r.expires_at,
      revokedAt: r.revoked_at,
      readCount: r.read_count,
      lastReadAt: r.last_read_at,
      status: r.revoked_at
        ? 'revoked'
        : new Date(r.expires_at).getTime() <= now
          ? 'expired'
          : !chartAt || new Date(chartAt).getTime() !== new Date(r.chart_saved_at).getTime()
            ? 'outdated'
            : 'active',
    })),
  };
}

/** DELETE /horoscope/qr/:id: cancel one of the owner's QRs. */
export async function revokeTraitQr(userId, id) {
  await requireAccess(userId);
  if (!z.uuid().safeParse(id).success) throw new AppError(404, 'NOT_FOUND', 'QR not found.');
  const rows = unwrap(
    await db()
      .from('trait_qr_shares')
      .update({ revoked_at: new Date().toISOString() })
      .eq('id', id)
      .eq('owner_id', userId)
      .is('revoked_at', null)
      .select('id'),
  );
  if (!rows?.length) throw new AppError(404, 'NOT_FOUND', 'QR not found.');
  return { revoked: true };
}

const READ_ERRORS = {
  not_found: [403, 'QR_NOT_FOR_YOU', 'This QR cannot be read with this LifeLamp account.'],
  not_for_you: [403, 'QR_NOT_FOR_YOU', 'This QR cannot be read with this LifeLamp account.'],
  revoked: [410, 'QR_REVOKED', 'The owner has cancelled this QR.'],
  expired: [410, 'QR_EXPIRED', 'This QR has expired.'],
  outdated: [410, 'QR_OUTDATED', 'The owner has changed their chart since this QR was made.'],
  owner_gone: [410, 'QR_OWNER_GONE', 'This QR can no longer be read.'],
};

/** POST /horoscope/qr/read: read a QR made for the signed-in user. */
export async function readTraitQr(userId, body) {
  await requireAccess(userId);
  const parsed = readSchema.safeParse(body);
  const payload = parsed.success ? decodeTraitQr(parsed.data.code) : null;
  if (!payload) throw new AppError(400, 'QR_INVALID', 'This is not a LifeLamp trait QR, or it was changed.');
  const { data, error } = await db().rpc('read_trait_qr', { p_share: payload.shareId, p_reader: userId });
  if (error) throw fromDbError(error);
  if (data?.status !== 'ok') {
    const [status, code, message] = READ_ERRORS[data?.status] ?? READ_ERRORS.not_found;
    throw new AppError(status, code, message);
  }
  const order = new Map(TRAIT_KEYS.map((k, i) => [k, i]));
  const traits = payload.traits
    .map(([n, rating]) => ({ key: CODE_TRAITS[n], rating }))
    // A number this server does not know (or a removed trait) is skipped, never guessed.
    .filter((t) => t.key && order.has(t.key) && t.rating >= 1 && t.rating <= 5)
    .sort((a, b) => order.get(a.key) - order.get(b.key))
    .map((t) => ({ ...t, ...traitMeta(t.key) }));
  const { year, month, day } = payload.birthDate;
  return {
    reading: {
      owner: data.owner_username,
      birthDate: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
      createdAt: data.created_at,
      expiresAt: data.expires_at,
      rulesVersion: payload.rulesVersion,
      traits,
    },
  };
}
