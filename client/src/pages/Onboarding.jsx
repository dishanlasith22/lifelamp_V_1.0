import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, ShieldCheck } from 'lucide-react';
import { Logo } from '../components/Logo.jsx';
import { LanguageSwitcher } from '../components/LanguageSwitcher.jsx';
import { Button } from '../components/ui/Button.jsx';
import { Card } from '../components/ui/Card.jsx';
import { ErrorState, FullPageSpinner } from '../components/ui/States.jsx';
import { endpoints } from '../api/endpoints.js';
import { useAuth } from '../lib/auth.jsx';
import { pickLabel } from '../lib/languages.js';

const GENDERS = ['male', 'female', 'other', 'prefer_not_to_say'];
const browserTimezone = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
};

/** Large-tap-target choices: one (radio), or several with `multiple` (check boxes; `value` is then a list). */
function ChoiceList({ name, options, value, onChange, columns = 1, multiple = false, label }) {
  const toggle = (v) => onChange(value.includes(v) ? value.filter((x) => x !== v) : [...value, v]);
  return (
    <div
      role={multiple ? 'group' : 'radiogroup'}
      aria-label={label}
      className={`grid gap-2 ${columns === 2 ? 'sm:grid-cols-2' : ''}`}
    >
      {options.map((o) => {
        const checked = multiple ? value.includes(o.value) : value === o.value;
        return (
          <label
            key={o.value}
            className={`flex min-h-12 cursor-pointer items-center gap-3 rounded-xl border px-4 py-3 transition-colors ${
              checked
                ? 'border-brand-600 bg-brand-50 dark:bg-brand-800/30'
                : 'border-line bg-card hover:bg-subtle'
            }`}
          >
            <input
              type={multiple ? 'checkbox' : 'radio'}
              name={name}
              value={o.value}
              checked={checked}
              onChange={() => (multiple ? toggle(o.value) : onChange(o.value))}
              className="size-4 accent-brand-700"
            />
            <span className="font-medium">{o.label}</span>
          </label>
        );
      })}
    </div>
  );
}

function FieldSelect({ label, fields, scope, value, onChange, lang, noneLabel }) {
  const parents = fields.filter((f) => !f.parent_id && (f.scope === scope || f.scope === 'both'));
  const children = (id) =>
    fields.filter((f) => f.parent_id === id && (f.scope === scope || f.scope === 'both'));
  return (
    <label className="block">
      <span className="mb-1 block font-medium">{label}</span>
      <select
        value={value ?? ''}
        onChange={(e) => onChange(e.target.value || null)}
        className="h-12 w-full rounded-xl border border-line bg-card px-3"
      >
        <option value="">{noneLabel}</option>
        {parents.map((p) => [
          <option key={p.id} value={p.id}>
            {pickLabel(p.labels, lang)}
          </option>,
          ...children(p.id).map((c) => (
            <option key={c.id} value={c.id}>
              {'  — '}
              {pickLabel(c.labels, lang)}
            </option>
          )),
        ])}
      </select>
    </label>
  );
}

const BOTH = 'studying_and_working';
/** The old combined choice is the same as ticking both, so it is not offered on its own. */
const splitBoth = (keys) => [...new Set(keys.flatMap((k) => (k === BOTH ? ['studying', 'working'] : [k])))];

