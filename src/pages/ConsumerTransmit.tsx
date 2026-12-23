import { useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Radio,
  Send,
  CheckCircle2,
  Loader2,
  Search,
  X,
  Zap,
} from 'lucide-react';
import { useMarket } from '../context/MarketContext';
import { triggerOpenVipPitches } from '../utils/vipPitchesEvent';
import { isPitchActive } from '../utils/pitchStatus';
import { ConsumerLayout } from '../components/ConsumerLayout';
import { VipPitchesPanel } from '../components/VipPitchesPanel';
import type { Intent, Pitch } from '../types';

export function ConsumerTransmit() {
  const { addIntent, intents, removeIntent, pitches, session, pushToast } = useMarket();
  const navigate = useNavigate();
  const location = useLocation();

  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<'idle' | 'broadcasting' | 'done'>('idle');
  const [broadcasting, setBroadcasting] = useState(false);
  const [intentsSubTab, setIntentsSubTab] = useState<'my_intents' | 'vip_pitches'>('my_intents');
  const [selectedPitchIntentId, setSelectedPitchIntentId] = useState<string | null>(null);

  // Live tick so the moment any pitch's expires_at passes, every VIP pitch
  // badge decrements without a manual reload.
  const [nowMs, setNowMs] = useState(Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 15_000);
    return () => window.clearInterval(id);
  }, []);

  const activeIntents = intents.filter(
    (i) => i.status === 'active' && i.consumerEmail === session.email,
  );

  const activePitches = useMemo(
    () =>
      pitches.filter(
        (p: Pitch) =>
          p.consumerEmail === session.email &&
          isPitchActive(
            {
              is_claimed: (p as unknown as { is_claimed?: unknown }).is_claimed,
              claimed_at: (p as unknown as { claimed_at?: unknown }).claimed_at,
              status: p.status,
              expires_at: p.expiresAt,
            },
            nowMs,
          ),
      ),
    [pitches, session.email, nowMs],
  );

  // Deep link from the Activity Center: /consumer/transmit with state
  // { openPitchesForIntent } — or from /consumer/intent/:id routes.
  useEffect(() => {
    const state = location.state as { openPitchesForIntent?: string } | null;
    if (state?.openPitchesForIntent) {
      setIntentsSubTab('vip_pitches');
      setSelectedPitchIntentId(state.openPitchesForIntent);
      window.history.replaceState({}, '');
    }
  }, [location.state]);

  const visiblePitches = selectedPitchIntentId
    ? activePitches.filter((p) => p.intentId === selectedPitchIntentId)
    : activePitches;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!query.trim() || status !== 'idle') return;

    setStatus('broadcasting');
    setBroadcasting(true);
    await addIntent({ searchQuery: query.trim() });
    setStatus('done');
    pushToast('success', `Intent signal active: "${query.trim()}"`);
    window.setTimeout(() => {
      setStatus('idle');
      setBroadcasting(false);
      setQuery('');
      navigate('/consumer/dashboard');
    }, 800);
  };

  const pitchCountFor = (intent: Intent) =>
    activePitches.filter((p) => p.intentId === intent.id).length;

  return (
    <ConsumerLayout>
      <div className="mb-8">
        <h1 className="text-3xl font-bold tracking-tighter text-white">
          Intent Signal Broadcaster
        </h1>
        <p className="mt-1.5 text-sm text-platinum">
          Broadcast what you're looking for. The matching engine surfaces
          inventory automatically.
        </p>
      </div>

      <div className="max-w-2xl">
        {/* My Intents | VIP Pitches toggle — stays inside Intents, never routes away */}
        <div className="mb-5 flex gap-2 rounded-xl border border-[#1F1F24] bg-[#111114] p-1">
          <button
            type="button"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setIntentsSubTab('my_intents');
              setSelectedPitchIntentId(null);
            }}
            className={`flex-1 rounded-lg py-2 text-xs font-bold transition-all duration-300 ${
              intentsSubTab === 'my_intents' ? 'bg-[#00E676]/15 text-[#00E676]' : 'text-platinum hover:text-white'
            }`}
          >
            My Intents
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              triggerOpenVipPitches(null);
            }}
            className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-bold transition-all duration-300 ${
              intentsSubTab === 'vip_pitches' ? 'bg-amber-400/15 text-amber-300' : 'text-platinum hover:text-white'
            }`}
          >
            <Zap size={12} />
            VIP Pitches
            {activePitches.length > 0 && (
              <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-400 px-1 text-[9px] font-bold text-black">
                {activePitches.length}
              </span>
            )}
          </button>
        </div>

        {intentsSubTab === 'vip_pitches' ? (
          /* ---------- VIP PITCHES VIEW (inside Intents) ---------- */
          <VipPitchesPanel
            pitches={visiblePitches}
            focusedIntentId={selectedPitchIntentId}
            onClearFocus={() => setSelectedPitchIntentId(null)}
          />
        ) : (
          /* ---------- MY INTENTS VIEW ---------- */
          <>
            <div className="relative">
              <AnimatePresence>
                {broadcasting && (
                  <>
                    <motion.div
                      className="pointer-events-none absolute inset-0 rounded-2xl border-2 border-[#00E676]"
                      initial={{ opacity: 0.6, scale: 1 }}
                      animate={{ opacity: 0, scale: 1.15 }}
                      transition={{ duration: 1.5, repeat: Infinity, ease: 'easeOut' }}
                    />
                    <motion.div
                      className="pointer-events-none absolute inset-0 rounded-2xl border border-[#00E676]"
                      initial={{ opacity: 0.4, scale: 1 }}
                      animate={{ opacity: 0, scale: 1.25 }}
                      transition={{ duration: 1.5, repeat: Infinity, ease: 'easeOut', delay: 0.3 }}
                    />
                  </>
                )}
              </AnimatePresence>

              <form
                onSubmit={handleSubmit}
                className="relative rounded-2xl border border-[#1F1F24]/60 bg-[#111114] p-6 shadow-[0_8px_30px_rgba(0,0,0,0.25)]"
              >
                <AnimatePresence>
                  {broadcasting && (
                    <motion.div
                      initial={{ opacity: 0, y: -8 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -8 }}
                      className="mb-4 flex items-center gap-2"
                    >
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-[#00E676]/40 bg-[#00E676]/10 px-3 py-1 text-[10px] font-semibold text-[#00E676]">
                        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#00E676]" />
                        Intent Signal Active: '{query}'
                      </span>
                    </motion.div>
                  )}
                </AnimatePresence>

                <label className="mb-2 block text-xs font-medium uppercase tracking-[0.15em] text-platinum">
                  Search Query
                </label>
                <div className="relative">
                  <Search
                    size={16}
                    className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-platinum/60"
                  />
                  <input
                    type="text"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="What specific item are you looking for? (e.g. 'wireless earbuds', 'heavyweight hoodie')"
                    className="w-full rounded-xl border border-[#1F1F24] bg-[#060608] py-3.5 pl-11 pr-4 text-sm text-white placeholder:text-platinum/50 transition-all duration-300 ease-in-out focus:outline-none focus:ring-1 focus:ring-[#00E676]"
                  />
                </div>

                <AnimatePresence>
                  {broadcasting && (
                    <motion.p
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      className="mt-4 flex items-center gap-2 text-[11px] text-platinum"
                    >
                      <Loader2 size={11} className="animate-spin text-[#00E676]" />
                      Searching 142 Verified Brands... matching highest cash flips.
                    </motion.p>
                  )}
                </AnimatePresence>

                <button
                  type="submit"
                  disabled={!query.trim() || status !== 'idle'}
                  className={`mt-5 inline-flex w-full items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-bold transition-all duration-300 ease-in-out disabled:cursor-not-allowed disabled:opacity-40 ${
                    !query.trim()
                      ? 'bg-[#1F1F24] text-platinum/60'
                      : 'cta-vibrant'
                  }`}
                >
                  {status === 'broadcasting' ? (
                    <>
                      <Loader2 size={16} className="animate-spin" />
                      Broadcasting…
                    </>
                  ) : status === 'done' ? (
                    <>
                      <CheckCircle2 size={16} />
                      Intent Broadcast
                    </>
                  ) : (
                    <>
                      <Send size={16} />
                      Transmit Intent
                    </>
                  )}
                </button>
              </form>
            </div>

            {/* Active Intent cards with VIP pitch pills */}
            {activeIntents.length > 0 && (
              <div className="mt-6">
                <p className="mb-3 text-[10px] font-medium uppercase tracking-[0.15em] text-platinum">
                  Active Signals
                </p>
                <div className="space-y-2.5">
                  <AnimatePresence mode="popLayout">
                    {activeIntents.map((intent) => {
                      const pitchCount = pitchCountFor(intent);
                      return (
                        <motion.div
                          key={intent.id}
                          layout
                          initial={{ opacity: 0, y: 10 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={{ opacity: 0, scale: 0.95 }}
                          transition={{ duration: 0.2 }}
                          className={`flex items-center gap-2 rounded-2xl border p-3 transition-colors duration-300 ${
                            pitchCount > 0
                              ? 'border-[#00E676]/30 bg-[#00E676]/[0.04]'
                              : 'border-[#1F1F24] bg-[#111114]'
                          }`}
                        >
                          <Zap size={13} className="shrink-0 text-[#00E676]" />
                          <button
                            onClick={() => navigate(`/consumer/intent/${intent.id}`)}
                            className="min-w-0 flex-1 truncate text-left text-sm font-medium text-white hover:text-[#00E676]"
                          >
                            {intent.searchQuery}
                          </button>
                          {pitchCount > 0 && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.preventDefault();
                                e.stopPropagation();
                                triggerOpenVipPitches(intent.id);
                              }}
                              className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[#00E676]/50 bg-[#00E676]/15 px-2.5 py-1 text-[10px] font-bold text-[#00E676] transition-all duration-300 hover:bg-[#00E676]/25"
                            >
                              <Zap size={10} />
                              {pitchCount} VIP {pitchCount === 1 ? 'Pitch' : 'Pitches'}
                            </button>
                          )}
                          <button
                            onClick={() => {
                              void removeIntent(intent.id);
                            }}
                            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-platinum/60 transition-all duration-300 hover:bg-[#00E676]/20 hover:text-[#00E676]"
                            aria-label="Cancel signal"
                          >
                            <X size={12} />
                          </button>
                        </motion.div>
                      );
                    })}
                  </AnimatePresence>
                </div>
              </div>
            )}

            {/* Info card */}
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ delay: 0.2 }}
              className="mt-5 flex items-start gap-3 rounded-xl p-4"
              style={{ background: 'transparent' }}
            >
              <Radio size={16} className="mt-0.5 shrink-0 text-[#00E676]" />
              <p className="text-xs leading-relaxed text-platinum border-t border-[#1F1F24]/60 pt-3">
                Your search query is sealed and committed to your local vault before
                redirect. The matching engine scans all brand inventory for keyword
                overlaps and surfaces matches on your dashboard. Active signals
                auto-expire after 48 hours.
              </p>
            </motion.div>
          </>
        )}
      </div>
    </ConsumerLayout>
  );
}
