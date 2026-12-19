import { lazy, Suspense } from 'react';
import { Link, NavLink, Navigate, Route, Routes } from 'react-router-dom';
import {
  Activity,
  ArrowLeft,
  BookOpenCheck,
  Briefcase,
  Bot,
  ClipboardList,
  Coins,
  Grid3x3,
  ImageIcon,
  Languages,
  LayoutDashboard,
  LifeBuoy,
  ListTree,
  Map,
  Megaphone,
  Receipt,
  Settings,
  ShieldAlert,
  Sparkles,
  Users,
  UserCog,
} from 'lucide-react';
import { useAuth } from '../lib/auth.jsx';
import { EmptyState, FullPageSpinner } from '../components/ui/States.jsx';
import { ensureAdminStrings } from './adminStrings.js';
import { useAdminT } from './ui.jsx';

ensureAdminStrings();

const RANK = { user: 0, reviewer: 1, moderator: 2, admin: 3, super_admin: 4 };
const page = (load) => lazy(load);
const Overview = page(() => import('./pages/Overview.jsx'));
const AiUsage = page(() => import('./pages/AiUsage.jsx'));
const UsersPage = page(() => import('./pages/Users.jsx'));
const UserDetail = page(() => import('./pages/UserDetail.jsx'));
const Pricing = page(() => import('./pages/Pricing.jsx'));
const Payments = page(() => import('./pages/Payments.jsx'));
const Articles = page(() => import('./pages/Articles.jsx'));
const Studio = page(() => import('./pages/Studio.jsx'));
const PhotoStudio = page(() => import('./pages/PhotoStudio.jsx'));
const Coverage = page(() => import('./pages/Coverage.jsx'));
const Catalog = page(() => import('./pages/Catalog.jsx'));
const ProfileLists = page(() => import('./pages/ProfileLists.jsx'));
const LanguagesPage = page(() => import('./pages/LanguagesPage.jsx'));
const AiAdmin = page(() => import('./pages/AiAdmin.jsx'));
const Plans = page(() => import('./pages/Plans.jsx'));
const Moderation = page(() => import('./pages/Moderation.jsx'));
const Helplines = page(() => import('./pages/Helplines.jsx'));
const Jobs = page(() => import('./pages/Jobs.jsx'));
const Ads = page(() => import('./pages/Ads.jsx'));
const SettingsPage = page(() => import('./pages/SettingsPage.jsx'));
const Audit = page(() => import('./pages/Audit.jsx'));

// [path, nav key, icon, minimum role, component]. Hiding links is only UX: the API checks every role.
const SECTIONS = [
  ['overview', 'overview', LayoutDashboard, 'admin', Overview],
  ['ai-usage', 'aiUsage', Activity, 'admin', AiUsage],
  ['users', 'users', Users, 'admin', UsersPage],
  ['pricing', 'pricing', Coins, 'admin', Pricing],
  ['payments', 'payments', Receipt, 'admin', Payments],
  ['studio', 'studio', Sparkles, 'admin', Studio],
  ['photos', 'photos', ImageIcon, 'admin', PhotoStudio],
  ['articles', 'articles', BookOpenCheck, 'reviewer', Articles],
  ['coverage', 'coverage', Grid3x3, 'admin', Coverage],
  ['catalog', 'catalog', ListTree, 'admin', Catalog],
  ['profile', 'profile', UserCog, 'admin', ProfileLists],
  ['languages', 'languages', Languages, 'admin', LanguagesPage],
  ['ai', 'ai', Bot, 'admin', AiAdmin],
  ['plans', 'plans', Map, 'admin', Plans],
  ['jobs', 'jobs', Briefcase, 'admin', Jobs],
  ['moderation', 'moderation', ShieldAlert, 'moderator', Moderation],
  ['ads', 'ads', Megaphone, 'moderator', Ads],
  ['helplines', 'helplines', LifeBuoy, 'admin', Helplines],
  ['settings', 'settings', Settings, 'admin', SettingsPage],
  ['audit', 'audit', ClipboardList, 'admin', Audit],
];

/** Super admin console at /admin/* (Section 13): own layout with a left nav. */
export default function AdminApp() {
  const { t } = useAdminT();
  const { session } = useAuth();
  const role = session?.user?.role ?? 'user';
  if (RANK[role] < RANK.reviewer) {
    return (
      <div className="mx-auto max-w-md p-6">
        <EmptyState icon={ShieldAlert} title={t('title')} body="403" />
        <Link to="/home" className="mt-4 block text-center text-sm underline">
          {t('backToApp')}
        </Link>
      </div>
    );
  }
  const sections = SECTIONS.filter((s) => RANK[role] >= RANK[s[3]]);
  const home = sections[0][0];
  return (
    <div className="min-h-dvh bg-surface text-ink">
      <header className="sticky top-0 z-20 flex h-14 items-center gap-3 border-b border-line bg-card px-4">
        <Link
          to="/home"
          className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-sm hover:bg-subtle"
        >
          <ArrowLeft className="size-4 rtl:rotate-180" aria-hidden /> {t('backToApp')}
        </Link>
        <p className="font-bold">{t('title')}</p>
        <span className="ms-auto rounded-full bg-subtle px-2 py-0.5 text-xs">
          @{session.user.piUsername} · {role}
        </span>
      </header>
      <div className="mx-auto flex max-w-[1400px] flex-col lg:flex-row">
        <nav
          aria-label={t('nav.label')}
          className="border-b border-line bg-card lg:sticky lg:top-14 lg:h-[calc(100dvh-3.5rem)] lg:w-60 lg:shrink-0 lg:overflow-y-auto lg:border-e lg:border-b-0"
        >
          <ul className="flex gap-1 overflow-x-auto p-2 lg:flex-col">
            {sections.map(([path, key, Icon]) => (
              <li key={path} className="shrink-0">
                <NavLink
                  to={`/admin/${path}`}
                  className={({ isActive }) =>
                    `flex min-h-10 items-center gap-2 rounded-lg px-3 text-sm font-medium ${
                      isActive
                        ? 'bg-brand-50 text-brand-800 dark:bg-brand-800/30 dark:text-brand-100'
                        : 'hover:bg-subtle'
                    }`
                  }
                >
                  <Icon className="size-4 shrink-0" aria-hidden /> {t(`nav.${key}`)}
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>
        <main id="main" className="min-w-0 flex-1 space-y-4 p-4">
          <Suspense fallback={<FullPageSpinner />}>
            <Routes>
              <Route index element={<Navigate to={home} replace />} />
              {sections.map(([path, , , , C]) => (
                <Route key={path} path={path} element={<C role={role} />} />
              ))}
              {RANK[role] >= RANK.admin && <Route path="users/:id" element={<UserDetail role={role} />} />}
              <Route path="*" element={<Navigate to={home} replace />} />
            </Routes>
          </Suspense>
        </main>
      </div>
    </div>
  );
}
