import { Outlet } from 'react-router-dom';
import { TopBar } from './TopBar.jsx';
import { LeftSidebar } from './LeftSidebar.jsx';
import { RightRail } from './RightRail.jsx';
import { BottomTabs } from './BottomTabs.jsx';

/** Signed-in layout: top bar · left sidebar · centre column (~680px) · right rail · mobile bottom tabs. */
export function AppShell() {
  return (
    <div className="min-h-screen">
      <TopBar />
      <div className="mx-auto flex max-w-7xl gap-6 px-3 pt-4 pb-24 sm:px-4 lg:pb-8">
        <LeftSidebar />
        <main id="main" className="mx-auto w-full max-w-[680px] min-w-0 flex-1">
          <Outlet />
        </main>
        <RightRail />
      </div>
      <BottomTabs />
    </div>
  );
}
