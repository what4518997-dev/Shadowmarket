import { useEffect, useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import {
  Radar,
  Search,
  Zap,
  Trash2,
  Target,
  Bell,
  Lock,
  TrendingUp,
  IndianRupee,
  AlertTriangle,
  Tag,
} from 'lucide-react';
import { useMarket } from '../context/MarketContext';
import type { Pitch } from '../types';
import { getIntentKeyword, keywordMatchesTerm, isLiveBuyerIntent } from '../utils/productDisplay';
import { BrandLayout } from '../components/BrandLayout';
import { EmptyState } from '../components/EmptyState';

const MAX_CAMPAIGNS = 3;
const REACH_OPTIONS = [10, 25, 50, 75, 100];

export function BrandRadar() {
  const {
    intents,
    products,
    keywordAlerts,
    addKeywordAlert,
    removeKeywordAlert,
    launchVIPPitch,
    pitches,
    authUser,
    refetchBrandPitches,
  } = useMarket();

  const [keyword, setKeyword] = useState('');
  // Pre-fill the Keyword Volume Inspector when navigated here from a keyword
  // alert notification click (handoff via sessionStorage, read once on mount).
  useEffect(() => {
    try {
      const prefill = window.sessionStorage.getItem('brandradar_prefill_keyword');
      if (prefill) {
        setKeyword(prefill);
        window.sessionStorage.removeItem('brandradar_prefill_keyword');
      }
    } catch {
      /* ignore */
    }
  }, []);
  const [selectedProductId, setSelectedProductId] = useState('');
  const [bountyAmount, setBountyAmount] = useState(0);
  const [reach, setReach] = useState(25);
  const [offeredSizes, setOfferedSizes] = useState<string[]>([]);
  const [offeredColors, setOfferedColors] = useState<string[]>([]);
  const [bountyError, setBountyError] = useState('');
  const [durationHours, setDurationHours] = useState<12 | 24 | 48>(24);
  const [bindingConfirmed, setBindingConfirmed] = useState(false);

  const activeProducts = products.filter((p) => !p.isDraft);

  const matchingIntents = useMemo(() => {
    if (!keyword.trim()) return [];
    const nowMs = Date.now();
    return intents.filter(
      (i) =>
        isLiveBuyerIntent(i, nowMs) &&
        keywordMatchesTerm(getIntentKeyword(i), keyword),
    );
  }, [intents, keyword]);

  const matchingCount = matchingIntents.length;

  const selectedProduct = activeProducts.find(
    (p) => p.id === selectedProductId,
  );

  const productMatchesKeyword = useMemo(() => {
    if (!selectedProduct || !keyword.trim()) return false;
    const kw = keyword.toLowerCase().trim();
    const titleMatch = selectedProduct.title.toLowerCase().includes(kw);
    const categoryMatch = selectedProduct.category.toLowerCase().includes(kw);
    const keywordMatch = selectedProduct.keywords.some((k) =>
      k.toLowerCase().includes(kw) || kw.includes(k.toLowerCase()),
    );
    return titleMatch || categoryMatch || keywordMatch;
  }, [selectedProduct, keyword]);

  const baseBounty = selectedProduct
    ? selectedProduct.autoBounty || Math.ceil(selectedProduct.priceInr * 0.05)
    : 0;
  const minVipBounty = selectedProduct ? Math.ceil(baseBounty * 1.20) : 0;
  const totalCashBack = selectedProduct ? bountyAmount : 0;
  const effectiveMatchingCount = productMatchesKeyword ? matchingCount : 0;
  const targetUsers = Math.ceil(effectiveMatchingCount * (reach / 100));

  // Active campaigns come straight from public.pitches rows (fetched from
  // Supabase by brand_id and refetched after every dispatch) — never from
  // local-only state. Rows without a campaign id group by their batch
  // signature so every dispatched pitch survives a full page refresh.
  // Expiry straight from the stored expires_at; created_at + duration_hours
  // (default 48h) is only a fallback for rows saved without one.
  const effectivePitchExpiry = (p: Pitch): number | null => {
    if (p.expiresAt) return p.expiresAt;
    const createdMs = p.createdAt ? new Date(p.createdAt).getTime() : NaN;
    if (!Number.isFinite(createdMs)) return null;
    return createdMs + (p.durationHours || 48) * 3600 * 1000;
  };

  const activeCampaignGroups = useMemo(() => {
    const nowMs = Date.now();
    const active = pitches.filter((p) => {
      if (p.brandId && authUser?.id && p.brandId !== authUser.id) return false;
      const status = String(p.status || 'active').trim().toLowerCase();
      if (status !== 'active') return false;
      const expiry = effectivePitchExpiry(p);
      if (expiry != null && expiry <= nowMs) return false;
      return true;
    });
    const groups = new Map<string, Pitch[]>();
    for (const row of active) {
      const key = `${row.productId}_${row.originalPrice}_${row.bountyAmount}_${String(row.createdAt || '').slice(0, 16)}`;
      const arr = groups.get(key) ?? [];
      arr.push(row);
      groups.set(key, arr);
    }
    return Array.from(groups.entries(), ([key, rows]) => ({ key, rows }));
  }, [pitches, authUser?.id]);

  const atCampaignLimit = activeCampaignGroups.length >= MAX_CAMPAIGNS;

  const canLaunch =
    !!selectedProduct &&
    bountyAmount >= minVipBounty &&
    bountyAmount > 0 &&
    effectiveMatchingCount > 0 &&
    offeredSizes.length > 0 &&
    offeredColors.length > 0 &&
    bindingConfirmed &&
    !atCampaignLimit;

  const toggleSize = (s: string) =>
    setOfferedSizes((prev) => prev.includes(s) ? prev.filter((x) => x !== s) : [...prev, s]);
  const toggleColor = (c: string) =>
    setOfferedColors((prev) => prev.includes(c) ? prev.filter((x) => x !== c) : [...prev, c]);

  // Live binding status per campaign, derived from its dispatched pitches.
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 30000);
    return () => window.clearInterval(id);
  }, []);
  const groupStatus = (rows: Pitch[]): { label: string; cls: string } => {
    const expiries = rows
      .map(effectivePitchExpiry)
      .filter((e): e is number => e != null);
    if (expiries.length > 0) {
      const live = expiries.find((e) => e > now);
      if (live != null) {
        const msLeft = live - now;
        const h = Math.floor(msLeft / 3600000);
        const m = Math.floor((msLeft % 3600000) / 60000);
        return { label: `Locked · ${h}h ${m}m left`, cls: 'border-amber-400/40 bg-amber-400/10 text-amber-300' };
      }
      return { label: 'Expired', cls: 'border-[#1F1F24] bg-[#060608] text-platinum' };
    }
    return { label: 'Locked · Active', cls: 'border-amber-400/40 bg-amber-400/10 text-amber-300' };
  };

  const handleBountyChange = (val: number) => {
    setBountyAmount(val);
    if (selectedProduct && val > 0 && val < minVipBounty) {
      setBountyError(`VIP Flips must be at least 20% higher than the catalog flips (Minimum ₹${minVipBounty}).`);
    } else {
      setBountyError('');
    }
  };

  const launchCampaign = async () => {
    if (!canLaunch || !selectedProduct) return;
    if (bountyAmount < minVipBounty) {
      setBountyError(`VIP Flips must be at least 20% higher than the catalog flips (Minimum ₹${minVipBounty}).`);
      return;
    }
    if (!bindingConfirmed) return;
    const nowMs = Date.now();
    const allMatching = intents.filter(
      (i) =>
        isLiveBuyerIntent(i, nowMs) &&
        keywordMatchesTerm(getIntentKeyword(i), keyword),
    );
    const shuffled = [...allMatching];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    const selectedIntents = shuffled.slice(0, targetUsers);
    for (const intent of selectedIntents) {
      await launchVIPPitch({
        intentId: intent.id,
        productId: selectedProduct.id,
        productTitle: selectedProduct.title,
        brandName: selectedProduct.brandName,
        productImage: selectedProduct.images[0] ?? '',
        originalPrice: intent.productSnapshots?.find((snapshot) => snapshot.productId === selectedProduct.id)?.baselinePrice ?? selectedProduct.priceInr,
        bountyAmount,
        offeredSizes,
        offeredColors,
        durationHours,
      });
    }
    if (authUser?.id) await refetchBrandPitches(authUser.id);
    setSelectedProductId('');
    setBountyAmount(0);
    setReach(25);
    setOfferedSizes([]);
    setOfferedColors([]);
    setBountyError('');
    setBindingConfirmed(false);
    setDurationHours(24);
  };

  return (
    <BrandLayout>
      <div className="mb-6">
        <h1 className="text-3xl font-bold tracking-tighter text-white">
          Intent Radar & Direct Pitch Engine
        </h1>
        <p className="mt-1.5 text-sm text-platinum">
          Scan live buyer demand and dispatch targeted VIP pitches.
        </p>
      </div>

      {/* Campaign limit badge */}
      <div className="mb-6 flex items-center gap-3">
        <div
          className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-semibold ${
            atCampaignLimit
              ? 'border-[#FF3B3B]/30 bg-[#FF3B3B]/10 text-[#FF3B3B]'
              : 'border-[#00E676]/30 bg-[#00E676]/10 text-[#00E676]'
          }`}
        >
          <Target size={13} />
          Active Campaigns: {activeCampaignGroups.length}/{MAX_CAMPAIGNS}
        </div>
      </div>

      {/* Keyword Volume Inspector */}
      <div className="mb-6 rounded-2xl border border-[#1F1F24] bg-[#111114] p-6">
        <div className="mb-4 flex items-center gap-2">
          <Radar size={16} className="text-[#00E676]" />
          <h2 className="text-sm font-semibold uppercase tracking-[0.15em] text-white">
            Keyword Volume Inspector
          </h2>
        </div>
        <div className="relative">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-platinum" />
          <input
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            placeholder="Type a keyword (e.g. tshirt, sneakers, earbuds)"
            className="w-full rounded-xl border border-[#1F1F24] bg-[#060608] pl-10 pr-4 py-2.5 text-sm text-white outline-none transition-all focus:border-[#00E676]"
          />
        </div>
        {keyword.trim() && (
          <div className="mt-4">
            <p className="text-sm text-platinum">
              Live Active Intents Matching{' '}
              <span className="font-semibold text-white">'{keyword}'</span>:{' '}
              <span className="font-bold text-[#00E676]">{matchingCount} Buyers</span>
            </p>
          </div>
        )}
      </div>

      {/* Zero-match state */}
      {keyword.trim() && matchingCount === 0 && (
        <div className="mb-6 rounded-2xl border border-[#1F1F24] bg-[#111114] p-6">
          <EmptyState
            icon={<Radar size={28} />}
            title={`No live buyer broadcasts matching '${keyword}' right now.`}
            subtitle="Set a keyword alert to get pinged when buyer traffic spikes."
          />
          <div className="flex justify-center">
            <button
              onClick={() => addKeywordAlert(keyword)}
              className="inline-flex items-center gap-2 rounded-xl bg-[#00E676] px-5 py-2.5 text-sm font-semibold text-[#060608] transition-all hover:bg-[#00C853]"
            >
              <Bell size={15} />
              Set Category Keyword Alert
            </button>
          </div>
        </div>
      )}

      {/* Keyword Alerts */}
      {keywordAlerts.length > 0 && (
        <div className="mb-6 rounded-2xl border border-[#1F1F24] bg-[#111114] p-4">
          <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-platinum">
            Active Keyword Alerts
          </p>
          <div className="flex flex-wrap gap-2">
            {keywordAlerts.map((alert) => (
              <div
                key={alert.id}
                className="flex items-center gap-2 rounded-lg border border-[#1F1F24] bg-[#060608] py-1 pl-3 pr-1"
              >
                <Bell size={12} className="text-[#FFB300]" />
                <span className="text-xs text-platinum">{alert.keyword}</span>
                <button
                  onClick={() => removeKeywordAlert(alert.id)}
                  className="rounded p-1 text-platinum/50 transition-all hover:text-[#FF3B3B]"
                >
                  <Trash2 size={12} />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Pitch creation form */}
      <div className="mb-8 rounded-2xl border border-[#1F1F24] bg-[#111114] p-6">
        <div className="mb-5 flex items-center gap-2">
          <Zap size={16} className="text-[#00E676]" />
          <h2 className="text-sm font-semibold uppercase tracking-[0.15em] text-white">
            Programmatic Pitch Creation
          </h2>
        </div>

        {atCampaignLimit && (
          <div className="mb-4 rounded-xl border border-[#FF3B3B]/30 bg-[#FF3B3B]/[0.06] p-3 text-xs text-[#FF3B3B]">
            Limit reached ({activeCampaignGroups.length}/{MAX_CAMPAIGNS}). Delete an existing
            campaign to launch a new pitch.
          </div>
        )}

        <div className="space-y-4">
          <div>
            <label className="mb-2 block text-xs font-medium uppercase tracking-wide text-platinum">
              Select Product
            </label>
            <select
              value={selectedProductId}
              onChange={(e) => {
                setSelectedProductId(e.target.value);
                const p = activeProducts.find((x) => x.id === e.target.value);
                if (p) {
                  const base = p.autoBounty || Math.ceil(p.priceInr * 0.05);
                  const minVip = Math.ceil(base * 1.20);
                  setBountyAmount(minVip);
                  setBountyError('');
                  setOfferedSizes([]);
                  setOfferedColors([]);
                }
              }}
              disabled={atCampaignLimit || activeProducts.length === 0}
              className="w-full rounded-xl border border-[#1F1F24] bg-[#060608] px-4 py-2.5 text-sm text-white outline-none focus:border-[#00E676] disabled:opacity-50"
            >
              <option value="">Choose from your catalog...</option>
              {activeProducts.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title} — ₹{p.priceInr.toLocaleString('en-IN')}
                </option>
              ))}
            </select>
          </div>

          {selectedProduct && (
            <>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="mb-2 block text-xs font-medium uppercase tracking-wide text-platinum">
                    Retail Price (Locked)
                  </label>
                  <div className="flex items-center gap-2 rounded-xl border border-[#1F1F24] bg-[#060608] px-4 py-2.5">
                    <Lock size={13} className="text-platinum/50" />
                    <span className="text-sm text-platinum">
                      ₹{selectedProduct.priceInr.toLocaleString('en-IN')}
                    </span>
                  </div>
                </div>
                <div>
                  <label className="mb-2 block text-xs font-medium uppercase tracking-wide text-platinum">
                    Inherited Keywords
                  </label>
                  <div className="flex flex-wrap gap-1 rounded-xl border border-[#1F1F24] bg-[#060608] px-3 py-2.5">
                    {selectedProduct.keywords.map((k) => (
                      <span
                        key={k}
                        className="rounded-md border border-[#1F1F24] bg-[#111114] px-1.5 py-0.5 text-[10px] text-platinum"
                      >
                        {k}
                      </span>
                    ))}
                  </div>
                </div>
              </div>

              <div>
                <div className="mb-3 flex items-start gap-2 rounded-xl border border-[#00E676]/30 bg-[#00E676]/10 p-3">
                  <Tag size={14} className="mt-0.5 shrink-0 text-[#00E676]" />
                  <div className="text-[11px] leading-relaxed text-[#00E676]">
                    <p>🏷️ Standard Catalog Flips: ₹{baseBounty.toLocaleString('en-IN')}</p>
                    <p>⚡ VIP pitches require at least +20% extra flips (Minimum: ₹{minVipBounty.toLocaleString('en-IN')})</p>
                  </div>
                </div>
                <label className="mb-2 block text-xs font-medium uppercase tracking-wide text-platinum">
                  VIP Flips Amount (Minimum ₹{minVipBounty.toLocaleString('en-IN')})
                </label>
                <div className="relative">
                  <IndianRupee size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-platinum" />
                  <input
                    type="number"
                    min={minVipBounty}
                    value={bountyAmount || ''}
                    onChange={(e) => handleBountyChange(Number(e.target.value))}
                    onBlur={() => {
                      if (selectedProduct && bountyAmount < minVipBounty) {
                        setBountyAmount(minVipBounty);
                        setBountyError('');
                      }
                    }}
                    className="w-full rounded-xl border border-[#1F1F24] bg-[#060608] pl-10 pr-4 py-2.5 text-sm text-white outline-none focus:border-[#00E676]"
                  />
                </div>
                {bountyError && (
                  <p className="mt-2 flex items-center gap-1 text-xs font-medium text-[#FF3B3B]">
                    <AlertTriangle size={11} />
                    {bountyError}
                  </p>
                )}
                {bountyAmount >= minVipBounty && bountyAmount > 0 && (
                  <p className="mt-2 text-xs text-[#00E676]">
                    Total VIP Flips: ₹{totalCashBack.toLocaleString('en-IN')}
                  </p>
                )}
              </div>

              {selectedProduct.sizes.length > 0 && (
                <div>
                  <label className="mb-2 block text-xs font-medium uppercase tracking-wide text-platinum">
                    Offered Sizes (select one or more)
                  </label>
                  <div className="flex flex-wrap gap-2">
                    {selectedProduct.sizes.map((s) => (
                      <button
                        key={s}
                        onClick={() => toggleSize(s)}
                        className={offeredSizes.includes(s) ? 'rounded-lg border border-[#00E676] bg-[#00E676]/10 px-3 py-1.5 text-xs font-semibold text-[#00E676] transition-all' : 'rounded-lg border border-[#1F1F24] bg-[#060608] px-3 py-1.5 text-xs font-semibold text-platinum transition-all hover:border-[#2A2A2E]'}
                      >
                        {s}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {selectedProduct.colors.length > 0 && (
                <div>
                  <label className="mb-2 block text-xs font-medium uppercase tracking-wide text-platinum">
                    Offered Colors (select one or more)
                  </label>
                  <div className="flex flex-wrap gap-2">
                    {selectedProduct.colors.map((c) => (
                      <button
                        key={c}
                        onClick={() => toggleColor(c)}
                        className={offeredColors.includes(c) ? 'rounded-lg border border-[#00E676] bg-[#00E676]/10 px-3 py-1.5 text-xs font-semibold text-[#00E676] transition-all' : 'rounded-lg border border-[#1F1F24] bg-[#060608] px-3 py-1.5 text-xs font-semibold text-platinum transition-all hover:border-[#2A2A2E]'}
                      >
                        {c}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div>
                <label className="mb-2 block text-xs font-medium uppercase tracking-wide text-platinum">
                  Target Audience Reach
                </label>
                <div className="flex gap-2">
                  {REACH_OPTIONS.map((pct) => (
                    <button
                      key={pct}
                      onClick={() => setReach(pct)}
                      className={`flex-1 rounded-lg border px-2 py-2 text-xs font-semibold transition-all ${
                        reach === pct
                          ? 'border-[#00E676] bg-[#00E676]/10 text-[#00E676]'
                          : 'border-[#1F1F24] bg-[#060608] text-platinum hover:border-[#2A2A2E]'
                      }`}
                    >
                      {pct}%
                    </button>
                  ))}
                </div>
                <p className="mt-2 text-xs text-platinum">
                  Target Users: {targetUsers} (of {matchingCount} matching buyers)
                </p>
                {selectedProduct && !productMatchesKeyword && keyword.trim() && (
                  <p className="mt-2 text-xs font-medium text-[#FF3B3B]">
                    Product keywords do not match active buyer intent.
                  </p>
                )}
              </div>

              <div>
                <label className="mb-2 block text-xs font-medium uppercase tracking-wide text-platinum">
                  Offer Duration
                </label>
                <div className="flex gap-2">
                  {([12, 24, 48] as const).map((h) => (
                    <button
                      key={h}
                      onClick={() => setDurationHours(h)}
                      className={`flex-1 rounded-lg border px-2 py-2 text-xs font-semibold transition-all ${
                        durationHours === h
                          ? 'border-[#00E676] bg-[#00E676]/10 text-[#00E676]'
                          : 'border-[#1F1F24] bg-[#060608] text-platinum hover:border-[#2A2A2E]'
                      }`}
                    >
                      {h}h
                    </button>
                  ))}
                </div>
                <p className="mt-2 text-xs text-platinum">
                  Offer stays live for {durationHours} hours, then expires automatically.
                </p>
              </div>

              <label
                className={`flex cursor-pointer items-start gap-2.5 rounded-xl border p-3.5 transition-all ${
                  bindingConfirmed
                    ? 'border-[#00E676]/50 bg-[#00E676]/[0.06]'
                    : 'border-amber-400/30 bg-amber-400/[0.05]'
                }`}
              >
                <input
                  type="checkbox"
                  checked={bindingConfirmed}
                  onChange={(e) => setBindingConfirmed(e.target.checked)}
                  className="mt-0.5 h-4 w-4 shrink-0 accent-[#00E676]"
                />
                <span className="text-[11px] leading-relaxed text-platinum">
                  <span className="font-bold text-amber-300">Binding Offer:</span> Pitching{' '}
                  <span className="font-semibold text-white">{selectedProduct.title}</span>{' '}
                  ({offeredSizes.join(', ')} / {offeredColors.join(', ')}) with{' '}
                  <span className="font-semibold text-[#00E676]">₹{bountyAmount.toLocaleString('en-IN')} flips</span> for{' '}
                  <span className="font-semibold text-white">{durationHours}h</span>. Once sent, this offer is locked until the timer expires and cannot be revoked early.
                </span>
              </label>

              <button
                onClick={launchCampaign}
                disabled={!canLaunch}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#00E676] px-4 py-3 text-sm font-semibold text-[#060608] transition-all duration-300 hover:bg-[#00C853] disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Zap size={16} />
                {`Launch VIP Pitch to ${targetUsers} Buyers`}
              </button>
            </>
          )}
        </div>
      </div>

      {/* Active Campaigns Table */}
      <div className="mb-4 flex items-center gap-2">
        <TrendingUp size={16} className="text-platinum" />
        <h2 className="text-sm font-semibold uppercase tracking-[0.15em] text-white">
          Active Campaigns
        </h2>
      </div>

      {activeCampaignGroups.length === 0 ? (
        <div className="rounded-2xl border border-[#1F1F24] bg-[#111114] p-6">
          <EmptyState
            icon={<Target size={28} />}
            title="No active pitch campaigns."
            subtitle="Search a keyword above and launch your first VIP pitch."
          />
        </div>
      ) : (
        <div className="overflow-hidden rounded-2xl border border-[#1F1F24] bg-[#111114]">
          <div className="overflow-x-auto scrollbar-thin">
            <table className="w-full min-w-[720px] text-left">
              <thead>
                <tr className="border-b border-[#1F1F24] bg-[#060608]/60">
                  <th className="px-5 py-3.5 text-[10px] font-semibold uppercase tracking-[0.15em] text-platinum">Product</th>
                  <th className="px-5 py-3.5 text-[10px] font-semibold uppercase tracking-[0.15em] text-platinum">Buyers Pitched</th>
                  <th className="px-5 py-3.5 text-[10px] font-semibold uppercase tracking-[0.15em] text-platinum">Offer Price</th>
                  <th className="px-5 py-3.5 text-[10px] font-semibold uppercase tracking-[0.15em] text-platinum">VIP Flips</th>
                  <th className="px-5 py-3.5"></th>
                </tr>
              </thead>
              <tbody>
                {activeCampaignGroups.map((group, idx) => {
                  const first = group.rows[0];
                  return (
                    <motion.tr
                      key={group.key}
                      initial={{ opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.25, delay: idx * 0.05 }}
                      className="border-b border-[#1F1F24] last:border-0 hover:bg-[#060608]/40"
                    >
                      <td className="px-5 py-4 text-sm font-medium text-white">{first.productTitle}</td>
                      <td className="px-5 py-4 text-xs text-platinum">{group.rows.length}</td>
                      <td className="px-5 py-4 text-xs text-platinum">₹{first.originalPrice.toLocaleString('en-IN')}</td>
                      <td className="px-5 py-4 text-xs font-semibold text-[#00E676]">₹{first.bountyAmount.toLocaleString('en-IN')}</td>
                      <td className="px-5 py-4 text-right">
                        <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px] font-semibold ${groupStatus(group.rows).cls}`}>
                          {groupStatus(group.rows).label.startsWith('Locked') && <Lock size={10} />}
                          {groupStatus(group.rows).label}
                        </span>
                      </td>
                    </motion.tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </BrandLayout>
  );
}
