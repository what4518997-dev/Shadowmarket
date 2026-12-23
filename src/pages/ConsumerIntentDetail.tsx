import { useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { motion } from 'framer-motion';
import {
  ChevronLeft,
  Flame,
  CheckCircle,
  AlertTriangle,
  Sparkles,
  Star,
  Zap,
  Crown,
  Search,
  X,
} from 'lucide-react';
import { useMarket, normalizeBrand } from '../context/MarketContext';
import { getWaveSummary } from '../utils/waveMath';
import { ShieldCheck as VaultIcon } from 'lucide-react';
import { ConsumerLayout } from '../components/ConsumerLayout';
import { ProductCarousel } from '../components/ProductCarousel';
import { EmptyState } from '../components/EmptyState';
import { VipPitchesPanel } from '../components/VipPitchesPanel';
import { type Pitch, type Product, type SyndicateWave } from '../types';
import { rankProductsByIntent } from '../utils/intentMatcher';
import { isProductCompletelySoldOut } from '../utils/variantStock';

type PriceFilter = 'all' | 'under2k' | '2k5k' | '5kplus';
type SortMode = 'relevance' | 'fairValue' | 'sales' | 'priceLowHigh' | 'priceHighLow';

type ScoredProduct = Product & {
  fairValueScore: number;
  netPrice: number;
  yieldPercentage: number;
  salesCount: number;
  avgRating: number;
  reviewCount: number;
  isPremiumTier: boolean;
};

export function ConsumerIntentDetail() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  void navigate;
  const {
    intents,
    products,
    pitches,
    salesAnalytics,
    brandProfile,
    reviews,
    syndicateWaves,
    orders,
    brandTokens,
    session,
  } = useMarket();

  // Per-brand store credit for the logged-in consumer (endowment framing on cards).
  const creditByBrand = useMemo(() => {
    const map: Record<string, number> = {};
    if (!session.email) return map;
    for (const t of brandTokens) {
      const credit = Number(t.availableCredit ?? 0) || 0;
      if (credit <= 0) continue;
      map[normalizeBrand(t.brandName)] = (map[normalizeBrand(t.brandName)] ?? 0) + credit;
    }
    return map;
  }, [brandTokens, session.email]);

  const [priceFilter, setPriceFilter] = useState<PriceFilter>('all');
  const [ratingFilter, setRatingFilter] = useState(false);
  const [sortMode, setSortMode] = useState<SortMode>('relevance');
  const [searchQuery, setSearchQuery] = useState('');
  const [waveFilter, setWaveFilter] = useState<'all' | 'liveWaves' | 'highestBounty'>('all');

  const waveProductIdSet = useMemo(() => {
    const set = new Set<string>();
    for (const w of syndicateWaves) {
      if (w.status === 'active' && Date.now() < w.startTime + w.durationMs) set.add(w.productId);
    }
    return set;
  }, [syndicateWaves]);

  const intent = useMemo(
    () => intents.find((i) => i.id === id),
    [intents, id],
  );

  // VIP pitches addressed to this intent — always surfaced on this route so a
  // notification deep link never lands on an empty market page.
  const intentPitches = useMemo(
    () =>
      pitches.filter(
        (p: Pitch) => p.intentId === id && p.status === 'active' && p.consumerEmail === session.email,
      ),
    [pitches, id, session.email],
  );

  const matchedProducts = useMemo(() => {
    if (!intent) return [];
    return rankProductsByIntent(intent.searchQuery, products);
  }, [intent, products]);

  const rankedOrder = useMemo(
    () => new Map(matchedProducts.map((p, i) => [p.id, i])),
    [matchedProducts],
  );

  const salesCountByProduct = useMemo(() => {
    const map: Record<string, number> = {};
    for (const sale of salesAnalytics) {
      map[sale.productTitle] = (map[sale.productTitle] || 0) + 1;
    }
    for (const order of orders) {
      if (order.status === 'cancelled') continue;
      map[order.productTitle] = (map[order.productTitle] || 0) + 1;
    }
    return map;
  }, [salesAnalytics, orders]);

  // Fair-Value calculator + scoring
  const scoredProducts = useMemo<ScoredProduct[]>(() => {
    const isVerified = brandProfile.isCorporateVerified;

    // category median for premium tier detection
    const categoryNetPrices: Record<string, number[]> = {};
    for (const p of matchedProducts) {
      const net = Math.max(p.priceInr - p.autoBounty, 1);
      if (!categoryNetPrices[p.category]) categoryNetPrices[p.category] = [];
      categoryNetPrices[p.category].push(net);
    }
    const categoryMedians: Record<string, number> = {};
    for (const [cat, prices] of Object.entries(categoryNetPrices)) {
      const sorted = [...prices].sort((a, b) => a - b);
      const mid = Math.floor(sorted.length / 2);
      categoryMedians[cat] = sorted[mid] ?? 0;
    }

    return matchedProducts.map((p) => {
      const netPrice = Math.max(p.priceInr - p.autoBounty, 1);
      const yieldPercentage = (p.autoBounty / p.priceInr) * 100;
      const valueDensity = (yieldPercentage / netPrice) * 10000;
      const trustBoost = isVerified ? 25 : 0;
      const productReviews = reviews.filter((r) => r.productId === p.id);
      const avgRating =
        productReviews.length > 0
          ? productReviews.reduce((sum, r) => sum + r.rating, 0) /
            productReviews.length
          : 5.0;
      const ratingScore = avgRating * 20;
      const salesCount = salesCountByProduct[p.title] || 0;
      const salesWeight = Math.min(salesCount, 50);
      const fairValueScore =
        valueDensity + trustBoost + ratingScore + salesWeight;
      const median = categoryMedians[p.category] ?? 0;
      const isPremiumTier = median > 0 && netPrice > median * 1.5;
      return {
        ...p,
        fairValueScore,
        netPrice,
        yieldPercentage,
        salesCount,
        avgRating: productReviews.length > 0 ? avgRating : 0,
        reviewCount: productReviews.length,
        isPremiumTier,
      };
    });
  }, [matchedProducts, brandProfile.isCorporateVerified, reviews, salesCountByProduct]);

  // Wave products scoped to the current view (search applied, BEFORE the
  // Live Waves toggle) — the pill badge and peek strip both read this list.
  const scopedWaveProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return scoredProducts.filter(
      (p) =>
        waveProductIdSet.has(p.id) &&
        (!q ||
          p.title.toLowerCase().includes(q) ||
          p.brandName.toLowerCase().includes(q) ||
          p.category.toLowerCase().includes(q) ||
          (p.subcategory ?? '').toLowerCase().includes(q) ||
          p.keywords.some((k) => k.toLowerCase().includes(q))),
    );
  }, [scoredProducts, searchQuery, waveProductIdSet]);

  const scopedWaveCount = scopedWaveProducts.length;

  // Search + wave filter + pin active-wave products to the top (All mode)
  const searchedProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    let result = scoredProducts;
    if (q) {
      result = result.filter(
        (p) =>
          p.title.toLowerCase().includes(q) ||
          p.brandName.toLowerCase().includes(q) ||
          p.category.toLowerCase().includes(q) ||
          (p.subcategory ?? '').toLowerCase().includes(q) ||
          p.keywords.some((k) => k.toLowerCase().includes(q)),
      );
    }
    if (waveFilter === 'liveWaves') {
      result = result.filter((p) => waveProductIdSet.has(p.id));
    }
    if (waveFilter === 'highestBounty') {
      result = [...result].sort((a, b) => b.autoBounty - a.autoBounty);
    }
    if (waveFilter === 'all') {
      result = [...result].sort((a, b) => {
        const aWave = waveProductIdSet.has(a.id) ? 1 : 0;
        const bWave = waveProductIdSet.has(b.id) ? 1 : 0;
        return bWave - aWave;
      });
    }
    return result;
  }, [scoredProducts, searchQuery, waveFilter, waveProductIdSet]);

  // Filter + sort
  const displayProducts = useMemo(() => {
    let result = [...searchedProducts];

    // price filter
    if (priceFilter !== 'all') {
      result = result.filter((p) => {
        if (priceFilter === 'under2k') return p.priceInr < 2000;
        if (priceFilter === '2k5k') return p.priceInr >= 2000 && p.priceInr <= 5000;
        return p.priceInr > 5000;
      });
    }

    // rating filter
    if (ratingFilter) {
      result = result.filter(
        (p) => p.reviewCount === 0 || p.avgRating >= 4,
      );
    }

    // sort
    if (sortMode === 'relevance') {
      result.sort((a, b) => {
        const aWave = waveProductIdSet.has(a.id) ? 1 : 0;
        const bWave = waveProductIdSet.has(b.id) ? 1 : 0;
        if (aWave !== bWave) return bWave - aWave;
        return rankedOrder.get(a.id)! - rankedOrder.get(b.id)!;
      });
      return result;
    }

    result.sort((a, b) => {
      switch (sortMode) {
        case 'sales':
          return b.salesCount - a.salesCount;
        case 'priceLowHigh':
          return a.priceInr - b.priceInr;
        case 'priceHighLow':
          return b.priceInr - a.priceInr;
        default:
          return b.fairValueScore - a.fairValueScore;
      }
    });

    return result;
  }, [searchedProducts, rankedOrder, priceFilter, ratingFilter, sortMode, waveProductIdSet]);

  const getWaveInfo = (productId: string) => {
    const wave = syndicateWaves.find(
      (w: SyndicateWave) => w.status === 'active' && w.productId === productId && Date.now() < w.startTime + w.durationMs,
    );
    if (!wave) return null;
    const product = products.find((p: Product) => p.id === productId) ?? null;
    const summary = getWaveSummary(wave, product ?? { priceInr: wave.productPrice, autoBounty: 0 });
    const timeRemaining = wave.startTime + wave.durationMs - Date.now();
    return { wave, summary, activeCount: summary.effectiveUnits, currentTier: summary.currentTier, currentBounty: summary.activeCashbackRupees, nextMessage: summary.statusMessage, isMaxTier: summary.isMaxTier, nextTier: summary.nextTier, timeRemaining };
  };

  if (!intent) {
    return (
      <ConsumerLayout>
        <EmptyState
          icon={<AlertTriangle size={28} />}
          title="Intent not found."
          subtitle="This search thread no longer exists."
        />
      </ConsumerLayout>
    );
  }

  return (
    <ConsumerLayout>
      {/* Back navigation */}
      <button
        onClick={() => navigate('/consumer/dashboard')}
        className="mb-6 inline-flex items-center gap-1.5 text-sm text-platinum transition-colors duration-300 hover:text-white"
      >
        <ChevronLeft size={16} />
        Back to Active Searches
      </button>

      <div className="mb-6">
        <h1 className="text-3xl font-bold tracking-tighter text-white">
          Market Results for:{' '}
          <span className="text-[#00E676]">{intent.searchQuery}</span>
        </h1>
        <p className="mt-1.5 text-sm text-platinum">
          {displayProducts.length} product{displayProducts.length === 1 ? '' : 's'}{' '}
          matched · Sorted by{' '}
          {sortMode === 'relevance'
            ? 'Relevance'
            : sortMode === 'fairValue'
            ? 'Fair-Value Score'
            : sortMode === 'sales'
              ? 'Sales Volume (A9)'
              : sortMode === 'priceLowHigh'
                ? 'Price: Low-High'
                : 'Price: High-Low'}
        </p>
      </div>

      {/* VIP Pitches for this intent — shown before market results */}
      {intentPitches.length > 0 && (
        <div className="mb-8">
          <div className="mb-3 flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-amber-300">
              <Sparkles size={13} />
              VIP Pitches from Brands ({intentPitches.length})
            </span>
          </div>
          <VipPitchesPanel
            pitches={intentPitches}
            focusedIntentId={id ?? null}
            onClearFocus={() => navigate('/consumer/transmit')}
          />
        </div>
      )}

      {/* Search bar */}
      <div className="relative mb-3">
        <Search
          size={15}
          className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-platinum/60"
        />
        <input
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="Search products, brands, categories..."
          className="w-full rounded-xl border border-[#1F1F24] bg-[#111114] py-2.5 pl-10 pr-10 text-sm text-white outline-none transition-all placeholder:text-platinum/40 focus:border-[#00E676]/50 focus:ring-1 focus:ring-[#00E676]/30"
        />
        {searchQuery && (
          <button
            onClick={() => setSearchQuery('')}
            className="absolute right-3 top-1/2 -translate-y-1/2 text-platinum/60 transition-colors hover:text-white"
            aria-label="Clear search"
          >
            <X size={15} />
          </button>
        )}
      </div>

      {/* Wave filter pills */}
      <div className="no-scrollbar mb-6 flex gap-2.5 overflow-x-auto py-1 sm:flex-wrap sm:overflow-visible">
        {([
          { key: 'all', label: 'All' },
          { key: 'liveWaves', label: `🔥 Live Waves (${scopedWaveCount})` },
          { key: 'highestBounty', label: 'Highest Flips' },
        ] as const).map((f) => (
          <button
            key={f.key}
            onClick={() => setWaveFilter(f.key)}
            className={`shrink-0 rounded-full px-3.5 py-1.5 text-[11px] font-semibold transition-all duration-300 ${
              waveFilter === f.key
                ? 'cta-vibrant'
                : 'border border-[#1F1F24] bg-[#111114] text-platinum hover:text-white'
            }`}
          >
            {f.label}
          </button>
        ))}
      </div>

      {/* Filter & Sort Bar — horizontal scroll strips */}
      <div className="no-scrollbar mb-6 flex gap-2.5 overflow-x-auto py-1 sm:flex-wrap sm:overflow-visible">
        {([
          { key: 'all', label: 'All' },
          { key: 'under2k', label: 'Under ₹2k' },
          { key: '2k5k', label: '₹2k-₹5k' },
          { key: '5kplus', label: '₹5k+' },
        ] as const).map((f) => (
          <button
            key={f.key}
            onClick={() => setPriceFilter(f.key)}
            className={`shrink-0 rounded-full px-3.5 py-1.5 text-[11px] font-semibold transition-all duration-300 ${
              priceFilter === f.key
                ? 'cta-vibrant'
                : 'text-platinum hover:text-white'
            }`}
          >
            {f.label}
          </button>
        ))}
        <button
          onClick={() => setRatingFilter((v) => !v)}
          className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[11px] font-semibold transition-all duration-300 ${
            ratingFilter
              ? 'bg-amber-400/15 text-amber-400'
              : 'text-platinum hover:text-white'
          }`}
        >
          <Star size={12} className={ratingFilter ? 'fill-amber-400' : ''} />
          4★+
        </button>
        <select
          value={sortMode}
          onChange={(e) => setSortMode(e.target.value as SortMode)}
          className="shrink-0 rounded-full border border-[#1F1F24] bg-[#111114] px-3.5 py-1.5 text-[11px] font-medium text-white transition-all duration-300 focus:outline-none focus:ring-1 focus:ring-[#00E676]"
        >
          <option value="relevance" className="bg-[#060608]">Sort: Relevance</option>
          <option value="fairValue" className="bg-[#060608]">Fair-Value Score</option>
          <option value="sales" className="bg-[#060608]">Highest Sales (A9)</option>
          <option value="priceLowHigh" className="bg-[#060608]">Price: Low-High</option>
          <option value="priceHighLow" className="bg-[#060608]">Price: High-Low</option>
        </select>
      </div>

      {/* Live Waves peek strip — mirrors scopedWaveProducts 1-to-1 */}
      {scopedWaveProducts.length > 0 && waveFilter !== 'liveWaves' && (
        <div className="mb-6">
          <div className="mb-2 flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#FF8C42]">
              <Flame size={13} />
              Live Waves
            </span>
            <button
              onClick={() => setWaveFilter('liveWaves')}
              className="text-[11px] font-semibold text-[#00E676] transition-colors hover:text-white"
            >
              See All Waves
            </button>
          </div>
          <div className="no-scrollbar flex gap-3 overflow-x-auto pb-1">
            {scopedWaveProducts
              .map((p) => {
                const wi = getWaveInfo(p.id);
                const summary = wi?.summary ?? null;
                return (
                  <button
                    key={p.id}
                    onClick={() => navigate(`/consumer/product/${p.id}`)}
                    className="flex w-44 shrink-0 flex-col overflow-hidden rounded-xl border border-[#FF6B35]/25 bg-[#0A0A0C] text-left transition-all duration-300 hover:border-[#FF6B35]/60"
                  >
                    {p.images[0] ? (
                      <img
                        src={p.images[0]}
                        alt={p.title}
                        className="h-24 w-full object-cover"
                        onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = 'none'; }}
                      />
                    ) : null}
                    {!p.images[0] && (
                      <div className="flex h-24 w-full items-center justify-center bg-[#060608] text-platinum/50">
                        <Flame size={20} />
                      </div>
                    )}
                    <div className="p-2.5">
                      <p className="truncate text-[11px] font-semibold text-white">{p.title}</p>
                      <p className="mt-0.5 inline-flex items-center gap-1 text-[9px] font-bold text-[#FF8C42]">
                        <Flame size={8} />
                        Tier {summary?.currentTier?.tierNumber ?? 1} · ₹{(summary?.activeCashbackRupees ?? p.autoBounty).toLocaleString('en-IN')} back
                      </p>
                    </div>
                  </button>
                );
              })}
          </div>
        </div>
      )}

      {displayProducts.length === 0 ? (
        <EmptyState
          icon={<AlertTriangle size={28} />}
          title="No matched products."
          subtitle="The catalog has no listings matching this intent (or current filters)."
        />
      ) : (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 md:gap-6 lg:grid-cols-4">
          {displayProducts.map((product: ScoredProduct, idx: number) => {
            const isSoldOut = isProductCompletelySoldOut(product);
            const isBrandVerified = brandProfile.isCorporateVerified;
            const waveInfo = getWaveInfo(product.id);
            const displayBounty = waveInfo ? waveInfo.currentBounty : product.autoBounty;

            return (
              <motion.div
                key={product.id}
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.3, delay: Math.min(idx * 0.05, 0.3) }}
                onClick={() => navigate(`/consumer/product/${product.id}`)}
                className={`group relative flex cursor-pointer flex-col overflow-hidden rounded-2xl bg-[#060608] shadow-sm transition-all duration-300 hover:shadow-xl active:scale-[0.985] ${isSoldOut ? 'opacity-60' : ''}`}
              >
                <div className="relative">
                  <ProductCarousel
                    images={product.images}
                    onIndexChange={() => {}}
                    brandName={product.brandName}
                    ribbon={
                      <span className="ribbon-bounty inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[9px] font-extrabold">
                        <Zap size={9} />
                        Earn ₹{displayBounty.toLocaleString('en-IN')}
                      </span>
                    }
                    creditRibbon={
                      (creditByBrand[normalizeBrand(product.brandName)] ?? 0) > 0 ? (
                        <span className="ribbon-credit inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[9px] font-extrabold">
                          <Sparkles size={9} />
                          ₹{(creditByBrand[normalizeBrand(product.brandName)] ?? 0).toLocaleString('en-IN')} Credit Ready
                        </span>
                      ) : undefined
                    }
                    badge={
                      isSoldOut ? (
                        <div className="inline-flex items-center gap-1 rounded-full border border-red-500/50 bg-black/80 px-2 py-1 text-[9px] font-extrabold uppercase tracking-wide text-red-400 backdrop-blur-md">
                          Sold Out
                        </div>
                      ) : waveInfo ? (
                        <div className="glass-badge inline-flex items-center gap-1 rounded-full px-2 py-1 text-[9px] font-bold">
                          <Flame size={9} />
                          Wave Tier {waveInfo.currentTier?.tierNumber ?? 1}
                        </div>
                      ) : product.isPremiumTier ? (
                        <div className="glass-badge inline-flex items-center gap-1 rounded-full px-2 py-1 text-[9px] font-bold">
                          <Crown size={9} />
                          Premium
                        </div>
                      ) : undefined
                    }
                  />
                </div>

                <div className="flex flex-1 flex-col p-3 md:p-4">
                  {/* Brand name + Vault-Verified badge on one line */}
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-[10px] font-bold uppercase tracking-[0.12em] text-platinum">
                      {product.brandName}
                    </span>
                    {isBrandVerified && (
                      <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-emerald-500/10 px-1.5 py-0.5 text-[8px] font-bold text-emerald-400">
                        <VaultIcon size={8} />
                        Vault-Verified
                      </span>
                    )}
                  </div>

                  {/* Product title */}
                  <h3 className="mt-1.5 line-clamp-2 text-xs font-semibold leading-snug text-white md:text-sm">
                    {product.title}
                  </h3>

                  {/* Product description */}
                  {product.teaser && (
                    <p className="mt-1 line-clamp-2 text-[10px] leading-relaxed text-platinum/60">
                      {product.teaser}
                    </p>
                  )}

                  {/* Live star rating */}
                  <div className="mt-1 inline-flex items-center gap-1">
                    {product.reviewCount > 0 ? (
                      <>
                        <Star size={11} className="fill-amber-400 text-amber-400" />
                        <span className="text-[10px] font-semibold text-white">
                          {product.avgRating.toFixed(1)}
                        </span>
                        <span className="text-[10px] text-platinum">
                          ({product.reviewCount})
                        </span>
                      </>
                    ) : (
                      <span className="text-[10px] text-platinum/70">
                        Be the first to review
                      </span>
                    )}
                  </div>

                  {/* Price — high impact */}
                  <div className="mt-2 flex flex-wrap items-baseline gap-x-2 gap-y-1">
                    <p className="text-2xl font-extrabold tracking-tight text-white">
                      ₹{Number(product.priceInr || 0).toLocaleString('en-IN')}
                    </p>
                  </div>
                  <div className="mt-1.5 inline-flex items-center gap-1 self-start rounded-md bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-400">
                    <Zap size={10} />
                    Flips: ₹{displayBounty.toLocaleString('en-IN')}
                    {waveInfo && waveInfo.currentBounty > product.autoBounty && (
                      <span className="ml-1 rounded bg-[#FF6B35]/20 px-1 text-[8px] text-[#FF8C42]">
                        +{Math.round(((waveInfo.currentBounty - product.autoBounty) / product.autoBounty) * 100)}%
                      </span>
                    )}
                  </div>
                  {waveInfo && (
                    <div className="mt-2 rounded-xl border border-[#FF6B35]/25 bg-[#0A0A0C]/80 p-3 space-y-2.5">
                      <div className="flex items-center justify-between text-[9px] font-semibold">
                        <span className="inline-flex items-center gap-1 text-[#FF8C42]">
                          <Flame size={10} />
                          Live Wave · {waveInfo.activeCount} orders
                        </span>
                        <span className="font-mono text-platinum/70">
                          {Math.floor(waveInfo.timeRemaining / 3600000)}h {Math.floor((waveInfo.timeRemaining % 3600000) / 60000)}m left
                        </span>
                      </div>
                      <div className="grid grid-cols-3 gap-1.5 text-center">
                        {waveInfo.summary.tiers.map((tier) => {
                          const tierCash = Math.round((waveInfo.summary.price * tier.bountyPercent) / 100);
                          const isCurrent = (waveInfo.summary.currentTier?.tierNumber ?? 0) === tier.tierNumber;
                          const isPassed = tier.thresholdUnits <= waveInfo.summary.effectiveUnits;
                          return (
                            <div
                              key={tier.tierNumber}
                              className={`rounded-lg border p-2 flex flex-col items-center justify-between transition-all ${
                                isCurrent
                                  ? 'bg-[#00E676]/10 border-[#00E676]/50 shadow-[0_0_12px_rgba(0,230,118,0.15)]'
                                  : isPassed
                                    ? 'bg-[#111114] border-[#2A2A2E] opacity-80'
                                    : 'bg-[#060608]/60 border-[#1F1F24] opacity-50'
                              }`}
                            >
                              <div className="flex items-center gap-1">
                                <span className="text-[8px] uppercase font-bold text-platinum">T{tier.tierNumber}</span>
                                {isCurrent && <span className="h-1 w-1 rounded-full bg-[#00E676] animate-pulse" />}
                              </div>
                              <span className="text-[8px] text-platinum/70 mt-0.5">{tier.thresholdUnits}+ ord</span>
                              <span className={`text-[11px] font-extrabold mt-0.5 ${isCurrent ? 'text-[#00E676]' : 'text-white'}`}>
                                ₹{tierCash.toLocaleString('en-IN')}
                              </span>
                              <span className="text-[8px] text-platinum/50">{tier.bountyPercent}%</span>
                            </div>
                          );
                        })}
                      </div>
                      {waveInfo.summary.nextTier ? (
                        <p className="text-[9px] text-platinum/60 text-center">
                          {waveInfo.summary.statusMessage}
                        </p>
                      ) : (
                        <p className="text-[9px] text-[#00E676] font-medium text-center">
                          {waveInfo.summary.statusMessage}
                        </p>
                      )}
                    </div>
                  )}

                  {/* Verification status */}
                  {isBrandVerified ? (
                    <div className="group mt-1.5 inline-flex items-center gap-1 text-[9px] font-semibold text-amber-400">
                      <CheckCircle size={10} className="text-amber-400" />
                      Vault-Verified Merchant
                      <span className="pointer-events-none absolute bottom-full left-0 z-20 mb-2 w-48 whitespace-normal rounded-lg border border-[#1F1F24] bg-[#111114] px-3 py-2 text-[9px] text-platinum opacity-0 shadow-xl transition-opacity duration-300 group-hover:opacity-100">
                        Vault-Verified Merchant:{' '}
                        {brandProfile.legalCorporateName} via D-U-N-S
                      </span>
                    </div>
                  ) : (
                    <div className="mt-1.5 inline-flex items-center gap-1 text-[9px] font-semibold text-red-400">
                      <AlertTriangle size={10} className="text-red-400" />
                      Unverified Seller
                    </div>
                  )}

                </div>
              </motion.div>
            );
          })}
        </div>
      )}

    </ConsumerLayout>
  );
}
