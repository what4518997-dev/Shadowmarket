import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { ArrowLeft, BadgeCheck, Clock, ImageOff, Lock, Sparkles, Zap } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { useMarket, normalizeBrand } from '../context/MarketContext';
import { VIP_PITCHES_EVENT, triggerOpenVipPitches } from '../utils/vipPitchesEvent';
import { isPitchActive } from '../utils/pitchStatus';
import { getVariantStock } from '../utils/variantStock';
import type { ProductRowLike } from '../utils/variantStock';

type DbPitchRow = {
  id: string;
  intent_id: string | null;
  brand_name: string | null;
  product_id: string | null;
  product_title: string | null;
  product_image: string | null;
  offer_price: number | null;
  original_price: number | null;
  bounty_amount: number | null;
  baseline_bounty: number | null;
  message: string | null;
  status: string | null;
  consumer_email: string | null;
  created_at: string | null;
  offered_sizes: string[] | null;
  offered_colors: string[] | null;
  duration_hours: number | null;
  expires_at: string | null;
};

const countdownLabel = (msLeft: number) => {
  const h = Math.floor(msLeft / 3600000);
  const m = Math.floor((msLeft % 3600000) / 60000);
  const s = Math.floor((msLeft % 60000) / 1000);
  if (h > 0) return `Expires in ${h}h ${m}m`;
  if (m > 0) return `Expires in ${m}m ${s}s`;
  return `Expires in ${s}s`;
};

