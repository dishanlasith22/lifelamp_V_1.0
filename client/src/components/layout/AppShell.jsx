import { Outlet } from 'react-router-dom';
import { TopBar } from './TopBar.jsx';
import { LeftSidebar } from './LeftSidebar.jsx';
import { RightRail } from './RightRail.jsx';

/**
 * Signed-in layout: top bar (with the tab row under it on phones) · left column at the left edge · centre feed (680px) · right column at the
 * right edge. The landing page passes the guest feed as `children` (guest.jsx).
 */
export function AppShell({ children }) {
  return (
    <div className="min-h-screen">
      <TopBar />
      <div className="flex justify-between gap-4 px-2 sm:px-4">
        <LeftSidebar />
        <main id="main" className="pb-page mx-auto w-full max-w-[680px] min-w-0 flex-1 pt-4">
          {children ?? <Outlet />}
        </main>
        <RightRail />
      </div>
    </div>
  );
}
