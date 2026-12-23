import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useLocation } from 'react-router-dom';
import { motion } from 'framer-motion';
import {
  ArrowLeft,
  Share2,
  ShoppingBag,
  ShieldCheck,
  Zap,
  Sparkles,
  Star,
  Lock,
  AlertTriangle,
  BadgeCheck,
  Store,
  Flame,
  Clock,
  Plus,
  Check,
  PackageOpen,
  Building2,
} from 'lucide-react';
import { useMarket, normalizeBrand } from '../context/MarketContext';
import { triggerOpenVipPitches } from '../utils/vipPitchesEvent';
import { getWaveSummary } from '../utils/waveMath';
import { VariantSelector } from '../components/VariantSelector';
import {
  getVariantStock,
  getTotalProductStock,
  isProductCompletelySoldOut,
} from '../utils/variantStock';
import { DirectCheckoutModal } from '../components/DirectCheckoutModal';
import { ReviewModal } from '../components/ReviewModal';
import { EmptyState } from '../components/EmptyState';
import type { Product, Intent, Review, SyndicateWave } from '../types';

function Stars({ rating }: { rating: number }) {
  return (
    <span className="inline-flex items-center gap-0.5">
      {[1, 2, 3, 4, 5].map((i) => (
        <Star
          key={i}
          size={13}
          className={
            i <= Math.round(rating)
              ? 'fill-amber-400 text-amber-400'
              : 'fill-[#1F1F24] text-[#1F1F24]'
          }
        />
      ))}
    </span>
  );
}

type ActiveVipPitch = {
  pitchId: string;
  intentId: string | null;
  productId: string;
  brandName: string | null;
  pitchedCashback: number;
  pitchMessage?: string | null;
  pitchedSizes?: string[];
  pitchedColors?: string[];
};

