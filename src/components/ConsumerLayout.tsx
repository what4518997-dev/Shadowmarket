import { NavLink, useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { LayoutDashboard, Radio, ShoppingBag, Wallet, Inbox, Flame, LogOut, UserCircle } from 'lucide-react';
import KrayarkLogo from './KrayarkLogo';
import { FloatingProfileHub } from './FloatingProfileHub';
import { NotificationBell } from './NotificationBell';
import { ToastContainer } from './ToastContainer';
import { ThemeToggle } from './ThemeToggle';
import { ConsumerBottomNav } from './ConsumerBottomNav';
import { useMarket } from '../context/MarketContext';
import { useState } from 'react';

const navItems = [
  { to: '/consumer/dashboard', label: 'Active Searches', icon: LayoutDashboard },
  { to: '/consumer/transmit', label: 'Transmit Intent', icon: Radio },
  { to: '/consumer/waves', label: 'Live Waves', icon: Flame },
  { to: '/consumer/orders', label: 'My Purchases', icon: ShoppingBag },
  { to: '/consumer/wallet', label: 'Wallet', icon: Wallet },
];

export function ConsumerLayout({ children }: { children: React.ReactNode }) {
  const { bagItems, notifications, syndicateWaves, session, authProfile, supabaseSignOut } = useMarket();
  const navigate = useNavigate();
  const [signingOut, setSigningOut] = useState(false);
  const unreadCount = notifications.filter((n) => !n.read).length;
  const activeWaves = syndicateWaves.filter(
    (w) => w.status === 'active' && Date.now() < w.startTime + w.durationMs,
  );

  const handleSignOut = async () => {
    setSigningOut(true);
    await supabaseSignOut();
    setSigningOut(false);
    navigate('/');
  };

  return (
    <div className="min-h-screen bg-base text-gray-100">
      <header className="sticky top-0 z-40 flex w-full items-center gap-1 border-b border-[#1F1F24] bg-[#060608] px-2 py-3 sm:gap-3 sm:px-4 md:px-6">
        <div className="flex shrink-0 items-center gap-2">
          <KrayarkLogo variant="nav" />
          <div>
            <p className="hidden text-[10px] uppercase tracking-[0.2em] text-platinum lg:block">
              Privacy Vault
            </p>
          </div>
        </div>

        {/* Top nav — desktop/tablet only; mobile uses the 4-tab bottom bar */}
        <nav className="hidden flex-1 items-center gap-1 overflow-x-auto whitespace-nowrap scrollbar-thin [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:flex sm:gap-2">
          {navItems.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              className={({ isActive }) =>
                `relative flex min-w-[40px] shrink-0 items-center justify-center gap-1.5 rounded-xl px-2.5 py-2 text-sm transition-all duration-300 ease-in-out sm:px-3 ${
                  isActive
                    ? 'bg-[#00E676]/10 text-[#00E676] shadow-[0_0_12px_rgba(0,230,118,0.25)]'
                    : 'text-platinum hover:bg-[#111114] hover:text-white'
                }`
              }
            >
              {item.label === 'Live Waves' && activeWaves.length > 0 && (
                <span className="absolute right-1 top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#FF6B35] px-1 text-[9px] font-bold text-white">
                  <span className="mr-0.5 h-1.5 w-1.5 animate-pulse rounded-full bg-white" />
                  {activeWaves.length}
                </span>
              )}
              <item.icon size={15} />
              <span className="hidden md:inline">{item.label}</span>
            </NavLink>
          ))}

          {/* Inbox with unread badge */}
          <NavLink
            to="/consumer/inbox"
            className={({ isActive }) =>
              `relative flex min-w-[40px] shrink-0 items-center justify-center gap-1.5 rounded-xl px-2.5 py-2 text-sm transition-all duration-300 ease-in-out sm:px-3 ${
                isActive
                  ? 'bg-[#00E676]/10 text-[#00E676] shadow-[0_0_12px_rgba(0,230,118,0.25)]'
                  : 'text-platinum hover:bg-[#111114] hover:text-white'
              }`
            }
          >
            <Inbox size={15} />
            <span className="hidden md:inline">Inbox</span>
            {unreadCount > 0 && (
              <span className="absolute right-1 top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#00E676] px-1 text-[9px] font-bold text-[#060608]">
                {unreadCount}
              </span>
            )}
          </NavLink>

          {/* Shopping Bag with item count badge */}
          <NavLink
            to="/consumer/bag"
            className={({ isActive }) =>
              `relative flex min-w-[40px] shrink-0 items-center justify-center gap-1.5 rounded-xl px-2.5 py-2 text-sm transition-all duration-300 ease-in-out sm:px-3 ${
                isActive
                  ? 'bg-[#00E676]/10 text-[#00E676] shadow-[0_0_12px_rgba(0,230,118,0.25)]'
                  : 'text-platinum hover:bg-[#111114] hover:text-white'
              }`
            }
          >
            <ShoppingBag size={15} />
            <span className="hidden md:inline">Bag</span>
            {bagItems.length > 0 && (
              <span className="absolute right-1 top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#00E676] px-1 text-[9px] font-bold text-[#060608]">
                {bagItems.length}
              </span>
            )}
          </NavLink>
        </nav>

        <div className="flex flex-1 items-center justify-end sm:hidden" />

        <div className="flex shrink-0 items-center gap-1 sm:gap-2">
          <ThemeToggle />
          <FloatingProfileHub />
          <NotificationBell />
          <div className="hidden items-center gap-1.5 rounded-xl border border-[#1F1F24] bg-[#111114] px-2.5 py-1.5 lg:flex">
            <UserCircle size={14} className="text-[#00E676]" />
            <span className="max-w-[120px] truncate text-xs font-medium text-platinum">
              {authProfile?.display_name || session.email || 'Account'}
            </span>
          </div>
          <button
            onClick={handleSignOut}
            disabled={signingOut}
            className="inline-flex min-w-[40px] shrink-0 items-center justify-center gap-1.5 rounded-xl border border-[#1F1F24] bg-[#060608] px-3 py-2 text-xs font-medium text-platinum transition-all duration-300 hover:border-red-500/40 hover:text-red-400 disabled:opacity-50"
            aria-label="Sign out"
          >
            <LogOut size={13} />
            <span className="hidden lg:inline">Sign Out</span>
          </button>
        </div>
      </header>

      <motion.main
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.35, ease: 'easeOut' }}
        className="mx-auto max-w-7xl px-4 pt-20 pb-28 md:pb-20 lg:px-8"
      >
        {children}
      </motion.main>

      {/* Mobile: fixed 4-tab bottom navigation */}
      <ConsumerBottomNav />

      <ToastContainer />
    </div>
  );
}
