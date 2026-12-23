import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { Lock, Zap, ShieldCheck, CreditCard, CheckCircle, MapPin, Store, Flame, Truck } from 'lucide-react';
import { Modal } from './Modal';
import { AddressGuardModal } from './AddressGuardModal';
import { useMarket, normalizeBrand } from '../context/MarketContext';
import { supabase } from '../lib/supabase';
import { getWaveSummary } from '../utils/waveMath';
import { getVariantStock } from '../utils/variantStock';
import { calculateNetCashBounty } from '../utils/netCashBounty';
import type { Intent, Product, BrandToken } from '../types';

type ActiveVipPitch = {
  pitchId: string;
  intentId: string | null;
  productId: string;
  brandName: string | null;
  pitchedCashback: number;
  pitchMessage?: string | null;
};

export function DirectCheckoutModal({
  intent,
  product,
  open,
  onClose,
  initialSize,
  initialColor,
  activeVipPitch,
  onVipPitchConsumed,
}: {
  intent: Intent | null;
  product: Product | null;
  open: boolean;
  onClose: () => void;
  initialSize?: string;
  initialColor?: string;
  activeVipPitch?: ActiveVipPitch | null;
  onVipPitchConsumed?: () => void;
}) {
  const { fulfillIntent, placeDirectOrder, addresses, pushToast, pushNotification, brandCredits, syndicateWaves, brandTokens, refreshDbOrders } = useMarket();
  const navigate = useNavigate();
  const [processing, setProcessing] = useState(false);
  const [done, setDone] = useState(false);
  const [addressGuardOpen, setAddressGuardOpen] = useState(false);
  const [selectedAddressId, setSelectedAddressId] = useState<string | null>(null);
  const [selectedSize, setSelectedSize] = useState<string>('');
  const [selectedColor, setSelectedColor] = useState<string>('');
  const [useBrandTokens, setUseBrandTokens] = useState(false);

  const productSizes = product?.sizes ?? [];
  const productColors = product?.colors ?? [];

  useEffect(() => {
    if (open) {
      const size = initialSize && productSizes.includes(initialSize) ? initialSize : productSizes[0] ?? '';
      const color = initialColor && productColors.includes(initialColor) ? initialColor : productColors[0] ?? '';
      setSelectedSize(size);
      setSelectedColor(color);
    }
  }, [open, initialSize, initialColor, productSizes, productColors]);

  if (!product) return null;

  const activeWave = syndicateWaves.find(
    (w) => w.status === 'active' && w.productId === product.id && Date.now() < w.startTime + w.durationMs,
  );
  const waveSummary = activeWave ? getWaveSummary(activeWave, product) : null;
  const effectiveBounty = activeVipPitch
    ? Math.max(Math.round(Number(activeVipPitch.pitchedCashback || 0)), waveSummary && waveSummary.activeBountyPercent > 0 ? waveSummary.activeCashbackRupees : 0, product.autoBounty)
    : waveSummary && waveSummary.activeBountyPercent > 0
      ? waveSummary.activeCashbackRupees
      : product.autoBounty;

  const userAddresses = addresses;
  const defaultAddr = userAddresses.find((a) => a.id === selectedAddressId) ?? userAddresses.find((a) => a.isDefault) ?? userAddresses[0];

  const checkoutBrand = normalizeBrand(product.brandName);
  // Sum all matching token rows (email/user key variants) for this brand.
  const brandTokenBalance = brandTokens
    .filter((t: BrandToken) => normalizeBrand(t.brandName) === checkoutBrand)
    .reduce((sum, t) => sum + Number(t.availableCredit ?? 0), 0);
  // Grandfathered redemption: always offered when a balance exists, even if
  // the brand paused new conversions (tokens_enabled === false).
  const activeCredit = brandCredits.find((c) => c.brandId === product.brandName && c.amount > 0);

  const productPrice = product.priceInr;
  // VIP offers are cash-only: Brand Credit can never be stacked onto a
  // private pitched quote.
  const vipMode = !!activeVipPitch;
  const maxUsableCredit = Math.min(brandTokenBalance, productPrice);
  const tokenDiscount = !vipMode && useBrandTokens && brandTokenBalance > 0 ? maxUsableCredit : 0;
  const legacyCreditDiscount = !vipMode && useBrandTokens && activeCredit ? Math.min(activeCredit.amount, Math.max(0, productPrice - tokenDiscount)) : 0;
  const totalDiscount = tokenDiscount + legacyCreditDiscount;
  const netPayable = Math.max(0, productPrice - totalDiscount);
  const fullOrderBounty = effectiveBounty;
  const totalOrderBounty = Math.round(effectiveBounty * 1); // qty is 1 on this path
  // Proportional bounty: cashback scales with net cash actually paid.
  const bountyBreakdown = calculateNetCashBounty(productPrice, totalDiscount, fullOrderBounty);
  const effectivePayableBounty = bountyBreakdown.effectiveBounty;
  const canPay = !!defaultAddr && !!selectedSize && !!selectedColor && !processing;

  const handlePay = () => {
    if (processing) return;
    if (!defaultAddr) {
      setAddressGuardOpen(true);
      return;
    }
    if (!selectedSize || !selectedColor) return;
    setProcessing(true);
    const placeOrder = () => {
      // Direct catalog checkout with no genuinely-matched intent must NOT
      // touch any intent row — it just places the order.
      const directOrder = () =>
        placeDirectOrder(product, selectedSize, selectedColor, defaultAddr.id, totalDiscount);
      // VIP Offer Mode: lock the exact pitched cashback into the order via
      // the bountyOverride path; clear the pitch context afterwards.
      if (activeVipPitch) {
        if (intent) {
          fulfillIntent(intent.id, product, selectedSize, selectedColor, defaultAddr.id, totalDiscount, totalOrderBounty);
        } else {
          directOrder();
        }
        onVipPitchConsumed?.();
        void supabase
          .from('pitches')
          .update({ status: 'accepted' })
          .eq('id', activeVipPitch.pitchId)
          .then(({ error: pitchErr }) => {
            if (pitchErr) console.warn('[VIP Pitch] status update skipped:', pitchErr.message);
          });
      } else if (intent) {
        fulfillIntent(
          intent.id,
          product,
          selectedSize,
          selectedColor,
          defaultAddr.id,
          totalDiscount,
          totalDiscount > 0 ? bountyBreakdown.effectiveBounty : undefined,
        );
      } else {
        directOrder();
      }
      setProcessing(false);
      setDone(true);
      pushToast('success', `Purchase complete! ₹${bountyBreakdown.effectiveBounty.toLocaleString('en-IN')} flip locked in escrow.`);
      pushNotification({
        type: 'order',
        title: 'Order Placed',
        description: `${product.title} — tracking will update soon.`,
        link: 'Track Package',
      });
      // Auto-redirect: land the buyer on My Purchases with the new order
      // newest-first, instead of leaving them on the product page.
      refreshDbOrders().then(() => {
        setTimeout(() => {
          setDone(false);
          onClose();
          navigate('/consumer/orders');
          window.scrollTo({ top: 0, behavior: 'auto' });
        }, 1200);
      });
    };
    if (activeVipPitch) {
      // Live pre-checkout guard: re-fetch the binding offer and the product's
      // current stock right before charging — an expired offer or a stockout
      // must block the order, not charge for a dead deal.
      void supabase
        .from('pitches')
        .select('status, expires_at')
        .eq('id', activeVipPitch.pitchId)
        .maybeSingle()
        .then(async ({ data, error: guardErr }) => {
          const status = String((data as { status?: string } | null)?.status ?? '').trim().toLowerCase();
          const expiresAt = (data as { expires_at?: string | null } | null)?.expires_at ?? null;
          const expired =
            guardErr ||
            !data ||
            ['deleted', 'cancelled', 'revoked', 'expired'].includes(status) ||
            (expiresAt && new Date(expiresAt).getTime() <= Date.now());
          if (expired) {
            onVipPitchConsumed?.();
            setProcessing(false);
            onClose();
            pushToast('error', 'This VIP offer has expired.');
            return;
          }
          const { data: prodRow } = await supabase
            .from('products')
            .select('stock_quantity, variants, variant_combinations')
            .eq('id', product.id)
            .maybeSingle();
          if (prodRow) {
            const row = prodRow as unknown as Record<string, unknown>;
            const exactStock = getVariantStock(row, selectedSize, selectedColor);
            if (exactStock <= 0) {
              setProcessing(false);
              pushToast('error', 'This item just sold out in the selected variant.');
              return;
            }
          }
          placeOrder();
        });
      return;
    }
      // Non-VIP path: same live variant stock re-check as the VIP guard — a
      // size+color combination that hit zero must never reach the orders table.
      void supabase
        .from('products')
        .select('stock_quantity, variants, variant_combinations')
        .eq('id', product.id)
        .maybeSingle()
        .then(({ data: prodRow }) => {
          if (prodRow) {
            const row = prodRow as unknown as Record<string, unknown>;
            const exactStock = getVariantStock(row, selectedSize, selectedColor);
            if (exactStock <= 0) {
              setProcessing(false);
              pushToast('error', 'This item is sold out in the selected variant.');
              return;
            }
          }
          placeOrder();
        });
  };

  return (
    <>
      <Modal open={open} onClose={onClose} title="Escrow Checkout" maxWidth="max-w-lg">
        {done ? (
          <motion.div
            initial={{ opacity: 0, scale: 0.9 }}
            animate={{ opacity: 1, scale: 1 }}
            className="flex flex-col items-center justify-center gap-3 py-8"
          >
            <CheckCircle size={48} className="text-[#00E676]" />
            <p className="text-lg font-bold text-white">Order Locked in Escrow!</p>
            <p className="text-sm text-platinum/70">Your order is now active.</p>
          </motion.div>
        ) : (
          <div className="space-y-5">
            <div className="flex items-center gap-4 rounded-xl border border-[#1F1F24] bg-[#060608] p-4">
              {product.images[0] && (
                <img
                  src={product.images[0]}
                  alt={product.title}
                  className="h-16 w-16 shrink-0 rounded-xl object-cover"
                />
              )}
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-white">{product.title}</p>
                <p className="text-[10px] text-platinum">{product.brandName}</p>
              </div>
              <div className="inline-flex items-center gap-1 rounded-md border border-[#00E676]/30 bg-[#00E676]/10 px-2 py-1 text-[10px] font-semibold text-[#00E676]">
                <Zap size={10} />
                ₹{effectiveBounty.toLocaleString('en-IN')} Flips
                {waveSummary && effectiveBounty > product.autoBounty && (
                  <span className="ml-1 rounded bg-[#FF6B35]/20 px-1 text-[8px] text-[#FF8C42]">
                    Wave +{Math.round(((effectiveBounty - product.autoBounty) / product.autoBounty) * 100)}%
                  </span>
                )}
              </div>
            </div>

            {activeWave && waveSummary && (
              <div className="rounded-xl border border-[#FF6B35]/30 bg-gradient-to-r from-[#FF6B35]/10 to-[#FF8C42]/[0.06] p-3">
                <div className="flex items-center gap-2">
                  <Flame size={14} className="text-[#FF6B35]" />
                  <span className="text-xs font-bold text-[#FF8C42]">Wave Active</span>
                </div>
                <p className="mt-1 text-[10px] text-platinum">
                  Tier {waveSummary.currentTier?.tierNumber ?? 1} · {waveSummary.effectiveUnits} {waveSummary.effectiveUnits === 1 ? 'unit' : 'units'} locked · {Math.floor((activeWave.startTime + activeWave.durationMs - Date.now()) / 3600000)}h remaining
                </p>
                <p className="mt-1 text-[10px] text-[#00E676]">
                  {waveSummary.statusMessage}
                </p>
              </div>
            )}

            {product.sizes.length > 0 && (
              <div>
                <label className="mb-2 block text-xs font-medium uppercase tracking-wide text-platinum">
                  Select Size
                </label>
                <div className="flex flex-wrap gap-2">
                  {product.sizes.map((s) => (
                    <button
                      key={s}
                      onClick={() => setSelectedSize(s)}
                      className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition-all ${
                        String(s).trim().toLowerCase() === String(selectedSize).trim().toLowerCase()
                          ? 'border-emerald-500 bg-emerald-500/20 text-emerald-400 font-semibold ring-1 ring-emerald-500/40'
                          : 'border-[#1F1F24] bg-[#060608] text-platinum hover:border-[#2A2A2E]'
                      }`}
                    >
                      {s}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {product.colors.length > 0 && (
              <div>
                <label className="mb-2 block text-xs font-medium uppercase tracking-wide text-platinum">
                  Select Color
                </label>
                <div className="flex flex-wrap gap-2">
                  {product.colors.map((c) => (
                    <button
                      key={c}
                      onClick={() => setSelectedColor(c)}
                      className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition-all ${
                        String(c).trim().toLowerCase() === String(selectedColor).trim().toLowerCase()
                          ? 'border-emerald-500 bg-emerald-500/20 text-emerald-400 font-semibold ring-1 ring-emerald-500/40'
                          : 'border-[#1F1F24] bg-[#060608] text-platinum hover:border-[#2A2A2E]'
                      }`}
                    >
                      {c}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {defaultAddr ? (
              <div className="rounded-xl border border-[#1F1F24] bg-[#060608] p-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="mb-1 text-[10px] font-medium uppercase tracking-[0.15em] text-platinum/60">
                      Shipping To
                    </p>
                    <p className="text-sm text-white">{defaultAddr.fullName}</p>
                    <p className="text-xs text-platinum">
                      {defaultAddr.houseNo}, {defaultAddr.area}, {defaultAddr.city}, {defaultAddr.state} {defaultAddr.pincode}
                    </p>
                  </div>
                  <button type="button" onClick={() => setAddressGuardOpen(true)} className="text-xs font-semibold text-[#00E676] hover:text-white">Change</button>
                </div>
              </div>
            ) : (
              <div className="rounded-xl border border-amber-400/20 bg-amber-400/5 p-4">
                <p className="text-xs text-amber-400">
                  A shipping address is required before this order can be placed.
                </p>
                <button
                  type="button"
                  onClick={() => setAddressGuardOpen(true)}
                  className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-amber-400/40 px-3 py-2 text-xs font-semibold text-amber-400 transition-colors hover:bg-amber-400/10"
                >
                  <MapPin size={13} />
                  Add shipping address
                </button>
              </div>
            )}

            {vipMode ? (
              <p className="rounded-xl border border-amber-400/20 bg-amber-400/[0.05] px-3.5 py-2.5 text-[11px] leading-relaxed text-amber-300/90">
                Brand Credit cannot be combined with private VIP Pitch offers. You can still convert this order's unlocked cashback into 1.25x Brand Credit after delivery.
              </p>
            ) : brandTokenBalance > 0 || activeCredit ? (
              <div className="rounded-xl border border-amber-400/20 bg-amber-400/[0.06] p-4">
                <button
                  type="button"
                  onClick={() => setUseBrandTokens((v) => !v)}
                  className="flex w-full items-center justify-between"
                >
                  <div className="flex items-center gap-2">
                    <Store size={14} className="text-amber-400" />
                    <span className="text-left text-xs font-semibold text-amber-300">
                      Use {checkoutBrand} Store Credit<br />
                      <span className="text-[10px] font-normal text-platinum">
                        Available: ₹{(brandTokenBalance + (activeCredit?.amount ?? 0)).toLocaleString('en-IN')} • Apply up to ₹{maxUsableCredit.toLocaleString('en-IN')} to this order (100% of order)
                      </span>
                    </span>
                  </div>
                  <div className={`flex h-5 w-9 items-center rounded-full transition-colors ${useBrandTokens ? 'bg-amber-400/40' : 'bg-[#1F1F24]'}`}>
                    <motion.div
                      layout
                      transition={{ type: 'spring', stiffness: 500, damping: 30 }}
                      className={`h-4 w-4 rounded-full bg-white ${useBrandTokens ? 'ml-4' : 'ml-0.5'}`}
                    />
                  </div>
                </button>
              </div>
            ) : (
              <p className="text-center text-[10px] text-platinum/50">
                No {checkoutBrand} Store Credit available — boost earned bounties in your Wallet for +25% credit.
              </p>
            )}

            <div className="space-y-2 rounded-xl border border-[#1F1F24] bg-[#060608] p-4">
              {/* Vault Protection Flow (compact, mobile-friendly) */}
              <p className="text-[10px] font-semibold uppercase tracking-[0.15em] text-platinum/60">Vault Protection Flow</p>
              <div className="flex items-stretch gap-1.5 pb-2">
                {[
                  { label: 'Funds Sealed in Vault', icon: <Lock size={11} /> },
                  { label: 'Delivered & Verified', icon: <Truck size={11} /> },
                  { label: `Brand Paid & ₹${Number(fullOrderBounty || 0).toLocaleString('en-IN')} Unlocked`, icon: <ShieldCheck size={11} /> },
                ].map((step, i) => (
                  <div key={step.label} className="flex flex-1 flex-col items-center gap-1 text-center">
                    <div className="flex w-full items-center gap-1">
                      <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-[#00E676]/40 bg-[#00E676]/10 text-[#00E676]">{step.icon}</div>
                      {i < 2 && <div className="h-px flex-1 bg-[#00E676]/30" />}
                    </div>
                    <span className="text-[8px] leading-tight text-platinum">{step.label}</span>
                  </div>
                ))}
              </div>
              <p className="pt-1 text-[10px] font-semibold uppercase tracking-[0.15em] text-platinum/60">Effective Value</p>
              <div className="flex justify-between text-xs">
                <span className="text-platinum">Order Subtotal</span>
                <span className="font-semibold text-white">₹{Number(bountyBreakdown.grossSubtotal || 0).toLocaleString('en-IN')}</span>
              </div>
              {bountyBreakdown.brandCreditUsed > 0 && (
                <div className="flex justify-between text-xs">
                  <span className="text-amber-300">Brand Credit Applied</span>
                  <span className="font-semibold text-amber-300">-₹{Number(bountyBreakdown.brandCreditUsed || 0).toLocaleString('en-IN')}</span>
                </div>
              )}
              <div className="flex justify-between border-t border-[#1F1F24] pt-2 text-xs">
                <span className="text-platinum">Net Cash Held in Escrow</span>
                <span className="font-bold text-white">₹{Number(bountyBreakdown.netCashPaid || 0).toLocaleString('en-IN')}</span>
              </div>
              <div className="flex items-center justify-between rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-2 text-xs">
                <span className="flex items-center gap-1.5 font-semibold text-emerald-400">
                  <ShieldCheck size={12} />
                  Flips Unlocked on Delivery
                </span>
                <span className="text-right">
                  <span className="block font-bold text-emerald-400">₹{Number(effectivePayableBounty || 0).toLocaleString('en-IN')}</span>
                  {effectivePayableBounty > 0 && (
                    <span className="block text-[9px] font-medium text-emerald-400/80">
                      or ₹{bountyBreakdown.storeCreditEquivalent.toLocaleString('en-IN')} with 1.25x Store Credit
                    </span>
                  )}
                </span>
              </div>
              {bountyBreakdown.brandCreditUsed > 0 && (
                <p className="text-[10px] italic text-platinum/60">
                  Flips are calculated proportionally on net cash paid (excluding Brand Credit).
                </p>
              )}
              {activeVipPitch && (
                <div className="flex items-center justify-between rounded-lg border border-amber-400/40 bg-amber-400/10 px-2.5 py-2 text-xs">
                  <span className="flex items-center gap-1.5 font-semibold text-amber-300">
                    <Zap size={12} />
                    VIP Pitch Offer
                  </span>
                  <span className="font-bold text-amber-300">
                    ₹{totalOrderBounty.toLocaleString('en-IN')} Flips
                  </span>
                </div>
              )}
              <div className="flex items-center justify-between rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-2 text-xs">
                <span className="flex items-center gap-1.5 font-semibold text-emerald-400">
                  <ShieldCheck size={12} />
                  Reserved for You on Delivery
                </span>
                <span className="font-bold text-emerald-400">₹{Number(effectivePayableBounty || 0).toLocaleString('en-IN')}</span>
              </div>
            </div>

            <div className="flex items-center justify-center gap-2 text-[10px] text-platinum/60">
              <ShieldCheck size={12} className="text-[#00E676]" />
              ₹{effectivePayableBounty.toLocaleString('en-IN')} Flips released upon delivery confirmation.
            </div>

            <p className="rounded-xl border border-amber-400/20 bg-amber-400/[0.05] px-3.5 py-2.5 text-[11px] leading-relaxed text-amber-300/90">
              No returns or replacements unless defective, damaged in transit, or wrong item delivered (photo proof required).
            </p>

            <button
              onClick={handlePay}
              disabled={!canPay}
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#00E676] px-4 py-3 text-sm font-semibold text-[#060608] transition-all duration-300 hover:bg-[#00C853] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {processing ? (
                <>
                  <motion.div
                    animate={{ rotate: 360 }}
                    transition={{ duration: 1, repeat: Infinity, ease: 'linear' }}
                    className="h-4 w-4 rounded-full border-2 border-[#060608]/30 border-t-[#060608]"
                  />
                  Processing Payment...
                </>
              ) : (
                <>
                  <Lock size={15} />
                  {netPayable === 0 ? 'Confirm & Lock ₹0 in Escrow' : `Confirm & Lock ₹${netPayable.toLocaleString('en-IN')} in Escrow`}
                </>
              )}
            </button>
            {!selectedSize || !selectedColor ? (
              <p className="text-center text-[10px] text-amber-400">
                Please select a size and color to proceed.
              </p>
            ) : (
              <p className="flex items-center justify-center gap-1 text-center text-[10px] text-platinum/50">
                <CreditCard size={10} />
                This is a demo checkout. No real payment is processed.
              </p>
            )}
          </div>
        )}
      </Modal>
      <AddressGuardModal
        open={addressGuardOpen}
        onClose={() => setAddressGuardOpen(false)}
        onComplete={(addressId) => { setSelectedAddressId(addressId); setAddressGuardOpen(false); }}
        initialAddress={defaultAddr}
      />
    </>
  );
}