export default function Onboarding() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { session, signOut } = useAuth();
  const user = session?.user;

  const options = useQuery({
    queryKey: ['onboardingOptions'],
    queryFn: endpoints.onboardingOptions,
    staleTime: 5 * 60_000,
  });
  const countries = useQuery({
    queryKey: ['countries'],
    queryFn: endpoints.countries,
    staleTime: 30 * 60_000,
  });
  const languages = useQuery({
    queryKey: ['languages'],
    queryFn: endpoints.languages,
    staleTime: 30 * 60_000,
  });

  const [adultChecked, setAdultChecked] = useState(Boolean(user?.adultConfirmed));
  const [termsChecked, setTermsChecked] = useState(Boolean(user?.termsAccepted));
  const [form, setForm] = useState(() => ({
    ageGroupId: session?.ageBandRepick ? null : (user?.ageGroupId ?? null),
    lifeSituations: splitBoth(user?.lifeSituations ?? (user?.lifeSituation ? [user.lifeSituation] : [])),
    studyFieldId: user?.studyFieldId ?? null,
    workFieldId: user?.workFieldId ?? null,
    gender: user?.gender ?? null,
    country: user?.country ?? null,
    region: user?.region ?? null,
    language: user?.preferredLanguage && user.preferredLanguage !== 'en' ? user.preferredLanguage : lang,
  }));
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));

  const chosen = options.data?.lifeSituations.filter((s) => form.lifeSituations.includes(s.key)) ?? [];
  const asksStudy = chosen.some((s) => s.asks_study_field);
  const asksWork = chosen.some((s) => s.asks_work_field);
  const regions = useQuery({
    queryKey: ['regions', form.country],
    queryFn: () => endpoints.regions(form.country),
    enabled: Boolean(form.country),
    staleTime: 30 * 60_000,
  });

  // Steps: skip the gate/terms when already confirmed; field only when the situation asks for it.
  const steps = useMemo(
    () =>
      [
        !user?.adultConfirmed && 'gate',
        'band',
        'situation',
        (asksStudy || asksWork) && 'field',
        'about',
        !user?.termsAccepted && 'terms',
      ].filter(Boolean),
    [user?.adultConfirmed, user?.termsAccepted, asksStudy, asksWork],
  );
  const [stepIndex, setStepIndex] = useState(0);
  const step = steps[Math.min(stepIndex, steps.length - 1)];
  const isLast = stepIndex >= steps.length - 1;

  // Pick the UI language as the default profile language when the user switches it here.
  useEffect(() => {
    setForm((f) => ({ ...f, language: lang }));
  }, [lang]);

  const decline = useMutation({
    mutationFn: endpoints.declineAdult,
    onSettled: () => {
      signOut();
      navigate('/age-blocked', { replace: true });
    },
  });

  const save = useMutation({
    mutationFn: () =>
      endpoints.saveProfile({
        adultConfirmed: true,
        termsAccepted: true,
        ...form,
        lifeSituations: chosen.map((s) => s.key),
        region: form.region || null,
        timezone: browserTimezone(),
      }),
    onSuccess: (me) => {
      qc.setQueryData(['me'], me);
      qc.invalidateQueries({ queryKey: ['catalog'] });
      i18n.changeLanguage(me.user.preferredLanguage);
      navigate('/categories?welcome=1', { replace: true });
    },
  });

  const canContinue = {
    gate: adultChecked,
    band: Boolean(form.ageGroupId),
    // Counted from the list on screen, so a choice an admin has switched off does not count.
    situation: chosen.length > 0,
    field: true, // field is optional
    about: Boolean(form.gender && form.country && form.language),
    terms: termsChecked,
  }[step];

  const next = () => {
    if (!canContinue) return;
    if (isLast) save.mutate();
    else setStepIndex((i) => i + 1);
  };

  if (options.isPending || countries.isPending || languages.isPending) return <FullPageSpinner />;
  if (options.isError || countries.isError || languages.isError) {
    return (
      <div className="mx-auto max-w-md p-6">
        <ErrorState
          error={options.error || countries.error || languages.error}
          onRetry={() => [options, countries, languages].forEach((q) => q.refetch())}
        />
      </div>
    );
  }

  const countryList = [...countries.data.countries].sort((a, b) =>
    pickLabel(a.names, lang).localeCompare(pickLabel(b.names, lang), lang),
  );

  return (
    <div className="min-h-screen">
      <header className="border-b border-line bg-card">
        <div className="mx-auto flex h-14 max-w-xl items-center justify-between px-4">
          <Logo to="/onboarding" />
          <LanguageSwitcher />
        </div>
      </header>

      <main id="main" className="mx-auto max-w-xl px-4 py-6">
        <div className="mb-4">
          <p className="text-sm font-medium text-muted">
            {t('onboarding.step', { current: stepIndex + 1, total: steps.length })}
          </p>
          <div
            className="mt-2 h-2 overflow-hidden rounded-full bg-line"
            role="progressbar"
            aria-valuemin={1}
            aria-valuemax={steps.length}
            aria-valuenow={stepIndex + 1}
          >
            <div
              className="h-full bg-brand-600 transition-all"
              style={{ width: `${((stepIndex + 1) / steps.length) * 100}%` }}
            />
          </div>
        </div>

        <Card className="p-5">
          {step === 'gate' && (
            <div className="space-y-4">
              <h1 className="text-2xl font-bold">{t('onboarding.ageGate.title')}</h1>
              <p className="text-muted">{t('onboarding.ageGate.body')}</p>
              <label className="flex min-h-12 cursor-pointer items-center gap-3 rounded-xl border border-line px-4 py-3">
                <input
                  type="checkbox"
                  checked={adultChecked}
                  onChange={(e) => setAdultChecked(e.target.checked)}
                  className="size-5 accent-brand-700"
                />
                <span className="font-medium">{t('onboarding.ageGate.confirm')}</span>
              </label>
              <button
                onClick={() => decline.mutate()}
                disabled={decline.isPending}
                className="text-sm font-medium text-muted underline hover:text-ink"
              >
                {t('onboarding.ageGate.decline')}
              </button>
            </div>
          )}

          {step === 'band' && (
            <div className="space-y-4">
              <h1 className="text-2xl font-bold">{t('onboarding.ageBand.title')}</h1>
              {session?.ageBandRepick && (
                <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
                  {t('onboarding.ageBand.repick')}
                </p>
              )}
              <p className="text-muted">{t('onboarding.ageBand.subtitle')}</p>
              <ChoiceList
                name="ageGroup"
                columns={2}
                value={form.ageGroupId}
                onChange={(v) => set({ ageGroupId: v })}
                options={options.data.ageGroups.map((g) => ({
                  value: g.id,
                  label: pickLabel(g.labels, lang),
                }))}
              />
            </div>
          )}

          {step === 'situation' && (
            <div className="space-y-4">
              <h1 className="text-2xl font-bold">{t('onboarding.situation.title')}</h1>
              <p className="text-muted">
                {t('onboarding.situation.multi')} {t('onboarding.situation.subtitle')}
              </p>
              <ChoiceList
                name="situation"
                label={t('onboarding.situation.title')}
                multiple
                columns={2}
                value={form.lifeSituations}
                onChange={(v) => set({ lifeSituations: v })}
                options={options.data.lifeSituations
                  .filter((s) => s.key !== BOTH)
                  .map((s) => ({ value: s.key, label: pickLabel(s.labels, lang) }))}
              />
            </div>
          )}

          {step === 'field' && (
            <div className="space-y-4">
              <h1 className="text-2xl font-bold">
                {asksStudy ? t('onboarding.field.titleStudy') : t('onboarding.field.titleWork')}
              </h1>
              <p className="text-muted">{t('onboarding.field.subtitle')}</p>
              {asksStudy && (
                <FieldSelect
                  label={t('onboarding.field.titleStudy')}
                  fields={options.data.fields}
                  scope="study"
                  value={form.studyFieldId}
                  onChange={(v) => set({ studyFieldId: v })}
                  lang={lang}
                  noneLabel={t('onboarding.field.skip')}
                />
              )}
              {asksWork && (
                <FieldSelect
                  label={t('onboarding.field.titleWork')}
                  fields={options.data.fields}
                  scope="work"
                  value={form.workFieldId}
                  onChange={(v) => set({ workFieldId: v })}
                  lang={lang}
                  noneLabel={t('onboarding.field.skip')}
                />
              )}
            </div>
          )}

          {step === 'about' && (
            <div className="space-y-5">
              <h1 className="text-2xl font-bold">{t('onboarding.about.title')}</h1>
              <fieldset>
                <legend className="mb-2 font-medium">{t('onboarding.about.gender')}</legend>
                <ChoiceList
                  name="gender"
                  columns={2}
                  value={form.gender}
                  onChange={(v) => set({ gender: v })}
                  options={GENDERS.map((g) => ({ value: g, label: t(`onboarding.about.genders.${g}`) }))}
                />
              </fieldset>
              <label className="block">
                <span className="mb-1 block font-medium">{t('onboarding.about.country')}</span>
                <select
                  value={form.country ?? ''}
                  onChange={(e) => set({ country: e.target.value || null, region: null })}
                  className="h-12 w-full rounded-xl border border-line bg-card px-3"
                >
                  <option value="">{t('onboarding.about.countryPlaceholder')}</option>
                  {countryList.map((c) => (
                    <option key={c.code} value={c.code}>
                      {pickLabel(c.names, lang)}
                    </option>
                  ))}
                </select>
              </label>
              {form.country && (regions.data?.regions?.length ?? 0) > 0 && (
                <label className="block">
                  <span className="mb-1 block font-medium">
                    {t('onboarding.about.region')}{' '}
                    <span className="font-normal text-muted">({t('common.optional')})</span>
                  </span>
                  <select
                    value={form.region ?? ''}
                    onChange={(e) => set({ region: e.target.value || null })}
                    className="h-12 w-full rounded-xl border border-line bg-card px-3"
                  >
                    <option value="">{t('onboarding.about.regionNone')}</option>
                    {regions.data.regions.map((r) => (
                      <option key={r.code} value={r.code}>
                        {pickLabel(r.names, lang)}
                      </option>
                    ))}
                  </select>
                  <span className="mt-1 block text-sm text-muted">{t('onboarding.about.regionHint')}</span>
                </label>
              )}
              <label className="block">
                <span className="mb-1 block font-medium">{t('onboarding.about.language')}</span>
                <select
                  value={form.language}
                  onChange={(e) => i18n.changeLanguage(e.target.value)}
                  className="h-12 w-full rounded-xl border border-line bg-card px-3"
                >
                  {languages.data.languages.map((l) => (
                    <option key={l.code} value={l.code}>
                      {l.native_name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          )}

          {step === 'terms' && (
            <div className="space-y-4">
              <h1 className="flex items-center gap-2 text-2xl font-bold">
                <ShieldCheck className="size-6 text-brand-700 dark:text-brand-200" aria-hidden />{' '}
                {t('onboarding.terms.title')}
              </h1>
              <ul className="list-disc space-y-2 ps-5 text-muted">
                {['p1', 'p2', 'p3', 'p4'].map((k) => (
                  <li key={k}>{t(`onboarding.terms.${k}`)}</li>
                ))}
              </ul>
              <p className="flex flex-wrap gap-x-4 gap-y-2 text-sm font-medium text-brand-700 dark:text-brand-200">
                <a href="/terms" target="_blank" rel="noreferrer" className="underline">
                  {t('onboarding.terms.readTerms')}
                </a>
                {[
                  ['/privacy-policy', 'footer.privacy'],
                  ['/points-policy', 'footer.points'],
                ].map(([href, key]) => (
                  <a key={href} href={href} target="_blank" rel="noreferrer" className="underline">
                    {t(key)}
                  </a>
                ))}
              </p>
              <label className="flex min-h-12 cursor-pointer items-center gap-3 rounded-xl border border-line px-4 py-3">
                <input
                  type="checkbox"
                  checked={termsChecked}
                  onChange={(e) => setTermsChecked(e.target.checked)}
                  className="size-5 accent-brand-700"
                />
                <span className="font-medium">{t('onboarding.terms.accept')}</span>
              </label>
            </div>
          )}

          {save.isError && (
            <p role="alert" className="mt-4 text-sm text-red-700 dark:text-red-300">
              {save.error?.message || t('common.error')}
            </p>
          )}

          <div className="mt-6 flex items-center justify-between gap-3">
            {stepIndex > 0 ? (
              <Button variant="ghost" onClick={() => setStepIndex((i) => i - 1)}>
                <ArrowLeft className="size-4 rtl:rotate-180" aria-hidden /> {t('common.back')}
              </Button>
            ) : (
              <span />
            )}
            <Button onClick={next} disabled={!canContinue} loading={save.isPending}>
              {isLast
                ? save.isPending
                  ? t('onboarding.saving')
                  : t('onboarding.finish')
                : t('common.continue')}
            </Button>
          </div>
          {!canContinue && step !== 'gate' && step !== 'terms' && (
            <p className="mt-2 text-end text-xs text-muted">{t('onboarding.required')}</p>
          )}
        </Card>
      </main>
    </div>
  );
}

/** Shown after "I'm under 18": nothing is stored (Section 12.4). Public route. */
export function AgeBlocked() {
  const { t } = useTranslation();
  return (
    <main
      id="main"
      className="mx-auto flex min-h-screen max-w-md flex-col justify-center gap-4 p-6 text-center"
    >
      <Logo />
      <h1 className="text-2xl font-bold">{t('onboarding.ageGate.blockedTitle')}</h1>
      <p className="text-muted">{t('onboarding.ageGate.blockedBody')}</p>
    </main>
  );
}
