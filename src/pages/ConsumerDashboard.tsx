import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import {
  Trash2,
  Radio,
  Fingerprint,
  ChevronRight,
  Package,
  Clock,
  RefreshCw,
  Users,
  ShoppingBag,
  Send,
} from 'lucide-react';
import { useMarket } from '../context/MarketContext';
import { ConsumerLayout } from '../components/ConsumerLayout';
import { EmptyState } from '../components/EmptyState';
import { type Intent } from '../types';
import { rankProductsByIntent } from '../utils/intentMatcher';
import { AddressBook } from '../components/AddressBook';

function useCountdown(expiresAt: number): string {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);
  const diff = Math.max(0, expiresAt - now);
  const h = Math.floor(diff / 3600000);
  const m = Math.floor((diff % 3600000) / 60000);
  return `Active for ${h}h ${m}m`;
}

function IntentRow({ intent, matchCount }: { intent: Intent; matchCount: number }) {
  const { removeIntent, extendIntent, session } = useMarket();
  const navigate = useNavigate();
  const countdown = useCountdown(intent.expiresAt);
  const isExpired = intent.expiresAt < Date.now();

  const poolLink = `/consumer/intent?ref=${session.email}&query=${encodeURIComponent(intent.searchQuery)}`;

  return (
    <motion.li
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.25 }}
      className="group flex flex-col gap-3 px-4 py-4 transition-colors duration-300 hover:bg-[#111114]/40 sm:flex-row sm:items-center sm:gap-4 sm:px-5"
    >
      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-cyan-500/10">
        <Fingerprint size={16} className="text-cyan-400" />
      </div>

      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold text-white">
          {intent.searchQuery}
        </p>
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <span className="flex items-center gap-1 text-[11px] text-platinum">
            <Package size={11} />
            {matchCount} matched product{matchCount === 1 ? '' : 's'}
          </span>
          <span className={`flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium ${
            isExpired
              ? 'bg-red-500/10 text-red-400'
              : 'bg-cyan-500/10 text-cyan-400'
          }`}>
            <Clock size={9} />
            {isExpired ? 'Expired' : countdown}
          </span>
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-2">
        {/* Pool Demand */}
        <button
          onClick={() => {
            navigator.clipboard?.writeText(`${window.location.origin}${poolLink}`);
          }}
          className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#1F1F24] bg-[#060608] text-platinum transition-all duration-300 ease-in-out hover:border-[#00E676]/40 hover:text-[#00E676]"
          aria-label="Pool demand with friends"
          title="Pool Demand with Friends"
        >
          <Users size={13} />
        </button>

        {/* Extend */}
        <button
          onClick={() => extendIntent(intent.id)}
          className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#1F1F24] bg-[#060608] text-platinum transition-all duration-300 ease-in-out hover:border-[#00E676]/40 hover:text-[#00E676]"
          aria-label="Extend intent by 48h"
          title="Extend (+48h)"
        >
          <RefreshCw size={13} />
        </button>

        {/* Delete */}
        <button
          onClick={() => removeIntent(intent.id)}
          className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#1F1F24] bg-[#060608] text-platinum transition-all duration-300 ease-in-out hover:border-red-500/40 hover:text-red-400"
          aria-label="Delete intent"
        >
          <Trash2 size={13} />
        </button>

        {/* Explore */}
        <button
          onClick={() => navigate(`/consumer/intent/${intent.id}`)}
          className="cta-vibrant inline-flex shrink-0 items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold transition-all duration-300 ease-in-out"
        >
          Explore Results
          <ChevronRight size={13} />
        </button>
      </div>
    </motion.li>
  );
}

export function ConsumerDashboard() {
  const { intents, products } = useMarket();
  const navigate = useNavigate();

  const activeIntents = useMemo(
    () => intents.filter((i) => i.status === 'active' && i.expiresAt > Date.now()),
    [intents],
  );

  const matchCountByIntent = useMemo(() => {
    const map: Record<string, number> = {};
    for (const intent of activeIntents) {
      map[intent.id] = rankProductsByIntent(intent.searchQuery, products).length;
    }
    return map;
  }, [activeIntents, products]);

  return (
    <ConsumerLayout>
      {/* Full-bleed vibrant marketplace hero band */}
      <div className="-mx-3 mb-6 overflow-hidden sm:-mx-6 sm:rounded-b-3xl">
        <div className="market-hero relative px-4 py-8 sm:rounded-2xl sm:px-8 sm:py-10">
          <span className="hero-pill inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[10px] font-bold uppercase tracking-[0.14em]">
            <Radio size={11} />
            Live Intent Engine
          </span>
          <h1 className="hero-title mt-4 text-3xl font-extrabold tracking-tight sm:text-4xl">
            Active Searches
          </h1>
          <p className="hero-sub mt-2 max-w-md text-sm">
            Your live intent threads. Explore matched market results for each.
          </p>
          <div className="no-scrollbar mt-6 flex gap-2.5 overflow-x-auto py-1">
            <button
              onClick={() => navigate('/consumer/transmit')}
              className="inline-flex shrink-0 items-center gap-2 rounded-xl bg-white px-5 py-2.5 text-xs font-bold text-[#065F46] shadow-lg transition-all duration-300 hover:-translate-y-0.5 hover:shadow-xl"
            >
              <Send size={14} />
              Transmit New Intent
            </button>
            <button
              onClick={() => navigate('/consumer/orders')}
              className="glass-badge inline-flex shrink-0 items-center gap-2 rounded-xl px-5 py-2.5 text-xs font-bold transition-all duration-300 hover:-translate-y-0.5"
            >
              <ShoppingBag size={14} />
              My Purchases
            </button>
          </div>
        </div>
      </div>

      {activeIntents.length === 0 ? (
        <EmptyState
          icon={<Radio size={28} />}
          title="No active searches."
          subtitle="Transmit an intent to trigger the automated matching engine."
        />
      ) : (
        <div className="overflow-hidden rounded-2xl">
          <div className="flex items-center justify-between border-b border-[#1F1F24]/60 px-4 py-3 sm:px-5">
            <span className="text-[10px] font-semibold uppercase tracking-[0.15em] text-platinum">
              Intent
            </span>
            <span className="text-[10px] font-semibold uppercase tracking-[0.15em] text-platinum">
              Matches
            </span>
          </div>
          <ul className="divide-y divide-[#1F1F24]/60">
            {activeIntents.map((intent: Intent) => {
              const matchCount = matchCountByIntent[intent.id] || 0;
              return (
                <IntentRow
                  key={intent.id}
                  intent={intent}
                  matchCount={matchCount}
                />
              );
            })}
          </ul>
        </div>
      )}

      <AddressBook />
    </ConsumerLayout>
  );
}
