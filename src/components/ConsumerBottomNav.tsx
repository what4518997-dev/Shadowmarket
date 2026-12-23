import { NavLink } from 'react-router-dom';
import { LayoutDashboard, ShoppingBag, Wallet, Radio } from 'lucide-react';
import { useMarket } from '../context/MarketContext';

const tabs = [
  { to: '/consumer/dashboard', label: 'Feed', icon: LayoutDashboard },
  { to: '/consumer/transmit', label: 'Intents', icon: Radio },
  { to: '/consumer/orders', label: 'Orders', icon: ShoppingBag },
  { to: '/consumer/wallet', label: 'Wallet', icon: Wallet },
];

export function ConsumerBottomNav() {
  const { orders, availableBalance } = useMarket();

  return (
    <nav className="fixed inset-x-0 bottom-0 z-40 border-t border-[#1F1F24] bg-[#060608]/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-md md:hidden">
      <div className="mx-auto flex max-w-lg">
        {tabs.map((tab) => (
          <NavLink
            key={tab.to}
            to={tab.to}
            className={({ isActive }) =>
              `relative flex flex-1 flex-col items-center gap-0.5 px-2 pb-2 pt-2.5 transition-colors duration-200 ${
                isActive ? 'text-[#00E676]' : 'text-platinum/70 hover:text-white'
              }`
            }
          >
            {({ isActive }) => (
              <>
                <span
                  className={`absolute top-0 h-0.5 w-8 rounded-full bg-[#00E676] transition-opacity duration-200 ${
                    isActive ? 'opacity-100' : 'opacity-0'
                  }`}
                />
                <span className="relative">
                  <tab.icon size={20} strokeWidth={isActive ? 2.4 : 1.8} />
                  {tab.label === 'Orders' && orders.length > 0 && (
                    <span className="absolute -right-2 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#00E676] px-1 text-[9px] font-bold text-[#060608]">
                      {orders.length > 99 ? '99+' : orders.length}
                    </span>
                  )}
                  {tab.label === 'Wallet' && Number(availableBalance ?? 0) > 0 && (
                    <span className="absolute -right-3 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-400 px-1 text-[9px] font-bold text-[#060608]">
                      ₹
                    </span>
                  )}
                </span>
                <span className={`text-[10px] font-semibold ${isActive ? 'font-bold' : ''}`}>
                  {tab.label}
                </span>
              </>
            )}
          </NavLink>
        ))}
      </div>
    </nav>
  );
}