// Rendered through createPortal(document.body) from App.tsx at z-[9999] —
// no parent container or route can render above or replace this window.
function VipPitchesWindow({ intentId, onClose }: { intentId: string | null; onClose: () => void }) {
  const { session, brandVerifications, intents, products } = useMarket();
  const navigate = useNavigate();
  const [rows, setRows] = useState<DbPitchRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [now, setNow] = useState(Date.now());
  const [variantRowsById, setVariantRowsById] = useState<Record<string, ProductRowLike>>({});

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  // Live per-variant stock for the pitched products — a pitch is sold out
  // only when ITS OWN size+color combination hits zero, not when other
  // variants sell. Sold-out offers stay visible with an honest badge.
  useEffect(() => {
    const productIds = [...new Set(rows.map((p) => p.product_id).filter(Boolean))] as string[];
    if (productIds.length === 0) return;
    let cancelled = false;
    void supabase
      .from('products')
      .select('id, stock_quantity, variants, variant_combinations')
      .in('id', productIds)
      .then(({ data }) => {
        if (cancelled || !data) return;
        const next: Record<string, ProductRowLike> = {};
        for (const row of data as unknown as (ProductRowLike & { id: string })[]) {
          next[row.id] = row;
        }
        setVariantRowsById((prev) => ({ ...prev, ...next }));
      });
    return () => {
      cancelled = true;
    };
  }, [rows]);

  useEffect(() => {
    setShowAll(false);
  }, [intentId]);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      setError(null);
      // Case-insensitive email match; rows with hidden/claimed statuses are
      // filtered client-side so revoked pitches vanish immediately.
      let query = supabase
        .from('pitches')
        .select('*')
        .ilike('consumer_email', session.email)
        .order('created_at', { ascending: false });
      if (intentId && !showAll) query = query.eq('intent_id', intentId);
      const { data, error: err } = await query;
      if (cancelled) return;
      if (err) {
        setError(err.message);
        setRows([]);
      } else {
        setRows(
          ((data ?? []) as DbPitchRow[]).filter((p) =>
            isPitchActive(p, Date.now()),
          ),
        );
      }
      setLoading(false);
    };
    void load();
    // Re-fetch when the window opens, on focus, and on realtime changes.
    const channel = supabase
      .channel('vip-pitches-view')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'pitches' }, () => {
        void load();
      })
      .subscribe();
    const onFocus = () => void load();
    window.addEventListener('focus', onFocus);
    return () => {
      cancelled = true;
      window.removeEventListener('focus', onFocus);
      void supabase.removeChannel(channel);
    };
  }, [session.email, intentId, showAll]);

  const filteredIntent = intents.find((i) => i.id === intentId);

  return (
    <div className="fixed inset-0 z-[9999] overflow-y-auto bg-[#060608]">
      <div className="sticky top-0 z-10 border-b border-[#1F1F24] bg-[#060608]/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-2xl items-center gap-3 px-4 py-3.5">
          <button
            onClick={onClose}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#1F1F24] bg-[#111114] text-platinum transition-all duration-300 hover:border-platinum/30 hover:text-white"
            aria-label="Back"
          >
            <ArrowLeft size={16} />
          </button>
          <h1 className="flex min-w-0 flex-1 items-center gap-2 text-base font-bold tracking-tight text-white">
            <Zap size={16} className="shrink-0 text-amber-400" />
            VIP Brand Pitches
          </h1>
          <span className="flex h-6 min-w-6 shrink-0 items-center justify-center rounded-full bg-amber-400 px-2 text-[11px] font-bold text-black">
            {rows.length}
          </span>
        </div>
      </div>

      <div className="mx-auto max-w-2xl px-4 py-5">
        {intentId && filteredIntent && !showAll && (
          <div className="mb-4 flex flex-wrap items-center gap-2 rounded-xl border border-[#00E676]/25 bg-[#00E676]/[0.05] px-3 py-2">
            <span className="text-[11px] font-semibold text-platinum">
              Filtered to: <span className="text-[#00E676]">"{filteredIntent.searchQuery}"</span>
            </span>
            <button
              onClick={() => setShowAll(true)}
              className="ml-auto rounded-full border border-[#1F1F24] bg-[#111114] px-2.5 py-1 text-[10px] font-semibold text-platinum transition-colors hover:text-white"
            >
              Show All Pitches
            </button>
          </div>
        )}

        {loading && (
          <div className="flex items-center justify-center gap-2 py-16 text-sm text-platinum">
            <Zap size={14} className="animate-pulse text-amber-400" />
            Loading VIP pitches…
          </div>
        )}

        {!loading && error && (
          <div className="rounded-2xl border border-red-500/30 bg-red-500/[0.06] p-6 text-center">
            <p className="text-sm font-semibold text-red-400">Couldn't load pitches.</p>
            <p className="mt-1 text-xs text-platinum">{error}</p>
          </div>
        )}

        {!loading && !error && rows.length === 0 && (
          <div className="rounded-2xl border border-[#1F1F24] bg-[#111114] p-10 text-center">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-400/10">
              <Zap size={24} className="text-amber-400" />
            </div>
            <p className="mt-4 text-sm font-semibold text-white">No VIP Brand Pitches yet</p>
            <p className="mt-1 text-xs leading-relaxed text-platinum">
              Brands will send exclusive flip offers here when they match your Intents.
            </p>
          </div>
        )}

        {!loading && !error && rows.length > 0 && (
          <div className="space-y-3">
            {rows.map((pitch, idx) => {
              const bounty = Math.round(Number(pitch.bounty_amount || 0));
              const credit = Math.round(bounty * 1.25);
              const price = Math.round(Number(pitch.original_price || pitch.offer_price || 0));
              const isVerified =
                brandVerifications[normalizeBrand(pitch.brand_name ?? '')] === 'verified';
              const pitchedSizes = (pitch.offered_sizes ?? []).filter(Boolean);
              const pitchedColors = (pitch.offered_colors ?? []).filter(Boolean);
              const expiresMs = pitch.expires_at ? new Date(pitch.expires_at).getTime() : null;
              const msLeft = expiresMs ? expiresMs - now : null;
              // A pitch that hits zero disappears from the active view instantly.
              if (msLeft !== null && msLeft <= 0) return null;
              // Sold out only when THIS pitched size+color combination has
              // no stock left (exact variant row wins over the catalog copy).
              const variantRow = pitch.product_id ? variantRowsById[pitch.product_id] : undefined;
              const pitchedSize = pitchedSizes[0] ?? '';
              const pitchedColor = pitchedColors[0] ?? '';
              const variantStock = variantRow
                ? getVariantStock(variantRow, pitchedSize, pitchedColor)
                : undefined;
              const soldOut = variantStock !== undefined && variantStock <= 0;
              return (
                <motion.div
                  key={pitch.id}
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.25, delay: Math.min(idx * 0.04, 0.2) }}
                  className="overflow-hidden rounded-2xl border border-[#1F1F24] bg-[#111114]"
                >
                  <div className="flex gap-3 p-4">
                    {pitch.product_image ? (
                      <img
                        src={pitch.product_image}
                        alt={pitch.product_title ?? 'Product'}
                        className="h-20 w-20 shrink-0 rounded-xl object-cover"
                      />
                    ) : (
                      <div className="flex h-20 w-20 shrink-0 items-center justify-center rounded-xl bg-[#060608] text-platinum/40">
                        <ImageOff size={18} />
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-2">
                        <p className="flex min-w-0 items-center gap-1 truncate text-xs font-bold text-white">
                          <span className="truncate">{pitch.brand_name ?? 'Unknown Brand'}</span>
                          {isVerified && <BadgeCheck size={12} className="shrink-0 text-[#00E676]" />}
                        </p>
                        <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-amber-400/40 bg-amber-400/10 px-2 py-0.5 text-[9px] font-bold text-amber-400">
                          <Zap size={8} />
                          VIP
                        </span>
                      </div>
                      {msLeft !== null && (
                        <div className="mt-1 flex flex-wrap items-center gap-1.5">
                          <span className="inline-flex items-center gap-1 rounded-full border border-[#FF6B35]/40 bg-[#FF6B35]/10 px-2 py-0.5 text-[9px] font-bold text-[#FF8C42]">
                            <Clock size={8} />
                            {countdownLabel(msLeft)}
                          </span>
                          {soldOut && (
                            <span className="inline-flex items-center gap-1 rounded-full border border-red-500/40 bg-red-500/10 px-2 py-0.5 text-[9px] font-bold text-red-400">
                              Sold Out
                            </span>
                          )}
                        </div>
                      )}
                      <p className="mt-0.5 truncate text-[11px] text-platinum">
                        {pitch.product_title ?? 'Product'}
                      </p>
                      <p className="mt-1 text-sm font-bold text-white">
                        ₹{price.toLocaleString('en-IN')}
                      </p>
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                        <span className="rounded-md border border-[#00E676]/30 bg-[#00E676]/10 px-2 py-0.5 text-[10px] font-semibold text-[#00E676]">
                          ₹{bounty.toLocaleString('en-IN')} Flips
                        </span>
                        <span className="rounded-md border border-amber-400/30 bg-amber-400/10 px-2 py-0.5 text-[10px] font-semibold text-amber-300">
                          <Sparkles size={8} className="mr-1 inline" />
                          ₹{credit.toLocaleString('en-IN')} with 1.25x Store Credit
                        </span>
                      </div>
                      {pitch.message && (
                        <p className="mt-1.5 text-[10px] italic leading-relaxed text-platinum/70">
                          "{pitch.message}"
                        </p>
                      )}
                      {(pitchedSizes.length > 0 || pitchedColors.length > 0) && (
                        <p className="mt-1 text-[10px] font-semibold text-platinum/70">
                          Offered Variant:{' '}
                          <span className="text-amber-300">
                            {[
                              pitchedSizes.length > 0 ? `Size ${pitchedSizes.join(', ')}` : '',
                              pitchedColors.length > 0 ? pitchedColors.join(', ') : '',
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </span>
                        </p>
                      )}
                      <p className="mt-1 text-[10px] text-platinum/50">
                        {pitch.created_at
                          ? new Date(pitch.created_at).toLocaleString('en-IN', {
                              day: '2-digit',
                              month: 'short',
                              hour: '2-digit',
                              minute: '2-digit',
                            })
                          : ''}
                      </p>
                    </div>
                  </div>
                  <button
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      onClose();
                      // Resolve the REAL catalog product: match pitch.product_id
                      // first, fall back to title + brand matching so the
                      // product page (and its reviews) always resolves.
                      const realProduct =
                        products.find((p) => pitch.product_id && p.id === pitch.product_id) ??
                        products.find(
                          (p) =>
                            (pitch.product_title ? p.title === pitch.product_title : false) &&
                            (pitch.brand_name ? p.brandName === pitch.brand_name : true),
                        );
                      const resolvedProductId = realProduct?.id ?? pitch.product_id;
                      if (resolvedProductId) {
                        navigate(`/consumer/product/${resolvedProductId}`, {
                          state: {
                            activeVipPitch: {
                              pitchId: pitch.id,
                              intentId: pitch.intent_id,
                              productId: resolvedProductId,
                              brandName: pitch.brand_name,
                              pitchedCashback: bounty,
                              pitchMessage: pitch.message,
                              pitchedSizes,
                              pitchedColors,
                            },
                          },
                        });
                      }
                    }}
                    disabled={!pitch.product_id && !products.some((p) => pitch.product_title && p.title === pitch.product_title) || soldOut}
                    className={soldOut
                      ? 'flex w-full cursor-not-allowed items-center justify-center gap-1.5 bg-[#1F1F24] py-2.5 text-xs font-bold text-platinum/60'
                      : 'cta-vibrant flex w-full items-center justify-center gap-1.5 py-2.5 text-xs font-bold disabled:cursor-not-allowed disabled:opacity-40'}
                  >
                    {soldOut ? (
                      'Sold Out'
                    ) : (
                      <>
                        View &amp; Claim Offer
                        <Zap size={12} />
                      </>
                    )}
                  </button>
                  <p className="flex items-center justify-center gap-1 border-t border-[#1F1F24] bg-[#060608]/60 py-1.5 text-center text-[9px] text-platinum/60">
                    <Lock size={8} className="text-amber-400/70" />
                    Locked Offer — cannot be revoked before timer ends.
                  </p>
                </motion.div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

// Mounted once at the App root. Listens for the global open event so any
// component can summon the window without prop drilling or router changes.
export function VipPitchesOverlay() {
  const [state, setState] = useState<{ open: boolean; intentId: string | null }>({
    open: false,
    intentId: null,
  });

  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent<{ intentId?: string | null }>).detail;
      setState({ open: true, intentId: detail?.intentId ?? null });
    };
    window.addEventListener(VIP_PITCHES_EVENT, handler);
    return () => window.removeEventListener(VIP_PITCHES_EVENT, handler);
  }, []);

  if (!state.open) return null;
  return (
    <VipPitchesWindow
      intentId={state.intentId}
      onClose={() => setState((s) => ({ ...s, open: false }))}
    />
  );
}

// Convenience re-export so existing call sites keep one import source.
export { triggerOpenVipPitches };
