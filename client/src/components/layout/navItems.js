import { Bell, Compass, Home, LayoutGrid, MessageCircle, Route, ShieldCheck, Wallet } from 'lucide-react';

// Left sidebar (desktop) — Section 2D.
export const SIDEBAR_ITEMS = [
  { to: '/home', icon: Home, label: 'nav.home' },
  { to: '/chat', icon: MessageCircle, label: 'nav.chat' },
  { to: '/plan', icon: Route, label: 'nav.plan' },
  { to: '/find', icon: Compass, label: 'nav.find' },
  { to: '/reminders', icon: Bell, label: 'nav.reminders' },
  { to: '/wallet', icon: Wallet, label: 'nav.wallet' },
  { to: '/categories', icon: LayoutGrid, label: 'nav.categories' },
  { to: '/privacy', icon: ShieldCheck, label: 'nav.privacy' },
];

// Bottom tabs (mobile, primary in Pi Browser).
export const TAB_ITEMS = [
  { to: '/home', icon: Home, label: 'nav.home' },
  { to: '/chat', icon: MessageCircle, label: 'nav.chatShort' },
  { to: '/find', icon: Compass, label: 'nav.findShort' },
  { to: '/plan', icon: Route, label: 'nav.plan' },
  { to: '/wallet', icon: Wallet, label: 'nav.wallet' },
];
