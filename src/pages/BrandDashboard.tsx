import { useEffect, useMemo, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  BarChart3,
  Wallet,
  ShoppingBag,
  CheckCircle2,
  Package,
  Boxes,
  Loader2,
  Lock,
  ShieldCheck,
  Building2,
  AlertTriangle,
  TrendingDown,
  Zap,
  Flame,
  ArrowRight,
  Trash2,
  Target,
  Sparkles,
  Store,
  Clock,
} from 'lucide-react';
import { useMarket, normalizeBrand } from '../context/MarketContext';
import { supabase } from '../lib/supabase';
import { BrandLayout } from '../components/BrandLayout';
import { EmptyState } from '../components/EmptyState';
import { isLiveBuyerIntent } from '../utils/productDisplay';
import { Modal } from '../components/Modal';
import type { Product, Order, Pitch } from '../types';

export function BrandDashboard() {
  const {
    salesAnalytics,
    products: allProducts,
    brandProfile,
    verifyBrand,
    orders,
    campaigns,
    intents,
    addCampaign,
    deleteSalesRecord,
    authProfile,
    authUser,
    session,
    brandTokenSettings,
    toggleBrandTokens,
    pushToast,
    launchVIPPitch,
    pitches,
  } = useMarket();
  // The products list is marketplace-wide; this dashboard only counts THIS
  // brand's own catalog rows.
  const products = useMemo(
    () => allProducts.filter((p) => p.brandId === authUser?.id),
    [allProducts, authUser?.id],
  );
  const activeBrandName = String(authProfile?.display_name || session.email || '');
  const tokensEnabled = brandTokenSettings[normalizeBrand(activeBrandName)]?.tokens_enabled ?? true;
  const [modalOpen, setModalOpen] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [pitchModal, setPitchModal] = useState<{
    keyword: string;
    count: number;
    product: Product;
  } | null>(null);
  const [pitchReach, setPitchReach] = useState(25);
  const [pitchExtraBounty, setPitchExtraBounty] = useState(0);
  const [pitchDuration, setPitchDuration] = useState<12 | 24 | 48>(24);
  const [pitchBinding, setPitchBinding] = useState(false);
  const [pitchSending, setPitchSending] = useState(false);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  // 2-track seller verification state (persisted on profiles)
  type SellerProfile = {
    seller_type: string | null;
    store_name: string | null;
    gstin: string | null;
    brand_website: string | null;
    social_handle: string | null;
    store_address: string | null;
    auth_proof_note: string | null;
    verification_status: string | null;
    is_verified_brand: boolean | null;
  };
  const emptySeller: SellerProfile = {
    seller_type: null, store_name: null, gstin: null, brand_website: null,
    social_handle: null, store_address: null, auth_proof_note: null,
    verification_status: null, is_verified_brand: false,
  };
  const rec = authProfile as unknown as Record<string, unknown> | null;
  const seller = rec ? { ...emptySeller, ...(Object.fromEntries(
    (['seller_type','store_name','gstin','brand_website','social_handle','store_address','auth_proof_note','verification_status','is_verified_brand'] as const)
      .map((k) => [k, rec[k] ?? emptySeller[k as keyof SellerProfile]]),
  ) as unknown as SellerProfile) } : emptySeller;
  const isVerifiedBrand = seller.is_verified_brand === true;
  const verificationStatus = String(seller.verification_status ?? 'unverified');
  const isUnderReview = verificationStatus === 'under_review';

  const [vForm, setVForm] = useState<{
    sellerType: 'brand_owner' | 'authorized_store';
    storeName: string;
    gstin: string;
    website: string;
    socialHandle: string;
    storeAddress: string;
    authProof: string;
  }>({
    sellerType: (seller.seller_type === 'authorized_store' ? 'authorized_store' : 'brand_owner') as 'brand_owner' | 'authorized_store',
    storeName: seller.store_name ?? '',
    gstin: seller.gstin ?? '',
    website: seller.brand_website ?? '',
    socialHandle: seller.social_handle ?? '',
    storeAddress: seller.store_address ?? '',
    authProof: seller.auth_proof_note ?? '',
  });
  const [vSaving, setVSaving] = useState(false);
  const GSTIN_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/i;

  const gstinValid = GSTIN_RE.test(vForm.gstin.trim());
  const brandOwnerValid =
    vForm.storeName.trim().length > 1 && gstinValid &&
    /^https?:\/\//i.test(vForm.website.trim()) &&
    vForm.socialHandle.trim().length > 1;
  const authorizedStoreValid =
    vForm.storeName.trim().length > 1 && gstinValid &&
    vForm.storeAddress.trim().length > 5 &&
    vForm.authProof.trim().length > 5;
  const vFormValid = vForm.sellerType === 'brand_owner' ? brandOwnerValid : authorizedStoreValid;

  const submitVerification = async () => {
    if (!vFormValid || vSaving) return;
    setVSaving(true);
    const payload = {
      seller_type: vForm.sellerType,
      store_name: vForm.storeName.trim(),
      gstin: vForm.gstin.trim().toUpperCase(),
      brand_website: vForm.website.trim() || null,
      social_handle: vForm.socialHandle.trim() || null,
      store_address: vForm.storeAddress.trim() || null,
      auth_proof_note: vForm.authProof.trim() || null,
      verification_status: 'under_review',
      updated_at: new Date().toISOString(),
    };
    // Column-restricted update on the signed-in seller's own profile row.
    const { error } = await supabase.from('profiles').update(payload).eq('id', authProfile?.id ?? '');
    if (error) {
      pushToast('error', `Could not submit verification: ${error.message}`);
      setVSaving(false);
      return;
    }
    pushToast('success', 'Verification submitted — our team reviews new sellers within 24 hours.');
    setVSaving(false);
    window.location.reload();
  };

  const handleVerify = () => {
    setModalOpen(true);
    setVerifying(true);
    window.setTimeout(() => {
      verifyBrand();
      setVerifying(false);
      setModalOpen(false);
    }, 4000);
  };

  // Live KPIs computed from Supabase-backed product rows (sold_count, price, auto_bounty)
  const grossSales = useMemo(
    () => products.reduce((sum, p) => {
      const sold = Number(p.soldCount ?? 0);
      const price = Number(p.priceInr ?? 0);
      return sum + Number(p.grossSales ?? sold * price);
    }, 0),
    [products],
  );
  const totalBounties = useMemo(
    () => products.reduce((sum, p) => {
      const sold = Number(p.soldCount ?? 0);
      const bounty = Number(p.autoBounty ?? 0);
      return sum + Number(p.bountiesPaid ?? sold * bounty);
    }, 0),
    [products],
  );
  const unitsVolume = useMemo(
    () => products.reduce((sum, p) => sum + Number(p.soldCount ?? 0), 0),
    [products],
  );
  const netRevenue = useMemo(
    () => grossSales - totalBounties,
    [grossSales, totalBounties],
  );
  const totalAvailableStock = useMemo(
    () => products.reduce((sum, p) => sum + Number(p.stockQuantity ?? 0), 0),
    [products],
  );
  // Per-product performance, best-selling first
  const productPerformance = useMemo(
    () =>
      [...products]
        .map((p) => ({
          id: p.id,
          title: p.title,
          image: p.images[0] ?? '',
          category: p.category,
          sold: Number(p.soldCount ?? 0),
          gross: Number(p.grossSales ?? (p.soldCount ?? 0) * p.priceInr),
          bounty: Number(p.bountiesPaid ?? (p.soldCount ?? 0) * p.autoBounty),
          net: Number(p.netRevenue ?? ((p.soldCount ?? 0) * p.priceInr) - ((p.soldCount ?? 0) * p.autoBounty)),
          stock: Number(p.stockQuantity ?? 0),
          price: p.priceInr,
        }))
        .sort((a, b) => b.gross - a.gross),
    [products],
  );

  // Action Required tray — driven by explicit shipped status, not tracking presence.
  const isRefundedOrCancelled = (o: Order) =>
    ['refunded', 'cancelled'].includes(String(o.status || '').toLowerCase()) ||
    o.disputeStatus === 'resolved_refunded';
  const isOrderDelivered = (o: Order) =>
    o.is_delivered ||
    String(o.status || '').toLowerCase() === 'delivered' ||
    o.trackingStatus === 'Delivered';
  const isOrderShipped = (o: Order) =>
    !isOrderDelivered(o) &&
    !isRefundedOrCancelled(o) &&
    (String(o.status || '').toLowerCase() === 'shipped' ||
      o.trackingStatus === 'Dispatched');
  const needsShipping = (o: Order) =>
    !isRefundedOrCancelled(o) && !isOrderDelivered(o) && !isOrderShipped(o);
  const totalOrders = orders.length;
  const nonRefundedCount = orders.filter((o) => !isRefundedOrCancelled(o)).length;
  const fulfillmentRate = totalOrders === 0 ? 100 : Math.round((nonRefundedCount / totalOrders) * 100);
  const escrowAwaitingDispatch = orders
    .filter((o) => needsShipping(o))
    .reduce((sum, o) => sum + (Number(o.totalAmount ?? o.priceInr ?? 0) || 0), 0);

  const overdueShipments = orders.filter(
    (o) => needsShipping(o) && Date.now() - o.timestamp > 24 * 60 * 60 * 1000,
  );
  const openDisputes = orders.filter((o) => o.disputeStatus === 'open');
  const outOfStockVariants = products.flatMap((p) =>
    p.variants.filter((v) => v.outOfStock || v.stock === 0),
  );

  const alerts = [
    {
      key: 'overdue',
      icon: Package,
      label: `${overdueShipments.length} Orders pending dispatch (>24h)`,
      link: '/brand/orders',
      tone: 'amber' as const,
    },
    {
      key: 'disputes',
      icon: AlertTriangle,
      label: `${openDisputes.length} Active disputes awaiting proof`,
      link: '/brand/orders',
      tone: 'red' as const,
    },
    {
      key: 'lowstock',
      icon: TrendingDown,
      label: `${outOfStockVariants.length} Variants out of stock`,
      link: '/brand/catalog/new',
      tone: 'amber' as const,
    },
  ].filter((a) => {
    if (a.key === 'overdue') return overdueShipments.length > 0;
    if (a.key === 'disputes') return openDisputes.length > 0;
    if (a.key === 'lowstock') return outOfStockVariants.length > 0;
    return false;
  });

  // High-demand opportunity clusters
  const demandClusters = useMemo(() => {
    const clusterMap = new Map<string, number>();
    intents.forEach((i) => {
      const kw = i.searchQuery.toLowerCase();
      clusterMap.set(kw, (clusterMap.get(kw) ?? 0) + 1);
    });
    const clusters = Array.from(clusterMap.entries())
      .map(([keyword, count]) => {
        const match = products.find((p) =>
          p.keywords.some((k) => k.toLowerCase().includes(keyword) || keyword.includes(k.toLowerCase())),
        );
        return { keyword, count, product: match };
      })
      .filter((c) => c.product)
      .sort((a, b) => b.count - a.count)
      .slice(0, 4);
    return clusters;
  }, [intents, products]);

  // Daily metrics
  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);
  const todaySales = salesAnalytics.filter(
    (r) => r.timestamp >= todayStart.getTime(),
  );
  const todayGross = todaySales.reduce((sum, r) => sum + r.salePrice, 0);
  const pendingEscrow = orders
    .filter((o) => o.trackingStatus !== 'Delivered')
    .reduce((sum, o) => sum + o.priceInr, 0);
  const activePitches = campaigns.length;
  const conversionRate =
    activePitches > 0
      ? Math.round((todaySales.length / Math.max(activePitches, 1)) * 100)
      : 0;

  const dailyMetrics = [
    {
      label: "Today's Gross Sales",
      value: `₹${todayGross.toLocaleString('en-IN')}`,
      icon: BarChart3,
      accent: true,
    },
    {
      label: 'Active Pitch Conversion',
      value: `${conversionRate}%`,
      icon: Target,
      accent: false,
    },
    {
      label: 'Pending Escrow Balance',
      value: `₹${pendingEscrow.toLocaleString('en-IN')}`,
      icon: Lock,
      accent: true,
    },
  ];

  const summaryCards = [
    {
      label: 'Gross Sales Revenue',
      value: `₹${grossSales.toLocaleString('en-IN')}`,
      icon: BarChart3,
      accent: true,
    },
    {
      label: 'Total Disbursed Flips',
      value: `₹${totalBounties.toLocaleString('en-IN')}`,
      icon: Wallet,
      accent: true,
    },
    {
      label: 'Total Units Sold',
      value: unitsVolume.toLocaleString('en-IN'),
      icon: ShoppingBag,
      accent: false,
    },
    {
      label: 'Net Revenue',
      value: `₹${netRevenue.toLocaleString('en-IN')}`,
      icon: TrendingDown,
      accent: true,
    },
    {
      label: 'Available Stock',
      value: totalAvailableStock.toLocaleString('en-IN'),
      icon: Boxes,
      accent: false,
    },
  ];

  const openPitchModal = (keyword: string, count: number, product: Product) => {
    setPitchReach(25);
    setPitchExtraBounty(Math.ceil(product.autoBounty * 0.25));
    setPitchDuration(24);
    setPitchBinding(false);
    setPitchModal({ keyword, count, product });
  };

  // Ownership by brand_id first; exact case-insensitive brand-name match is
  // only a fallback for legacy rows saved without a brand_id.
  const brandPitches = useMemo(
    () =>
      pitches.filter((p) => {
        if (p.brandId) return p.brandId === authUser?.id;
        return normalizeBrand(p.brandName) === normalizeBrand(activeBrandName);
      }),
    [pitches, authUser?.id, activeBrandName],
  );

  const pitchStatusFor = (p: Pitch): {
    label: string;
    cls: string;
  } => {
    const claimed = ['accepted', 'claimed', 'ordered'].includes(
      String(p.status || '').trim().toLowerCase(),
    );
    if (claimed) {
      return {
        label: 'Claimed',
        cls: 'border-[#00E676]/40 bg-[#00E676]/10 text-[#00E676]',
      };
    }
    if (String(p.status || '').trim().toLowerCase() === 'expired' || (p.expiresAt && p.expiresAt <= now)) {
      return {
        label: 'Expired',
        cls: 'border-[#1F1F24] bg-[#060608] text-platinum',
      };
    }
    if (p.expiresAt) {
      const msLeft = p.expiresAt - now;
      const h = Math.floor(msLeft / 3600000);
      const m = Math.floor((msLeft % 3600000) / 60000);
      return {
        label: `Locked · Expires in ${h}h ${m}m`,
        cls: 'border-amber-400/40 bg-amber-400/10 text-amber-300',
      };
    }
    return {
      label: 'Locked · Active',
      cls: 'border-amber-400/40 bg-amber-400/10 text-amber-300',
    };
  };

  const launchPitch = () => {
    if (!pitchModal || !pitchBinding || pitchSending) return;
    const targetCount = Math.ceil(pitchModal.count * (pitchReach / 100));
    setPitchSending(true);
    addCampaign({
      productId: pitchModal.product.id,
      productTitle: pitchModal.product.title,
      keyword: pitchModal.keyword,
      reachPercent: pitchReach,
      targetCount,
      totalVipBounty: pitchModal.product.autoBounty + pitchExtraBounty,
    });
    const nowMs = Date.now();
    const matching = intents.filter(
      (i) =>
        isLiveBuyerIntent(i, nowMs) &&
        i.searchQuery.toLowerCase().includes(pitchModal.keyword.toLowerCase().trim()),
    );
    const shuffled = [...matching];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    shuffled.slice(0, targetCount).forEach((intent) => {
      launchVIPPitch({
        intentId: intent.id,
        productId: pitchModal.product.id,
        productTitle: pitchModal.product.title,
        brandName: pitchModal.product.brandName,
        productImage: pitchModal.product.images[0] ?? '',
        originalPrice:
          intent.productSnapshots?.find((s) => s.productId === pitchModal.product.id)
            ?.baselinePrice ?? pitchModal.product.priceInr,
        bountyAmount: pitchModal.product.autoBounty + pitchExtraBounty,
        offeredSizes: pitchModal.product.sizes,
        offeredColors: pitchModal.product.colors,
        durationHours: pitchDuration,
      });
    });
    setPitchSending(false);
    setPitchModal(null);
    pushToast('success', `Binding VIP offer dispatched — locked for ${pitchDuration}h, cannot be revoked early.`);
  };

  return (
    <BrandLayout>
      <div className="mb-8">
        <h1 className="text-3xl font-bold tracking-tighter text-white">
          Executive Control Dashboard
        </h1>
        <p className="mt-1.5 text-sm text-platinum">
          Real-time automated sales tracking across your inventory ledger.
        </p>
      </div>

      {/* 2-Track Seller Verification Gate */}
      {!isVerifiedBrand && (
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3 }}
          className="mb-8 overflow-hidden rounded-2xl border border-[#FFB300]/30 bg-[#111114]"
        >
          <div className="flex items-center gap-3 border-b border-[#FFB300]/20 bg-[#FFB300]/[0.06] px-5 py-4">
            <Store size={16} className="text-[#FFB300]" />
            <p className="text-sm font-bold text-white">Seller Verification Required</p>
          </div>
          <div className="p-5">
            {isUnderReview ? (
              <div className="flex items-start gap-3 rounded-xl border border-amber-400/30 bg-amber-400/[0.07] p-4">
                <Clock size={16} className="mt-0.5 shrink-0 text-amber-400" />
                <div>
                  <p className="text-xs font-bold text-amber-300">Verification Under Review</p>
                  <p className="mt-1 text-[11px] leading-relaxed text-platinum">
                    Your listings stay hidden from buyers until Superadmin approves your seller verification.
                    You'll get a notification the moment you're approved.
                  </p>
                </div>
              </div>
            ) : (
              <>
                <p className="mb-4 text-xs leading-relaxed text-platinum">
                  Choose your seller type and complete verification to publish listings. All 1.25x store
                  credit is issued under your storefront name.
                </p>
                <div className="mb-4 grid gap-2 sm:grid-cols-2">
                  <button
                    type="button"
                    onClick={() => setVForm((f) => ({ ...f, sellerType: 'brand_owner' }))}
                    className={`rounded-xl border p-4 text-left transition-all ${
                      vForm.sellerType === 'brand_owner'
                        ? 'border-[#00E676]/50 bg-[#00E676]/[0.07]'
                        : 'border-[#1F1F24] bg-[#060608] hover:border-[#2A2A2E]'
                    }`}
                  >
                    <p className="text-xs font-bold text-white">D2C / Brand Owner</p>
                    <p className="mt-1 text-[10px] leading-relaxed text-platinum">
                      You own the brand. Requires brand website + official social handle.
                    </p>
                  </button>
                  <button
                    type="button"
                    onClick={() => setVForm((f) => ({ ...f, sellerType: 'authorized_store' }))}
                    className={`rounded-xl border p-4 text-left transition-all ${
                      vForm.sellerType === 'authorized_store'
                        ? 'border-[#00E676]/50 bg-[#00E676]/[0.07]'
                        : 'border-[#1F1F24] bg-[#060608] hover:border-[#2A2A2E]'
                    }`}
                  >
                    <p className="text-xs font-bold text-white">Authorized Local Store / Reseller</p>
                    <p className="mt-1 text-[10px] leading-relaxed text-platinum">
                      You resell branded goods. Requires storefront address + brand authorization letter.
                    </p>
                  </button>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="sm:col-span-2">
                    <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-platinum">
                      {vForm.sellerType === 'brand_owner' ? 'Brand / Store Name' : 'Storefront Name'}
                    </label>
                    <input
                      value={vForm.storeName}
                      onChange={(e) => setVForm((f) => ({ ...f, storeName: e.target.value }))}
                      placeholder={vForm.sellerType === 'brand_owner' ? 'e.g. Noir Atelier Pvt Ltd' : 'e.g. Supreme Footwear Mart'}
                      className="w-full rounded-xl border border-[#1F1F24] bg-[#060608] px-3.5 py-2.5 text-sm text-white outline-none focus:border-[#00E676]"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-platinum">GSTIN (15 chars)</label>
                    <input
                      value={vForm.gstin}
                      onChange={(e) => setVForm((f) => ({ ...f, gstin: e.target.value.toUpperCase() }))}
                      placeholder="27AAPFU0939F1ZV"
                      maxLength={15}
                      className={`w-full rounded-xl border bg-[#060608] px-3.5 py-2.5 text-sm text-white outline-none ${
                        vForm.gstin && !gstinValid ? 'border-[#FF3B3B]/60' : 'border-[#1F1F24] focus:border-[#00E676]'
                      }`}
                    />
                    <a
                      href="https://services.gst.gov.in/services/searchtp"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-1 inline-block text-[10px] text-sky-400 hover:underline"
                    >
                      Verify on GST Portal ↗
                    </a>
                  </div>
                  {vForm.sellerType === 'brand_owner' ? (
                    <>
                      <div>
                        <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-platinum">Official Website URL</label>
                        <input
                          value={vForm.website}
                          onChange={(e) => setVForm((f) => ({ ...f, website: e.target.value }))}
                          placeholder="https://yourbrand.com"
                          className="w-full rounded-xl border border-[#1F1F24] bg-[#060608] px-3.5 py-2.5 text-sm text-white outline-none focus:border-[#00E676]"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-platinum">Official Social Handle</label>
                        <input
                          value={vForm.socialHandle}
                          onChange={(e) => setVForm((f) => ({ ...f, socialHandle: e.target.value }))}
                          placeholder="@yourbrand on Instagram / X"
                          className="w-full rounded-xl border border-[#1F1F24] bg-[#060608] px-3.5 py-2.5 text-sm text-white outline-none focus:border-[#00E676]"
                        />
                      </div>
                    </>
                  ) : (
                    <>
                      <div>
                        <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-platinum">Physical Store Address / City</label>
                        <input
                          value={vForm.storeAddress}
                          onChange={(e) => setVForm((f) => ({ ...f, storeAddress: e.target.value }))}
                          placeholder="Shop 12, Linking Rd, Mumbai"
                          className="w-full rounded-xl border border-[#1F1F24] bg-[#060608] px-3.5 py-2.5 text-sm text-white outline-none focus:border-[#00E676]"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-platinum">
                          Distributor B2B Invoice / Brand Authorization Letter (LOA)
                        </label>
                        <textarea
                          value={vForm.authProof}
                          onChange={(e) => setVForm((f) => ({ ...f, authProof: e.target.value }))}
                          placeholder="Invoice number, distributor name, or a link to your authorization letter"
                          rows={2}
                          className="w-full rounded-xl border border-[#1F1F24] bg-[#060608] px-3.5 py-2.5 text-sm text-white outline-none focus:border-[#00E676]"
                        />
                      </div>
                    </>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => void submitVerification()}
                  disabled={!vFormValid || vSaving}
                  className="cta-vibrant mt-4 inline-flex w-full items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-bold transition-all disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {vSaving ? <Loader2 size={15} className="animate-spin" /> : <ShieldCheck size={15} />}
                  Submit for Verification
                </button>
                <p className="mt-2 text-center text-[10px] text-platinum/70">
                  After submitting, your listings stay hidden from buyers until Superadmin approves.
                </p>
              </>
            )}
          </div>
        </motion.div>
      )}

      {/* Merchant Trust Banner — vibrant emerald-to-indigo gradient */}
      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.3 }}
        className="vault-hero mb-8 overflow-hidden rounded-2xl shadow-[0_16px_48px_rgba(6,78,59,0.35)]"
      >
        <div className="flex flex-col gap-5 p-6 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white/25 bg-white/10">
              <ShieldCheck size={18} className="vault-hero-title" />
            </div>
            <div>
              <p className="vault-hero-title text-[11px] font-bold uppercase tracking-[0.15em]">Vault Trust &amp; Settlement</p>
              <p className="vault-hero-sub mt-1 text-[11px]">Upload tracking promptly to unlock faster escrow settlement.</p>
            </div>
          </div>
          <div className="flex flex-wrap gap-3">
            <div className="glass-badge flex-1 rounded-xl px-5 py-3 text-center">
              <p className="vault-hero-label text-[9px] font-semibold uppercase tracking-wide">Fulfillment Rate</p>
              <p className="vault-hero-title mt-1 text-xl font-bold">{fulfillmentRate}%</p>
            </div>
            <div className="glass-badge flex-1 rounded-xl px-5 py-3 text-center">
              <p className="vault-hero-label text-[9px] font-semibold uppercase tracking-wide">Escrow Awaiting Dispatch</p>
              <p className="vault-hero-title mt-1 text-xl font-bold">₹{escrowAwaitingDispatch.toLocaleString('en-IN')}</p>
            </div>
          </div>
        </div>
      </motion.div>

      {/* Brand Token Boost Program opt-out */}
      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.3 }}
        className="mb-8 rounded-2xl border border-[#1F1F24] bg-[#111114] p-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${tokensEnabled ? 'bg-[#00E676]/15 text-[#00E676]' : 'bg-[#1F1F24] text-platinum'}`}>
              <Sparkles size={18} />
            </div>
            <div>
              <p className="text-sm font-semibold text-white">Brand Token Boost Program (+25% Store Credit)</p>
              <p className="mt-1 max-w-xl text-xs leading-relaxed text-platinum">
                {tokensEnabled
                  ? 'Active — Buyers can convert earned flips into 1.25x store credit redeemable up to 100% per order.'
                  : 'Paused — New flip-to-token conversions are disabled. Buyers with existing store credit can still redeem their remaining balance at checkout.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={tokensEnabled}
            onClick={() => void toggleBrandTokens(activeBrandName, !tokensEnabled)}
            className={`relative inline-flex h-7 w-13 shrink-0 items-center rounded-full border transition-colors duration-300 ${tokensEnabled ? 'border-[#00E676]/50 bg-[#00E676]/25' : 'border-[#1F1F24] bg-[#060608]'}`}
            style={{ width: '3.25rem' }}
          >
            <motion.span
              layout
              transition={{ type: 'spring', stiffness: 500, damping: 32 }}
              className={`h-5 w-5 rounded-full ${tokensEnabled ? 'ml-[1.4rem] bg-[#00E676]' : 'ml-1 bg-platinum'}`}
            />
          </button>
        </div>
        {!tokensEnabled && (
          <p className="mt-3 rounded-lg border border-emerald-500/20 bg-emerald-500/[0.06] px-3 py-2 text-[11px] text-emerald-400">
            Grandfathering guarantee: buyers holding existing credit can always redeem it at checkout, even while conversions are paused.
          </p>
        )}
      </motion.div>

      {/* Action Required Tray */}
      {alerts.length > 0 && (
        <div className="mb-8">
          <div className="mb-3 flex items-center gap-2">
            <AlertTriangle size={16} className="text-[#FFB300]" />
            <h2 className="text-sm font-semibold uppercase tracking-[0.15em] text-white">
              Action Required
            </h2>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {alerts.map((alert, idx) => (
              <motion.a
                key={alert.key}
                href={alert.link}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.3, delay: idx * 0.06 }}
                className={`group relative overflow-hidden rounded-2xl border p-4 transition-all duration-300 hover:scale-[1.02] ${
                  alert.tone === 'red'
                    ? 'border-[#FF3B3B]/30 bg-[#FF3B3B]/[0.06] shadow-[0_0_24px_rgba(255,59,59,0.12)]'
                    : 'border-[#FFB300]/30 bg-[#FFB300]/[0.06] shadow-[0_0_24px_rgba(255,179,0,0.12)]'
                }`}
              >
                <div className="flex items-center gap-3">
                  <div
                    className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
                      alert.tone === 'red'
                        ? 'bg-[#FF3B3B]/15 text-[#FF3B3B]'
                        : 'bg-[#FFB300]/15 text-[#FFB300]'
                    }`}
                  >
                    <alert.icon size={18} />
                  </div>
                  <p className="flex-1 text-sm font-medium text-white">
                    {alert.label}
                  </p>
                  <ArrowRight
                    size={16}
                    className="text-platinum transition-transform group-hover:translate-x-1"
                  />
                </div>
              </motion.a>
            ))}
          </div>
        </div>
      )}

      {/* Business Identity & Escrow Security Action Card */}
      <AnimatePresence mode="wait">
        {brandProfile.isCorporateVerified ? (
          <motion.div
            key="verified"
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            className="mb-8 flex flex-col gap-4 overflow-hidden rounded-2xl border border-[#00E676]/30 bg-[#00E676]/[0.04] p-6 sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="flex items-start gap-4">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[#00E676]/30 bg-[#00E676]/10">
                <ShieldCheck size={20} className="text-[#00E676]" />
              </div>
              <div>
                <p className="text-sm font-semibold text-white">
                  ✓ Vault-Verified Merchant. Escrow Vault Secured
                  by Stripe.
                </p>
                <p className="mt-1 text-xs text-platinum">
                  Gold Trust Badges are active across all your consumer
                  listings. Consumers can now transact with full escrow
                  protection.
                </p>
              </div>
            </div>
          </motion.div>
        ) : (
          <motion.div
            key="unverified"
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            className="mb-8 overflow-hidden rounded-2xl border border-[#1F1F24] bg-[#111114] p-6"
          >
            <div className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-4">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[#1F1F24] bg-[#060608]">
                  <Building2 size={20} className="text-platinum" />
                </div>
                <div>
                  <h2 className="text-base font-semibold text-white">
                    Business Identity & Escrow Security
                  </h2>
                  <p className="mt-1 max-w-md text-xs text-platinum">
                    Verify your legal entity through Middesk KYB and Stripe
                    Identity to unlock Gold Trust Badges and enable consumer
                    escrow-protected purchases.
                  </p>
                </div>
              </div>
              <button
                onClick={handleVerify}
                disabled={verifying}
                className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-[#635BFF] px-5 py-3 text-sm font-semibold text-white shadow-[0_0_24px_rgba(99,91,255,0.25)] transition-all duration-300 ease-in-out hover:bg-[#5851E5] disabled:cursor-not-allowed disabled:opacity-60"
              >
                <Lock size={16} />
                Verify Business with Stripe & Middesk
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Daily Metric Summary Cards */}
      <div className="mb-8 grid gap-4 sm:grid-cols-3">
        {dailyMetrics.map((card, idx) => (
          <motion.div
            key={card.label}
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.35, ease: 'easeOut', delay: idx * 0.08 }}
            className="relative overflow-hidden rounded-2xl border border-[#1F1F24] bg-[#111114] p-6"
          >
            <div className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-b from-[#242427] to-transparent" />
            <div className="flex items-center gap-2 text-platinum">
              <card.icon size={15} />
              <span className="text-xs font-medium uppercase tracking-[0.15em]">
                {card.label}
              </span>
            </div>
            <p
              className={`mt-4 text-3xl font-bold tracking-tight ${
                card.accent
                  ? 'text-[#00E676] shadow-[0_0_20px_rgba(0,230,118,0.15)]'
                  : 'text-white'
              }`}
            >
              {card.value}
            </p>
          </motion.div>
        ))}
      </div>

      {/* High-Demand Opportunity Clusters */}
      <div className="mb-8">
        <div className="mb-3 flex items-center gap-2">
          <Flame size={16} className="text-[#FF6B35]" />
          <h2 className="text-sm font-semibold uppercase tracking-[0.15em] text-white">
            High-Demand Opportunities
          </h2>
        </div>
        {demandClusters.length === 0 ? (
          <div className="rounded-2xl border border-[#1F1F24] bg-[#111114] p-6">
            <EmptyState
              icon={<Target size={28} />}
              title="No matching intent clusters yet."
              subtitle="Live buyer demand matching your catalog will surface here as intents are broadcast."
            />
          </div>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2">
            {demandClusters.map((cluster, idx) => (
              <motion.div
                key={cluster.keyword}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.3, delay: idx * 0.07 }}
                className="overflow-hidden rounded-2xl border border-[#1F1F24] bg-[#111114] p-5"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <Flame size={15} className="text-[#FF6B35]" />
                      <p className="text-sm font-semibold text-white">
                        High Intent Volume: {cluster.keyword}
                      </p>
                    </div>
                    <p className="mt-1 text-xs text-platinum">
                      {cluster.count} Active Buyers right now
                    </p>
                  </div>
                </div>
                {cluster.product && (
                  <div className="mt-4 flex items-center gap-3 rounded-xl border border-[#1F1F24] bg-[#060608] p-3">
                    <img
                      src={cluster.product.images[0]}
                      alt={cluster.product.title}
                      className="h-12 w-12 rounded-lg object-cover"
                    />
                    <div className="flex-1">
                      <p className="text-xs font-medium text-white">
                        {cluster.product.title}
                      </p>
                      <p className="text-[11px] text-platinum">
                        Direct Catalog Match · ₹{cluster.product.priceInr.toLocaleString('en-IN')}
                      </p>
                    </div>
                  </div>
                )}
                <button
                  onClick={() =>
                    cluster.product &&
                    openPitchModal(cluster.keyword, cluster.count, cluster.product)
                  }
                  className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#00E676] px-4 py-2.5 text-sm font-semibold text-[#060608] transition-all duration-300 hover:bg-[#00C853]"
                >
                  <Zap size={15} />
                  Launch Direct Pitch
                </button>
              </motion.div>
            ))}
          </div>
        )}
      </div>

      {/* Analytics summary cards */}
      <div className="mb-8 grid gap-4 sm:grid-cols-3">
        {summaryCards.map((card, idx) => (
          <motion.div
            key={card.label}
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.35, ease: 'easeOut', delay: idx * 0.08 }}
            className="relative overflow-hidden rounded-2xl border border-[#1F1F24] bg-[#111114] p-6"
          >
            <div className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-b from-[#242427] to-transparent" />
            <div className="flex items-center gap-2 text-platinum">
              <card.icon size={15} />
              <span className="text-xs font-medium uppercase tracking-[0.15em]">
                {card.label}
              </span>
            </div>
            <p
              className={`mt-4 text-3xl font-bold tracking-tight ${
                card.accent
                  ? 'text-[#00E676] shadow-[0_0_20px_rgba(0,230,118,0.15)]'
                  : 'text-white'
              }`}
            >
              {card.value}
            </p>
          </motion.div>
        ))}
      </div>

      {/* Per-product performance table (live from database) */}
      <div className="mb-8">
        <div className="mb-3 flex items-center gap-2">
          <Boxes size={16} className="text-[#00E676]" />
          <h2 className="text-sm font-semibold uppercase tracking-[0.15em] text-white">
            Product Performance Ledger
          </h2>
          <span className="ml-1 rounded-full border border-[#1F1F24] bg-[#060608] px-2 py-0.5 text-[10px] text-platinum">
            {productPerformance.length} SKUs
          </span>
        </div>
        {productPerformance.length === 0 ? (
          <div className="rounded-2xl border border-[#1F1F24] bg-[#111114] p-6">
            <EmptyState
              icon={<Package size={28} />}
              title="No products in your catalog yet."
              subtitle="Publish products to start tracking live sales performance."
            />
          </div>
        ) : (
          <div className="overflow-hidden rounded-2xl border border-[#1F1F24] bg-[#111114]">
            <div className="overflow-x-auto scrollbar-thin">
              <table className="w-full min-w-[760px] text-left">
                <thead>
                  <tr className="border-b border-[#1F1F24] bg-[#060608]/60">
                    <th className="px-5 py-3.5 text-[10px] font-semibold uppercase tracking-[0.15em] text-platinum">Product</th>
                    <th className="px-5 py-3.5 text-[10px] font-semibold uppercase tracking-[0.15em] text-platinum">Price</th>
                    <th className="px-5 py-3.5 text-[10px] font-semibold uppercase tracking-[0.15em] text-platinum">Units Sold</th>
                    <th className="px-5 py-3.5 text-[10px] font-semibold uppercase tracking-[0.15em] text-platinum">Gross Sales</th>
                    <th className="px-5 py-3.5 text-[10px] font-semibold uppercase tracking-[0.15em] text-platinum">Flips Paid</th>
                    <th className="px-5 py-3.5 text-[10px] font-semibold uppercase tracking-[0.15em] text-platinum">Net Revenue</th>
                    <th className="px-5 py-3.5 text-[10px] font-semibold uppercase tracking-[0.15em] text-platinum">Stock</th>
                  </tr>
                </thead>
                <tbody>
                  {productPerformance.map((p, idx) => (
                    <motion.tr
                      key={p.id}
                      initial={{ opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.25, delay: Math.min(idx * 0.03, 0.3) }}
                      className="border-b border-[#1F1F24] last:border-0 hover:bg-[#060608]/40"
                    >
                      <td className="px-5 py-4">
                        <div className="flex items-center gap-3">
                          {p.image ? (
                            <img src={p.image} alt={p.title} className="h-9 w-9 rounded-lg object-cover" />
                          ) : (
                            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#060608] text-platinum/40">
                              <Package size={16} />
                            </div>
                          )}
                          <div className="min-w-0">
                            <p className="truncate text-sm font-medium text-white">{p.title}</p>
                            <p className="text-[10px] text-platinum/60">{p.category}</p>
                          </div>
                        </div>
                      </td>
                      <td className="px-5 py-4 text-xs text-platinum">₹{p.price.toLocaleString('en-IN')}</td>
                      <td className="px-5 py-4 text-xs font-semibold text-white">{p.sold.toLocaleString('en-IN')} <span className="font-normal text-platinum/60">sold</span></td>
                      <td className="px-5 py-4 text-xs font-semibold text-[#00E676]">₹{p.gross.toLocaleString('en-IN')}</td>
                      <td className="px-5 py-4 text-xs text-[#FFB300]">₹{p.bounty.toLocaleString('en-IN')}</td>
                      <td className="px-5 py-4 text-xs font-semibold text-white">₹{p.net.toLocaleString('en-IN')}</td>
                      <td className="px-5 py-4">
                        <span className={`rounded-md border px-2 py-0.5 text-[10px] font-medium ${
                          p.stock <= 0
                            ? 'border-[#FF3B3B]/30 bg-[#FF3B3B]/10 text-[#FF3B3B]'
                            : p.stock <= 10
                              ? 'border-[#FFB300]/30 bg-[#FFB300]/10 text-[#FFB300]'
                              : 'border-[#1F1F24] bg-[#060608] text-platinum'
                        }`}>
                          {p.stock.toLocaleString('en-IN')} in stock
                        </span>
                      </td>
                    </motion.tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* Live sales ledger grid */}
      <div className="mb-4 flex items-center gap-2">
        <BarChart3 size={16} className="text-platinum" />
        <h2 className="text-sm font-semibold uppercase tracking-[0.15em] text-white">
          Live Sales Ledger
        </h2>
        <span className="ml-1 rounded-full border border-[#1F1F24] bg-[#060608] px-2 py-0.5 text-[10px] text-platinum">
          {salesAnalytics.length} transactions
        </span>
      </div>

      {salesAnalytics.length === 0 ? (
        <div className="rounded-2xl border border-[#1F1F24] bg-[#111114] p-6">
          <EmptyState
            icon={<Package size={28} />}
            title="No active signals in this sector."
            subtitle="Sales will appear here automatically as consumers purchase from your inventory."
          />
        </div>
      ) : (
        <div className="overflow-hidden rounded-2xl border border-[#1F1F24] bg-[#111114]">
          <div className="overflow-x-auto scrollbar-thin">
            <table className="w-full min-w-[820px] text-left">
              <thead>
                <tr className="border-b border-[#1F1F24] bg-[#060608]/60">
                  <th className="px-5 py-3.5 text-[10px] font-semibold uppercase tracking-[0.15em] text-platinum">
                    Product Name
                  </th>
                  <th className="px-5 py-3.5 text-[10px] font-semibold uppercase tracking-[0.15em] text-platinum">
                    Buyer
                  </th>
                  <th className="px-5 py-3.5 text-[10px] font-semibold uppercase tracking-[0.15em] text-platinum">
                    Timestamp
                  </th>
                  <th className="px-5 py-3.5 text-[10px] font-semibold uppercase tracking-[0.15em] text-platinum">
                    Category
                  </th>
                  <th className="px-5 py-3.5 text-[10px] font-semibold uppercase tracking-[0.15em] text-platinum">
                    Qty
                  </th>
                  <th className="px-5 py-3.5 text-[10px] font-semibold uppercase tracking-[0.15em] text-platinum">
                    Transaction ID
                  </th>
                  <th className="px-5 py-3.5 text-[10px] font-semibold uppercase tracking-[0.15em] text-platinum">
                    Status
                  </th>
                  <th className="px-5 py-3.5"></th>
                </tr>
              </thead>
              <tbody>
                {salesAnalytics.map((record, idx) => (
                  <motion.tr
                    key={record.id}
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.25, delay: Math.min(idx * 0.03, 0.3) }}
                    className="border-b border-[#1F1F24] last:border-0 hover:bg-[#060608]/40"
                  >
                    <td className="px-5 py-4 text-sm font-medium text-white">
                      {record.productTitle}
                    </td>
                    <td className="px-5 py-4 text-xs text-platinum">
                      {record.buyerEmail || '—'}
                    </td>
                    <td className="px-5 py-4 text-xs text-platinum">
                      {new Date(record.timestamp).toLocaleString('en-IN', {
                        day: '2-digit',
                        month: 'short',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </td>
                    <td className="px-5 py-4">
                      <span className="rounded-md border border-[#1F1F24] bg-[#060608] px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-platinum">
                        {record.category}
                      </span>
                    </td>
                    <td className="px-5 py-4 text-xs font-semibold text-white">
                      {record.quantity ?? 1}
                    </td>
                    <td className="px-5 py-4 font-mono text-[11px] text-platinum">
                      {record.id}
                    </td>
                    <td className="px-5 py-4">
                      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#00E676]">
                        <CheckCircle2 size={13} />
                        Fulfilled via zK-Proof
                      </span>
                    </td>
                    <td className="px-5 py-4 text-right">
                      <button
                        onClick={() => deleteSalesRecord(record.id)}
                        className="rounded-lg p-1.5 text-platinum transition-all duration-300 hover:bg-[#FF3B3B]/10 hover:text-[#FF3B3B]"
                        aria-label="Delete record"
                      >
                        <Trash2 size={15} />
                      </button>
                    </td>
                  </motion.tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Verification Modal */}
      <Modal
        open={modalOpen}
        onClose={() => {
          if (!verifying) setModalOpen(false);
        }}
        title="Stripe & Middesk Identity"
        maxWidth="max-w-md"
      >
        <div className="flex flex-col items-center justify-center gap-5 py-12 text-center">
          <Loader2 size={36} className="animate-spin text-[#635BFF]" />
          <div>
            <p className="text-sm font-semibold text-white">
              Securely connecting to Middesk KYB and Stripe Identity...
            </p>
            <p className="mt-2 text-xs text-platinum">
              Establishing encrypted session. Do not close this window.
            </p>
          </div>
        </div>
      </Modal>

      {/* Active VIP Pitches — live status, binding (no revoke) */}
      {brandPitches.length > 0 && (
        <div className="mb-8">
          <div className="mb-3 flex items-center gap-2">
            <Zap size={16} className="text-amber-400" />
            <h2 className="text-sm font-semibold uppercase tracking-[0.15em] text-white">
              VIP Pitch Offers
            </h2>
            <span className="rounded-full border border-[#1F1F24] bg-[#060608] px-2 py-0.5 text-[10px] font-semibold text-platinum">
              {brandPitches.length}
            </span>
          </div>
          <div className="space-y-2">
            {brandPitches.slice(0, 6).map((p) => {
              const st = pitchStatusFor(p);
              return (
                <div
                  key={p.id}
                  className="flex flex-wrap items-center gap-3 rounded-xl border border-[#1F1F24] bg-[#111114] px-4 py-3"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-semibold text-white">
                      {p.productTitle}
                    </p>
                    <p className="text-[10px] text-platinum">
                      ₹{p.bountyAmount.toLocaleString('en-IN')} flips ·{' '}
                      {p.consumerEmail || 'buyer'}
                    </p>
                  </div>
                  <span className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px] font-semibold ${st.cls}`}>
                    {st.label.startsWith('Locked') && <Lock size={10} />}
                    {st.label}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Direct Pitch Launcher Modal */}
      <Modal
        open={!!pitchModal}
        onClose={() => setPitchModal(null)}
        title="Programmatic Direct Pitch"
        maxWidth="max-w-lg"
      >
        {pitchModal && (
          <div className="space-y-5">
            <div className="rounded-xl border border-[#1F1F24] bg-[#060608] p-4">
              <div className="flex items-center gap-3">
                <img
                  src={pitchModal.product.images[0]}
                  alt={pitchModal.product.title}
                  className="h-14 w-14 rounded-lg object-cover"
                />
                <div>
                  <p className="text-sm font-semibold text-white">
                    {pitchModal.product.title}
                  </p>
                  <p className="text-xs text-platinum">
                    Keyword: {pitchModal.keyword} · {pitchModal.count} matching buyers
                  </p>
                </div>
              </div>
            </div>

            <div>
              <label className="mb-2 block text-xs font-medium uppercase tracking-wide text-platinum">
                Target Audience Reach
              </label>
              <div className="flex gap-2">
                {[10, 25, 50, 75, 100].map((pct) => (
                  <button
                    key={pct}
                    onClick={() => setPitchReach(pct)}
                    className={`flex-1 rounded-lg border px-2 py-2 text-xs font-semibold transition-all ${
                      pitchReach === pct
                        ? 'border-[#00E676] bg-[#00E676]/10 text-[#00E676]'
                        : 'border-[#1F1F24] bg-[#060608] text-platinum hover:border-[#2A2A2E]'
                    }`}
                  >
                    {pct}%
                  </button>
                ))}
              </div>
              <p className="mt-2 text-xs text-platinum">
                Target Users: {Math.ceil(pitchModal.count * (pitchReach / 100))}
              </p>
            </div>

            <div>
              <label className="mb-2 block text-xs font-medium uppercase tracking-wide text-platinum">
                Extra VIP Bounty (min 25% of ₹{pitchModal.product.autoBounty})
              </label>
              <input
                type="number"
                value={pitchExtraBounty}
                onChange={(e) => setPitchExtraBounty(Number(e.target.value))}
                className="w-full rounded-xl border border-[#1F1F24] bg-[#060608] px-4 py-2.5 text-sm text-white outline-none transition-all focus:border-[#00E676]"
              />
              <p className="mt-2 text-xs text-[#00E676]">
                Total Flips: ₹{pitchModal.product.autoBounty + pitchExtraBounty}
              </p>
            </div>

            <div>
              <label className="mb-2 block text-xs font-medium uppercase tracking-wide text-platinum">
                Offer Duration
              </label>
              <div className="flex gap-2">
                {([12, 24, 48] as const).map((h) => (
                  <button
                    key={h}
                    onClick={() => setPitchDuration(h)}
                    className={`flex-1 rounded-lg border px-2 py-2 text-xs font-semibold transition-all ${
                      pitchDuration === h
                        ? 'border-[#00E676] bg-[#00E676]/10 text-[#00E676]'
                        : 'border-[#1F1F24] bg-[#060608] text-platinum hover:border-[#2A2A2E]'
                    }`}
                  >
                    {h}h
                  </button>
                ))}
              </div>
            </div>

            <label
              className={`flex cursor-pointer items-start gap-2.5 rounded-xl border p-3.5 transition-all ${
                pitchBinding
                  ? 'border-[#00E676]/50 bg-[#00E676]/[0.06]'
                  : 'border-amber-400/30 bg-amber-400/[0.05]'
              }`}
            >
              <input
                type="checkbox"
                checked={pitchBinding}
                onChange={(e) => setPitchBinding(e.target.checked)}
                className="mt-0.5 h-4 w-4 shrink-0 accent-[#00E676]"
              />
              <span className="text-[11px] leading-relaxed text-platinum">
                <span className="font-bold text-amber-300">Binding Offer:</span> Pitching{' '}
                <span className="font-semibold text-white">{pitchModal.product.title}</span>{' '}
                ({pitchModal.product.sizes.join(', ') || 'all sizes'} / {pitchModal.product.colors.join(', ') || 'all colors'}) with{' '}
                <span className="font-semibold text-[#00E676]">₹{(pitchModal.product.autoBounty + pitchExtraBounty).toLocaleString('en-IN')} flips</span> for{' '}
                <span className="font-semibold text-white">{pitchDuration}h</span>. Once sent, this offer is locked until the timer expires and cannot be revoked early.
              </span>
            </label>

            <button
              onClick={launchPitch}
              disabled={pitchExtraBounty < Math.ceil(pitchModal.product.autoBounty * 0.25) || !pitchBinding || pitchSending}
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#00E676] px-4 py-3 text-sm font-semibold text-[#060608] transition-all duration-300 hover:bg-[#00C853] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Zap size={16} />
              Launch VIP Pitch to {Math.ceil(pitchModal.count * (pitchReach / 100))} Buyers
            </button>
          </div>
        )}
      </Modal>
    </BrandLayout>
  );
}
