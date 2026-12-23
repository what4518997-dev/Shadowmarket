import { NavLink, useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import {
  LayoutDashboard,
  Boxes,
  Radar,
  Package,
  Settings,
  Plus,
  LifeBuoy,
  LineChart,
  Wallet,
  Flame,
  LogOut,
  UserCircle,
} from 'lucide-react';
import KrayarkLogo from './KrayarkLogo';
import { FloatingProfileHub } from './FloatingProfileHub';
import { NotificationBell } from './NotificationBell';
import { ToastContainer } from './ToastContainer';
import { ThemeToggle } from './ThemeToggle';
import { useMarket } from '../context/MarketContext';
import { useState } from 'react';

const navItems = [
  { to: '/brand/dashboard', label: 'Dashboard', mobileLabel: 'Home', icon: LayoutDashboard },
  { to: '/brand/catalog', label: 'Catalog', mobileLabel: 'Catalog', icon: Boxes },
  { to: '/brand/syndicate', label: 'Waves', mobileLabel: 'Waves', icon: Flame },
  { to: '/brand/inventory', label: 'Inventory', mobileLabel: 'Stock', icon: Package },
  { to: '/brand/catalog/new', label: 'Publish', mobileLabel: 'Publish', icon: Plus },
  { to: '/brand/radar', label: 'Radar', mobileLabel: 'Radar', icon: Radar },
  { to: '/brand/orders', label: 'Orders', mobileLabel: 'Orders', icon: Package },
  { to: '/brand/analytics', label: 'Analytics & Reports', mobileLabel: 'Stats', icon: LineChart },
  { to: '/brand/wallet', label: 'Wallet', mobileLabel: 'Wallet', icon: Wallet },
  { to: '/brand/support', label: 'Support', mobileLabel: 'Support', icon: LifeBuoy },
  { to: '/brand/settings', label: 'Settings', mobileLabel: 'Settings', icon: Settings },
];

export function BrandLayout({ children }: { children: React.ReactNode }) {
  const { session, authProfile, supabaseSignOut } = useMarket();
  const navigate = useNavigate();
  const [signingOut, setSigningOut] = useState(false);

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
          <div className="hidden lg:block">
            <p className="text-[10px] uppercase tracking-[0.2em] text-platinum">
              Corporate Block
            </p>
          </div>
        </div>

        <nav className="hidden md:flex flex-1 items-center gap-1 overflow-x-auto whitespace-nowrap scrollbar-thin [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:gap-2">
          {navItems.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.to === '/brand/catalog'}
              className={({ isActive }) =>
                `flex min-w-[40px] shrink-0 items-center justify-center gap-1.5 rounded-xl px-2.5 py-2 text-sm transition-all duration-300 ease-in-out sm:px-3 ${
                  isActive
                    ? 'bg-[#00E676]/10 text-[#00E676] shadow-[0_0_12px_rgba(0,230,118,0.25)]'
                    : 'text-platinum hover:bg-[#111114] hover:text-white'
                }`
              }
            >
              <item.icon size={15} />
              <span className="hidden md:inline">{item.label}</span>
            </NavLink>
          ))}
        </nav>

        <div className="flex shrink-0 items-center gap-1 sm:gap-2">
          <ThemeToggle />
          <FloatingProfileHub />
          <NotificationBell />
          <div className="hidden items-center gap-1.5 rounded-xl border border-[#1F1F24] bg-[#111114] px-2.5 py-1.5 sm:flex">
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
        className="mx-auto max-w-7xl px-4 pt-20 pb-24 md:pb-8 lg:px-8"
      >
        {children}
      </motion.main>

      {/* Mobile: fixed bottom navigation matching the consumer bottom bar */}
      <nav
        className="md:hidden fixed bottom-0 inset-x-0 z-40 border-t border-white/10 bg-[#070B09]/95 backdrop-blur-md"
        aria-label="Brand navigation"
      >
        <div className="flex items-center justify-around overflow-x-auto no-scrollbar px-2 py-2 gap-1 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {navItems.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.to === '/brand/catalog'}
              className={({ isActive }) =>
                `flex shrink-0 flex-col items-center justify-center gap-0.5 rounded-lg px-2.5 py-1.5 text-[10px] font-medium transition-all duration-300 ${
                  isActive
                    ? 'bg-[#00E676]/10 text-[#00E676]'
                    : 'text-platinum hover:text-white'
                }`
              }
            >
              <item.icon size={17} />
              <span>{item.mobileLabel}</span>
            </NavLink>
          ))}
        </div>
      </nav>

      <ToastContainer />
    </div>
  );
}