export function ProductDetailPage() {
  const { productId } = useParams<{ productId: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const {
    products,
    intents,
    reviews,
    brandTokens,
    brandProfile,
    addToBag,
    bagItems,
    pushToast,
    syndicateWaves,
    refreshSyndicateWaves,
    refreshDbOrders,
  } = useMarket();

  const [galleryIndex, setGalleryIndex] = useState(0);
  const [selectedSize, setSelectedSize] = useState<string | null>(null);
  const [selectedColor, setSelectedColor] = useState<string | null>(null);
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [reviewModalProduct, setReviewModalProduct] = useState<string | null>(null);
  const [addedToBag, setAddedToBag] = useState(false);
  const addedTimer = useRef<number | null>(null);
  const [localToast, setLocalToast] = useState(false);
  const toastTimer = useRef<number | null>(null);
  const [activeVipPitch, setActiveVipPitch] = useState<ActiveVipPitch | null>(
    () =>
      ((location.state as { activeVipPitch?: ActiveVipPitch } | null)?.activeVipPitch ??
        null),
  );

  useEffect(() => {
    if (activeVipPitch) window.history.replaceState({}, '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const product = useMemo(
    () => products.find((p: Product) => p.id === productId),
    [products, productId],
  );

  const activeWave = useMemo<SyndicateWave | null>(
    () =>
      product
        ? syndicateWaves.find(
            (w: SyndicateWave) =>
              w.status === 'active' &&
              w.productId === product.id &&
              Date.now() < w.startTime + w.durationMs,
          ) ?? null
        : null,
    [syndicateWaves, product],
  );

  const waveSummary = useMemo(
    () => (activeWave ? getWaveSummary(activeWave, product) : null),
    [activeWave, product],
  );

  useEffect(() => {
    setGalleryIndex(0);
    // VIP Offer Mode: auto-select the pitched variant so the buyer starts on
    // exactly what the brand offered.
    if (activeVipPitch) {
      setSelectedSize(
        activeVipPitch.pitchedSizes?.length === 1 ? activeVipPitch.pitchedSizes[0] : null,
      );
      setSelectedColor(
        activeVipPitch.pitchedColors?.length === 1 ? activeVipPitch.pitchedColors[0] : null,
      );
    } else {
      // Public Mode: nothing pre-selected — the buyer picks their own
      // size + color combination.
      setSelectedSize(product && product.sizes.length > 0 ? '' : null);
      setSelectedColor(product && product.colors.length > 0 ? '' : null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [productId, product]);

  // Store credit the consumer holds for this product's brand (1.25x boosted principal).
  const storeCredit = useMemo(() => {
    if (!product) return 0;
    const key = normalizeBrand(product.brandName);
    return brandTokens
      .filter((t) => normalizeBrand(t.brandName) === key)
      .reduce((sum, t) => sum + (Number(t.availableCredit) || 0), 0);
  }, [brandTokens, product]);

  const productReviews = useMemo(
    () =>
      product
        ? reviews.filter((r: Review) => r.productId === product.id)
        : [],
    [reviews, product],
  );

  const avgRating =
    productReviews.length > 0
      ? productReviews.reduce((s: number, r: Review) => s + r.rating, 0) /
        productReviews.length
      : 0;

  // The intent tied to this checkout, strictly resolved:
  // 1) a VIP pitch carries its exact source intent id;
  // 2) otherwise only an intent whose query genuinely describes THIS product
  //    title — never a blind "first active intent" fallback, which used to
  //    close an unrelated intent (e.g. "Skateboard") on every purchase.
  const matchedIntent = useMemo<Intent | null>(() => {
    if (!product) return null;
    if (activeVipPitch?.intentId) {
      const exact = intents.find(
        (i: Intent) => i.id === activeVipPitch.intentId && i.status === 'active',
      );
      if (exact) return exact;
    }
    const title = product.title.toLowerCase();
    return (
      intents.find((i: Intent) => {
        if (i.status !== 'active') return false;
        const q = i.searchQuery.trim().toLowerCase();
        if (q.length < 2) return false;
        return title.includes(q) || q.split(/\s+/).every((w) => w.length >= 2 && title.includes(w));
      }) ?? null
    );
  }, [intents, product, activeVipPitch?.intentId]);

  if (!product) {
    return (
      <div className="min-h-screen bg-base">
        <div className="mx-auto max-w-4xl px-4 pt-24">
          <EmptyState
            icon={<AlertTriangle size={28} />}
            title="Product not found."
            subtitle="This listing may have been removed or is no longer available."
          />
          <div className="mt-4 text-center">
            <button
              onClick={() => navigate('/consumer/dashboard')}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#1F1F24] bg-[#111114] px-4 py-2.5 text-xs font-semibold text-platinum transition-all duration-300 hover:text-white"
            >
              <ArrowLeft size={13} />
              Back to Feed
            </button>
          </div>
        </div>
      </div>
    );
  }

  const bounty = Number(product.autoBounty) || 0;
  const price = Number(product.priceInr) || 0;
  const publicBounty = waveSummary ? waveSummary.activeCashbackRupees : bounty;
  // VIP Offer Mode: never drop below the pitched cashback, even if the
  // public menu/wave bounty is lower.
  const displayBounty = activeVipPitch
    ? Math.max(Math.round(Number(activeVipPitch.pitchedCashback || 0)), publicBounty)
    : publicBounty;
  const creditValue = activeVipPitch
    ? Math.round(displayBounty * 1.25)
    : waveSummary
      ? waveSummary.storeCreditRupees
      : Math.round(displayBounty * 1.25);
  const images = product.images.filter(Boolean);
  const activeImage =
    images.length > 0 ? images[Math.min(galleryIndex, images.length - 1)] : null;
  const totalStock = getTotalProductStock(product);
  const outOfStock = isProductCompletelySoldOut(product);
  const needsSize = product.sizes.length > 0;
  const needsColor = product.colors.length > 0;
  const sizeChosen = !needsSize || !!selectedSize;
  const colorChosen = !needsColor || !!selectedColor;
  const allSelected = sizeChosen && colorChosen;
  const selectedVariantStock = getVariantStock(
    product,
    selectedSize ?? '',
    selectedColor ?? '',
  );
  const hasRealVariants =
    (product.variants?.length ?? 0) > 0 || (product.variantCombinations?.length ?? 0) > 0;
  // Subtle hint only: a pill with zero stock for the CURRENT pairing gets a
  // muted/dashed style but remains fully selectable.
  const sizeMutedOptions = hasRealVariants && selectedColor
    ? product.sizes.filter((s) => getVariantStock(product, s, selectedColor) <= 0)
    : [];
  const colorMutedOptions = hasRealVariants && selectedSize
    ? product.colors.filter((c) => getVariantStock(product, selectedSize, c) <= 0)
    : [];
  const combinationSoldOut = hasRealVariants && allSelected && selectedVariantStock <= 0;
  const canBuy = !outOfStock && allSelected && !combinationSoldOut;

  // Public Mode: every pill stays clickable — no auto-switching, no blocked
  // clicks. The buyer's exact selection always registers.
  const handleSelectSize = (size: string) => setSelectedSize(size);
  const handleSelectColor = (color: string) => setSelectedColor(color);

  const handleShare = async () => {
    const url = window.location.href;
    try {
      if (navigator.share) {
        await navigator.share({ title: product.title, url });
        return;
      }
      await navigator.clipboard.writeText(url);
      pushToast('success', 'Product link copied to clipboard');
    } catch {
      /* share cancelled or clipboard unavailable */
    }
  };

  const handleBuyNow = () => {
    if (outOfStock) { pushToast('error', 'This item is sold out'); return; }
    if (!allSelected) { pushToast('info', 'Please select size and color'); return; }
    if (combinationSoldOut) {
      pushToast('error', `This combination (${selectedSize} / ${selectedColor}) is sold out.`);
      return;
    }
    setCheckoutOpen(true);
  };

  const handleAddToBag = () => {
    if (outOfStock) { pushToast('error', 'This item is sold out'); return; }
    if (!allSelected) { pushToast('info', 'Please select size and color'); return; }
    if (combinationSoldOut) {
      pushToast('error', `This combination (${selectedSize} / ${selectedColor}) is sold out.`);
      return;
    }
    addToBag({
      productId: product.id,
      productTitle: product.title,
      brandName: product.brandName,
      image: images[0] ?? '',
      priceInr: price,
      autoBounty: bounty,
      size: selectedSize ?? '',
      color: selectedColor ?? '',
      quantity: 1,
    });
    setAddedToBag(true);
    setLocalToast(true);
    if (addedTimer.current) window.clearTimeout(addedTimer.current);
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    addedTimer.current = window.setTimeout(() => setAddedToBag(false), 1500);
    toastTimer.current = window.setTimeout(() => setLocalToast(false), 2500);
  };

  return (
    <div className="min-h-screen bg-base pb-24 md:pb-8">
      {/* Sticky top header */}
      <header className="sticky top-0 z-40 flex items-center gap-3 border-b border-[#1F1F24] bg-[#060608]/95 px-3 py-3 backdrop-blur-md sm:px-5">
        <button
          onClick={() => {
            if (activeVipPitch) {
              triggerOpenVipPitches(activeVipPitch.intentId);
              navigate(-1);
            } else {
              navigate(-1);
            }
          }}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#1F1F24] bg-[#111114] text-platinum transition-all duration-300 hover:text-white"
          aria-label="Go back"
        >
          <ArrowLeft size={16} />
        </button>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-white">
            {product.brandName}
          </p>
          <p className="text-[10px] uppercase tracking-[0.15em] text-platinum">
            Storefront
          </p>
        </div>
        <button
          onClick={handleShare}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#1F1F24] bg-[#111114] text-platinum transition-all duration-300 hover:text-white"
          aria-label="Share product"
        >
          <Share2 size={15} />
        </button>
        <button
          onClick={() => navigate('/consumer/bag')}
          className="relative inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl border border-[#1F1F24] bg-[#111114] px-3 text-platinum transition-all duration-300 hover:text-white"
          aria-label={`Open bag, ${bagItems.length} item${bagItems.length === 1 ? '' : 's'}`}
        >
          <ShoppingBag size={15} />
          <span className="text-xs font-semibold">Bag</span>
          {bagItems.length > 0 && (
            <span className="absolute -right-1.5 -top-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-[#00E676] px-1 text-[10px] font-bold text-[#060608] shadow-[0_0_10px_rgba(0,230,118,0.4)]">
              {bagItems.length > 99 ? '99+' : bagItems.length}
            </span>
          )}
        </button>
      </header>

      <motion.div
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.3, ease: 'easeOut' }}
        className="mx-auto max-w-4xl"
      >
        {/* Full-width image gallery stage */}
        <div className="relative aspect-square w-full overflow-hidden bg-[#0A0A0C]">
          {activeImage ? (
            <motion.img
              key={activeImage}
              src={activeImage}
              alt={product.title}
              className="h-full w-full object-cover"
              initial={{ opacity: 0.6 }}
              animate={{ opacity: 1 }}
              transition={{ duration: 0.25 }}
            />
          ) : (
            <div className="flex h-full w-full flex-col items-center justify-center gap-2">
              <Building2 size={40} className="text-platinum/40" />
              <span className="text-[10px] font-bold uppercase tracking-[0.25em] text-platinum/60">
                Image coming soon
              </span>
            </div>
          )}
          {bounty > 0 && (
            <div className="absolute left-3 top-3 z-10">
              <span className="ribbon-bounty inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-[10px] font-extrabold">
                <Zap size={11} />
                Earn ₹{displayBounty.toLocaleString('en-IN')} Flips
              </span>
            </div>
          )}
          {storeCredit > 0 && (
            <div className="absolute right-3 top-3 z-10">
              <span className="ribbon-credit inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-[10px] font-extrabold">
                <Sparkles size={11} />
                ₹{storeCredit.toLocaleString('en-IN')} Credit Ready
              </span>
            </div>
          )}
          {images.length > 1 && (
            <div className="absolute bottom-3 left-1/2 flex -translate-x-1/2 gap-1.5">
              {images.map((_, idx) => (
                <button
                  key={idx}
                  onClick={() => setGalleryIndex(idx)}
                  className={`h-1.5 rounded-full transition-all duration-300 ${
                    idx === galleryIndex ? 'w-5 bg-white' : 'w-1.5 bg-white/40'
                  }`}
                  aria-label={`View image ${idx + 1}`}
                />
              ))}
            </div>
          )}
        </div>

        {/* Thumbnail strip */}
        {images.length > 1 && (
          <div className="no-scrollbar flex gap-2 overflow-x-auto px-4 pt-3">
            {images.map((img, idx) => (
              <button
                key={idx}
                onClick={() => setGalleryIndex(idx)}
                className={`h-16 w-16 shrink-0 overflow-hidden rounded-xl border-2 transition-all duration-200 ${
                  idx === galleryIndex
                    ? 'border-[#00E676]'
                    : 'border-[#1F1F24] opacity-60 hover:opacity-100'
                }`}
              >
                <img src={img} alt="" className="h-full w-full object-cover" />
              </button>
            ))}
          </div>
        )}

        <div className="space-y-5 px-4 pt-5 sm:px-6">
          {/* VIP Offer Mode banner — pitch context is active */}
          {activeVipPitch && (
            <div className="flex items-start gap-2.5 rounded-2xl border border-amber-400/40 bg-gradient-to-r from-amber-400/[0.12] to-[#00E676]/[0.06] px-4 py-3">
              <Zap size={16} className="mt-0.5 shrink-0 text-amber-400" />
              <div className="min-w-0">
                <p className="text-xs font-bold text-amber-300">
                  ⚡ Exclusive VIP Brand Offer Applied — ₹{displayBounty.toLocaleString('en-IN')} Flips per unit
                </p>
                <p className="mt-0.5 text-[11px] text-platinum">
                  or ₹{Math.round(displayBounty * 1.25).toLocaleString('en-IN')} with 1.25x Store Credit
                </p>
                {activeVipPitch.pitchMessage && (
                  <p className="mt-1 text-[10px] italic leading-relaxed text-platinum/70">
                    "{activeVipPitch.pitchMessage}"
                  </p>
                )}
              </div>
            </div>
          )}

          {/* Storefront & brand row + verified badge */}
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-bold uppercase tracking-[0.12em] text-platinum">
              {product.brandName}
            </span>
            {brandProfile.isCorporateVerified ? (
              <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-[9px] font-bold text-emerald-400">
                <BadgeCheck size={10} />
                Official Brand
              </span>
            ) : (
              <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-sky-500/10 px-2 py-0.5 text-[9px] font-bold text-sky-300">
                <Store size={10} />
                Authorized Store
              </span>
            )}
          </div>

          {/* Title + rating */}
          <div>
            <h1 className="text-xl font-extrabold leading-snug tracking-tight text-white sm:text-2xl">
              {product.title}
            </h1>
            <button
              onClick={() => setReviewModalProduct(product.id)}
              className="mt-2 inline-flex items-center gap-2"
            >
              {productReviews.length > 0 ? (
                <>
                  <Stars rating={avgRating} />
                  <span className="text-xs font-semibold text-white">
                    {avgRating.toFixed(1)}
                  </span>
                  <span className="text-xs text-platinum underline decoration-platinum/30 underline-offset-2">
                    {productReviews.length} verified buyer review{productReviews.length === 1 ? '' : 's'}
                  </span>
                </>
              ) : (
                <span className="text-xs text-platinum/70 underline decoration-platinum/30 underline-offset-2">
                  Be the first to review
                </span>
              )}
            </button>
          </div>

          {/* Price + Escrow Bounty callout */}
          <div className="rounded-2xl border border-[#00E676]/25 bg-[#00E676]/[0.04] p-4">
            <div className="flex flex-wrap items-baseline gap-x-3">
              <span className="text-3xl font-extrabold tracking-tight text-white">
                ₹{price.toLocaleString('en-IN')}
              </span>
              {displayBounty > 0 && (
                <span className="text-sm font-semibold text-[#00E676]">
                  + ₹{displayBounty.toLocaleString('en-IN')} back on delivery
                </span>
              )}
            </div>
            {displayBounty > 0 && (
              <div className="mt-3 flex flex-col gap-1.5 text-xs">
                <span className="inline-flex items-center gap-1.5 font-semibold text-[#00E676]">
                  <Zap size={12} />
                  Earn ₹{displayBounty.toLocaleString('en-IN')} Flips on Delivery
                </span>
                <span className="inline-flex items-center gap-1.5 text-amber-300">
                  <Sparkles size={12} />
                  or ₹{creditValue.toLocaleString('en-IN')} with 1.25x Store Credit
                </span>
              </div>
            )}
          </div>

          {/* Live Wave card — active syndicate wave for this product */}
          {activeWave && waveSummary && (
            <WaveCard wave={activeWave} product={product} />
          )}

          {/* Variant selectors + stock */}
          {(product.sizes.length > 0 || product.colors.length > 0) && (
            <div className="space-y-4">
              {product.sizes.length > 0 && (
                <VariantSelector
                  label="Size"
                  options={product.sizes}
                  selected={selectedSize}
                  onSelect={handleSelectSize}
                  lockedOptions={activeVipPitch?.pitchedSizes ?? null}
                  mutedOptions={sizeMutedOptions}
                />
              )}
              {product.colors.length > 0 && (
                <VariantSelector
                  label="Color"
                  options={product.colors}
                  selected={selectedColor}
                  onSelect={handleSelectColor}
                  lockedOptions={activeVipPitch?.pitchedColors ?? null}
                  mutedOptions={colorMutedOptions}
                />
              )}
              {/* Neutral helper while a required attribute is still unselected */}
              {!outOfStock && !allSelected && (
                <p className="text-[11px] text-platinum/60">
                  {!sizeChosen && !colorChosen
                    ? 'Please select a size and color to check availability'
                    : !sizeChosen
                      ? 'Please select a size to check availability'
                      : 'Please select a color to check availability'}
                </p>
              )}
              {/* Sold-out feedback for the exact picked combination */}
              {!outOfStock && allSelected && combinationSoldOut && (
                <p className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-red-400">
                  <AlertTriangle size={12} />
                  This combination ({selectedSize} / {selectedColor}) is sold out.
                </p>
              )}
            </div>
          )}
          <div className="flex items-center gap-2 text-xs">
            {outOfStock ? (
              <span className="inline-flex items-center gap-1.5 font-semibold text-red-400">
                <AlertTriangle size={12} />
                Sold Out — Out of Stock
              </span>
            ) : allSelected && hasRealVariants ? (
              selectedVariantStock > 0 ? (
                <span className="inline-flex items-center gap-1.5 font-medium text-[#00E676]">
                  <PackageOpen size={12} />
                  In Stock · {selectedVariantStock} left for {selectedSize} / {selectedColor}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 font-medium text-platinum/60">
                  <PackageOpen size={12} />
                  Checking another combination may help — this one has no stock left.
                </span>
              )
            ) : (
              <span className="inline-flex items-center gap-1.5 font-medium text-platinum">
                <PackageOpen size={12} className="text-[#00E676]" />
                {totalStock > 10 ? 'In Stock' : `Only ${totalStock} left`}
              </span>
            )}
          </div>

          {/* 3-point Escrow Protection strip */}
          <div className="grid grid-cols-3 gap-2 rounded-2xl border border-[#1F1F24] bg-[#0A0A0C] p-3">
            <div className="flex flex-col items-center gap-1.5 text-center">
              <Lock size={15} className="text-[#00E676]" />
              <span className="text-[9px] font-semibold leading-tight text-platinum">
                Payment held until delivery
              </span>
            </div>
            <div className="flex flex-col items-center gap-1.5 text-center">
              <Zap size={15} className="text-[#00E676]" />
              <span className="text-[9px] font-semibold leading-tight text-platinum">
                Instant Flips unlock
              </span>
            </div>
            <div className="flex flex-col items-center gap-1.5 text-center">
              <ShieldCheck size={15} className="text-[#00E676]" />
              <span className="text-[9px] font-semibold leading-tight text-platinum">
                Dispute refund shield
              </span>
            </div>
          </div>

          {/* Return policy — defect/shipping damage only */}
          <p className="rounded-xl border border-amber-400/20 bg-amber-400/[0.05] px-3.5 py-2.5 text-[11px] leading-relaxed text-amber-300/90">
            No returns or replacements unless defective, damaged in transit, or wrong item delivered (photo proof required).
          </p>

          {/* Description */}
          {product.teaser && (
            <div>
              <h2 className="text-sm font-bold text-white">Product Description</h2>
              <p className="mt-2 text-sm leading-relaxed text-platinum">
                {product.teaser}
              </p>
            </div>
          )}

          {/* Verified Buyer Reviews */}
          <div>
            <h2 className="text-sm font-bold text-white">Verified Buyer Reviews</h2>
            {productReviews.length === 0 ? (
              <p className="mt-2 text-xs text-platinum/60">
                No reviews yet. Be the first verified buyer to review this product.
              </p>
            ) : (
              <ul className="mt-3 space-y-3">
                {productReviews.map((r: Review) => (
                  <li
                    key={r.id}
                    className="rounded-xl border border-[#1F1F24] bg-[#060608] p-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-white">
                        {r.consumerEmail.split('@')[0]}
                      </span>
                      <Stars rating={r.rating} />
                    </div>
                    {r.comment && (
                      <p className="mt-1.5 text-xs leading-relaxed text-platinum">
                        {r.comment}
                      </p>
                    )}
                    <p className="mt-1.5 text-[10px] text-platinum/50">
                      {new Date(r.timestamp).toLocaleDateString('en-IN', {
                        day: '2-digit',
                        month: 'short',
                        year: 'numeric',
                      })}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </motion.div>

      {/* Local "Added to Bag" toast with View Bag action */}
      {localToast && (
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 12 }}
          className="fixed inset-x-0 bottom-20 z-50 flex justify-center px-4 md:bottom-24"
        >
          <div className="flex items-center gap-3 rounded-xl border border-[#00E676]/40 bg-[#111114] px-4 py-2.5 shadow-xl">
            <Check size={15} className="shrink-0 text-[#00E676]" />
            <span className="text-xs font-semibold text-white">Added to Bag</span>
            <button
              onClick={() => navigate('/consumer/bag')}
              className="text-xs font-bold text-[#00E676] underline decoration-[#00E676]/40 underline-offset-2 transition-colors hover:text-white"
            >
              View Bag
            </button>
          </div>
        </motion.div>
      )}

      {/* Sticky thumb-zone bottom bar — 2-button split */}
      <div className="fixed inset-x-0 bottom-0 z-40 border-t border-[#1F1F24] bg-[#060608]/95 px-3 py-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] backdrop-blur-md sm:px-6 md:pb-3">
        <div className="mx-auto flex max-w-4xl items-center gap-2.5">
          <button
            onClick={handleAddToBag}
            disabled={outOfStock || !allSelected || combinationSoldOut}
            className={`inline-flex h-12 shrink-0 items-center justify-center gap-1.5 rounded-xl border px-5 text-sm font-bold transition-all duration-300 disabled:cursor-not-allowed disabled:opacity-40 ${
              addedToBag
                ? 'border-[#00E676]/60 bg-[#00E676]/10 text-[#00E676]'
                : 'border-[#1F1F24] bg-[#111114] text-white hover:border-[#2A2A2E]'
            }`}
            aria-label="Add to bag"
          >
            {addedToBag ? (
              <>
                <Check size={16} />
                Added ✓
              </>
            ) : (
              <>
                <Plus size={16} />
                Add to Bag
              </>
            )}
          </button>
          <button
            onClick={handleBuyNow}
            disabled={outOfStock || !allSelected || combinationSoldOut || !canBuy}
            className="cta-vibrant inline-flex h-12 flex-1 items-center justify-center gap-2 rounded-xl text-sm font-bold transition-all duration-300 disabled:cursor-not-allowed disabled:opacity-40 disabled:shadow-none"
          >
            {outOfStock ? (
              <>
                <AlertTriangle size={15} />
                Sold Out
              </>
            ) : (
              <>
                {activeVipPitch ? (
                  <>
                    <Zap size={15} />
                    ⚡ Claim VIP Offer • Buy Now
                  </>
                ) : (
                  <>
                    <ShieldCheck size={15} />
                    Buy Now • Escrow
                  </>
                )}
              </>
            )}
          </button>
        </div>
      </div>

      {/* Escrow checkout */}
      <DirectCheckoutModal
        intent={matchedIntent}
        product={product}
        open={checkoutOpen}
        activeVipPitch={activeVipPitch}
        onVipPitchConsumed={() => setActiveVipPitch(null)}
        onClose={() => {
          setCheckoutOpen(false);
          if (activeWave) {
            void Promise.all([refreshSyndicateWaves(), refreshDbOrders()]);
          }
        }}
        initialSize={selectedSize ?? product.sizes[0] ?? ''}
        initialColor={selectedColor ?? product.colors[0] ?? ''}
      />

      <ReviewModal
        open={reviewModalProduct !== null}
        onClose={() => setReviewModalProduct(null)}
        productId={reviewModalProduct ?? ''}
      />
    </div>
  );
}

function WaveCard({ wave, product }: { wave: SyndicateWave; product: Product }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const summary = getWaveSummary(wave, product);
  const msLeft = Math.max(0, wave.startTime + wave.durationMs - now);
  const hh = Math.floor(msLeft / 3600000);
  const mm = Math.floor((msLeft % 3600000) / 60000);
  const ss = Math.floor((msLeft % 60000) / 1000);
  const pad = (n: number) => String(n).padStart(2, '0');

  return (
    <div className="rounded-2xl border border-[#FF6B35]/30 bg-gradient-to-r from-[#FF6B35]/[0.08] to-[#FF8C42]/[0.04] p-4">
      <div className="flex items-center justify-between gap-3">
        <span className="inline-flex items-center gap-1.5 text-sm font-bold text-[#FF8C42]">
          <Flame size={14} />
          Live Wave
        </span>
        <span className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold text-white">
          <Clock size={12} className="text-[#FF8C42]" />
          {pad(hh)}:{pad(mm)}:{pad(ss)}
        </span>
      </div>

      <p className="mt-2 text-xs text-platinum">
        <span className="font-bold text-white">{summary.effectiveUnits} {summary.effectiveUnits === 1 ? 'unit' : 'units'}</span> joined ·
        Tier {summary.currentTier?.tierNumber ?? 1} unlocked ·{' '}
        <span className="font-bold text-[#00E676]">
          ₹{summary.activeCashbackRupees.toLocaleString('en-IN')} flips each
        </span>
      </p>

      <div className="mt-3 grid grid-cols-3 gap-1.5 text-center">
        {summary.tiers.map((tier) => {
          const tierCash = Math.round((summary.price * tier.bountyPercent) / 100);
          const tierNo = tier.tierNumber;
          const isCurrent = (summary.currentTier?.tierNumber ?? 0) === tierNo;
          const isPassed = tierNo <= (summary.currentTier?.tierNumber ?? 0);
          return (
            <div
              key={tierNo}
              className={`rounded-xl border p-2.5 transition-all ${
                isCurrent
                  ? 'border-[#00E676]/60 bg-[#00E676]/10 shadow-[0_0_14px_rgba(0,230,118,0.18)]'
                  : isPassed
                    ? 'border-[#2A2A2E] bg-[#111114] opacity-80'
                    : 'border-[#1F1F24] bg-[#060608]/60 opacity-50'
              }`}
            >
              <div className="flex items-center justify-center gap-1">
                <span className="text-[9px] font-bold uppercase tracking-wide text-platinum">
                  T{tierNo}
                </span>
                {isCurrent && <span className="h-1 w-1 animate-pulse rounded-full bg-[#00E676]" />}
              </div>
              <p className="mt-0.5 text-[8px] text-platinum/70">{tier.thresholdUnits}+ units</p>
              <p className={`text-xs font-extrabold ${isCurrent ? 'text-[#00E676]' : 'text-white'}`}>
                ₹{tierCash.toLocaleString('en-IN')}
              </p>
              <p className="text-[8px] text-platinum/50">{tier.bountyPercent}% flips</p>
            </div>
          );
        })}
      </div>

      <p className={`mt-3 text-center text-[11px] font-semibold ${summary.isMaxTier ? 'text-[#00E676]' : 'text-platinum'}`}>
        {summary.statusMessage}
      </p>

      <p className="mt-2 flex items-center justify-center gap-1.5 text-center text-[10px] text-platinum/70">
        <ShieldCheck size={11} className="shrink-0 text-[#00E676]" />
        Retroactive &amp; Locked: Early buyers automatically receive every higher tier unlocked, and unlocked tiers never drop.
      </p>
    </div>
  );
}
