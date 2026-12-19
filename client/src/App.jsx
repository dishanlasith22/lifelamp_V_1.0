import { lazy, Suspense } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useAuth } from './lib/auth.jsx';
import { AppShell } from './components/layout/AppShell.jsx';
import { ErrorState, FullPageSpinner } from './components/ui/States.jsx';
import Landing from './pages/Landing.jsx';
import Onboarding, { AgeBlocked } from './pages/Onboarding.jsx';
import Categories from './pages/Categories.jsx';
import Home from './pages/Home.jsx';
import InfoPage from './pages/InfoPage.jsx';
import NotFound from './pages/NotFound.jsx';

// Admin is rarely used: load it on demand to keep the main bundle small for the Pi Browser.
const AdminApp = lazy(() => import('./admin/AdminApp.jsx'));
const Chat = lazy(() => import('./pages/Chat.jsx'));
const LifePlan = lazy(() => import('./pages/LifePlan.jsx'));
const Wallet = lazy(() => import('./pages/Wallet.jsx'));
const Reminders = lazy(() => import('./pages/Reminders.jsx'));
const Privacy = lazy(() => import('./pages/Privacy.jsx'));
const Find = lazy(() => import('./pages/Find.jsx'));
const MatchRoom = lazy(() => import('./pages/MatchRoom.jsx'));
const MyStars = lazy(() => import('./pages/MyStars.jsx'));
const ReadTraitQr = lazy(() => import('./pages/ReadTraitQr.jsx'));
const MyAds = lazy(() => import('./pages/MyAds.jsx'));

/** Signed in + session loaded. `onboarded` additionally requires a complete profile. */
function Guard({ children, onboarded = true }) {
  const { isSignedIn, session, sessionLoading, sessionError, refetchSession } = useAuth();
  const location = useLocation();
  if (!isSignedIn) return <Navigate to="/" replace state={{ from: location.pathname }} />;
  if (sessionLoading) return <FullPageSpinner />;
  if (sessionError || !session) {
    return (
      <div className="mx-auto max-w-md p-6">
        <ErrorState error={sessionError} onRetry={() => refetchSession()} />
      </div>
    );
  }
  if (onboarded && session.onboardingRequired) return <Navigate to="/onboarding" replace />;
  if (!onboarded && !session.onboardingRequired && !session.ageBandRepick)
    return <Navigate to="/home" replace />;
  return children;
}

/** Landing for visitors; signed-in users go straight to their feed (or onboarding). */
function Root() {
  const { isSignedIn, session, sessionLoading } = useAuth();
  if (!isSignedIn) return <Landing />;
  if (sessionLoading) return <FullPageSpinner />;
  if (!session) return <Landing />;
  return <Navigate to={session.onboardingRequired ? '/onboarding' : '/home'} replace />;
}

export default function App() {
  return (
    <>
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:start-2 focus:top-2 focus:z-50 focus:rounded-lg focus:bg-card focus:p-2"
      >
        Skip to content
      </a>
      <Routes>
        <Route path="/" element={<Root />} />
        <Route path="/about" element={<InfoPage page="about" />} />
        <Route path="/privacy-policy" element={<InfoPage page="privacy" />} />
        <Route path="/terms" element={<InfoPage page="terms" />} />
        <Route path="/points-policy" element={<InfoPage page="points" />} />
        <Route path="/contact" element={<InfoPage page="contact" />} />
        <Route path="/age-blocked" element={<AgeBlocked />} />

        <Route
          path="/onboarding"
          element={
            <Guard onboarded={false}>
              <Onboarding />
            </Guard>
          }
        />

        <Route
          element={
            <Guard>
              <AppShell />
            </Guard>
          }
        >
          <Route path="/home" element={<Home />} />
          <Route path="/categories" element={<Categories />} />
          <Route
            path="/chat"
            element={
              <Suspense fallback={<FullPageSpinner />}>
                <Chat />
              </Suspense>
            }
          />
          <Route
            path="/plan"
            element={
              <Suspense fallback={<FullPageSpinner />}>
                <LifePlan />
              </Suspense>
            }
          />
          <Route
            path="/find"
            element={
              <Suspense fallback={<FullPageSpinner />}>
                <Find />
              </Suspense>
            }
          />
          <Route
            path="/find/rooms/:id"
            element={
              <Suspense fallback={<FullPageSpinner />}>
                <MatchRoom />
              </Suspense>
            }
          />
          <Route
            path="/stars"
            element={
              <Suspense fallback={<FullPageSpinner />}>
                <MyStars />
              </Suspense>
            }
          />
          <Route
            path="/qr"
            element={
              <Suspense fallback={<FullPageSpinner />}>
                <ReadTraitQr />
              </Suspense>
            }
          />
          <Route
            path="/reminders"
            element={
              <Suspense fallback={<FullPageSpinner />}>
                <Reminders />
              </Suspense>
            }
          />
          <Route
            path="/ads"
            element={
              <Suspense fallback={<FullPageSpinner />}>
                <MyAds />
              </Suspense>
            }
          />
          <Route
            path="/wallet"
            element={
              <Suspense fallback={<FullPageSpinner />}>
                <Wallet />
              </Suspense>
            }
          />
          <Route
            path="/privacy"
            element={
              <Suspense fallback={<FullPageSpinner />}>
                <Privacy />
              </Suspense>
            }
          />
        </Route>

        {/* Admin console: its own layout (Section 13); every route is also role-checked on the server. */}
        <Route
          path="/admin/*"
          element={
            <Guard>
              <Suspense fallback={<FullPageSpinner />}>
                <AdminApp />
              </Suspense>
            </Guard>
          }
        />

        <Route path="*" element={<NotFound />} />
      </Routes>
    </>
  );
}
