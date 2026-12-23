import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { supabase } from '../lib/supabase';
import type { Profile as DbProfile } from '../types/database';
import type {
  Address,
  AddressType,
  AppNotification,
  BrandProfile,
  BrandWallet,
  Campaign,
  ConsumerWallet,
  Courier,
  DisputeMessage,
  Intent,
  IntentProductSnapshot,
  KeywordAlert,
  BagItem,
  Order,
  OrderStatus,
  Pitch,
  PitchTierStatus,
  Product,
  Review,
  SalesRecord,
  Session,
  Toast,
  TrackingStatus,
  TrackingTimelineStage,
  VariantStock,
  WalletTransaction,
  BrandCredit,
  SyndicateTier,
  SyndicateWave,
  BrandBountyBalance,
  BrandRecord,
  BrandStatus,
  ReviewStatus,
  EscrowStatus,
  AdminDisputeDecision,
  DisputeStatus,
} from '../types';
import { isDisputeResolved } from '../types';
import { validateAwb, getTrackingUrl } from '../utils/courierTracking';
import { getVariantStock, type ProductRowLike } from '../utils/variantStock';
import { calculateNetCashBounty } from '../utils/netCashBounty';
import { normalizeAccountRole } from '../utils/accountRole';
import { setVerifyingPortalLogin, isVerifyingPortalLogin, normalizeAccountRole as normalizePortalRole } from '../utils/authPortalLock';
import { getIntentKeyword } from '../utils/productDisplay';
import { isPitchForBuyer } from '../utils/pitchNotifications';
import type {
  DbOrder,
  DailyAnalytics,
  BrandToken,
  WalletTxn,
} from '../types';

const STORAGE_KEY = 'shadowmarket.state.v4';
const INTENT_TTL = 48 * 60 * 60 * 1000;
const PRICE_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000;

type MarketState = {
  session: Session;
  authLoading: boolean;
  authError: string | null;
  isSuperAdmin: boolean;
  authUser: { id: string; email: string } | null;
  authProfile: DbProfile | null;
  consumerWallet: ConsumerWallet;
  brandWallet: BrandWallet;
  brandProfile: BrandProfile;
  products: Product[];
  intents: Intent[];
  salesAnalytics: SalesRecord[];
  reviews: Review[];
  orders: Order[];
  campaigns: Campaign[];
  pitches: Pitch[];
  keywordAlerts: KeywordAlert[];
  bagItems: BagItem[];
  toasts: Toast[];
  addresses: Address[];
  notifications: AppNotification[];
  walletTransactions: WalletTransaction[];
  brandRecords: BrandRecord[];
  brandCredits: BrandCredit[];
  brandBountyPool: BrandBountyBalance[];
  platformRevenue: number;
  brandWalletBalance: number;
  mainEscrowBalance: number;
  syndicateWaves: SyndicateWave[];
  dbOrders: DbOrder[];
  dailyAnalytics: DailyAnalytics[];
  brandTokens: BrandToken[];
  walletTxns: WalletTxn[];
  disputes: DisputeRow[];
  brandTokenSettings: Record<string, { tokens_enabled: boolean; max_redemption_pct: number }>;
  brandVerifications: Record<string, BrandStatus>;
};

// Normalizes raw Supabase auth errors into user-friendly sign-in messages.
function normalizeSignInError(rawMessage?: string): string {
  const msg = String(rawMessage || '').toLowerCase();
  if (
    msg.includes('invalid login credentials') ||
    msg.includes('invalid_credentials') ||
    msg.includes('invalid grant') ||
    msg.includes('invalid email or password')
  ) {
    return 'Incorrect email or password.';
  }
  if (msg.includes('email not confirmed')) {
    return 'Please verify your email address before signing in.';
  }
  if (msg.includes('too many requests') || msg.includes('rate limit')) {
    return 'Too many sign-in attempts. Please wait a minute and try again.';
  }
  return rawMessage || 'Incorrect email or password.';
}

export type CheckoutBagFailedItem = {
  itemId: string;
  productTitle: string;
  size: string;
  color: string;
  error: string;
};

export type CheckoutBagResult = {
  succeededItemIds: string[];
  failedItems: CheckoutBagFailedItem[];
};

export const normalizeBrand = (name?: string) => String(name || '').trim().toUpperCase();
export const resolveBuyerKey = (email?: string | null, id?: string | null) => {
  const key = String(email || id || '').trim().toLowerCase();
  return key || 'default_buyer';
};

export type EscrowBucket = 'cancelled' | 'realized' | 'frozen' | 'locked';

// Single mutually-exclusive escrow classifier: every order lands in exactly one
// wallet bucket, evaluated in strict priority order (cancelled > frozen > locked > realized).
// A 'processing'/'locked' order can never be classified as 'realized'.
export function classifyOrderEscrow(order: Order, disputes?: DisputeRow[]): EscrowBucket {
  const rec = order as unknown as Record<string, unknown>;
  const matchedDispute = disputes?.find((d) => String(d.order_id) === String(order.id));
  const status = String(order.status ?? rec.order_status ?? rec.delivery_status ?? '').trim().toLowerCase();
  const orderStatusOnly = String(rec.order_status ?? '').trim().toLowerCase();
  const deliveryStatus = String(rec.delivery_status ?? '').trim().toLowerCase();
  const escrow = String(order.escrowStatus ?? rec.escrow_status ?? '').trim().toLowerCase();
  const dStatus = String(matchedDispute?.status ?? order.disputeStatus ?? order.dispute_status ?? rec.dispute_status ?? 'none').trim().toLowerCase();
  const isDelivered = rec.is_delivered === true || (rec as { isDelivered?: unknown }).isDelivered === true ||
    status === 'delivered' || orderStatusOnly === 'delivered' || deliveryStatus === 'delivered';

  if (
    ['refunded', 'cancelled'].includes(status) ||
    ['refunded', 'cancelled'].includes(orderStatusOnly) ||
    ['refunded', 'cancelled'].includes(escrow) ||
    ['resolved_refunded', 'refunded', 'closed_cancelled'].includes(dStatus)
  ) {
    return 'cancelled';
  }
  if (
    ['open', 'resolution_proposed'].includes(dStatus) ||
    (status === 'disputed' && !['resolved_reshipped', 'resolved_released', 'resolved_refunded'].includes(dStatus))
  ) {
    return 'frozen';
  }
  if (
    isDelivered || escrow === 'released' ||
    dStatus === 'resolved_released' || dStatus === 'resolved_completed'
  ) {
    return 'realized';
  }
  // Everything else (processing, pending, shipped, reshipped, escrow locked)
  // stays in LOCKED IN ESCROW.
  return 'locked';
}

export function orderEscrowBounty(order: Order): number {
  const rec = order as unknown as Record<string, unknown>;
  const bounty = Number(rec.bounty_amount ?? order.bountyAmount ?? 0);
  return Number.isFinite(bounty) ? bounty : 0;
}

export const H24 = 24 * 60 * 60 * 1000;
export const H72 = 72 * 60 * 60 * 1000;
export const H168 = 168 * 60 * 60 * 1000;

export const getActiveWaveOrders = (wave: SyndicateWave, allOrders: Order[]): Order[] =>
  (wave.orderIds ?? []).length === 0
    ? []
    : allOrders.filter((order) => (wave.orderIds ?? []).includes(order.id) && order.status !== 'cancelled' && order.status !== 'refunded');

const FALLBACK_TIER: SyndicateTier = { tierNumber: 1, thresholdUnits: 1, bountyPercent: 10 };

export const getCurrentWaveTier = (wave: SyndicateWave, activeCount: number): SyndicateTier => {
  const tiers = wave.tiers ?? [];
  if (tiers.length === 0) return FALLBACK_TIER;
  const sortedTiers = [...tiers].sort((a, b) => b.thresholdUnits - a.thresholdUnits);
  return sortedTiers.find((tier) => activeCount >= tier.thresholdUnits) ?? tiers[0];
};

export function getPitchTierStatus(pitch: Pitch): PitchTierStatus {
  const elapsed = Date.now() - new Date(pitch.createdAt).getTime();

  const tier1 = Number(pitch.bountyAmount || 700);
  const standard = Number(pitch.baselineBounty || Math.round(tier1 / 2));
  const tier2 = Math.round((tier1 + standard) / 2);
  const tier3 = Math.round((tier2 + standard) / 2);

  if (elapsed <= H24) {
    return {
      tierNumber: 1,
      tierName: 'Peak VIP (100% Boost)',
      currentBounty: tier1,
      nextTierBounty: tier2,
      msRemainingInTier: H24 - elapsed,
      nextTierLabel: 'Drops to Tier 2 in',
    };
  } else if (elapsed <= H72) {
    return {
      tierNumber: 2,
      tierName: 'Tier 2 (Base + 2/3 Boost)',
      currentBounty: tier2,
      nextTierBounty: tier3,
      msRemainingInTier: H72 - elapsed,
      nextTierLabel: 'Drops to Tier 3 in',
    };
  } else if (elapsed <= H168) {
    return {
      tierNumber: 3,
      tierName: 'Tier 3 (Base + 1/3 Boost)',
      currentBounty: tier3,
      nextTierBounty: standard,
      msRemainingInTier: H168 - elapsed,
      nextTierLabel: 'Drops to Standard in',
    };
  } else {
    return {
      tierNumber: 4,
      tierName: 'Standard Flips',
      currentBounty: standard,
      nextTierBounty: standard,
      msRemainingInTier: 0,
      nextTierLabel: 'Standard flip active',
    };
  }
}

function enrichKeywords(product: {
  brandName: string;
  title: string;
  category: string;
  keywords: string[];
}): string[] {
  const words = new Set<string>();
  const addTokens = (s: string) => {
    const full = s.toLowerCase().trim();
    if (full) words.add(full);
    s.split(/\s+/).forEach((w) => {
      const cleaned = w.toLowerCase().trim();
      if (cleaned) words.add(cleaned);
    });
  };
  addTokens(product.brandName);
  addTokens(product.title);
  addTokens(product.category);
  product.keywords.forEach((k) => {
    const cleaned = k.toLowerCase().trim();
    if (cleaned) words.add(cleaned);
  });
  return Array.from(words);
}

function normalizeDbProduct(p: Record<string, unknown>): Product {
  const imageUrls = Array.isArray(p.image_urls) ? (p.image_urls as string[]) : [];
  const imageUrl = (p.image_url as string) || null;
  const images = imageUrls.length > 0 ? imageUrls : imageUrl ? [imageUrl] : [''];
  return {
    id: p.id as string,
    brandId: (p.brand_id as string | null) ?? null,
    brandName: (p.brand_name as string) || 'Unknown Brand',
    title: (p.name as string) || '',
    teaser: (p.description as string) || undefined,
    subcategory: (p.subcategory as string) || undefined,
    priceInr: Number(p.price) || 0,
    category: (p.category as string) || 'General',
    keywords: Array.isArray(p.keywords) ? (p.keywords as string[]) : [],
    images,
    primaryImageIndex: Number(p.primary_image_index) || 0,
    sizes: Array.isArray(p.sizes) ? (p.sizes as string[]) : [],
    colors: Array.isArray(p.colors) ? (p.colors as string[]) : [],
    colorHex: (p.color_hex as Record<string, string>) || {},
    autoBounty: Number(p.auto_bounty) || 0,
    variants: Array.isArray(p.variants)
      ? (p.variants as VariantStock[])
      : Array.isArray(p.variant_combinations)
        ? (p.variant_combinations as VariantStock[])
        : [],
    variantCombinations: Array.isArray(p.variant_combinations)
      ? (p.variant_combinations as VariantStock[])
      : Array.isArray(p.variants)
        ? (p.variants as VariantStock[])
        : [],
    isDraft: Boolean(p.is_draft),
    imageReviewBountyEnabled: Boolean(p.image_review_bounty_enabled),
    imageReviewBountyAmount: Number(p.image_review_bounty_amount) || 0,
    soldCount: Number(p.sold_count) || 0,
    stockQuantity: Number(p.stock_quantity) || 0,
    grossSales: Number(p.gross_sales) || 0,
    bountiesPaid: Number(p.bounties_paid) || 0,
    netRevenue: Number(p.net_revenue) || 0,
  };
}

function normalizeDbIntent(i: Record<string, unknown>): Intent {
  return {
    id: i.id as string,
    consumerEmail: (i.buyer_email as string) || '',
    searchQuery: getIntentKeyword(i),
    status: ((i.status as string) === 'fulfilled' ? 'fulfilled' : 'active') as Intent['status'],
    createdAt: i.created_at ? new Date(i.created_at as string).getTime() : Date.now(),
    expiresAt: i.expires_at ? new Date(i.expires_at as string).getTime() : Date.now() + INTENT_TTL,
    productSnapshots: [],
    refUserId: (i.buyer_id as string | null) ?? undefined,
  };
}

function normalizeDbAddress(a: Record<string, unknown>): Address {
  const addrLine = String(a.address_line ?? '');
  const parts = addrLine.split(',').map((s) => s.trim());
  return {
    id: a.id as string,
    consumerEmail: String(a.consumer_email ?? ''),
    fullName: String(a.full_name ?? ''),
    phone: String(a.phone ?? ''),
    pincode: String(a.pincode ?? ''),
    houseNo: parts[0] ?? '',
    area: parts[1] ?? '',
    landmark: parts[2] ?? '',
    city: String(a.city ?? ''),
    state: String(a.state ?? ''),
    addressType: (a.label as AddressType) ?? 'Home',
    isDefault: Boolean(a.is_default),
  };
}

function normalizeDbOrder(o: Record<string, unknown>): DbOrder {
  return {
    id: String(o.id ?? ''),
    buyerId: (o.buyer_id as string | null) ?? null,
    brandId: (o.brand_id as string | null) ?? null,
    waveId: (o.wave_id as string | null) ?? null,
    productId: String(o.product_id ?? ''),
    unitPrice: Number(o.unit_price) || 0,
    totalPrice: Number(o.total_price) || 0,
    status: String(o.status ?? 'processing'),
    productBounty: Number(o.product_bounty) || 0,
    syndicateTierUnlocked: Number(o.syndicate_tier_unlocked) || 1,
    hasImageBounty: Boolean(o.has_image_bounty),
    imageReviewBounty: Number(o.image_review_bounty) || 0,
    imageEscrowHeld: Boolean(o.image_escrow_held),
    reviewStatus: String(o.review_status ?? 'none'),
    reviewDeadline: o.review_deadline ? new Date(o.review_deadline as string).getTime() : null,
    createdAt: o.created_at ? new Date(o.created_at as string).getTime() : Date.now(),
    quantity: Number(o.quantity) || 1,
    productName: String(o.product_name ?? ''),
    brandName: String(o.brand_name ?? ''),
    bountyAmount: Number(o.bounty_amount) || 0,
    consumerEmail: String(o.consumer_email ?? ''),
    shippedAt: o.shipped_at ? new Date(o.shipped_at as string).getTime() : null,
    deliveredAt: o.delivered_at ? new Date(o.delivered_at as string).getTime() : null,
    isDisputed: Boolean(o.is_disputed),
    isDelivered: Boolean(o.is_delivered),
    disputeReason: String(o.dispute_reason ?? ''),
    disputeDescription: String(o.dispute_description ?? ''),
    disputeStatus: String(o.dispute_status ?? 'none'),
    escrowStatus: String(o.escrow_status ?? 'locked'),
    bountyStatus: String(o.bounty_status ?? 'locked'),
    brandResponse: (o.brand_response as string | null) ?? null,
    size: (o.size as string | null) ?? null,
    color: (o.color as string | null) ?? null,
    trackingNumber: (o.tracking_number as string | null) ?? null,
    courier: (o.courier as string | null) ?? null,
    trackingStatus: (o.tracking_status as string | null) ?? null,
    deliveryStatus: (o.delivery_status as string | null) ?? null,
    isShipped: Boolean(o.is_shipped),
    resolutionNote: (o.resolution_note as string | null) ?? null,
    disputeMessages: Array.isArray(o.dispute_messages) ? (o.dispute_messages as unknown[]).map((m) => normalizeDisputeMessage(m as Record<string, unknown>)) : [],
    returnStatus: (o.return_status as string | null) ?? null,
    returnTrackingNumber: (o.return_tracking_number as string | null) ?? null,
    tokenDiscountUsed: Number(o.token_discount_used) || 0,
    totalAmount: o.total_amount != null ? Number(o.total_amount) : null,
    cashback: Number(o.cashback) || 0,
  };
}

// Maps Supabase-backed DbOrder rows into the full Order shape the UI expects,
// filling in product info via lookup so cards render even when product data is partial.
function dbOrderToOrder(db: DbOrder, products: Product[], dispute?: DisputeRow): Order {
  const dbRec = db as unknown as Record<string, unknown>;
  const matchedProduct = products.find((p) => String(p.id) === String(db.productId));
  // Snapshot columns first (saved on every checkout), then the exact-id catalog
  // lookup, then the deleted/archived label — never a first-product fallback.
  const productImage = String(
    dbRec.product_image ?? dbRec.image_url ?? matchedProduct?.images?.[0] ?? '',
  ).trim();
  const productTitle = String(
    db.productName || dbRec.product_title || matchedProduct?.title || '',
  ).trim() || 'Deleted / Archived Product';
  const brandName = db.brandName || matchedProduct?.brandName || '';
  const qty = Math.max(1, db.quantity);
  const priceInr = db.totalPrice || (db.unitPrice * qty);
  const unitProductBounty = db.productBounty || (matchedProduct?.autoBounty ?? 0);
  const unitImageReviewBounty = db.imageReviewBounty || 0;
  const productBountyTotal = unitProductBounty * qty;
  const imageReviewBountyTotal = unitImageReviewBounty * qty;
  const bountyAmount = db.bountyAmount;

  const rawStatus = (dispute?.status === 'open' || dispute?.status === 'pickup_scheduled' || dispute?.status === 'resolution_proposed') ? 'disputed' : db.status;
  const dbTrackingRaw = db.trackingStatus ?? db.deliveryStatus ?? null;
  const statusLooksShipped = rawStatus === 'shipped' || db.isShipped || (!!db.shippedAt && dbTrackingRaw !== 'processing');
  let trackingStatus: TrackingStatus = 'Placed';
  if (db.isDelivered || rawStatus === 'delivered' || dbTrackingRaw === 'delivered') trackingStatus = 'Delivered';
  else if (statusLooksShipped || dbTrackingRaw === 'shipped') trackingStatus = 'Dispatched';

  const orderStatus = (rawStatus === 'delivered' ? 'delivered'
    : rawStatus === 'shipped' ? 'shipped'
    : rawStatus === 'refunded' ? 'refunded'
    : rawStatus === 'cancelled' ? 'cancelled'
    : rawStatus === 'replacement_dispatched' ? 'replacement_dispatched'
    : 'placed') as OrderStatus;

  const resolvedDisputeStatus = String(dispute?.status || db.disputeStatus || 'none').toLowerCase();
  const disputeStatus = (resolvedDisputeStatus === 'none' || !resolvedDisputeStatus ? 'none' : resolvedDisputeStatus) as DisputeStatus;

  const escrowStatus = (db.escrowStatus === 'locked' ? 'locked'
    : db.escrowStatus === 'released' ? 'released'
    : db.escrowStatus === 'frozen' ? 'disputed'
    : db.escrowStatus === 'cancelled' ? 'refunded'
    : (dispute?.status === 'open' || dispute?.status === 'pickup_scheduled' || dispute?.status === 'resolution_proposed' || rawStatus === 'disputed') ? 'disputed'
    : 'locked') as EscrowStatus;

  const reviewStatusVal = (db.reviewStatus === 'none' ? 'none'
    : db.reviewStatus === 'pending' ? 'pending'
    : db.reviewStatus === 'uploaded' ? 'uploaded'
    : db.reviewStatus === 'expired' ? 'expired'
    : 'pending_upload') as ReviewStatus;

  const disputeMessages = ((dispute?.messages ?? db.disputeMessages ?? []) as unknown[]).map((m) => normalizeDisputeMessage(m as Record<string, unknown>));

  return {
    id: db.id,
    consumerEmail: db.consumerEmail,
    productId: db.productId,
    productTitle,
    brandName,
    priceInr,
    bountyAmount,
    quantity: qty,
    size: db.size ?? '',
    color: db.color ?? '',
    selectedSize: db.size ?? '',
    selectedColor: db.color ?? '',
    image: productImage,
    trackingStatus,
    trackingNumber: db.trackingNumber ?? '',
    trackingUrl: ((db as unknown as Record<string, unknown>).tracking_url as string | null) ?? null,
    courier: (db.courier as Order['courier']) ?? undefined,
    resolutionNote: db.resolutionNote ?? (dispute?.resolution ?? undefined),
    resolution_note: db.resolutionNote ?? dispute?.resolution ?? null,
    status: (rawStatus === 'disputed' ? 'shipped' : orderStatus),
    timestamp: db.createdAt,
    disputeId: dispute?.id,
    disputeStatus,
    dispute_status: disputeStatus,
    disputeReason: dispute?.reason ?? (db.disputeReason || undefined),
    disputeDescription: dispute?.description ?? (db.disputeDescription || undefined),
    disputeMessages,
    escrowStatus,
    reviewStatus: reviewStatusVal,
    deliveredAt: db.deliveredAt ?? undefined,
    productBounty: productBountyTotal,
    imageReviewBounty: imageReviewBountyTotal,
    hasImageBounty: db.hasImageBounty,
    imageEscrowHeld: db.imageEscrowHeld,
    isSyndicateOrder: !!db.waveId,
    waveId: db.waveId ?? undefined,
    syndicateTierUnlocked: db.syndicateTierUnlocked,
    brandNetPayout: Math.max(0, priceInr - Math.round(priceInr * 0.05) - bountyAmount - imageReviewBountyTotal),
    platformFee: Math.round(priceInr * 0.05),
    refunded: rawStatus === 'refunded',
    bountyReleased: db.escrowStatus === 'released',
    brandPayoutReleased: db.escrowStatus === 'released',
    productBountyReleased: db.escrowStatus === 'released',
    escrowFrozen: dispute?.status === 'open' || dispute?.status === 'pickup_scheduled' || dispute?.status === 'resolution_proposed' || rawStatus === 'disputed',
    returnStatus: dispute?.return_status ?? (db as Record<string, unknown>).return_status as string | null ?? null,
    returnTrackingNumber: dispute?.return_tracking_number ?? (db as Record<string, unknown>).return_tracking_number as string | null ?? null,
    tokenDiscountUsed: db.tokenDiscountUsed,
    totalAmount: db.totalAmount,
  };
}

type DisputeRow = {
  id: string;
  order_id: string;
  product_id: string | null;
  product_name: string | null;
  brand_name: string | null;
  consumer_email: string | null;
  reason: string;
  description: string | null;
  status: string;
  resolution: string | null;
  messages: unknown;
  created_at: string | null;
  updated_at: string | null;
  return_status: string | null;
  return_tracking_number: string | null;
};

function normalizeDbDispute(d: Record<string, unknown>): DisputeRow {
  return {
    id: String(d.id ?? ''),
    order_id: String(d.order_id ?? ''),
    product_id: (d.product_id as string | null) ?? null,
    product_name: (d.product_name as string | null) ?? null,
    brand_name: (d.brand_name as string | null) ?? null,
    consumer_email: (d.consumer_email as string | null) ?? null,
    reason: String(d.reason ?? ''),
    description: (d.description as string | null) ?? null,
    status: String(d.status ?? 'open'),
    resolution: (d.resolution as string | null) ?? null,
    messages: d.messages ?? [],
    created_at: (d.created_at as string | null) ?? null,
    updated_at: (d.updated_at as string | null) ?? null,
    return_status: (d.return_status as string | null) ?? null,
    return_tracking_number: (d.return_tracking_number as string | null) ?? null,
  };
}

function normalizeDisputeMessage(m: Record<string, unknown>): DisputeMessage {
  const rawRole = String(m.sender_role ?? m.senderRole ?? m.role ?? m.sender ?? '').toLowerCase();
  const text = String(m.text ?? m.message ?? m.content ?? '');
  const isSuperAdminMsg = rawRole === 'superadmin' || rawRole === 'admin' || text.startsWith('Platform Arbitration');
  const senderRole = (isSuperAdminMsg ? 'superadmin' : rawRole === 'brand' ? 'brand' : 'consumer') as DisputeMessage['senderRole'];
  const ts = m.timestamp ?? m.created_at;
  const timestamp = typeof ts === 'number' ? ts : (ts ? new Date(String(ts)).getTime() : Date.now());
  return {
    id: String(m.id ?? `msg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`),
    senderRole,
    senderName: (m.senderName as string | undefined) ?? undefined,
    text,
    images: Array.isArray(m.images) ? (m.images as string[]) : undefined,
    timestamp,
  };
}

function mergeDisputesIntoOrders(orders: Order[], disputes: DisputeRow[]): Order[] {
  const byOrderId = new Map<string, DisputeRow>();
  for (const d of disputes) byOrderId.set(String(d.order_id), d);
  return orders.map((o) => {
    const d = byOrderId.get(String(o.id));
    if (!d) return o;
    const messages = Array.isArray(d.messages) ? (d.messages as unknown[]).map((m) => normalizeDisputeMessage(m as Record<string, unknown>)) : [];
    const ds = String(d.status || 'none').toLowerCase() as DisputeStatus;
    const isResolved = isDisputeResolved(ds);
    const isActive = ds === 'open' || ds === 'pickup_scheduled' || ds === 'resolution_proposed' || ds === 'opened_under_review' || ds === 'escalated';
    return {
      ...o,
      disputeId: d.id,
      disputeStatus: ds,
      dispute_status: ds,
      disputeReason: d.reason || o.disputeReason,
      disputeDescription: d.description ?? o.disputeDescription,
      disputeMessages: messages.length > 0 ? messages : o.disputeMessages,
      resolutionNote: (d.resolution as string | null) ?? o.resolutionNote,
      resolution_note: (d.resolution as string | null) ?? ((o as Record<string, unknown>).resolution_note as string | null | undefined) ?? null,
      escrowFrozen: isResolved ? false : (isActive ? true : o.escrowFrozen),
      escrowStatus: isResolved
        ? (ds === 'resolved_refunded' ? ('refunded' as EscrowStatus)
          : ds === 'resolved_released' || ds === 'resolved_completed' ? ('released' as EscrowStatus)
          : o.escrowStatus)
        : (isActive ? ('disputed' as EscrowStatus) : o.escrowStatus),
      status: isResolved
        ? (ds === 'resolved_refunded' ? ('refunded' as OrderStatus)
          : ds === 'resolved_released' || ds === 'resolved_completed' ? ('delivered' as OrderStatus)
          : ds === 'resolved_reshipped' ? ('shipped' as OrderStatus)
          : o.status)
        : (isActive ? ('shipped' as OrderStatus) : o.status),
      refunded: ds === 'resolved_refunded' ? true : o.refunded,
      returnStatus: d.return_status ?? o.returnStatus,
      returnTrackingNumber: d.return_tracking_number ?? o.returnTrackingNumber,
    } as Order;
  });
}

function normalizeDbReview(r: Record<string, unknown>): Review {
  const dbImages = Array.isArray(r.image_urls) ? (r.image_urls as string[]) : [];
  const singleImage = (r.image_url as string) || null;
  const images = dbImages.length > 0 ? dbImages : singleImage ? [singleImage] : [];
  return {
    id: String(r.id ?? ''),
    productId: String(r.product_id ?? ''),
    consumerEmail: String(r.consumer_email ?? ''),
    rating: Number(r.rating) || 0,
    comment: String(r.comment ?? ''),
    timestamp: r.created_at ? new Date(r.created_at as string).getTime() : Date.now(),
    ...(images.length > 0 ? { images, image: images[0] } : {}),
  };
}

function normalizeDbPitch(p: Record<string, unknown>): Pitch {
  return {
    id: p.id as string,
    intentId: p.intent_id as string,
    brandId: (p.brand_id as string | null) ?? null,
    consumerEmail: (p.consumer_email as string) || '',
    productId: String(p.product_id ?? ''),
    productTitle: (p.product_title as string) || '',
    brandName: (p.brand_name as string) || '',
    productImage: (p.product_image as string) || '',
    originalPrice: Number(p.original_price) || 0,
    bountyAmount: Number(p.bounty_amount) || 0,
    status: (p.status as Pitch['status']) || 'active',
    createdAt: p.created_at as string,
    offeredPrice: p.offer_price != null ? Number(p.offer_price) : undefined,
    baselinePrice: p.baseline_price != null ? Number(p.baseline_price) : undefined,
    baselineBounty: p.baseline_bounty != null ? Number(p.baseline_bounty) : undefined,
    offeredSizes: Array.isArray(p.offered_sizes) ? (p.offered_sizes as string[]) : [],
    offeredColors: Array.isArray(p.offered_colors) ? (p.offered_colors as string[]) : [],
    isVip: Boolean(p.is_vip),
    durationHours: p.duration_hours != null ? Number(p.duration_hours) : undefined,
    expiresAt: p.expires_at != null ? new Date(p.expires_at as string).getTime() : undefined,
  };
}

function normalizeDbDailyAnalytics(r: Record<string, unknown>): DailyAnalytics {
  return {
    analyticsDate: String(r.analytics_date ?? ''),
    productId: String(r.product_id ?? ''),
    grossRevenue: Number(r.gross_revenue) || 0,
    bountiesPaid: Number(r.bounties_paid) || 0,
    netMargin: Number(r.net_margin) || 0,
    ordersCount: Number(r.orders_count) || 0,
    unitsSold: Number(r.units_sold) || 0,
  };
}

function normalizeDbBrandToken(r: Record<string, unknown>): BrandToken {
  return {
    id: String(r.id ?? ''),
    consumerEmail: String(r.consumer_email ?? ''),
    brandName: normalizeBrand(r.brand_name as string | undefined),
    principalBoosted: Number(r.principal_boosted) || 0,
    bonusEarned: Number(r.bonus_earned) || 0,
    totalCreditMinted: Number(r.total_credit_minted) || 0,
    creditSpent: Number(r.credit_spent) || 0,
    availableCredit: Number(r.available_credit ?? r.availableCredit ?? r.balance ?? 0) || 0,
    updatedAt: r.updated_at ? new Date(r.updated_at as string).getTime() : Date.now(),
  };
}

function normalizeTokenSettings(
  rows: Record<string, unknown>[] | null | undefined,
): Record<string, { tokens_enabled: boolean; max_redemption_pct: number }> {
  const map: Record<string, { tokens_enabled: boolean; max_redemption_pct: number }> = {};
  for (const r of rows ?? []) {
    map[normalizeBrand(String(r.brand_name ?? ''))] = {
      tokens_enabled: r.tokens_enabled === undefined ? true : Boolean(r.tokens_enabled),
      max_redemption_pct: Number(r.max_redemption_pct) || 100,
    };
  }
  return map;
}

function normalizeDbWalletTxn(r: Record<string, unknown>): WalletTxn {
  return {
    id: String(r.id ?? ''),
    consumerEmail: String(r.consumer_email ?? ''),
    txType: (r.tx_type as WalletTxn['txType']) ?? 'upi_withdrawal',
    brandName: (r.brand_name as string | null) ?? null,
    cashAmount: Number(r.cash_amount) || 0,
    bonusAmount: Number(r.bonus_amount) || 0,
    creditAmount: Number(r.credit_amount) || 0,
    upiId: (r.upi_id as string | null) ?? null,
    orderId: (r.order_id as string | null) ?? null,
    createdAt: r.created_at ? new Date(r.created_at as string).getTime() : Date.now(),
  };
}

const SEED_ORDERS: Order[] = [];
const SEED_SYNDICATE_WAVES: SyndicateWave[] = [];
const SEED_SALES: SalesRecord[] = [];
const SEED_REVIEWS: Review[] = [];
const SEED_BRAND_RECORDS: BrandRecord[] = [];

const DEFAULT_STATE: MarketState = {
  session: { role: null, email: '', isVerified: false },
  authLoading: true,
  authError: null,
  isSuperAdmin: false,
  authUser: null,
  authProfile: null,
  consumerWallet: { lockedEscrow: 0, withdrawable: 500000 },
  brandWallet: { globalBudget: 500000 },
  brandProfile: {
    isCorporateVerified: false,
    legalCorporateName: '',
    trademarkId: '',
    dunsNumber: '',
    displayName: '',
    gstin: '',
    gstinVerified: false,
    middeskVerified: false,
    stripeConnected: false,
    stripeAccountLast4: '',
  },
  products: [],
  intents: [],
  salesAnalytics: SEED_SALES,
  reviews: SEED_REVIEWS,
  orders: SEED_ORDERS,
  campaigns: [],
  pitches: [],
  keywordAlerts: [],
  bagItems: [],
  toasts: [],
  addresses: [],
  notifications: [],
  walletTransactions: [],
  brandRecords: SEED_BRAND_RECORDS,
  brandCredits: [],
  brandBountyPool: [],
  platformRevenue: 0,
  brandWalletBalance: 0,
  mainEscrowBalance: 0,
  syndicateWaves: SEED_SYNDICATE_WAVES,
  dbOrders: [],
  dailyAnalytics: [],
  brandTokens: [],
  walletTxns: [],
  brandTokenSettings: {},
  brandVerifications: {},
  disputes: [],
};

type MarketContextValue = MarketState & {
  availableBalance: number;
  realizedBounties: number;
  lockedInEscrow: number;
  frozenInDispute: number;
  totalPrincipalBoosted: number;
  totalUpiPayouts: number;
  clearAuthError: () => void;
  signIn: (role: 'consumer' | 'brand', email: string) => void;
  verifyConsumer: () => void;
  signOut: () => void;
  supabaseSignIn: (email: string, password: string, expectedPortalRole: 'consumer' | 'brand') => Promise<{ error: string | null; wrongPortal?: 'consumer' | 'brand' | null }>;
  supabaseSignUp: (email: string, password: string, displayName: string, role: 'consumer' | 'brand') => Promise<{ error: string | null }>;
  supabaseSignOut: () => Promise<void>;
  addProduct: (product: Omit<Product, 'id'>) => Promise<{ error: string | null; product: Product | null }>;
  removeProduct: (productId: string) => Promise<void>;
  updateProduct: (productId: string, updates: Partial<Omit<Product, 'id'>>) => void;
  toggleImageReviewBounty: (productId: string, enabled: boolean, amount?: number) => void;
  addCampaign: (campaign: Omit<Campaign, 'id' | 'createdAt'>) => void;
  removeCampaign: (campaignId: string) => void;
  launchVIPPitch: (pitch: {
    intentId: string;
    productId: string;
    productTitle: string;
    brandName: string;
    productImage: string;
    originalPrice: number;
    bountyAmount: number;
    offeredSizes?: string[];
    offeredColors?: string[];
    durationHours?: number;
  }) => Promise<void>;
  acceptPitch: (pitchId: string) => void;
  acceptPitchWithOrder: (pitchId: string, addressId?: string, selectedSize?: string, selectedColor?: string, appliedBrandCredit?: number) => void;
  declinePitch: (pitchId: string) => void;
  expireVipPitch: (pitchId: string) => Promise<void>;
  openDispute: (orderId: string, reason: string, evidenceImages?: string[]) => void;
  raiseDispute: (orderId: string, reason: string, evidenceImages?: string[]) => void;
  escalateDispute: (orderId: string) => void;
  addKeywordAlert: (keyword: string) => Promise<void>;
  removeKeywordAlert: (alertId: string) => Promise<void>;
  addToBag: (item: Omit<BagItem, 'id'>) => void;
  removeFromBag: (itemId: string) => void;
  updateBagQuantity: (itemId: string, qty: number) => void;
  clearBag: () => void;
  checkoutBag: (addressId: string, appliedBrandCredits?: Record<string, number>) => Promise<CheckoutBagResult>;
  markShipped: (orderId: string, courier: Courier, trackingNumber: string) => Promise<void>;
  resolveDispute: (orderId: string) => void;
  resolveDisputeByAdmin: (orderId: string, decision: AdminDisputeDecision, adminNotes: string) => void;
  addDisputeMessage: (orderId: string, text: string, images?: string[]) => void;
  addConsumerDisputeMessage: (orderId: string, text: string, images?: string[]) => void;
  addSuperAdminDisputeMessage: (orderId: string, text: string, images?: string[]) => void;
  reshipOrder: (orderId: string, courier: Courier, trackingNumber: string) => void;
  refundOrderFromBrand: (orderId: string) => void;
  approveRefundFromBrand: (orderId: string, resolutionNote?: string) => void;
  scheduleDoorstepPickupFromBrand: (orderId: string) => void;
  verifyDoorstepQCAndRefundFromBrand: (orderId: string) => void;
  dismissDisputeFromBrand: (orderId: string, resolutionNote?: string) => void;
  reshipOrderFromBrand: (
    orderId: string,
    details: {
      carrier: string;
      trackingNumber: string;
      estimatedDelivery?: number;
      returnOldItemRequired?: boolean;
    },
  ) => void;
  fullRefundOrder: (orderId: string) => void;
  deleteSalesRecord: (recordId: string) => void;
  verifyGstin: (gstin: string) => void;
  setMiddeskVerified: () => void;
  connectStripe: (last4: string) => void;
  canSendPitchForProduct: (productId: string) => boolean;
  addIntent: (
    intent: Omit<Intent, 'id' | 'status' | 'createdAt' | 'consumerEmail' | 'expiresAt' | 'productSnapshots'>,
  ) => Promise<Intent>;
  removeIntent: (intentId: string) => Promise<void>;
  extendIntent: (intentId: string) => void;
  fulfillIntent: (intentId: string, product: Product, size: string, color: string, addressId?: string, appliedBrandCredit?: number, bountyOverride?: number) => void;
  placeDirectOrder: (product: Product, size: string, color: string, addressId?: string, appliedBrandCredit?: number) => void;
  verifyBrand: (data?: {
    legalCorporateName?: string;
    trademarkId?: string;
    dunsNumber?: string;
  }) => void;
  addReview: (review: Omit<Review, 'id' | 'timestamp'>) => Promise<Review | null>;
  addAddress: (address: Omit<Address, 'id' | 'consumerEmail'>) => Promise<Address>;
  updateAddress: (addressId: string, updates: Partial<Omit<Address, 'id' | 'consumerEmail'>>) => Promise<void>;
  saveAddress: (address: Omit<Address, 'id' | 'consumerEmail'> & { id?: string }) => Promise<Address>;
  removeAddress: (addressId: string) => Promise<void>;
  setDefaultAddress: (addressId: string) => Promise<void>;
  advanceOrderStatus: (orderId: string) => void;
  confirmDelivery: (orderId: string) => void;
  pushToast: (type: Toast['type'], message: string, durationMs?: number) => void;
  dismissToast: (toastId: string) => void;
  pushNotification: (n: Omit<AppNotification, 'id' | 'timestamp' | 'read' | 'consumerEmail'>) => void;
  markNotificationRead: (id: string) => void;
  markAllNotificationsRead: () => void;
  removeNotification: (id: string) => void;
  withdrawCash: (amount: number) => void;
  convertCashToBrandCredit: (brandId: string, brandName: string, cashAmount: number) => void;
  convertBountyToBrandCredit: (brandId: string, convertAmount: number) => void;
  applyBrandCredit: (brandId: string, amount: number) => void;
  adminForceRefund: (orderId: string) => void;
  adminForceRelease: (orderId: string) => void;
  setBrandStatus: (brandId: string, status: BrandStatus) => void;
  cancelFailedDelivery: (orderId: string, cancelReason: string, notes: string) => void;
  expireUnclaimedReview: (orderId: string) => void;
  acceptProposedResolution: (orderId: string) => void;
  rejectProposedResolution: (orderId: string) => void;
  simulateDoorstepQCPass: (orderId: string) => void;
  createSyndicateWave: (params: {
    productId: string;
    brandId: string;
    tiers: SyndicateTier[];
    durationMs: number;
    hasImageBounty: boolean;
    imageBountyAmount: number;
  }) => Promise<string>;
  refreshSyndicateWaves: () => Promise<void>;
  refreshDbOrders: () => Promise<void>;
  refreshDailyAnalytics: () => Promise<void>;
  refreshBrandTokensAndWalletTxns: () => Promise<void>;
  setBrandVerification: (brandName: string, status: BrandStatus) => Promise<boolean>;
  refreshAllMarketData: () => Promise<void>;
  refetchProducts: () => Promise<void>;
  refetchBrandPitches: (brandUserId: string) => Promise<void>;
  boostBrandToken: (brandName: string, principalAmount: number) => Promise<void>;
  processUpiWithdrawal: (upiId: string, amount: number) => Promise<void>;
  spendBrandToken: (brandName: string, creditAmount: number, orderId: string) => Promise<void>;
  toggleBrandTokens: (brandName: string, enabled: boolean) => Promise<void>;
  convertBountyToBrandToken: (brandName: string, principalAmount: number) => Promise<boolean>;
  redeemBrandTokens: (brandName: string, amountUsed: number) => Promise<void>;
};

const MarketContext = createContext<MarketContextValue | null>(null);

function normalizeProductBounties(productsList: Product[]): Product[] {
  return productsList.map((p) => {
    const minProductBounty = Math.ceil(p.priceInr * 0.05);
    if (!p.autoBounty || p.autoBounty < minProductBounty) {
      return { ...p, autoBounty: minProductBounty };
    }
    return p;
  });
}

type ToastFn = (type: Toast['type'], message: string) => void;

const recentSoldIncrements = new Map<string, number>();

function setProductSoldCount(products: Product[], productId: string, newSold: number): Product[] {
  return products.map((p) =>
    p.id === productId ? { ...p, soldCount: newSold } : p,
  );
}

// Stock deduction after an order insert is handled atomically by the
// BEFORE INSERT trigger on public.orders in Supabase Postgres. The client
// never writes stock itself — it re-fetches products (refetchProducts)
// so the trigger's per-variant deduction shows immediately.

async function syncSoldCountToSupabase(
  productId: string,
  qty: number,
  toast: ToastFn,
): Promise<number | null> {
  const now = Date.now();
  const last = recentSoldIncrements.get(productId);
  if (last && now - last < 3000) return null;
  recentSoldIncrements.set(productId, now);
  const safeQty = Math.max(1, Number(qty) || 1);
  const { data: currentProd, error: fetchError } = await supabase
    .from('products')
    .select('sold_count, price, auto_bounty')
    .eq('id', productId)
    .single();
  if (fetchError) return null;
  const currentCount = Number(currentProd?.sold_count ?? 0);
  const unitPrice = Number(currentProd?.price ?? 0);
  const unitBounty = Number(currentProd?.auto_bounty ?? 0);
  const newSold = currentCount + safeQty;
  const newGrossSales = newSold * unitPrice;
  const newBountiesPaid = newSold * unitBounty;
  const newNetRevenue = newGrossSales - newBountiesPaid;
  const { error } = await supabase
    .from('products')
    .update({
      sold_count: newSold,
      gross_sales: newGrossSales,
      bounties_paid: newBountiesPaid,
      net_revenue: newNetRevenue,
      updated_at: new Date().toISOString(),
    })
    .eq('id', productId);
  if (error) {
    toast('error', `[DB Sales Update Error]: ${error.message}`);
    return null;
  }
  return newSold;
}

type InsertOrderParams = {
  id: string;
  productId: string;
  productTitle: string;
  productImage?: string;
  brandName: string;
  brandId: string | null;
  buyerId: string | null;
  consumerEmail: string;
  unitPrice: number;
  quantity: number;
  productBounty: number;
  imageReviewBounty?: number;
  size?: string;
  color?: string;
  trackingNumber?: string;
  hasImageBounty?: boolean;
  isSyndicateOrder?: boolean;
  waveId?: string;
  syndicateTierUnlocked?: number;
  reviewStatus?: string;
  storeCreditUsed?: number;
  netCashPaid?: number;
  toast: ToastFn;
};

async function insertOrderToSupabase(params: InsertOrderParams): Promise<boolean> {
  const qty = Math.max(1, Number(params.quantity) || 1);
  const unitPrice = Number(params.unitPrice) || 0;
  const totalPrice = unitPrice * qty;
  const productBounty = Number(params.productBounty) || 0;
  const imageReviewBounty = Number(params.imageReviewBounty ?? 0) || 0;
  const totalBounty = (productBounty + imageReviewBounty) * qty;
  const payload = {
    id: params.id,
    product_id: String(params.productId),
    product_name: params.productTitle,
    product_title: params.productTitle,
    product_image: params.productImage || null,
    image_url: params.productImage || null,
    brand_name: params.brandName,
    buyer_id: params.buyerId ?? null,
    brand_id: params.brandId ?? null,
    wave_id: params.waveId ?? null,
    consumer_email: params.consumerEmail ?? null,
    user_id: resolveBuyerKey(params.consumerEmail, params.buyerId),
    quantity: qty,
    unit_price: unitPrice,
    total_price: totalPrice,
    status: 'processing',
    order_status: 'processing',
    delivery_status: 'processing',
    tracking_status: 'pending',
    tracking_number: params.trackingNumber || null,
    courier: null,
    is_shipped: false,
    product_bounty: productBounty,
    bounty_amount: totalBounty,
    syndicate_tier_unlocked: params.syndicateTierUnlocked ?? 1,
    has_image_bounty: Boolean(params.hasImageBounty),
    image_review_bounty: imageReviewBounty,
    image_escrow_held: Boolean(params.hasImageBounty),
    review_status: params.reviewStatus ?? 'none',
    escrow_status: 'locked',
    bounty_status: 'locked',
    is_delivered: false,
    is_disputed: false,
    dispute_status: 'none',
    size: params.size ?? null,
    color: params.color ?? null,
    store_credit_used: Number(params.storeCreditUsed ?? 0) || 0,
    net_cash_paid: params.netCashPaid != null ? Number(params.netCashPaid) : null,
    total_amount: params.netCashPaid != null ? Number(params.netCashPaid) : totalPrice,
    cashback: totalBounty,
    token_discount_used: Number(params.storeCreditUsed ?? 0) || 0,
    dispute_resolved: false,
  };
  const { error } = await supabase.from('orders').insert(payload);
  if (error) {
    params.toast('error', `[DB Order Error]: ${error.message} (${error.code ?? 'unknown'})`);
    return false;
  }
  return true;
}

async function syncOrderStatusToSupabase(
  orderId: string,
  update: Record<string, unknown>,
  toast: ToastFn,
): Promise<void> {
  if (!orderId) return;
  const { error } = await supabase.from('orders').update(update).eq('id', String(orderId));
  if (error) {
    toast('error', `[DB Order Sync Error]: ${error.message}`);
  }
}

async function syncDisputeToSupabase(
  orderId: string,
  reason: string,
  description: string,
  order: { productId: string; productTitle: string; brandName: string; consumerEmail: string; quantity?: number; priceInr: number; bountyAmount: number },
  toast: ToastFn,
): Promise<void> {
  if (!orderId) return;
  const initialMessages = [
    {
      id: `msg-${Date.now()}`,
      sender: 'buyer',
      text: description ? `${reason}: ${description}` : reason,
      timestamp: new Date().toISOString(),
    },
  ];
  await supabase.from('orders').update({
    status: 'disputed',
    order_status: 'disputed',
    delivery_status: 'disputed',
    is_disputed: true,
    dispute_status: 'open',
    dispute_reason: reason,
    dispute_description: description,
    dispute_messages: initialMessages,
    escrow_status: 'frozen',
    bounty_status: 'frozen',
    disputed_at: new Date().toISOString(),
    consumer_email: order.consumerEmail,
  }).eq('id', String(orderId));

  const { error } = await supabase.from('disputes').upsert({
    order_id: String(orderId),
    product_id: String(order.productId),
    product_name: order.productTitle,
    brand_name: order.brandName,
    consumer_email: order.consumerEmail,
    quantity: Number(order.quantity ?? 1),
    amount: Number(order.priceInr),
    bounty_amount: Number(order.bountyAmount),
    reason,
    description: description || '',
    status: 'open',
    messages: initialMessages,
    updated_at: new Date().toISOString(),
  }, { onConflict: 'order_id' });
  if (error) {
    toast('error', `[DB Dispute Upsert Error]: ${error.message}`);
  }
}

async function syncDisputeResolutionToSupabase(
  orderId: string,
  resolution: 'resolved_refunded' | 'resolved_completed' | 'resolved_reshipped' | 'resolved_released' | 'pickup_scheduled' | 'resolution_proposed' | 'open',
  brandResponse: string,
  toast: ToastFn,
  extraDisputeUpdates?: Record<string, unknown>,
  extraOrderUpdates?: Record<string, unknown>,
): Promise<void> {
  if (!orderId) return;
  const nowIso = new Date().toISOString();
    const orderUpdate: Record<string, unknown> = {
      dispute_status: resolution,
      brand_response: brandResponse,
      resolved_at: nowIso,
      updated_at: nowIso,
    };
    if (resolution === 'resolved_refunded') {
      orderUpdate.is_disputed = false;
      orderUpdate.status = 'refunded';
      orderUpdate.order_status = 'refunded';
      orderUpdate.delivery_status = 'refunded';
      orderUpdate.escrow_status = 'cancelled';
      orderUpdate.bounty_status = 'cancelled';
    } else if (resolution === 'resolved_reshipped') {
      orderUpdate.is_disputed = false;
      orderUpdate.dispute_resolved = true;
      orderUpdate.dispute_status = 'resolved_reshipped';
      orderUpdate.status = 'processing';
      orderUpdate.order_status = 'processing';
      orderUpdate.delivery_status = 'processing';
      orderUpdate.tracking_status = 'pending';
      orderUpdate.is_shipped = false;
      orderUpdate.is_delivered = false;
      orderUpdate.tracking_number = null;
      orderUpdate.courier = null;
      orderUpdate.shipped_at = null;
      orderUpdate.buyer_confirmed_delivery = false;
      orderUpdate.escrow_status = 'locked';
      orderUpdate.bounty_status = 'locked';
    } else if (resolution === 'resolved_released' || resolution === 'resolved_completed') {
      orderUpdate.is_disputed = false;
      orderUpdate.status = 'delivered';
      orderUpdate.order_status = 'delivered';
      orderUpdate.delivery_status = 'delivered';
      orderUpdate.is_delivered = true;
      orderUpdate.buyer_confirmed_delivery = true;
      orderUpdate.escrow_status = 'released';
      orderUpdate.bounty_status = 'released';
      orderUpdate.delivered_at = nowIso;
    } else if (resolution === 'pickup_scheduled') {
      orderUpdate.is_disputed = true;
      orderUpdate.status = 'disputed';
      orderUpdate.order_status = 'disputed';
      orderUpdate.delivery_status = 'disputed';
      orderUpdate.escrow_status = 'frozen';
      orderUpdate.bounty_status = 'frozen';
      orderUpdate.dispute_resolved = false;
    } else if (resolution === 'resolution_proposed') {
      orderUpdate.is_disputed = true;
      orderUpdate.status = 'disputed';
      orderUpdate.order_status = 'disputed';
      orderUpdate.delivery_status = 'disputed';
      orderUpdate.escrow_status = 'frozen';
      orderUpdate.bounty_status = 'frozen';
      orderUpdate.dispute_resolved = false;
    } else if (resolution === 'open') {
      orderUpdate.is_disputed = true;
      orderUpdate.status = 'disputed';
      orderUpdate.order_status = 'disputed';
      orderUpdate.delivery_status = 'disputed';
      orderUpdate.escrow_status = 'frozen';
      orderUpdate.bounty_status = 'frozen';
    }
    if (extraOrderUpdates) Object.assign(orderUpdate, extraOrderUpdates);
    const { error: orderError } = await supabase.from('orders').update(orderUpdate).eq('id', String(orderId));
    if (orderError) {
      console.error('[DB orders resolution update failed]:', orderError.message);
      toast('error', `Database update failed: ${orderError.message}`);
    }
    const disputeUpdate: Record<string, unknown> = {
      status: resolution,
      resolution: brandResponse,
      updated_at: nowIso,
    };
    if (resolution === 'resolved_reshipped') disputeUpdate.resolution_type = 'reship';
    if (extraDisputeUpdates) Object.assign(disputeUpdate, extraDisputeUpdates);
    const { data: updatedDisputes, error: disputeError } = await supabase.from('disputes')
      .update(disputeUpdate)
      .eq('order_id', String(orderId))
      .select('id');
    if (disputeError) {
      console.error('[DB disputes resolution update failed]:', disputeError.message);
      toast('error', `Database update failed: ${disputeError.message}`);
    } else if (!updatedDisputes || updatedDisputes.length === 0) {
      // No dispute row existed for this order yet — insert one instead of
      // silently updating zero rows.
      const { error: upsertError } = await supabase.from('disputes')
        .upsert(
          {
            order_id: String(orderId),
            reason: brandResponse || 'Dispute resolution',
            status: resolution,
            resolution: brandResponse,
            updated_at: nowIso,
          },
          { onConflict: 'order_id' },
        );
      if (upsertError) {
        console.error('[DB disputes resolution upsert failed]:', upsertError.message);
        toast('error', `Database update failed: ${upsertError.message}`);
      }
    }
}

async function syncDisputeMessagesToSupabase(
  orderId: string,
  messages: DisputeMessage[],
  toast: ToastFn,
): Promise<void> {
  if (!orderId) return;
  const serialized = messages.map((m) => ({
    id: m.id,
    sender: m.senderRole,
    text: m.text,
    timestamp: new Date(m.timestamp).toISOString(),
    images: m.images ?? [],
    senderName: m.senderName ?? null,
  }));
  await supabase.from('disputes')
    .update({ messages: serialized, updated_at: new Date().toISOString() })
    .eq('order_id', String(orderId));
  const { error } = await supabase.from('orders')
    .update({ dispute_messages: serialized })
    .eq('id', String(orderId));
  if (error) {
    toast('error', `[DB Dispute Message Sync Error]: ${error.message}`);
  }
}

function appendSystemMessage(existing: DisputeMessage[], text: string): DisputeMessage[] {
  const sysMsg: DisputeMessage = {
    id: `sys-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    senderRole: 'brand',
    text,
    timestamp: Date.now(),
  };
  return [...existing, sysMsg];
}

function deleteIntentsFromSupabase(intentIds: string[]): void {
  if (intentIds.length === 0) return;
  supabase
    .from('buyer_intents')
    .delete()
    .in('id', intentIds)
    .then();
}

// Strict intent-product matching for auto-closing an intent after a purchase:
// the trimmed query (min 2 chars) must genuinely describe the purchased
// product's title — every meaningful query word must appear in the title.
// "roller" matches "Roller Skates"; "skateboard" never does.
function intentMatchesProductTitle(query: string, productTitle: string): boolean {
  const q = String(query || '').trim().toLowerCase();
  if (q.length < 2) return false;
  const title = String(productTitle || '').toLowerCase();
  if (!title) return false;
  if (title.includes(q)) return true;
  const words = q.split(/\s+/).filter((w) => w.length >= 2);
  return words.length > 0 && words.every((w) => title.includes(w));
}

// Wipes every account-scoped slice of state. Used on sign-out and whenever a
// different user signs in, so no row from account A can ever be seen by
// account B. Public marketplace data (products, reviews, waves) is kept.
function userScopedReset(s: MarketState): MarketState {
  return {
    ...s,
    orders: [],
    dbOrders: [],
    intents: [],
    pitches: [],
    addresses: [],
    notifications: [],
    walletTransactions: [],
    walletTxns: [],
    brandTokens: [],
    disputes: [],
    dailyAnalytics: [],
    brandCredits: [],
    bagItems: [],
    salesAnalytics: [],
    campaigns: [],
    keywordAlerts: [],
  };
}

function loadState(): MarketState {
  if (typeof window === 'undefined') return DEFAULT_STATE;
  try {
    // Legacy unscoped caches could carry one account's data into another —
    // purge them; per-account caches are keyed by user id instead.
    window.localStorage.removeItem('syndicate_waves');
    window.localStorage.removeItem('shadowmarket_waves');
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* ignore */
  }
  return DEFAULT_STATE;
}

function makeId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function addOrderToActiveWave(waves: SyndicateWave[], orders: Order[], order: Order): { waves: SyndicateWave[]; orders: Order[]; upgradeTxs: WalletTransaction[] } {
  const wave = waves.find((candidate) => candidate.status === 'active' && candidate.productId === order.productId && Date.now() < candidate.startTime + candidate.durationMs);
  const allOrders = orders.some((o) => o.id === order.id) ? orders : [order, ...orders];
  if (!wave) return { waves, orders: allOrders, upgradeTxs: [] };
  const nextWaves = waves.map((candidate) => candidate.id === wave.id
    ? { ...candidate, orderIds: candidate.orderIds.includes(order.id) ? candidate.orderIds : [...candidate.orderIds, order.id] }
    : candidate);
  const updatedWave = nextWaves.find((candidate) => candidate.id === wave.id) ?? wave;
  const activeOrders = getActiveWaveOrders(updatedWave, allOrders);
  const tier = getCurrentWaveTier(updatedWave, activeOrders.length);
  const bounty = Math.round(updatedWave.productPrice * (tier.bountyPercent / 100));
  const now = Date.now();
  const upgradeTxs: WalletTransaction[] = [];
  const updatedOrders = allOrders.map((candidate) => {
    if (!updatedWave.orderIds.includes(candidate.id) || candidate.status === 'cancelled') return candidate;
    const previousBounty = candidate.productBounty ?? candidate.bountyAmount ?? 0;
    const delta = bounty - previousBounty;
    const isUpgrade = delta > 0 && previousBounty > 0;
    if (isUpgrade) {
      upgradeTxs.push({
        id: makeId(),
        type: 'SYNDICATE_BOUNTY_UPGRADE',
        amount: delta,
        description: `Wave Tier ${tier.tierNumber} Unlocked — +\u20b9${delta.toLocaleString('en-IN')} escrow boost on order #${candidate.id.slice(-6).toUpperCase()}`,
        timestamp: now,
        orderId: candidate.id,
        wallet: 'consumer',
        direction: 'credit',
        category: 'credit',
      });
    }
    const upgradeEntry = isUpgrade
      ? { fromBounty: previousBounty, toBounty: bounty, deltaAdded: delta, tierNumber: tier.tierNumber, timestamp: now }
      : null;
    return {
      ...candidate,
      isSyndicateOrder: true,
      waveId: updatedWave.id,
      productBounty: bounty,
      bountyAmount: bounty,
      bountyEscrow: bounty + (updatedWave.hasImageBounty ? updatedWave.imageBountyAmount : 0),
      hasImageBounty: updatedWave.hasImageBounty,
      imageReviewBounty: updatedWave.hasImageBounty ? updatedWave.imageBountyAmount : 0,
      imageEscrowHeld: updatedWave.hasImageBounty,
      syndicateTierUnlocked: tier.tierNumber,
      bountyUpgradeHistory: upgradeEntry
        ? [...(candidate.bountyUpgradeHistory ?? []), upgradeEntry]
        : (candidate.bountyUpgradeHistory ?? []),
    };
  });
  return { waves: nextWaves, orders: updatedOrders, upgradeTxs };
}

function reconcileWaveOrders(waves: SyndicateWave[], orders: Order[]): { waves: SyndicateWave[]; orders: Order[] } {
  let nextOrders = orders;
  const nextWaves = waves.map((wave) => {
    if (wave.status !== 'active') return wave;
    const activeOrders = getActiveWaveOrders(wave, nextOrders);
    const tier = getCurrentWaveTier(wave, activeOrders.length);
    const bounty = Math.round(wave.productPrice * (tier.bountyPercent / 100));
    nextOrders = nextOrders.map((order) => wave.orderIds.includes(order.id) && order.status !== 'cancelled' && order.status !== 'refunded'
      ? { ...order, productBounty: bounty, bountyAmount: bounty, bountyEscrow: bounty + (order.imageReviewBounty ?? 0) }
      : order);
    return wave;
  });
  return { waves: nextWaves, orders: nextOrders };
}

function applySyndicateClawback(
  waves: SyndicateWave[],
  orders: Order[],
  targetOrderId: string,
  reason: string,
): { orders: Order[]; waves: SyndicateWave[]; clawbackAmount: number; clawbackTx: WalletTransaction | null; clawbackNotification: AppNotification | null } {
  const targetOrder = orders.find((o) => o.id === targetOrderId);
  if (!targetOrder || !targetOrder.waveId) return { orders, waves, clawbackAmount: 0, clawbackTx: null, clawbackNotification: null };
  const targetWave = waves.find((w) => w.id === targetOrder.waveId);
  if (!targetWave || targetWave.status !== 'active') return { orders, waves, clawbackAmount: 0, clawbackTx: null, clawbackNotification: null };

  const now = Date.now();
  const remainingActive = orders.filter(
    (o) => o.id !== targetOrderId && targetWave.orderIds.includes(o.id) && o.status !== 'cancelled' && o.status !== 'refunded',
  );
  const newActiveCount = remainingActive.length;
  const sortedTiers = [...targetWave.tiers].sort((a, b) => b.thresholdUnits - a.thresholdUnits);
  const downgradedTier = sortedTiers.find((t) => newActiveCount >= t.thresholdUnits) ?? targetWave.tiers[0];
  const downgradedBountyAmount = Math.round(targetWave.productPrice * (downgradedTier.bountyPercent / 100));
  const previousTier = sortedTiers.find((t) => (targetOrder.syndicateTierUnlocked ?? 1) >= t.thresholdUnits) ?? targetWave.tiers[0];

  let totalClawback = 0;
  const updatedOrders = orders.map((o) => {
    if (o.id === targetOrderId) return o;
    if (!targetWave.orderIds.includes(o.id) || o.status === 'cancelled' || o.status === 'refunded') return o;
    const currentBounty = o.productBounty ?? o.bountyAmount ?? 0;
    const clawbackDelta = currentBounty - downgradedBountyAmount;
    if (clawbackDelta > 0) {
      totalClawback += clawbackDelta;
      return {
        ...o,
        productBounty: downgradedBountyAmount,
        bountyAmount: downgradedBountyAmount,
        bountyEscrow: downgradedBountyAmount + (o.imageReviewBounty ?? 0),
        syndicateTierUnlocked: downgradedTier.tierNumber,
        bountyUpgradeHistory: [
          ...(o.bountyUpgradeHistory ?? []),
          {
            fromBounty: currentBounty,
            toBounty: downgradedBountyAmount,
            deltaAdded: 0,
            deltaRemoved: clawbackDelta,
            tierNumber: downgradedTier.tierNumber,
            reason,
            timestamp: now,
          },
        ],
      };
    }
    return o;
  });

  if (totalClawback <= 0) return { orders: updatedOrders, waves, clawbackAmount: 0, clawbackTx: null, clawbackNotification: null };

  const clawbackTx: WalletTransaction = {
    id: makeId(),
    type: 'SYNDICATE_TIER_DOWNGRADE',
    amount: totalClawback,
    description: `Wave dropped to Tier ${downgradedTier.tierNumber} due to ${reason}. -₹${totalClawback.toLocaleString('en-IN')} adjusted from escrow.`,
    timestamp: now,
    orderId: targetOrderId,
    wallet: 'consumer',
    direction: 'debit',
    category: 'debit',
  };
  const clawbackNotification: AppNotification = {
    id: makeId(),
    consumerEmail: targetOrder.consumerEmail,
    type: 'order',
    title: 'Waves Tier Downgraded',
    description: `Wave tier dropped from T${previousTier.tierNumber} to T${downgradedTier.tierNumber} due to a ${reason.toLowerCase()}. ₹${totalClawback.toLocaleString('en-IN')} clawed back from escrow.`,
    link: '/consumer/orders',
    timestamp: now,
    read: false,
  };

  return { orders: updatedOrders, waves, clawbackAmount: totalClawback, clawbackTx, clawbackNotification };
}

const STATE_BROADCAST_CHANNEL = 'marketplace_state_sync';

export function MarketProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<MarketState>(loadState);
  const isExternalSync = useRef(false);
  const broadcastRef = useRef<BroadcastChannel | null>(null);
  const stateRef = useRef(state);
  stateRef.current = state;
  // Always-current copy of keywordAlerts so Realtime callbacks never read a
  // stale empty array.
  const keywordAlertsRef = useRef<KeywordAlert[]>([]);
  keywordAlertsRef.current = state.keywordAlerts;
  // Lets the atomic portal sign-in run the one-time hydration itself, since
  // its SIGNED_IN listener event is suppressed by the portal lock.
  const hydrateRef = useRef<((userId: string, email: string, isSuperAdmin?: boolean, metadataRole?: string | null) => Promise<void>) | null>(null);

  useEffect(() => {
    if (typeof window !== 'undefined' && 'BroadcastChannel' in window) {
      const channel = new BroadcastChannel(STATE_BROADCAST_CHANNEL);
      broadcastRef.current = channel;
    }
    return () => {
      broadcastRef.current?.close();
      broadcastRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (isExternalSync.current) {
      isExternalSync.current = false;
      return;
    }
    try {
      const { toasts, products: _products, intents: _intents, pitches: _pitches, ...persistable } = state;
      void toasts; void _products; void _intents; void _pitches;
      const uid = stateRef.current.authUser?.id ?? 'guest';
      window.localStorage.setItem(`${STORAGE_KEY}.u.${uid}`, JSON.stringify(persistable));
      broadcastRef.current?.postMessage({ type: 'state_updated', timestamp: Date.now() });
    } catch {
      /* ignore */
    }
  }, [state]);

  useEffect(() => {
    const syncFromStorage = () => {
      try {
        const raw = window.localStorage.getItem(`${STORAGE_KEY}.u.${stateRef.current.authUser?.id ?? 'guest'}`);
        if (!raw) return;
        const parsed = JSON.parse(raw) as Partial<MarketState>;
        isExternalSync.current = true;
        setState((s) => ({
          ...s,
          brandProfile: { ...s.brandProfile, ...(parsed.brandProfile ?? {}) },
          syndicateWaves: parsed.syndicateWaves ?? s.syndicateWaves,
          brandWallet: parsed.brandWallet ?? s.brandWallet,
          consumerWallet: parsed.consumerWallet ?? s.consumerWallet,
          walletTransactions: parsed.walletTransactions ?? s.walletTransactions,
          brandBountyPool: parsed.brandBountyPool ?? s.brandBountyPool,
          brandCredits: parsed.brandCredits ?? s.brandCredits,
          salesAnalytics: parsed.salesAnalytics ?? s.salesAnalytics,
          notifications: parsed.notifications ?? s.notifications,
          bagItems: (parsed as { bag?: typeof s.bagItems }).bag ?? s.bagItems,
          toasts: s.toasts,
        }));
      } catch {
        /* ignore */
      }
    };
    const onBroadcastMessage = (event: MessageEvent) => {
      if (event.data?.type === 'state_updated') syncFromStorage();
    };
    const channel = broadcastRef.current;
    channel?.addEventListener('message', onBroadcastMessage);
    window.addEventListener('storage', syncFromStorage);
    return () => {
      channel?.removeEventListener('message', onBroadcastMessage);
      window.removeEventListener('storage', syncFromStorage);
    };
  }, []);

  const resolverRef = useRef<((value: unknown) => void) | null>(null);
  useEffect(() => {
    if (resolverRef.current) {
      resolverRef.current(state);
      resolverRef.current = null;
    }
  }, [state]);

  // Per-account cache: on user change, wipe ALL account-scoped slices (so no
  // previous account's data can survive into the new session) and load only
  // THAT user's persisted bag. Runs before the scoped fetch effects below.
  useEffect(() => {
    const uid = state.authUser?.id ?? 'guest';
    let parsed: Partial<MarketState> | null = null;
    try {
      const raw = window.localStorage.getItem(`${STORAGE_KEY}.u.${uid}`);
      parsed = raw ? (JSON.parse(raw) as Partial<MarketState>) : null;
    } catch {
      /* ignore */
    }
    setState((s) => ({
      ...userScopedReset(s),
      bagItems: parsed?.bagItems ?? [],
    }));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.authUser?.id]);

  useEffect(() => {
    let mounted = true;
    const hydrateUser = async (userId: string, email: string, isSuperAdmin = false, metadataRole?: string | null) => {
      const [profileRes, allOrdersRes, ledgerRes] = await Promise.all([
        supabase.from('profiles').select('*').eq('id', userId).maybeSingle(),
        // Orders are scoped to THIS account: buyer-side (buyer_id + legacy
        // consumer_email key) and brand-side (brand_id), so both portals
        // hydrate the same way and no other account's orders enter state.
        supabase.from('orders').select('*').or(`buyer_id.eq.${userId},consumer_email.eq.${email},brand_id.eq.${userId}`).order('created_at', { ascending: false }),
        supabase.from('wallet_ledger').select('*').eq('user_id', userId).order('created_at', { ascending: false }),
      ]);
      if (!mounted) return;
      const profile = profileRes.data as DbProfile | null;
      // Authoritative role: profiles.role first, auth metadata only as fallback.
      const role: 'consumer' | 'brand' = normalizeAccountRole(profile?.role ?? null, metadataRole) ?? 'consumer';

      const buyerKey = resolveBuyerKey(email, userId);
      // Disputes merge onto orders: scope to this account's email plus the
      // order ids just fetched (covers disputes filed AGAINST this brand's
      // orders, not only disputes this account opened). Never send an empty
      // order_id.in.() to PostgREST.
      const fetchedOrderIds = ((allOrdersRes.data ?? []) as Record<string, unknown>[])
        .map((o) => String(o.id ?? ''))
        .filter(Boolean);
      const disputesFilter = fetchedOrderIds.length > 0
        ? `consumer_email.eq.${email},order_id.in.(${fetchedOrderIds.join(',')})`
        : `consumer_email.eq.${email}`;
      const [tokensRes, txnsRes, settingsRes, disputesRes, verificationsRes] = await Promise.all([
        // Superadmin oversees every brand's ledger — no buyer filter.
        isSuperAdmin
          ? supabase.from('brand_tokens').select('*').order('updated_at', { ascending: false })
          : supabase.from('brand_tokens').select('*').or(`consumer_email.eq.${buyerKey},consumer_email.eq.${email},user_id.eq.${userId}`).order('updated_at', { ascending: false }),
        // Wallet ledger rows belong to THIS account only.
        supabase.from('wallet_transactions').select('*').or(`consumer_email.eq.${buyerKey},consumer_email.eq.${email}`).order('created_at', { ascending: false }),
        supabase.from('brand_token_settings').select('*'),
        supabase.from('disputes').select('*').or(disputesFilter).order('created_at', { ascending: false }),
        supabase.from('brand_verifications').select('*'),
      ]);

      setState((s) => {
        const dbOrdersData = (allOrdersRes.data ?? []) as Record<string, unknown>[];
        const dbOrders = dbOrdersData.length > 0 ? dbOrdersData.map(normalizeDbOrder) : s.dbOrders;
        const disputesData = (disputesRes.data ?? []) as Record<string, unknown>[];
        const disputes = disputesData.length > 0 ? disputesData.map(normalizeDbDispute) : s.disputes;
        const disputeByOrderId = new Map<string, DisputeRow>();
        for (const d of disputes) disputeByOrderId.set(String(d.order_id), d);
        const derivedOrders = dbOrders.length > 0 ? dbOrders.map((db) => dbOrderToOrder(db, s.products, disputeByOrderId.get(String(db.id)))) : s.orders;
        return {
          ...s,
          authUser: { id: userId, email },
          isSuperAdmin,
          authProfile: profile,
          session: { role, email, isVerified: true },
          authLoading: false,
          consumerWallet: profile
            ? { lockedEscrow: Number(profile.pending_escrow_bounty), withdrawable: Number(profile.wallet_balance) }
            : s.consumerWallet,
          dbOrders,
          orders: derivedOrders,
          walletTransactions: ledgerRes.data && ledgerRes.data.length > 0
            ? ledgerRes.data.map((entry) => ({
                id: entry.id,
                type: entry.type as WalletTransaction['type'],
                amount: Number(entry.amount),
                description: entry.description,
                timestamp: new Date(entry.created_at).getTime(),
                orderId: entry.order_id ?? undefined,
                runningBalance: Number(entry.balance_after),
              }))
            : s.walletTransactions,
          brandTokens: (tokensRes.data ?? []).map((r) => normalizeDbBrandToken(r as Record<string, unknown>)),
          walletTxns: (txnsRes.data ?? []).map((r) => normalizeDbWalletTxn(r as Record<string, unknown>)),
          brandTokenSettings: normalizeTokenSettings(settingsRes.data),
          brandVerifications: verificationsRes
            ? Object.fromEntries((verificationsRes.data ?? []).map((v) => [String(v.brand_name), v.status as BrandStatus]))
            : s.brandVerifications,
          disputes,
        };
      });
    };
    hydrateRef.current = hydrateUser;

    supabase.auth.getSession().then(({ data: { session: sess } }) => {
      if (sess?.user) {
        const isSuperAdmin = sess.user.app_metadata?.role === 'superadmin';
        hydrateUser(sess.user.id, sess.user.email ?? '', isSuperAdmin, sess.user.user_metadata?.role);
      } else {
        if (mounted) setState((s) => ({ ...s, authLoading: false }));
      }
    });

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, sess) => {
      // While a portal sign-in is verifying the account's role, NO listener
      // may set user/session state or mount a dashboard — the atomic sign-in
      // decides the session's fate (commit or sign-out) and hydrates itself.
      if (isVerifyingPortalLogin()) return;
      (async () => {
        if (event === 'SIGNED_IN' && sess?.user) {
          // Keep authLoading true until profiles.role is fetched and validated,
          // so guards spin instead of flashing the wrong portal.
          setState((s) => ({ ...s, authLoading: true }));
          const isSuperAdmin = sess.user.app_metadata?.role === 'superadmin';
          await hydrateUser(sess.user.id, sess.user.email ?? '', isSuperAdmin, sess.user.user_metadata?.role);
        } else if (event === 'TOKEN_REFRESHED' && sess?.user && stateRef.current.authUser?.id !== sess.user.id) {
          // Keep authLoading true until profiles.role is fetched and validated,
          // so guards spin instead of flashing the wrong portal.
          setState((s) => ({ ...s, authLoading: true }));
          const isSuperAdmin = sess.user.app_metadata?.role === 'superadmin';
          await hydrateUser(sess.user.id, sess.user.email ?? '', isSuperAdmin, sess.user.user_metadata?.role);
        } else if (event === 'SIGNED_OUT') {
          if (!mounted) return;
          setState((s) => ({
            ...userScopedReset(s),
            authUser: null,
            isSuperAdmin: false,
            authProfile: null,
            session: { role: null, email: '', isVerified: false },
            authLoading: false,
          }));
        }
      })();
    });

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    const userId = state.authUser?.id;
    const email = state.authUser?.email ?? '';
    const superAdmin = state.isSuperAdmin;
    let isCurrent = true;

    const fetchCatalogData = async () => {
      // Public marketplace-wide data (all shoppers see it).
      const publicProducts = supabase.from('products').select('*').order('created_at', { ascending: false });
      const publicReviews = supabase.from('reviews').select('*').order('created_at', { ascending: false });

      // Account-scoped data — each signed-in account only ever loads its own rows.
      const scoped = (table: string, orParts: string[], order: string) => {
        if (superAdmin) return supabase.from(table).select('*').order(order, { ascending: false });
        if (!userId) return supabase.from(table).select('*').limit(0);
        return supabase.from(table).select('*').or(orParts.join(',')).order(order, { ascending: false });
      };

      // Buyer intents feed the brand Keyword Volume Inspector, so brand accounts
      // ALWAYS load the full marketplace intent feed (never filtered by buyer).
      // Consumers keep a strictly scoped fetch of their own intents.
      const accountRole = stateRef.current.session.role;
      const scopedIntents = accountRole === 'brand' && userId
        ? supabase.from('buyer_intents').select('*').order('created_at', { ascending: false })
        : scoped('buyer_intents', [`buyer_id.eq.${userId}`, `buyer_email.eq.${email}`], 'created_at');
      // Pitches serve both sides: offers targeted at this consumer (email) and
      // campaigns this brand sent (brand_id).
      const scopedPitches = scoped('pitches', [`consumer_email.eq.${email}`, `brand_id.eq.${userId}`], 'created_at');
      const scopedAddresses = scoped('addresses', [`user_id.eq.${userId}`, `consumer_email.eq.${email}`], 'created_at');
      // Orders span both portals: this buyer's purchases AND this brand's sales.
      const scopedOrders = scoped('orders', [`buyer_id.eq.${userId}`, `consumer_email.eq.${email}`, `brand_id.eq.${userId}`], 'created_at');

      const [productsRes, intentsRes, pitchesRes, addressesRes, ordersRes, reviewsRes] = await Promise.all([
        publicProducts,
        scopedIntents,
        scopedPitches,
        scopedAddresses,
        scopedOrders,
        publicReviews,
      ]);

      const dbOrdersRaw = ((ordersRes.data ?? []) as Record<string, unknown>[]).map(normalizeDbOrder);
      // Disputes merge onto orders — scope to this account's email plus this
      // account's own order ids (covers both buyer and seller sides). Never
      // send an empty order_id.in.() to PostgREST.
      const orderIds = dbOrdersRaw.map((o) => String(o.id)).filter(Boolean);
      const disputesRes = superAdmin
        ? await supabase.from('disputes').select('*').order('created_at', { ascending: false })
        : userId && email
          ? await supabase.from('disputes').select('*').or(
              orderIds.length > 0
                ? `consumer_email.eq.${email},order_id.in.(${orderIds.join(',')})`
                : `consumer_email.eq.${email}`,
            ).order('created_at', { ascending: false })
          : { data: [] as unknown[], error: null };

      const dailyAnalyticsRes = superAdmin
        ? await supabase.from('daily_analytics').select('*').order('analytics_date', { ascending: true })
        : await supabase.from('daily_analytics').select('*').order('analytics_date', { ascending: true });

      const ordersResErr = ordersRes.error as { message: string } | null;
      const addressesErr = addressesRes.error as { message: string } | null;
      const dailyAnalyticsErr = dailyAnalyticsRes.error as { message: string } | null;
      const disputesErr = (disputesRes as { error?: { message: string } | null }).error ?? null;
      if (ordersResErr) console.error('[DB Orders Fetch Error]:', ordersResErr.message);
      if (dailyAnalyticsErr) console.error('[DB daily_analytics fetch error]:', dailyAnalyticsErr.message);
      if (disputesErr) console.error('[DB disputes fetch error]:', disputesErr.message);
      if (addressesErr) console.error('[DB Fetch Error]:', addressesErr.message);

      if (!isCurrent) return;
      setState((s) => {
        const dbProducts = (productsRes.data ?? []) as Record<string, unknown>[];
        const dbIntents = (intentsRes.data ?? []) as Record<string, unknown>[];
        const dbPitches = (pitchesRes.data ?? []) as Record<string, unknown>[];

        const products = dbProducts.length > 0 ? normalizeProductBounties(dbProducts.map(normalizeDbProduct)) : s.products;
        const pitches = dbPitches.length > 0 ? dbPitches.map(normalizeDbPitch) : s.pitches;
        const dbAddresses = (addressesRes.data ?? []) as Record<string, unknown>[];
        const addresses = dbAddresses.length > 0 ? dbAddresses.map(normalizeDbAddress) : s.addresses;

        // Reviews live in public.reviews (public read). Merge DB rows with any
        // optimistic local reviews so both Feed and VIP paths see the same list.
        const dbReviewsData = (reviewsRes.data ?? []) as Record<string, unknown>[];
        const dbReviews = (dbReviewsData ?? []).map(normalizeDbReview);
        const reviews = dbReviews.length > 0
          ? [...dbReviews, ...s.reviews.filter((local) => !dbReviews.some((dr) => dr.id === local.id))]
          : s.reviews;

        const pitchesByIntent = new Map<string, Pitch[]>();
        for (const pitch of pitches) {
          const arr = pitchesByIntent.get(pitch.intentId) ?? [];
          arr.push(pitch);
          pitchesByIntent.set(pitch.intentId, arr);
        }
        for (const arr of pitchesByIntent.values()) {
          arr.sort((a, b) => (Number(b.isVip) - Number(a.isVip)) || (b.bountyAmount - a.bountyAmount));
        }

        const intents = dbIntents.length > 0
          ? dbIntents.map(normalizeDbIntent).map((i) => ({ ...i, pitches: pitchesByIntent.get(i.id) ?? [] }))
          : s.intents;

        const dbOrders = dbOrdersRaw.length > 0 ? dbOrdersRaw : s.dbOrders;
        const dailyAnalyticsData = (dailyAnalyticsRes.data ?? []) as Record<string, unknown>[];
        const allDailyAnalytics = dailyAnalyticsData.length > 0 ? dailyAnalyticsData.map(normalizeDbDailyAnalytics) : s.dailyAnalytics;
        // Analytics rows have no owner column — keep only rows for products
        // this brand owns (brand_id = user.id). Superadmin sees everything.
        const ownProductIds = new Set(products.filter((p) => p.brandId && p.brandId === userId).map((p) => String(p.id)));
        const dailyAnalytics = superAdmin
          ? allDailyAnalytics
          : allDailyAnalytics.filter((d) => ownProductIds.has(String(d.productId)));

        const disputesData = ((disputesRes as { data?: unknown[] }).data ?? []) as Record<string, unknown>[];
        const disputes = disputesData.length > 0 ? disputesData.map(normalizeDbDispute) : s.disputes;
        const disputeByOrderId = new Map<string, DisputeRow>();
        for (const d of disputes) disputeByOrderId.set(String(d.order_id), d);

        // Derive full Order[] from Supabase order rows so the consumer My Purchases view shows them.
        const derivedOrders = dbOrders.map((db) => dbOrderToOrder(db, products, disputeByOrderId.get(String(db.id))));
        const orders = derivedOrders.length > 0 ? mergeDisputesIntoOrders(derivedOrders, disputes) : s.orders;

        return { ...s, products, intents, pitches, addresses, dbOrders, dailyAnalytics, orders, disputes, reviews };
      });
    };
    fetchCatalogData();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.authUser?.id, state.isSuperAdmin]);

  // Re-fetches just the products table from Supabase (with variants and
  // variant_combinations) so per-variant stock updated by the Postgres
  // order trigger shows immediately across Feed, Product Detail, Bag and
  // VIP Pitches after a successful order insert.
  // Realtime: live VIP pitch deliveries for the signed-in consumer. Incoming
  // public.pitches rows are matched with the shared multi-field buyer
  // ownership check and merged into state immediately, so the notification
  // bell badge and a toast fire without waiting for a manual refresh.
  useEffect(() => {
    const userId = state.authUser?.id;
    const role = state.session.role;
    if (!userId || role !== 'consumer') return;

    const channel = supabase
      .channel(`consumer-pitches-${userId}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'pitches' },
        (payload) => {
          const row = payload.new as Record<string, unknown> | null;
          if (!row) return;
          const email = stateRef.current.authUser?.email ?? '';
          const myIntentIds = new Set(stateRef.current.intents.map((i) => i.id));
          if (!isPitchForBuyer(row, { userId, email, myIntentIds })) return;
          const normalized = normalizeDbPitch(row);
          const toastId = makeId();
          setState((s) => {
            const merged = s.pitches.some((p) => p.id === normalized.id)
              ? s.pitches.map((p) => (p.id === normalized.id ? { ...p, ...normalized } : p))
              : [normalized, ...s.pitches];
            return {
              ...s,
              pitches: merged,
              toasts: [
                ...s.toasts,
                {
                  id: toastId,
                  type: 'success' as const,
                  message: `New VIP Pitch from ${normalized.brandName}: ${normalized.productTitle} — ₹${normalized.bountyAmount.toLocaleString('en-IN')} flips`,
                },
              ],
            };
          });
          window.setTimeout(() => {
            setState((s) => ({ ...s, toasts: s.toasts.filter((t) => t.id !== toastId) }));
          }, 6000);
        },
      )
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'pitches' },
        (payload) => {
          const row = payload.new as Record<string, unknown> | null;
          if (!row) return;
          const email = stateRef.current.authUser?.email ?? '';
          const myIntentIds = new Set(stateRef.current.intents.map((i) => i.id));
          if (!isPitchForBuyer(row, { userId, email, myIntentIds })) return;
          const normalized = normalizeDbPitch(row);
          setState((s) => ({
            ...s,
            pitches: s.pitches.map((p) => (p.id === normalized.id ? { ...p, ...normalized } : p)),
          }));
        },
      );

    void channel.subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.authUser?.id, state.session.role]);

  // Realtime: live buyer intent INSERTs for signed-in brands. The incoming
  // public.buyer_intents row is merged into state immediately (dedupe by id)
  // and, when its keyword matches a saved keyword_alerts row, a live toast
  // fires alongside the Notification Bell badge — no manual refresh needed.
  useEffect(() => {
    const userId = state.authUser?.id;
    const role = state.session.role;
    if (!userId || role !== 'brand') return;

    const channel = supabase
      .channel(`brand-intent-alerts-${userId}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'buyer_intents' },
        (payload) => {
          const row = payload.new as Record<string, unknown> | null;
          if (!row) return;
          const normalized = normalizeDbIntent(row);
          const intentKw = getIntentKeyword(row).trim().toLowerCase();
          const matchedAlert = keywordAlertsRef.current.find((a) => {
            const alertKw = a.keyword.trim().toLowerCase();
            return (
              alertKw.length >= 2 &&
              intentKw.length >= 2 &&
              (intentKw.includes(alertKw) || alertKw.includes(intentKw))
            );
          });
          const toastId = matchedAlert ? makeId() : null;
          setState((s) => {
            const intents = s.intents.some((i) => i.id === normalized.id)
              ? s.intents.map((i) => (i.id === normalized.id ? { ...i, ...normalized } : i))
              : [normalized, ...s.intents];
            return {
              ...s,
              intents,
              toasts: toastId
                ? [
                    ...s.toasts,
                    {
                      id: toastId,
                      type: 'success' as const,
                      message: `Live Buyer Alert: Someone is looking for '${getIntentKeyword(row)}'!`,
                    },
                  ]
                : s.toasts,
            };
          });
          if (toastId) {
            window.setTimeout(() => {
              setState((s) => ({ ...s, toasts: s.toasts.filter((t) => t.id !== toastId) }));
            }, 6000);
          }
        },
      );

    void channel.subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.authUser?.id, state.session.role]);

  // Loads this brand's saved keyword alerts straight from public.keyword_alerts
  // (scoped by brand_id) so they survive page refreshes; resets to [] on
  // sign-out or user change. Brand Notification Bell and Demand Radar both
  // read this same shared array from context.
  useEffect(() => {
    const userId = state.authUser?.id;
    const role = state.session.role;
    if (!userId || role !== 'brand') {
      setState((s) => (s.keywordAlerts.length > 0 ? { ...s, keywordAlerts: [] } : s));
      return;
    }
    let cancelled = false;
    (async () => {
      const { data, error } = await supabase
        .from('keyword_alerts')
        .select('id, brand_id, keyword, created_at')
        .eq('brand_id', userId)
        .order('created_at', { ascending: false });
      if (cancelled || error) {
        if (error && !cancelled) console.error('[Keyword Alerts Load Error]:', error.message);
        return;
      }
      const rows = (data ?? []) as Record<string, unknown>[];
      if (cancelled) return;
      setState((s) => ({
        ...s,
        keywordAlerts: rows.map((r) => ({
          id: String(r.id),
          keyword: String(r.keyword ?? ''),
          createdAt: r.created_at ? new Date(r.created_at as string).getTime() : Date.now(),
        })),
      }));
    })();
    return () => {
      cancelled = true;
    };
  }, [state.authUser?.id, state.session.role]);

  // Re-fetches this brand's pitches straight from public.pitches (by
  // brand_id) so freshly dispatched campaigns appear immediately and survive
  // page refreshes without relying on local caches.
  const refetchBrandPitches = async (brandUserId: string): Promise<void> => {
    const { data, error } = await supabase
      .from('pitches')
      .select('*')
      .eq('brand_id', brandUserId)
      .order('created_at', { ascending: false });
    if (error) {
      console.error('[Brand Pitches Refetch Error]:', error.message);
      return;
    }
    const rows = (data ?? []) as Record<string, unknown>[];
    if (rows.length === 0) return;
    const normalized = rows.map(normalizeDbPitch);
    setState((s) => {
      const merged = [...normalized, ...s.pitches.filter(
        (p) => !normalized.some((n) => n.id === p.id),
      )];
      return { ...s, pitches: merged };
    });
  };

  const refetchProducts = async (): Promise<void> => {
    try {
      const { data, error } = await supabase
        .from('products')
        .select('*')
        .order('created_at', { ascending: false });
      if (error) {
        console.error('[Products Refetch Error]:', error.message);
        return;
      }
      const dbProducts = (data ?? []) as Record<string, unknown>[];
      if (dbProducts.length === 0) return;
      setState((s) => ({
        ...s,
        products: normalizeProductBounties(dbProducts.map(normalizeDbProduct)),
      }));
    } catch (e) {
      console.error('[Products Refetch Fatal]:', e);
    }
  };

  const value = useMemo<MarketContextValue>(() => {
    const signIn = (role: 'consumer' | 'brand', email: string) =>
      setState((s) => ({
        ...s,
        session: { role, email, isVerified: s.session.isVerified },
      }));

    const verifyConsumer = () =>
      setState((s) => ({ ...s, session: { ...s.session, isVerified: true } }));

    const signOut = () =>
      setState((s) => ({
        ...userScopedReset(s),
        session: { role: null, email: '', isVerified: false },
      }));

    const clearLocalAuthState = () =>
      setState((s) => ({
        ...userScopedReset(s),
        authUser: null,
        isSuperAdmin: false,
        authProfile: null,
        session: { role: null, email: '', isVerified: false },
        authLoading: false,
      }));

    const purgeCachedAuthKeys = () => {
      try {
        const lsKeysToRemove: string[] = [];
        for (let i = 0; i < window.localStorage.length; i++) {
          const k = window.localStorage.key(i);
          if (k && (k.startsWith('sb-') || k.includes('auth-token'))) lsKeysToRemove.push(k);
        }
        lsKeysToRemove.forEach((k) => window.localStorage.removeItem(k));
        for (let i = 0; i < window.sessionStorage.length; i++) {
          const k = window.sessionStorage.key(i);
          if (k && (k.startsWith('sb-') || k.includes('auth-token'))) lsKeysToRemove.push(k);
        }
        lsKeysToRemove.forEach((k) => {
          if (window.sessionStorage.getItem(k) !== null) window.sessionStorage.removeItem(k);
        });
      } catch {
        /* ignore */
      }
    };

    // Atomic portal sign-in: sets a module-level lock BEFORE touching Supabase
    // so the SIGNED_IN listener event can never mount a dashboard mid-check,
    // verifies profiles.role, and either commits hydration or fully wipes the
    // session — never both. Deliberately does NOT touch authLoading: flipping
    // the global flag unmounts the login screen mid-submit (the landing route
    // swaps it for a full-screen spinner), destroying the form's error state.
    // The form's own local spinner covers button feedback; authError lives in
    // context so the message survives any re-render.
    const supabaseSignIn = async (email: string, password: string, expectedPortalRole: 'consumer' | 'brand') => {
      setState((s) => (s.authError === null ? s : { ...s, authError: null }));
      setVerifyingPortalLogin(true);
      try {
        const { data, error: signInError } = await supabase.auth.signInWithPassword({ email, password });
        if (signInError || !data.user) {
          const friendly = normalizeSignInError(signInError?.message);
          setState((s) => ({ ...s, authError: friendly }));
          return { error: friendly, wrongPortal: null as 'consumer' | 'brand' | null };
        }
        const user = data.user;
        const { data: profileRes } = await supabase.from('profiles').select('role').eq('id', user.id).maybeSingle();
        const actualRole = normalizePortalRole((profileRes as { role?: string | null } | null)?.role ?? user.user_metadata?.role ?? null);
        if (actualRole !== expectedPortalRole) {
          // Wipe both server and local tokens, then clear every cached auth
          // state so no mismatched session can persist or rehydrate.
          try { await supabase.auth.signOut({ scope: 'local' }); } catch { /* ignore */ }
          try { await supabase.auth.signOut(); } catch { /* ignore */ }
          purgeCachedAuthKeys();
          clearLocalAuthState();
          const message = actualRole === 'brand'
            ? 'This email is registered as a Brand account. Please sign in from the Brand Portal.'
            : 'This email is registered as a Consumer account. Please sign in from the Consumer Portal.';
          setState((s) => ({ ...s, authError: message }));
          pushToast('error', message);
          return { error: message, wrongPortal: actualRole };
        }
        // Roles match: commit the session. The SIGNED_IN event was suppressed
        // by the lock, so run the one-time hydration here.
        const isSuperAdmin = user.app_metadata?.role === 'superadmin';
        await hydrateRef.current?.(user.id, user.email ?? '', isSuperAdmin, user.user_metadata?.role);
        return { error: null, wrongPortal: null };
      } catch (err) {
        const friendly = err instanceof Error && err.message ? err.message : 'Incorrect email or password.';
        setState((s) => ({ ...s, authError: friendly }));
        return { error: friendly, wrongPortal: null as 'consumer' | 'brand' | null };
      } finally {
        setVerifyingPortalLogin(false);
      }
    };

    const supabaseSignUp = async (email: string, password: string, displayName: string, role: 'consumer' | 'brand') => {
      const { error: signUpError } = await supabase.auth.signUp({
        email,
        password,
        options: { data: { display_name: displayName, role, initial_balance: 25000 } },
      });
      if (!signUpError) {
        // The auth trigger seeds a base profile row; make sure the brand's own
        // display/store name and role are persisted on it right after signup.
        const { data: signUpData } = await supabase.auth.getUser();
        const newUserId = signUpData?.user?.id;
        if (newUserId) {
          await supabase.from('profiles').upsert(
            {
              id: newUserId,
              role,
              display_name: displayName,
              ...(role === 'brand' ? { store_name: displayName } : {}),
            },
            { onConflict: 'id' },
          );
        }
      }
      return { error: signUpError ? signUpError.message : null };
    };

    const supabaseSignOut = async () => {
      await supabase.auth.signOut();
      setState((s) => ({
        ...userScopedReset(s),
        authUser: null,
        isSuperAdmin: false,
        authProfile: null,
        session: { role: null, email: '', isVerified: false },
        authLoading: false,
      }));
    };

    const addProduct = async (product: Omit<Product, 'id'>): Promise<{ error: string | null; product: Product | null }> => {
      const id = crypto.randomUUID();
      const minBounty = Math.ceil((product.priceInr || 0) * 0.05);
      const sanitized: Omit<Product, 'id'> = {
        ...product,
        autoBounty: Math.max(product.autoBounty ?? 0, minBounty),
        imageReviewBountyAmount:
          product.imageReviewBountyEnabled && product.imageReviewBountyAmount
            ? Math.max(20, Number(product.imageReviewBountyAmount) || 20)
            : product.imageReviewBountyEnabled
              ? 20
              : 0,
      };
      const keywords = enrichKeywords(sanitized);
      const newProduct: Product = { ...sanitized, id, keywords };
      const validBrandId =
        state.authUser?.id && state.authUser.id.length > 20 ? state.authUser.id : null;

      const finalImages = (sanitized.images ?? []).length > 0
        ? sanitized.images
        : ['https://images.unsplash.com/photo-1521572267360-ee0c2909d518?w=800'];

      const insertPayload = {
        id,
        name: sanitized.title || 'Untitled Product',
        description: sanitized.teaser ?? null,
        price: Number(sanitized.priceInr) || 0,
        original_price: Number(sanitized.priceInr) || 0,
        image_url: finalImages[0] ?? null,
        image_urls: finalImages,
        primary_image_index: sanitized.primaryImageIndex ?? 0,
        category: sanitized.category || 'General',
        subcategory: sanitized.subcategory ?? null,
        keywords,
        sizes: sanitized.sizes ?? [],
        colors: sanitized.colors ?? [],
        color_hex: sanitized.colorHex ?? {},
        auto_bounty: Number(sanitized.autoBounty) || 0,
        image_review_bounty_enabled: Boolean(sanitized.imageReviewBountyEnabled),
        image_review_bounty_amount: Number(sanitized.imageReviewBountyAmount ?? 0),
        is_draft: Boolean(sanitized.isDraft),
        brand_id: validBrandId,
        seller_id: validBrandId,
        user_id: validBrandId,
        brand_name: sanitized.brandName || 'Brand',
        variants: sanitized.variants ?? [],
        variant_combinations: sanitized.variants ?? [],
        stock_quantity: (sanitized.variants ?? []).reduce((sum: number, v: VariantStock) => sum + (Number(v.stock) || 0), 0) || (sanitized.stockQuantity ?? 0),
      };

      const { error } = await supabase.from('products').insert(insertPayload);

      if (error) {
        console.error('EXACT_PRODUCT_SAVE_ERROR:', error);
        const errMsg = error.message || error.details || error.hint || JSON.stringify(error);
        pushToast('error', `Failed to save product: ${errMsg} (${error.code ?? 'NO_CODE'})`);
        return { error: errMsg, product: null };
      }

      setState((s) => ({
        ...s,
        products: [{ ...newProduct, images: finalImages }, ...s.products],
      }));
      pushToast('success', 'Product created successfully!');
      return { error: null, product: { ...newProduct, images: finalImages } };
    };

    const removeProduct = async (productId: string) => {
      const { error } = await supabase.from('products').delete().eq('id', productId);
      if (error) {
        pushToast('error', 'Failed to delete product from database');
        return;
      }
      setState((s) => ({
        ...s,
        products: s.products.filter((p) => p.id !== productId),
      }));
      pushToast('success', 'Product deleted permanently');
    };

    const updateProduct = (productId: string, updates: Partial<Omit<Product, 'id'>>) => {
      let computedUpdates: Partial<Product> = {};
      setState((s) => {
        const product = s.products.find((p) => p.id === productId);
        if (!product) return s;
        const finalUpdates: Partial<Product> = { ...updates };
        const now = Date.now();
        const priceLocked = product.priceLastEditedAt !== undefined && now - product.priceLastEditedAt < PRICE_COOLDOWN_MS;
        const bountyLocked = product.bountyLastEditedAt !== undefined && now - product.bountyLastEditedAt < PRICE_COOLDOWN_MS;
        const priceIncreased = updates.priceInr !== undefined && updates.priceInr > product.priceInr;
        let systemAutoBountyIncrease = false;
        if (updates.priceInr !== undefined && updates.priceInr !== product.priceInr) {
          if (priceLocked) {
            finalUpdates.priceInr = product.priceInr;
          } else {
            const maxAllowed = Math.floor(product.priceInr * 1.20);
            finalUpdates.priceInr = Math.min(updates.priceInr, maxAllowed);
            finalUpdates.priceLastEditedAt = now;
            if (priceIncreased) finalUpdates.priceIncreasedAt = now;
          }
          const effectiveNewPrice = finalUpdates.priceInr ?? product.priceInr;
          const requiredMinBounty = Math.ceil(effectiveNewPrice * 0.05);
          if (priceIncreased && !priceLocked && product.autoBounty < requiredMinBounty) {
            finalUpdates.autoBounty = requiredMinBounty;
            systemAutoBountyIncrease = true;
          }
        }
        if (
          updates.autoBounty !== undefined &&
          updates.autoBounty !== product.autoBounty &&
          bountyLocked &&
          !systemAutoBountyIncrease
        ) {
          finalUpdates.autoBounty = product.autoBounty;
        }
        if (
          updates.autoBounty !== undefined &&
          updates.autoBounty !== product.autoBounty &&
          updates.autoBounty < product.autoBounty &&
          !bountyLocked &&
          !systemAutoBountyIncrease
        ) {
          const minAllowedBounty = Math.max(20, Math.ceil(product.autoBounty * 0.80));
          finalUpdates.autoBounty = Math.max(updates.autoBounty, minAllowedBounty);
          finalUpdates.bountyDecreasedAt = now;
        }
        if (
          updates.autoBounty !== undefined &&
          updates.autoBounty !== product.autoBounty &&
          !bountyLocked &&
          !systemAutoBountyIncrease
        ) {
          const minFivePct = Math.ceil((finalUpdates.priceInr ?? product.priceInr) * 0.05);
          if (updates.autoBounty < minFivePct) {
            finalUpdates.autoBounty = Math.max(minFivePct, product.autoBounty);
          }
          finalUpdates.bountyLastEditedAt = now;
        }
        if (updates.imageReviewBountyEnabled !== undefined) {
          const enabled = updates.imageReviewBountyEnabled;
          const incomingAmount =
            updates.imageReviewBountyAmount !== undefined
              ? Number(updates.imageReviewBountyAmount) || 0
              : product.imageReviewBountyAmount ?? 0;
          if (enabled) {
            finalUpdates.imageReviewBountyEnabled = true;
            finalUpdates.imageReviewBountyAmount = Math.max(20, incomingAmount || 20);
          } else {
            finalUpdates.imageReviewBountyEnabled = false;
            finalUpdates.imageReviewBountyAmount = 0;
          }
        } else if (
          updates.imageReviewBountyAmount !== undefined &&
          updates.imageReviewBountyAmount !== product.imageReviewBountyAmount &&
          !bountyLocked &&
          product.imageReviewBountyAmount !== undefined &&
          product.imageReviewBountyAmount > 0 &&
          updates.imageReviewBountyAmount < product.imageReviewBountyAmount
        ) {
          const minAllowed = Math.max(20, Math.ceil(product.imageReviewBountyAmount * 0.80));
          finalUpdates.imageReviewBountyAmount = Math.max(updates.imageReviewBountyAmount, minAllowed);
          finalUpdates.bountyDecreasedAt = Date.now();
        }
        computedUpdates = finalUpdates;
        return {
          ...s,
          products: s.products.map((p) =>
            p.id === productId ? { ...p, ...finalUpdates } : p,
          ),
        };
      });

      // Persist to Supabase by UUID
      const dbPayload: Record<string, unknown> = { updated_at: new Date().toISOString() };
      if (computedUpdates.title !== undefined) {
        dbPayload.name = computedUpdates.title;
      }
      if (computedUpdates.priceInr !== undefined) {
        dbPayload.price = Number(computedUpdates.priceInr) || 0;
      }
      if (computedUpdates.autoBounty !== undefined) {
        dbPayload.auto_bounty = Number(computedUpdates.autoBounty) || 0;
      }
      if (computedUpdates.stockQuantity !== undefined) {
        dbPayload.stock_quantity = Number(computedUpdates.stockQuantity) || 0;
      }
      if (computedUpdates.imageReviewBountyEnabled !== undefined) {
        dbPayload.image_review_bounty_enabled = Boolean(computedUpdates.imageReviewBountyEnabled);
      }
      if (computedUpdates.imageReviewBountyAmount !== undefined) {
        dbPayload.image_review_bounty_amount = Number(computedUpdates.imageReviewBountyAmount) || 0;
      }
      if (computedUpdates.images !== undefined) {
        dbPayload.image_urls = computedUpdates.images;
        dbPayload.image_url = computedUpdates.images[0] ?? null;
      }
      if (computedUpdates.primaryImageIndex !== undefined) {
        dbPayload.primary_image_index = computedUpdates.primaryImageIndex;
      }
      if (computedUpdates.variants !== undefined) {
        dbPayload.variants = computedUpdates.variants;
        dbPayload.variant_combinations = computedUpdates.variants;
        dbPayload.stock_quantity = (computedUpdates.variants as VariantStock[]).reduce(
          (sum, v) => sum + (Number(v.stock) || 0), 0,
        );
      }
      if (computedUpdates.sizes !== undefined) dbPayload.sizes = computedUpdates.sizes;
      if (computedUpdates.colors !== undefined) dbPayload.colors = computedUpdates.colors;
      if (computedUpdates.colorHex !== undefined) dbPayload.color_hex = computedUpdates.colorHex;
      if (computedUpdates.teaser !== undefined) dbPayload.description = computedUpdates.teaser;
      if (computedUpdates.subcategory !== undefined) dbPayload.subcategory = computedUpdates.subcategory;
      if (computedUpdates.keywords !== undefined) dbPayload.keywords = computedUpdates.keywords;
      if (computedUpdates.isDraft !== undefined) dbPayload.is_draft = computedUpdates.isDraft;

      if (Object.keys(dbPayload).length > 1) {
        supabase
          .from('products')
          .update(dbPayload)
          .eq('id', productId)
          .then(({ error }) => {
            if (error) {
              pushToast('error', `[DB Edit Error]: ${error.message} (${error.code || 'unknown'})`);
              return;
            }
            // Re-fetch from Supabase so Brand & Consumer views stay in sync
            supabase
              .from('products')
              .select('*')
              .eq('id', productId)
              .single()
              .then(({ data: refreshed, error: refreshErr }) => {
                if (refreshErr || !refreshed) return;
                setState((s) => ({
                  ...s,
                  products: s.products.map((p) =>
                    p.id === productId
                      ? { ...p, ...normalizeDbProduct(refreshed) }
                      : p,
                  ),
                }));
              });
          });
      }
    };

    const toggleImageReviewBounty = (productId: string, enabled: boolean, amount?: number) => {
      let finalAmount = 0;
      let bountyChanged = false;
      setState((s) => {
        const product = s.products.find((p) => p.id === productId);
        if (!product) return s;
        const now = Date.now();
        finalAmount = enabled ? Math.max(20, Number(amount) || product.imageReviewBountyAmount || 20) : 0;
        bountyChanged =
          enabled !== product.imageReviewBountyEnabled ||
          (enabled && finalAmount !== product.imageReviewBountyAmount);
        return {
          ...s,
          products: s.products.map((p) =>
            p.id === productId
              ? {
                  ...p,
                  imageReviewBountyEnabled: enabled,
                  imageReviewBountyAmount: enabled ? finalAmount : 0,
                  bountyLastEditedAt: bountyChanged ? now : p.bountyLastEditedAt,
                }
              : p,
          ),
        };
      });

      // Persist to Supabase by UUID
      supabase
        .from('products')
        .update({
          image_review_bounty_enabled: enabled,
          image_review_bounty_amount: enabled ? finalAmount : 0,
          updated_at: new Date().toISOString(),
        })
        .eq('id', productId)
        .then(({ error }) => {
          if (error) {
            pushToast('error', `[DB Edit Error]: ${error.message} (${error.code || 'unknown'})`);
            return;
          }
          supabase
            .from('products')
            .select('*')
            .eq('id', productId)
            .single()
            .then(({ data: refreshed, error: refreshErr }) => {
              if (refreshErr || !refreshed) return;
              setState((s) => ({
                ...s,
                products: s.products.map((p) =>
                  p.id === productId
                    ? { ...p, ...normalizeDbProduct(refreshed) }
                    : p,
                ),
              }));
            });
        });
    };

    const canSendPitchForProduct = (productId: string): boolean =>
      state.products.some((product) => product.id === productId);

    const removeIntent = async (intentId: string) => {
      const { error } = await supabase
        .from('buyer_intents')
        .delete()
        .eq('id', intentId);
      if (error) {
        pushToast('error', 'Could not delete intent from database');
        return;
      }
      setState((s) => ({
        ...s,
        intents: s.intents.filter((i) => i.id !== intentId),
      }));
      pushToast('success', 'Intent deleted');
    };

    const extendIntent = (intentId: string) => {
      const fixedExpiry = Date.now() + INTENT_TTL;
      supabase
        .from('buyer_intents')
        .update({
          expires_at: new Date(fixedExpiry).toISOString(),
          status: 'active',
        })
        .eq('id', intentId)
        .then(({ error }) => {
          if (error) pushToast('error', 'Failed to reset timer');
        });
      setState((s) => ({
        ...s,
        intents: s.intents.map((i) =>
          i.id === intentId
            ? { ...i, expiresAt: fixedExpiry, status: 'active' }
            : i,
        ),
      }));
      pushToast('success', 'Intent reset to 48 hours remaining');
    };

    const verifyBrand = (data?: {
      legalCorporateName?: string;
      trademarkId?: string;
      dunsNumber?: string;
    }) =>
      setState((s) => ({
        ...s,
        brandProfile: {
          ...s.brandProfile,
          isCorporateVerified: true,
          legalCorporateName:
            data?.legalCorporateName ?? s.brandProfile.legalCorporateName,
          trademarkId: data?.trademarkId ?? s.brandProfile.trademarkId,
          dunsNumber: data?.dunsNumber ?? s.brandProfile.dunsNumber,
          displayName:
            data?.legalCorporateName ?? s.brandProfile.displayName,
          middeskVerified: true,
        },
      }));

    const verifyGstin = (gstin: string) =>
      setState((s) => ({
        ...s,
        brandProfile: {
          ...s.brandProfile,
          gstin: gstin.toUpperCase(),
          gstinVerified: true,
        },
      }));

    const setMiddeskVerified = () =>
      setState((s) => ({
        ...s,
        brandProfile: {
          ...s.brandProfile,
          middeskVerified: true,
        },
      }));

    const connectStripe = (last4: string) =>
      setState((s) => ({
        ...s,
        brandProfile: {
          ...s.brandProfile,
          stripeConnected: true,
          stripeAccountLast4: last4,
        },
      }));

    const addCampaign = (campaign: Omit<Campaign, 'id' | 'createdAt'>) =>
      setState((s) => ({
        ...s,
        campaigns: [
          { ...campaign, id: makeId(), createdAt: Date.now() },
          ...s.campaigns,
        ],
      }));

    const removeCampaign = (campaignId: string) =>
      setState((s) => ({
        ...s,
        campaigns: s.campaigns.filter((c) => c.id !== campaignId),
      }));

    const launchVIPPitch = async (p: {
      intentId: string;
      productId: string;
      productTitle: string;
      brandName: string;
      productImage: string;
      originalPrice: number;
      bountyAmount: number;
      offeredSizes?: string[];
      offeredColors?: string[];
      durationHours?: number;
    }) => {
      const intent = state.intents.find((i) => i.id === p.intentId);
      if (!intent) return;
      const product = state.products.find((pr) => pr.id === p.productId);
      const baseBounty = product?.autoBounty || Math.ceil((product?.priceInr ?? p.originalPrice) * 0.05);
      const requiredMinBounty = Math.ceil(baseBounty * 1.20);
      const finalBounty = Math.max(requiredMinBounty, Number(p.bountyAmount) || requiredMinBounty);
      const snapshot = intent.productSnapshots?.find((sp) => sp.productId === p.productId);
      const baselinePrice = snapshot?.baselinePrice ?? p.originalPrice;
      const baselineBounty = snapshot?.baselineBounty ?? baseBounty;
      const hours = Number(p.durationHours) > 0 ? Number(p.durationHours) : 24;
      const expiresAtMs = Date.now() + hours * 60 * 60 * 1000;
      const expiresAtIso = new Date(expiresAtMs).toISOString();
      const pitchId = crypto.randomUUID();
      const newPitch: Pitch = {
        id: pitchId,
        intentId: p.intentId,
        brandId: state.authUser?.id ?? null,
        consumerEmail: intent.consumerEmail,
        productId: p.productId,
        productTitle: p.productTitle,
        brandName: p.brandName,
        productImage: p.productImage,
        originalPrice: baselinePrice,
        bountyAmount: finalBounty,
        status: 'active',
        createdAt: new Date().toISOString(),
        offeredPrice: baselinePrice,
        baselinePrice,
        baselineBounty,
        offeredSizes: p.offeredSizes ?? [],
        offeredColors: p.offeredColors ?? [],
        isVip: true,
        durationHours: hours,
        expiresAt: expiresAtMs,
      };
      const fullPayload = {
        id: pitchId,
        intent_id: p.intentId,
        brand_id: state.authUser?.id ?? null,
        brand_name: p.brandName,
        product_id: p.productId,
        product_title: p.productTitle,
        product_image: p.productImage,
        offer_price: baselinePrice,
        original_price: baselinePrice,
        bounty_amount: finalBounty,
        is_vip: true,
        stake_amount: finalBounty,
        offered_sizes: p.offeredSizes ?? [],
        offered_colors: p.offeredColors ?? [],
        status: 'active',
        consumer_email: intent.consumerEmail,
        baseline_price: baselinePrice,
        baseline_bounty: baselineBounty,
        duration_hours: hours,
        expires_at: expiresAtIso,
        campaign_status: 'active',
        consumer_id: intent.refUserId ?? null,
        recipient_id: intent.refUserId ?? null,
        target_user_id: intent.refUserId ?? null,
        buyer_email: intent.consumerEmail,
      };
      // If the deployment's pitches table lacks the extended columns, retry
      // with the base payload so the pitch is never silently lost.
      const basePayload = {
        id: fullPayload.id,
        intent_id: fullPayload.intent_id,
        brand_id: fullPayload.brand_id,
        brand_name: fullPayload.brand_name,
        product_id: fullPayload.product_id,
        product_title: fullPayload.product_title,
        product_image: fullPayload.product_image,
        offer_price: fullPayload.offer_price,
        original_price: fullPayload.original_price,
        bounty_amount: fullPayload.bounty_amount,
        is_vip: fullPayload.is_vip,
        stake_amount: fullPayload.stake_amount,
        offered_sizes: fullPayload.offered_sizes,
        offered_colors: fullPayload.offered_colors,
        status: fullPayload.status,
        consumer_email: fullPayload.consumer_email,
        baseline_price: fullPayload.baseline_price,
        baseline_bounty: fullPayload.baseline_bounty,
      };
      let insertRes = await supabase.from('pitches').insert(fullPayload);
      if (insertRes.error) {
        insertRes = await supabase.from('pitches').insert(basePayload);
      }
      const { error } = insertRes;
      if (error) {
        pushToast('error', `Failed to save pitch to cloud: ${error.message}`);
      } else if (state.authUser?.id) {
        await refetchBrandPitches(state.authUser.id);
      }
      setState((s) => ({
        ...s,
        pitches: [newPitch, ...s.pitches],
        intents: s.intents.map((i) =>
          i.id === p.intentId
            ? { ...i, pitches: [...(i.pitches ?? []), newPitch] }
            : i,
        ),
        notifications: [
          {
            id: makeId(),
            consumerEmail: intent.consumerEmail,
            type: 'intent' as const,
            title: 'New VIP Pitch Received',
            description: `${p.brandName} pitched ${p.productTitle} with ₹${baselineBounty} flips.`,
            link: `/consumer/intent/${p.intentId}`,
            timestamp: Date.now(),
            read: false,
          },
          ...s.notifications,
        ],
      }));
    };

    const acceptPitch = (pitchId: string) =>
      setState((s) => ({
        ...s,
        pitches: s.pitches.map((p) =>
          p.id === pitchId ? { ...p, status: 'accepted' as const } : p,
        ),
        intents: s.intents.map((i) =>
          i.pitches
            ? {
                ...i,
                pitches: i.pitches.map((p) =>
                  p.id === pitchId ? { ...p, status: 'accepted' as const } : p,
                ),
              }
            : i,
        ),
      }));

    const acceptPitchWithOrder = (pitchId: string, addressId?: string, selectedSize?: string, selectedColor?: string, appliedBrandCredit?: number) =>
      setState((s) => {
        const pitch = s.pitches.find((p) => p.id === pitchId);
        if (!pitch || pitch.status !== 'active' || (pitch.expiresAt && pitch.expiresAt <= Date.now())) return s;
        const product = s.products.find((p) => p.id === pitch.productId);
        const size = selectedSize ?? product?.sizes[0] ?? '';
        const color = selectedColor ?? product?.colors[0] ?? '';
        const orderId = crypto.randomUUID();
        const platformFee = Math.round(pitch.originalPrice * 0.05);
        const productBounty = pitch.bountyAmount;
        const imageReviewBounty = 0;
        const totalBounty = productBounty + imageReviewBounty;
        const brandNet = pitch.originalPrice - platformFee - totalBounty;
        const creditApplied = Math.max(0, Math.min(appliedBrandCredit ?? 0, pitch.originalPrice));
        const validCreditApplied = creditApplied;
        const netPaid = Math.max(0, pitch.originalPrice - validCreditApplied);
        const order: Order = {
          id: orderId,
          consumerEmail: pitch.consumerEmail,
          productId: pitch.productId,
          productTitle: pitch.productTitle,
          brandName: pitch.brandName,
          priceInr: pitch.originalPrice,
          bountyAmount: pitch.bountyAmount,
          size,
          color,
          selectedSize: size,
          selectedColor: color,
          image: pitch.productImage,
          trackingStatus: 'Placed',
          trackingNumber: '',
          timestamp: Date.now(),
          addressId,
          disputeStatus: 'resolved',
          priceAtPurchase: pitch.originalPrice,
          settlementStatus: 'pending',
          bountyEscrow: totalBounty,
          brandNetPayout: brandNet,
          platformFee,
          escrowStatus: 'locked',
          reviewStatus: 'pending_upload',
          bountyReleased: false,
          brandPayoutReleased: false,
          productBounty,
          imageReviewBounty,
          productBountyReleased: false,
          imageReviewBountyReleased: false,
          brandCreditApplied: validCreditApplied,
          netPaid,
        };
        const paymentTx: WalletTransaction = {
          id: makeId(),
          type: 'SANDBOX_PAYMENT',
          amount: netPaid,
          description: `Sandbox Instant Pay — Order #${orderId.slice(-6).toUpperCase()} (PAID)`,
          timestamp: Date.now(),
          orderId,
          wallet: 'consumer',
          direction: 'debit',
          category: 'debit',
          runningBalance: s.consumerWallet.withdrawable,
        };
        const creditTx: WalletTransaction | null = validCreditApplied > 0
          ? {
              id: makeId(),
              type: 'BRAND_CREDIT_REDEEMED',
              amount: validCreditApplied,
              description: `Applied ₹${validCreditApplied.toLocaleString('en-IN')} ${pitch.brandName} credit on Order #${orderId.slice(-6).toUpperCase()}`,
              timestamp: Date.now(),
              orderId,
              wallet: 'consumer',
              direction: 'debit',
              category: 'debit',
              runningBalance: s.consumerWallet.withdrawable,
            }
          : null;
        const updatedCredits = validCreditApplied > 0
          ? s.brandCredits
              .map((c) =>
                c.brandId === pitch.brandName
                  ? { ...c, amount: Math.max(0, c.amount - validCreditApplied), updatedAt: Date.now() }
                  : c,
              )
              .filter((c) => c.amount > 0)
          : s.brandCredits;
        const waveResult = addOrderToActiveWave(s.syndicateWaves, s.orders, order);
        const waveUpgradeDelta = waveResult.upgradeTxs.reduce((sum, t) => sum + t.amount, 0);
        const pitchProduct = s.products.find((p) => p.id === pitch.productId);
        void insertOrderToSupabase({
          id: orderId,
          productId: pitch.productId,
          productTitle: pitch.productTitle,
          productImage: pitch.productImage,
          brandName: pitch.brandName,
          brandId: pitchProduct?.brandId ?? null,
          buyerId: s.authUser?.id ?? null,
          consumerEmail: pitch.consumerEmail,
          unitPrice: pitch.originalPrice,
          quantity: 1,
          productBounty,
          imageReviewBounty,
          size,
          color,
          trackingNumber: order.trackingNumber,
          hasImageBounty: imageReviewBounty > 0,
          isSyndicateOrder: !!order.waveId,
          waveId: order.waveId,
          syndicateTierUnlocked: order.syndicateTierUnlocked,
          reviewStatus: order.reviewStatus,
          storeCreditUsed: validCreditApplied,
          netCashPaid: netPaid,
          toast: pushToast,
        });
        void refreshAllMarketData().then(() => {
          pushToast('success', 'Vault Sealed — Order Protected', 3500);
        });
        void refreshSyndicateWaves();
        void syncSoldCountToSupabase(pitch.productId, 1, pushToast).then((newSold) => {
          if (newSold != null) setState((s2) => ({ ...s2, products: setProductSoldCount(s2.products, pitch.productId, newSold) }));
        });
        void refetchProducts();
        const completedIntentIds: string[] = [];
        if (pitchProduct) {
          s.intents.forEach((i) => {
            if (i.status !== 'active' || i.consumerEmail !== pitch.consumerEmail) return;
            // Exact intent only: a pitch is tied to one intent — close that
            // row, never loosely-matched neighbors.
            if (i.id === pitch.intentId) {
              completedIntentIds.push(i.id);
              return;
            }
            const query = i.searchQuery.toLowerCase().trim();
            if (!query) return;
            const matches = intentMatchesProductTitle(query, pitchProduct.title);
            if (matches) completedIntentIds.push(i.id);
          });
        }
        deleteIntentsFromSupabase(completedIntentIds);
        return {
          ...s,
          pitches: s.pitches.map((p) =>
            p.id === pitchId ? { ...p, status: 'accepted' as const } : p,
          ),
          intents: s.intents.filter((i) => !completedIntentIds.includes(i.id)),
          orders: waveResult.orders,
          syndicateWaves: waveResult.waves,
          consumerWallet: {
            ...s.consumerWallet,
            lockedEscrow: s.consumerWallet.lockedEscrow + pitch.bountyAmount + waveUpgradeDelta,
          },
          brandCredits: updatedCredits,
          walletTransactions: [...waveResult.upgradeTxs, paymentTx, ...(creditTx ? [creditTx] : []), ...s.walletTransactions],
          notifications: [
            {
              id: makeId(),
              consumerEmail: pitch.consumerEmail,
              type: 'order' as const,
              title: 'VIP Pitch Order Placed',
              description: `${pitch.productTitle} — ₹${pitch.bountyAmount.toLocaleString('en-IN')} flip locked in escrow.`,
              link: '/consumer/orders',
              timestamp: Date.now(),
              read: false,
            },
            ...s.notifications,
          ],
        };
      });

    const declinePitch = (pitchId: string) =>
      setState((s) => ({
        ...s,
        pitches: s.pitches.map((p) =>
          p.id === pitchId ? { ...p, status: 'declined' as const } : p,
        ),
        intents: s.intents.map((i) =>
          i.pitches
            ? {
                ...i,
                pitches: i.pitches.map((p) =>
                  p.id === pitchId ? { ...p, status: 'declined' as const } : p,
                ),
              }
            : i,
        ),
      }));

    // Binding offers: pitches cannot be revoked before their timer expires.
    // Claimed pitches (orders) are never touched; expired rows are tombstoned
    // so every consumer account hides them.
    const expireVipPitch = async (pitchId: string): Promise<void> => {
      const { error } = await supabase
        .from('pitches')
        .update({ status: 'expired' })
        .eq('id', pitchId)
        .neq('status', 'accepted')
        .neq('status', 'claimed')
        .neq('status', 'ordered');
      if (error) {
        pushToast('error', `Could not mark pitch expired: ${error.message}`);
        return;
      }
      setState((s) => ({
        ...s,
        pitches: s.pitches.map((p) =>
          p.id === pitchId ? { ...p, status: 'expired' as const } : p,
        ),
      }));
    };

    const openDispute = (orderId: string, reason: string, evidenceImages: string[] = []) => {
      const order = state.orders.find((o) => o.id === orderId);
      if (order) {
        void syncDisputeToSupabase(orderId, reason, '', {
          productId: order.productId,
          productTitle: order.productTitle,
          brandName: order.brandName,
          consumerEmail: order.consumerEmail,
          quantity: order.quantity,
          priceInr: order.priceInr,
          bountyAmount: order.bountyAmount,
        }, pushToast).then(() => refreshDbOrders().then(() => refreshAllMarketData()));
      }
      setState((s) => {
        const existing = s.orders.find((o) => o.id === orderId);
        if (!existing || existing.disputeStatus === 'resolved_refunded_by_admin' || existing.disputeStatus === 'rejected_by_admin') return s;
        const now = Date.now();
        return {
          ...s,
          orders: s.orders.map((o) =>
            o.id === orderId
              ? {
                  ...o,
                  disputeStatus: 'open' as const,
                  disputeReason: reason,
                  disputeEvidenceImages: evidenceImages,
                  disputeOpenedAt: o.disputeOpenedAt ?? now,
                  escrowFrozen: true,
                  escrowStatus: 'disputed' as EscrowStatus,
                  status: 'shipped' as OrderStatus,
                  disputeMessages: [
                    ...(o.disputeMessages ?? []),
                    { id: makeId(), senderRole: 'consumer' as const, text: reason, timestamp: now },
                  ],
                }
              : o,
          ),
          notifications: [
            {
              id: makeId(),
              consumerEmail: existing.consumerEmail,
              type: 'dispute' as const,
              title: 'Dispute Filed',
              description: `Your dispute for order #${orderId.slice(-6).toUpperCase()} has been submitted. Funds are frozen during review.`,
              link: '/consumer/orders',
              timestamp: now,
              read: false,
            },
            ...s.notifications,
          ],
        };
      });
    };

    const raiseDispute = openDispute;

    const escalateDispute = (orderId: string) =>
      setState((s) => ({
        ...s,
        orders: s.orders.map((o) =>
          o.id === orderId && o.escrowFrozen
            ? { ...o, disputeStatus: 'escalated' as const, disputeEscalatedAt: Date.now() }
            : o,
        ),
      }));

    const addKeywordAlert = async (keyword: string) => {
      const trimmed = keyword.trim();
      if (!trimmed || !state.authUser?.id) return;
      const normalized = trimmed.toLowerCase();
      if (state.keywordAlerts.some((a) => a.keyword.toLowerCase() === normalized)) return;
      const { data, error } = await supabase
        .from('keyword_alerts')
        .insert({ brand_id: state.authUser.id, keyword: trimmed })
        .select()
        .single();
      if (error) {
        // Unique violation: the alert already exists — not a failure.
        if (error.code === '23505') return;
        pushToast('error', `Could not save keyword alert: ${error.message}`);
        return;
      }
      const row = data as Record<string, unknown> | null;
      if (!row) return;
      setState((s) => ({
        ...s,
        keywordAlerts: [
          { id: String(row.id), keyword: String(row.keyword), createdAt: row.created_at ? new Date(row.created_at as string).getTime() : Date.now() },
          ...s.keywordAlerts.filter((a) => a.keyword.toLowerCase() !== normalized),
        ],
      }));
    };

    const removeKeywordAlert = async (alertId: string) => {
      if (!state.authUser?.id) return;
      const { error } = await supabase
        .from('keyword_alerts')
        .delete()
        .eq('id', alertId)
        .eq('brand_id', state.authUser.id);
      if (error) {
        pushToast('error', `Could not delete keyword alert: ${error.message}`);
        return;
      }
      setState((s) => ({
        ...s,
        keywordAlerts: s.keywordAlerts.filter((a) => a.id !== alertId),
      }));
    };

    const markShipped = async (
      orderId: string,
      courier: Courier,
      trackingNumber: string,
    ) => {
      const trimmedTracking = trackingNumber.trim();
      if (!trimmedTracking) {
        pushToast('error', 'Enter a tracking number before marking the order shipped.');
        return;
      }
      if (!validateAwb(String(courier), trimmedTracking)) {
        pushToast('error', `Invalid ${String(courier)} tracking ID "${trimmedTracking}" — check the AWB format with your courier and try again.`);
        return;
      }
      const trackingUrl = getTrackingUrl(String(courier), trimmedTracking);
      const nowIso = new Date().toISOString();
      let updateError = (await supabase.from('orders').update({
        courier,
        tracking_number: trimmedTracking,
        tracking_url: trackingUrl,
        tracking_status: 'shipped',
        delivery_status: 'shipped',
        status: 'shipped',
        order_status: 'shipped',
        is_shipped: true,
        shipped_at: nowIso,
      }).eq('id', orderId)).error;
      // Older databases without the tracking_url column: retry without it —
      // the URL is rebuilt from courier + AWB at render time either way.
      if (updateError && /tracking_url/i.test(updateError.message)) {
        updateError = (await supabase.from('orders').update({
          courier,
          tracking_number: trimmedTracking,
          tracking_status: 'shipped',
          delivery_status: 'shipped',
          status: 'shipped',
          order_status: 'shipped',
          is_shipped: true,
          shipped_at: nowIso,
        }).eq('id', orderId)).error;
      }
      const error = updateError;
      if (error) {
        alert('Ship update failed: ' + error.message);
        return;
      }
      await refreshAllMarketData();
      setState((s) => ({
        ...s,
        orders: s.orders.map((o) =>
          o.id === orderId
            ? {
                ...o,
                courier,
                trackingNumber: trimmedTracking,
                trackingUrl: trackingUrl,
                trackingStatus: 'Dispatched',
              }
            : o,
        ),
        notifications: [
          {
            id: makeId(),
            consumerEmail: s.orders.find((o) => o.id === orderId)?.consumerEmail ?? '',
            type: 'order' as const,
            title: 'Order Dispatched',
            description: `Your order has been shipped via ${courier}. Tracking: ${trimmedTracking}`,
            link: '/consumer/orders',
            timestamp: Date.now(),
            read: false,
          },
          ...s.notifications,
        ],
      }));
    };

    const resolveDispute = (orderId: string) => {
        const order = state.orders.find((o) => o.id === orderId);
        if (order && (order.waveId || state.authUser)) {
          supabase
            .rpc('process_dispute_refund', { p_order_id: orderId })
            .then(({ error }) => {
              if (error) {
                pushToast('error', `Refund failed: ${error.message}`);
                return;
              }
              refetchUserState(state.authUser!.id);
              pushToast('success', 'Dispute resolved and refund processed.');
            });
        } else {
          void syncDisputeResolutionToSupabase(orderId, 'resolved_refunded', 'Refund processed after dispute resolution.', pushToast);
        }
      setState((s) => ({
        ...s,
        orders: s.orders.map((o) =>
          o.id === orderId
            ? {
                ...o,
                status: 'refunded' as OrderStatus,
                disputeStatus: 'resolved_refunded' as DisputeStatus,
                dispute_status: 'resolved_refunded',
                escrowFrozen: false,
                escrowStatus: 'refunded' as EscrowStatus,
                refunded: true,
              }
            : o,
        ),
      }));
    };

    const resolveDisputeByAdmin = (orderId: string, decision: AdminDisputeDecision, adminNotes: string) =>
      setState((s) => {
        const order = s.orders.find((o) => o.id === orderId);
        if (!order || !order.escrowFrozen) return s;
        const now = Date.now();
        const priceAtPurchase = order.priceAtPurchase ?? order.priceInr;
        const imageBountyStillLocked = (order.imageReviewBounty ?? 0) - (order.imageReviewBountyReleased ? (order.imageReviewBounty ?? 0) : 0);
        const remainingLockedBounty = order.productBountyReleased ? imageBountyStillLocked : (order.bountyEscrow ?? order.bountyAmount);
        const brandPayout = order.brandNetPayout ?? Math.max(0, priceAtPurchase - (order.bountyEscrow ?? order.bountyAmount) - (order.platformFee ?? 0));
        const platformFee = order.platformFee ?? Math.round(priceAtPurchase * 0.05);
        if (decision === 'force_refund') {
          const newWithdrawable = s.consumerWallet.withdrawable + priceAtPurchase;
          const tx: WalletTransaction = {
            id: makeId(),
            type: 'REFUND',
            amount: priceAtPurchase,
            description: `Admin approved refund for Order #${orderId.slice(-6).toUpperCase()}`,
            timestamp: now,
            orderId,
            wallet: 'consumer',
            runningBalance: newWithdrawable,
          };
          return {
            ...s,
            orders: s.orders.map((o) => o.id === orderId ? {
              ...o,
              disputeStatus: 'resolved_refunded_by_admin' as const,
              escrowFrozen: false,
              escrowStatus: 'refunded' as EscrowStatus,
              settlementStatus: 'refunded' as const,
              refunded: true,
              adminNotes,
            } : o),
            consumerWallet: {
              ...s.consumerWallet,
              lockedEscrow: Math.max(0, s.consumerWallet.lockedEscrow - remainingLockedBounty),
              withdrawable: s.consumerWallet.withdrawable + priceAtPurchase,
            },
            mainEscrowBalance: Math.max(0, s.mainEscrowBalance - priceAtPurchase),
            walletTransactions: [tx, ...s.walletTransactions],
          };
        }
        if (decision === 'force_replacement') {
          return {
            ...s,
            orders: s.orders.map((o) => o.id === orderId ? {
              ...o,
              disputeStatus: 'replacement_issued_by_admin' as const,
              disputeFrozen: true,
              adminNotes,
              returnTrackingDueAt: now + 3 * 24 * 60 * 60 * 1000,
              settlementStatus: 'replaced' as const,
            } : o),
          };
        }
        const newBrandBalance = s.brandWalletBalance + brandPayout;
        const txs: WalletTransaction[] = [
          { id: makeId(), type: 'brand_payout', amount: brandPayout, description: `Brand payout after rejected dispute for ${order.productTitle}`, timestamp: now, orderId, wallet: 'brand', direction: 'credit', category: 'credit', runningBalance: newBrandBalance },
          { id: makeId(), type: 'PLATFORM_FEE_DEDUCTION', amount: platformFee, description: `Platform 5% fee for Order #${orderId.slice(-6).toUpperCase()}`, timestamp: now, orderId, wallet: 'brand', direction: 'debit', category: 'debit', runningBalance: newBrandBalance },
        ];
        return {
          ...s,
          orders: s.orders.map((o) => o.id === orderId ? {
            ...o,
            disputeStatus: 'rejected_by_admin' as const,
            escrowFrozen: false,
            escrowStatus: 'released' as EscrowStatus,
            settlementStatus: 'settled' as const,
            brandPayoutReleased: true,
            adminNotes,
          } : o),
          consumerWallet: { ...s.consumerWallet, lockedEscrow: Math.max(0, s.consumerWallet.lockedEscrow - remainingLockedBounty), withdrawable: s.consumerWallet.withdrawable + remainingLockedBounty },
          brandWalletBalance: s.brandWalletBalance + brandPayout,
          platformRevenue: s.platformRevenue + platformFee,
          mainEscrowBalance: Math.max(0, s.mainEscrowBalance - priceAtPurchase),
          walletTransactions: [...txs, ...s.walletTransactions],
        };
      });

    const addDisputeMessage = (orderId: string, text: string, images?: string[]) =>
      setState((s) => {
        const updatedMessages: DisputeMessage[] = [];
        const updated = s.orders.map((o) => {
          if (o.id !== orderId) return o;
          if (o.disputeStatus === 'resolved') return o;
          const msg: DisputeMessage = {
            id: makeId(),
            senderRole: 'brand',
            senderName: o.brandName,
            text,
            images: images && images.length > 0 ? images : undefined,
            timestamp: Date.now(),
          };
          updatedMessages.push(msg);
          return { ...o, disputeMessages: [...(o.disputeMessages ?? []), msg] };
        });
        if (updatedMessages.length > 0) {
          const order = s.orders.find((o) => o.id === orderId);
          const allMessages = [...(order?.disputeMessages ?? []), ...updatedMessages];
          void syncDisputeMessagesToSupabase(orderId, allMessages, pushToast);
        }
        window.setTimeout(() => window.dispatchEvent(new Event('marketplace_state_updated')), 0);
        return { ...s, orders: updated };
      });

    const addConsumerDisputeMessage = (orderId: string, text: string, images?: string[]) =>
      setState((s) => {
        const updatedMessages: DisputeMessage[] = [];
        const updated = s.orders.map((o) => {
          if (o.id !== orderId) return o;
          if (o.disputeStatus === 'resolved') return o;
          const msg: DisputeMessage = {
            id: makeId(),
            senderRole: 'consumer',
            senderName: s.session.email,
            text,
            images: images && images.length > 0 ? images : undefined,
            timestamp: Date.now(),
          };
          updatedMessages.push(msg);
          return { ...o, disputeMessages: [...(o.disputeMessages ?? []), msg] };
        });
        if (updatedMessages.length > 0) {
          const order = s.orders.find((o) => o.id === orderId);
          const allMessages = [...(order?.disputeMessages ?? []), ...updatedMessages];
          void syncDisputeMessagesToSupabase(orderId, allMessages, pushToast);
        }
        window.setTimeout(() => window.dispatchEvent(new Event('marketplace_state_updated')), 0);
        return { ...s, orders: updated };
      });

    const addSuperAdminDisputeMessage = (orderId: string, text: string, images?: string[]) =>
      setState((s) => {
        const order = s.orders.find((o) => o.id === orderId);
        if (!order) return s;
        const msg: DisputeMessage = {
          id: makeId(),
          senderRole: 'superadmin',
          senderName: 'Platform Arbitration',
          text,
          images: images && images.length > 0 ? images : undefined,
          timestamp: Date.now(),
        };
        void syncDisputeMessagesToSupabase(orderId, [...(order.disputeMessages ?? []), msg], pushToast);
        window.setTimeout(() => window.dispatchEvent(new Event('marketplace_state_updated')), 0);
        return {
          ...s,
          orders: s.orders.map((o) =>
            o.id === orderId ? { ...o, disputeMessages: [...(o.disputeMessages ?? []), msg] } : o,
          ),
        };
      });

    const reshipOrder = (orderId: string, courier: Courier, trackingNumber: string) =>
      setState((s) => ({
        ...s,
        orders: s.orders.map((o) =>
          o.id === orderId
            ? {
                ...o,
                courier,
                trackingNumber,
                trackingStatus: 'Dispatched' as TrackingStatus,
                disputeStatus: 'resolved' as const,
                escrowFrozen: false,
                reshipped: true,
              }
            : o,
        ),
      }));

    const refundOrderFromBrand = (orderId: string) => {
      void syncDisputeResolutionToSupabase(orderId, 'resolved_refunded', 'Refund approved and inventory restocked.', pushToast)
        .then(() => refreshDbOrders().then(() => refreshAllMarketData()));
      setState((s) => {
        const order = s.orders.find((o) => o.id === orderId);
        if (!order) return s;
        const now = Date.now();
        const refundAmount = order.priceAtPurchase ?? order.priceInr;
        const remainingLockedBounty = order.productBountyReleased
          ? (order.imageReviewBounty ?? 0) - (order.imageReviewBountyReleased ? (order.imageReviewBounty ?? 0) : 0)
          : (order.bountyEscrow ?? order.bountyAmount);
        const newWithdrawable = s.consumerWallet.withdrawable + refundAmount;
        const tx: WalletTransaction = {
          id: makeId(),
          type: 'REFUND',
          amount: refundAmount,
          description: `Refund issued for Order #${order.id.slice(-6).toUpperCase()}`,
          timestamp: now,
          orderId: order.id,
          wallet: 'consumer',
          runningBalance: newWithdrawable,
        };
        const refundedOrders = s.orders.map((o) =>
          o.id === orderId
            ? {
                ...o,
                settlementStatus: 'refunded' as const,
                status: 'refunded' as OrderStatus,
                disputeStatus: 'resolved_refunded' as const,
                disputeFrozen: false,
                escrowFrozen: false,
                escrowStatus: 'refunded' as EscrowStatus,
                refunded: true,
              }
            : o,
        );
        const clawback = applySyndicateClawback(s.syndicateWaves, refundedOrders, orderId, 'DISPUTE_REFUND');
        const waveResult = reconcileWaveOrders(clawback.waves, clawback.orders);
        const extraTxs = clawback.clawbackTx ? [clawback.clawbackTx] : [];
        const extraNotifications = [clawback.clawbackNotification, ...(clawback.clawbackNotification ? [] : [])].filter(Boolean) as AppNotification[];
        return {
          ...s,
          orders: waveResult.orders,
          syndicateWaves: waveResult.waves,
          consumerWallet: {
            ...s.consumerWallet,
            lockedEscrow: Math.max(0, s.consumerWallet.lockedEscrow - remainingLockedBounty - clawback.clawbackAmount),
            withdrawable: newWithdrawable,
          },
          mainEscrowBalance: Math.max(0, s.mainEscrowBalance - refundAmount),
          walletTransactions: [...extraTxs, tx, ...s.walletTransactions],
          notifications: [
            ...extraNotifications,
            {
              id: makeId(),
              consumerEmail: order.consumerEmail,
              type: 'dispute' as const,
              title: 'Refund Issued',
              description: `₹${refundAmount.toLocaleString('en-IN')} refunded to your wallet for Order #${order.id.slice(-6).toUpperCase()}.`,
              link: '/consumer/orders',
              timestamp: now,
              read: false,
            },
            ...s.notifications,
          ],
        };
      });
    };

    const reshipOrderFromBrand = (
      orderId: string,
      details: {
        carrier: string;
        trackingNumber: string;
        estimatedDelivery?: number;
        returnOldItemRequired?: boolean;
      },
    ) => {
      void syncDisputeResolutionToSupabase(orderId, 'resolved_reshipped', `Doorstep Replacement Dispatched via ${details.carrier}. Tracking: ${details.trackingNumber}.`, pushToast, {}, { tracking_number: details.trackingNumber, shipped_at: new Date().toISOString() })
        .then(() => refreshDbOrders().then(() => refreshAllMarketData()));
      void syncDisputeMessagesToSupabase(orderId, appendSystemMessage([], `🔄 Doorstep Replacement Dispatched. Courier will collect defective unit at delivery. Escrow remains protected until you confirm delivery.`), pushToast);
      setState((s) => {
        const order = s.orders.find((o) => o.id === orderId);
        if (!order) return s;
        const now = Date.now();
        const timeline: TrackingTimelineStage[] = [
          { status: 'Replacement Shipped', time: now, location: 'Brand Hub' },
        ];
        const sysMsg: DisputeMessage = {
          id: `sys-${now}-${Math.random().toString(36).slice(2, 6)}`,
          senderRole: 'brand',
          text: `🔄 Doorstep Replacement Dispatched. Courier will collect defective unit at delivery. Escrow remains protected until you confirm delivery.`,
          timestamp: now,
        };
        return {
          ...s,
          orders: s.orders.map((o) =>
            o.id === orderId
              ? {
                  ...o,
                  status: 'shipped' as OrderStatus,
                  trackingStatus: 'Dispatched' as TrackingStatus,
                  isReshipped: true,
                  trackingNumber: details.trackingNumber,
                  carrier: details.carrier,
                  courier: (['BlueDart', 'Delhivery', 'DTDC', 'FedEx'].includes(details.carrier) ? details.carrier : 'BlueDart') as Courier,
                  estimatedDelivery: details.estimatedDelivery,
                  returnOldItemRequired: details.returnOldItemRequired ?? false,
                  trackingTimeline: timeline,
                  disputeStatus: 'resolved_reshipped' as const,
                  dispute_status: 'resolved_reshipped',
                  isDelivered: false,
                  deliveredAt: undefined,
                  disputeFrozen: false,
                  escrowFrozen: false,
                  escrowStatus: 'locked' as EscrowStatus,
                  reshipped: true,
                  disputeMessages: [...(o.disputeMessages ?? []), sysMsg],
                }
              : o,
          ),
          notifications: [
            {
              id: makeId(),
              consumerEmail: order.consumerEmail,
              type: 'order' as const,
              title: 'Replacement Dispatched',
              description: `A replacement for Order #${order.id.slice(-6).toUpperCase()} has been shipped via ${details.carrier}. Tracking: ${details.trackingNumber}`,
              link: '/consumer/orders',
              timestamp: now,
              read: false,
            },
            ...s.notifications,
          ],
        };
      });
    };

    const fullRefundOrder = (orderId: string) =>
      setState((s) => {
        const order = s.orders.find((o) => o.id === orderId);
        if (!order) return s;
        const now = Date.now();
        const refundAmount = order.priceAtPurchase ?? order.priceInr;
        const remainingLockedBounty = order.productBountyReleased
          ? (order.imageReviewBounty ?? 0) - (order.imageReviewBountyReleased ? (order.imageReviewBounty ?? 0) : 0)
          : (order.bountyEscrow ?? order.bountyAmount);
        const refundedOrders = s.orders.map((o) =>
          o.id === orderId
            ? {
                ...o,
                status: 'refunded' as OrderStatus,
                disputeStatus: 'resolved_refunded' as const,
                dispute_status: 'resolved_refunded',
                escrowFrozen: false,
                escrowStatus: 'refunded' as EscrowStatus,
                refunded: true,
              }
            : o,
        );
        const clawback = applySyndicateClawback(s.syndicateWaves, refundedOrders, orderId, 'FULL_REFUND');
        const waveResult = reconcileWaveOrders(clawback.waves, clawback.orders);
        const extraTxs = clawback.clawbackTx ? [clawback.clawbackTx] : [];
        const extraNotifications = clawback.clawbackNotification ? [clawback.clawbackNotification] : [];
        return {
          ...s,
          orders: waveResult.orders,
          syndicateWaves: waveResult.waves,
          consumerWallet: {
            ...s.consumerWallet,
            lockedEscrow: Math.max(0, s.consumerWallet.lockedEscrow - remainingLockedBounty - clawback.clawbackAmount),
            withdrawable: s.consumerWallet.withdrawable + refundAmount,
          },
          mainEscrowBalance: Math.max(0, s.mainEscrowBalance - refundAmount),
          walletTransactions: [...extraTxs, ...s.walletTransactions],
          notifications: [
            ...extraNotifications,
            {
              id: makeId(),
              consumerEmail: order.consumerEmail,
              type: 'dispute' as const,
              title: 'Full Refund Processed',
              description: `₹${refundAmount.toLocaleString('en-IN')} refunded to your wallet for Order #${order.id.slice(-6).toUpperCase()}.`,
              link: '/consumer/orders',
              timestamp: now,
              read: false,
            },
            ...s.notifications,
          ],
        };
      });

    const addToBag = (item: Omit<BagItem, 'id'>) =>
      setState((s) => ({
        ...s,
        bagItems: [...s.bagItems, { ...item, id: makeId() }],
      }));

    const removeFromBag = (itemId: string) =>
      setState((s) => ({
        ...s, bagItems: s.bagItems.filter((b) => b.id !== itemId),
      }));

    const updateBagQuantity = (itemId: string, qty: number) =>
      setState((s) => ({
        ...s, bagItems: s.bagItems.map((b) =>
          b.id === itemId ? { ...b, quantity: Math.max(1, qty) } : b,
        ),
      }));

    const clearBag = () =>
      setState((s) => ({ ...s, bagItems: [] }));

    const checkoutBag = async (addressId: string, appliedBrandCredits?: Record<string, number>): Promise<CheckoutBagResult> => {
      const failedItems: CheckoutBagFailedItem[] = [];
      const succeededItemIds: string[] = [];
      const items = stateRef.current.bagItems;
      if (items.length === 0) return { succeededItemIds, failedItems };

      // Re-fetch live product stock and validate EVERY item's variant before
      // placing any order — abort the whole checkout if any item falls short.
      const liveStockByProductId = new Map<string, ProductRowLike>();
      for (const item of items) {
        if (liveStockByProductId.has(item.productId)) continue;
        const { data, error } = await supabase
          .from('products')
          .select('stock_quantity, variants, variant_combinations')
          .eq('id', item.productId)
          .maybeSingle();
        if (error || !data) {
          failedItems.push({ itemId: item.id, productTitle: item.productTitle, size: item.size, color: item.color, error: 'could not be verified against live stock' });
          continue;
        }
        liveStockByProductId.set(item.productId, data as ProductRowLike);
      }
      const outOfStock = items.filter((item) => {
        if (failedItems.some((f) => f.itemId === item.id)) return false;
        const live = liveStockByProductId.get(item.productId);
        if (!live) return false;
        return getVariantStock(live, item.size, item.color) < Math.max(1, Number(item.quantity) || 1);
      });
      if (failedItems.length > 0 || outOfStock.length > 0) {
        const firstOutOfStock = outOfStock[0];
        if (firstOutOfStock) {
          pushToast('error', `${firstOutOfStock.productTitle} (${firstOutOfStock.size} · ${firstOutOfStock.color}) no longer has enough stock. Please remove it or lower the quantity.`);
        } else {
          const firstUnverified = failedItems[0];
          if (firstUnverified) {
            pushToast('error', `Could not verify live stock for ${firstUnverified.productTitle}. Checkout was cancelled — no orders were placed.`);
          }
        }
        return { succeededItemIds, failedItems };
      }

      const creditMap = appliedBrandCredits ?? {};
      const placedOrderIdsByItemId: Array<{ itemId: string; orderId: string }> = [];
      const newOrders: Order[] = [];
      const newWalletTxs: WalletTransaction[] = [];
      const newSalesRecords: SalesRecord[] = [];
      const completedIntentIds: string[] = [];

      for (const item of items) {
        try {
          const qty = Math.max(1, Number(item.quantity) || 1);
          const unitPrice = item.priceInr;
          const linePrice = unitPrice * qty;
          const platformFee = Math.round(linePrice * 0.05);
          const activeWave = stateRef.current.syndicateWaves.find(
            (w) => w.status === 'active' && w.productId === item.productId && Date.now() < w.startTime + w.durationMs,
          );
          let unitProductBounty: number;
          let unitImageReviewBounty = 0;
          if (activeWave) {
            const existingCount = stateRef.current.orders.filter(
              (o) => activeWave.orderIds.includes(o.id) && o.status !== 'cancelled',
            ).length + newOrders.filter(
              (o) => o.waveId === activeWave.id && o.status !== 'cancelled',
            ).length;
            const projectedCount = existingCount + 1;
            const sortedTiers = [...activeWave.tiers].sort((a, b) => b.thresholdUnits - a.thresholdUnits);
            const projectedTier = sortedTiers.find((t) => projectedCount >= t.thresholdUnits) ?? activeWave.tiers[0];
            unitProductBounty = Math.round(unitPrice * (projectedTier.bountyPercent / 100));
            unitImageReviewBounty = activeWave.hasImageBounty ? activeWave.imageBountyAmount : Math.max(0, item.autoBounty - unitProductBounty);
          } else {
            unitProductBounty = Math.max(Math.round(unitPrice * 0.05), item.autoBounty);
            unitImageReviewBounty = Math.max(0, item.autoBounty - unitProductBounty);
          }
          const creditRecord = creditMap[item.brandName] ? stateRef.current.brandCredits.find((c) => c.brandId === item.brandName) : undefined;
          const creditApplied = creditRecord ? Math.min(creditMap[item.brandName] ?? 0, creditRecord.amount, linePrice) : 0;
          const netPaid = Math.max(0, linePrice - creditApplied);
          // Proportional bounty: cashback scales with net cash actually paid,
          // per order row, so 100% credit payment earns zero fresh cashback.
          const preCreditUnitBounty = unitProductBounty + unitImageReviewBounty;
          const bountyBreakdown = calculateNetCashBounty(linePrice, creditApplied, preCreditUnitBounty * qty);
          const bountyScale = preCreditUnitBounty > 0 ? bountyBreakdown.effectiveBounty / (preCreditUnitBounty * qty) : 0;
          const effUnitProductBounty = Math.round(unitProductBounty * bountyScale);
          const effUnitImageReviewBounty = Math.round(unitImageReviewBounty * bountyScale);
          const effProductBounty = effUnitProductBounty * qty;
          const effImageReviewBounty = effUnitImageReviewBounty * qty;
          const effTotalBounty = effProductBounty + effImageReviewBounty;
          const brandNet = linePrice - platformFee - effTotalBounty;
          const orderId = crypto.randomUUID();
          const order: Order = {
            id: orderId,
            consumerEmail: stateRef.current.session.email,
            productId: item.productId,
            productTitle: item.productTitle,
            brandName: item.brandName,
            priceInr: linePrice,
            bountyAmount: effProductBounty,
            size: item.size,
            color: item.color,
            image: item.image,
            trackingStatus: 'Placed' as const,
            trackingNumber: '',
            timestamp: Date.now(),
            addressId,
            disputeStatus: 'resolved' as const,
            priceAtPurchase: linePrice,
            settlementStatus: 'pending' as const,
            bountyEscrow: effTotalBounty,
            brandNetPayout: brandNet,
            platformFee,
            escrowStatus: 'locked' as const,
            reviewStatus: 'pending_upload' as ReviewStatus,
            bountyReleased: false,
            brandPayoutReleased: false,
            productBounty: effProductBounty,
            imageReviewBounty: effImageReviewBounty,
            productBountyReleased: false,
            imageReviewBountyReleased: false,
            brandCreditApplied: creditApplied,
            netPaid,
            quantity: qty,
            isSyndicateOrder: !!activeWave,
            waveId: activeWave?.id,
            hasImageBounty: activeWave?.hasImageBounty,
            imageEscrowHeld: activeWave?.hasImageBounty ?? false,
          };

          const product = stateRef.current.products.find((p) => p.id === item.productId);
          const ok = product ? await insertOrderToSupabase({
            id: order.id,
            productId: order.productId,
            productTitle: order.productTitle,
            brandName: order.brandName,
            brandId: product.brandId ?? null,
            buyerId: stateRef.current.authUser?.id ?? null,
            consumerEmail: order.consumerEmail,
            unitPrice: unitPrice,
            quantity: qty,
            productBounty: effUnitProductBounty,
            imageReviewBounty: effUnitImageReviewBounty,
            size: order.size,
            color: order.color,
            trackingNumber: order.trackingNumber,
            hasImageBounty: order.hasImageBounty,
            isSyndicateOrder: !!order.waveId,
            waveId: order.waveId,
            syndicateTierUnlocked: order.syndicateTierUnlocked,
            reviewStatus: order.reviewStatus,
            storeCreditUsed: order.brandCreditApplied ?? 0,
            netCashPaid: order.netPaid ?? order.priceInr,
            toast: pushToast,
          }) : false;

          if (!ok) {
            failedItems.push({ itemId: item.id, productTitle: item.productTitle, size: item.size, color: item.color, error: 'order could not be placed' });
            continue;
          }

          succeededItemIds.push(item.id);
          placedOrderIdsByItemId.push({ itemId: item.id, orderId });
          newOrders.push(order);
          void syncSoldCountToSupabase(order.productId, qty, pushToast).then((newSold) => {
            if (newSold != null) setState((s3) => ({ ...s3, products: setProductSoldCount(s3.products, order.productId, newSold) }));
          });

          const paymentTxs: WalletTransaction[] = [{
            id: makeId(),
            type: 'SANDBOX_PAYMENT' as const,
            amount: netPaid,
            description: `Sandbox Instant Pay — Order #${order.id.slice(-6).toUpperCase()} (PAID)`,
            timestamp: Date.now(),
            orderId: order.id,
            wallet: 'consumer' as const,
            direction: 'debit' as const,
            category: 'debit' as const,
            runningBalance: stateRef.current.consumerWallet.withdrawable,
          }];
          if (creditApplied > 0) {
            paymentTxs.push({
              id: makeId(),
              type: 'BRAND_CREDIT_REDEEMED' as const,
              amount: creditApplied,
              description: `Applied ₹${creditApplied.toLocaleString('en-IN')} ${item.brandName} credit on Order #${order.id.slice(-6).toUpperCase()}`,
              timestamp: Date.now(),
              orderId: order.id,
              wallet: 'consumer' as const,
              direction: 'debit' as const,
              category: 'debit' as const,
              runningBalance: stateRef.current.consumerWallet.withdrawable,
            });
          }
          newWalletTxs.push(...paymentTxs);
          newSalesRecords.push({
            id: makeId(),
            productId: order.productId,
            brandName: order.brandName,
            productTitle: order.productTitle,
            category: product?.category ?? '',
            salePrice: order.priceInr,
            bountyPaid: effProductBounty,
            buyerEmail: order.consumerEmail,
            timestamp: Date.now(),
            quantity: qty,
          });

          stateRef.current.intents.forEach((i) => {
            if (i.status !== 'active' || i.consumerEmail !== order.consumerEmail) return;
            const query = i.searchQuery.toLowerCase().trim();
            if (!query) return;
            const matches = !!product && intentMatchesProductTitle(query, product.title);
            if (matches && !completedIntentIds.includes(i.id)) completedIntentIds.push(i.id);
          });

          // Keep stateRef.current fresh so the next loop iteration (and the
          // wave-tier projection above) sees the orders placed so far.
          stateRef.current = {
            ...stateRef.current,
            orders: [order, ...stateRef.current.orders],
          };
        } catch (e) {
          failedItems.push({
            itemId: item.id,
            productTitle: item.productTitle,
            size: item.size,
            color: item.color,
            error: e instanceof Error ? e.message : 'unexpected checkout error',
          });
        }
      }

      if (succeededItemIds.length === 0) {
        return { succeededItemIds, failedItems };
      }

      const succeededOrders = newOrders;
      const totalBountyEscrow = succeededOrders.reduce((sum, o) => sum + (o.bountyEscrow ?? ((o.productBounty ?? 0) + (o.imageReviewBounty ?? 0))), 0);
      const totalPaid = succeededOrders.reduce((sum, o) => sum + (o.netPaid ?? o.priceInr), 0);
      const totalCreditApplied = succeededOrders.reduce((sum, o) => sum + (o.brandCreditApplied ?? 0), 0);

      const creditMapForDeduction = creditMap;
      setState((s) => {
        const updatedCredits = totalCreditApplied > 0
          ? s.brandCredits
              .map((c) => {
                const deducted = creditMapForDeduction[c.brandId] ?? 0;
                return deducted > 0
                  ? { ...c, amount: Math.max(0, c.amount - Math.min(deducted, c.amount)), updatedAt: Date.now() }
                  : c;
              })
              .filter((c) => c.amount > 0)
          : s.brandCredits;
        let waveOrders = [...succeededOrders, ...s.orders];
        let waveWaves = s.syndicateWaves;
        const allUpgradeTxs: WalletTransaction[] = [];
        for (const newOrder of succeededOrders) {
          const result = addOrderToActiveWave(waveWaves, waveOrders, newOrder);
          waveOrders = result.orders;
          waveWaves = result.waves;
          allUpgradeTxs.push(...result.upgradeTxs);
        }
        const upgradeDeltaTotal = allUpgradeTxs.reduce((sum, t) => sum + t.amount, 0);
        const succeededIdSet = new Set(succeededItemIds);
        return {
          ...s,
          orders: waveOrders,
          syndicateWaves: waveWaves,
          salesAnalytics: [...newSalesRecords, ...s.salesAnalytics],
          intents: s.intents.filter((i) => !completedIntentIds.includes(i.id)),
          consumerWallet: {
            ...s.consumerWallet,
            lockedEscrow: s.consumerWallet.lockedEscrow + totalBountyEscrow + upgradeDeltaTotal,
          },
          brandCredits: updatedCredits,
          bagItems: s.bagItems.filter((b) => !succeededIdSet.has(b.id)),
          mainEscrowBalance: s.mainEscrowBalance + totalPaid,
          walletTransactions: [...allUpgradeTxs, ...newWalletTxs, ...s.walletTransactions],
        };
      });

      deleteIntentsFromSupabase(completedIntentIds);
      void refetchProducts().then(() => {
        void refreshSyndicateWaves();
        void refreshDbOrders();
        void refreshAllMarketData();
      });

      return { succeededItemIds, failedItems };
    };

    const deleteSalesRecord = (recordId: string) =>
      setState((s) => ({
        ...s,
        salesAnalytics: s.salesAnalytics.filter((r) => r.id !== recordId),
      }));

    const addReview = async (review: Omit<Review, 'id' | 'timestamp'>): Promise<Review | null> => {
      const images = review.images ?? (review.image ? [review.image] : []);
      const { data, error } = await supabase
        .from('reviews')
        .insert({
          product_id: review.productId,
          consumer_email: review.consumerEmail,
          rating: review.rating,
          comment: review.comment,
          image_url: images[0] ?? null,
          image_urls: images.length > 0 ? images : null,
          bounty_claimed: review.bountyClaimed ?? false,
        })
        .select()
        .single();
      if (error) {
        console.error('Review insert error:', error);
        pushToast('error', error?.message || 'Failed to publish review');
        return null;
      }
      const dbImages: string[] = Array.isArray(data.image_urls) ? data.image_urls : (data.image_url ? [data.image_url] : []);
      const newReview: Review = {
        id: data.id,
        productId: data.product_id,
        consumerEmail: data.consumer_email,
        rating: data.rating,
        comment: data.comment,
        timestamp: new Date(data.created_at).getTime(),
        ...(dbImages.length > 0 ? { images: dbImages, image: dbImages[0] } : {}),
        ...(data.bounty_claimed ? { bountyClaimed: data.bounty_claimed } : {}),
      };
      setState((s) => ({
        ...s,
        reviews: [newReview, ...s.reviews],
      }));
      return newReview;
    };

    const pushToast = (type: Toast['type'], message: string, durationMs = 4000) => {
      const id = makeId();
      setState((s) => ({
        ...s,
        toasts: [...s.toasts, { id, type, message }],
      }));
      window.setTimeout(() => {
        setState((s) => ({
          ...s,
          toasts: s.toasts.filter((t) => t.id !== id),
        }));
      }, durationMs);
    };

    const dismissToast = (toastId: string) =>
      setState((s) => ({
        ...s,
        toasts: s.toasts.filter((t) => t.id !== toastId),
      }));

    const pushNotification = (
      n: Omit<AppNotification, 'id' | 'timestamp' | 'read' | 'consumerEmail'>,
    ) =>
      setState((s) => ({
        ...s,
        notifications: [
          {
            ...n,
            id: makeId(),
            consumerEmail: s.session.email,
            timestamp: Date.now(),
            read: false,
          },
          ...s.notifications,
        ],
      }));

    const markNotificationRead = (id: string) =>
      setState((s) => ({
        ...s,
        notifications: s.notifications.map((n) =>
          n.id === id ? { ...n, read: true } : n,
        ),
      }));

    const markAllNotificationsRead = () =>
      setState((s) => ({
        ...s,
        notifications: s.notifications.map((n) => ({ ...n, read: true })),
      }));

    const removeNotification = (id: string) =>
      setState((s) => ({
        ...s,
        notifications: s.notifications.filter((n) => n.id !== id),
      }));

    const addAddress = async (address: Omit<Address, 'id' | 'consumerEmail'>): Promise<Address> => {
      const isDefault = Boolean(address.isDefault);
      if (isDefault) {
        await supabase.from('addresses').update({ is_default: false }).neq('id', '00000000-0000-0000-0000-000000000000');
      }
      const payload = {
        label: address.addressType ?? 'Home',
        full_name: address.fullName,
        phone: address.phone ?? address.phoneNumber ?? '',
        address_line: `${address.houseNo ?? address.flatHouseNo ?? ''}, ${address.area ?? address.streetArea ?? ''}, ${address.landmark ?? ''}`.trim(),
        city: address.city,
        state: address.state,
        pincode: address.pincode,
        is_default: isDefault,
        consumer_email: state.session.email,
      };
      const { data, error } = await supabase
        .from('addresses')
        .insert(payload)
        .select()
        .single();
      if (error) {
        pushToast('error', `[DB Save Error]: ${error.message} (${error.code ?? 'unknown'})`);
        return address as Address;
      }
      const newAddr = normalizeDbAddress(data);
      setState((s) => {
        const isFirst = s.addresses.length === 0;
        const addresses = isFirst
          ? [{ ...newAddr, isDefault: true }]
          : isDefault
            ? [newAddr, ...s.addresses.map((a) => ({ ...a, isDefault: false }))]
            : [...s.addresses, newAddr];
        return { ...s, addresses };
      });
      return newAddr;
    };

    const updateAddress = async (addressId: string, updates: Partial<Omit<Address, 'id' | 'consumerEmail'>>) => {
      const payload: Record<string, unknown> = { updated_at: new Date().toISOString() };
      if (updates.fullName !== undefined) payload.full_name = updates.fullName;
      if (updates.phone !== undefined) payload.phone = updates.phone ?? updates.phoneNumber ?? '';
      if (updates.pincode !== undefined) payload.pincode = updates.pincode;
      if (updates.city !== undefined) payload.city = updates.city;
      if (updates.state !== undefined) payload.state = updates.state;
      if (updates.isDefault !== undefined) payload.is_default = Boolean(updates.isDefault);
      if (updates.houseNo !== undefined || updates.area !== undefined) {
        const existing = state.addresses.find((a) => a.id === addressId);
        payload.address_line = `${updates.houseNo ?? existing?.houseNo ?? ''}, ${updates.area ?? existing?.area ?? ''}, ${updates.landmark ?? existing?.landmark ?? ''}`.trim();
      }
      if (updates.isDefault === true) {
        await supabase.from('addresses').update({ is_default: false }).neq('id', addressId);
      }
      const { error: updateError } = await supabase.from('addresses').update(payload).eq('id', addressId);
      if (updateError) {
        pushToast('error', `[DB Update Error]: ${updateError.message} (${updateError.code ?? 'unknown'})`);
        return;
      }
      setState((s) => ({
        ...s,
        addresses: s.addresses.map((a) =>
          a.id === addressId ? { ...a, ...updates } : updates.isDefault === true ? { ...a, isDefault: false } : a,
        ),
      }));
    };

    const saveAddress = async (address: Omit<Address, 'id' | 'consumerEmail'> & { id?: string }): Promise<Address> => {
      if (address.id) {
        const existing = state.addresses.find((a) => a.id === address.id);
        if (existing) {
          await updateAddress(address.id, address);
          if (address.isDefault) {
            setState((s) => ({
              ...s,
              addresses: s.addresses.map((a) =>
                a.id === address.id ? { ...a, ...address } as Address : { ...a, isDefault: false },
              ),
            }));
          } else {
            setState((s) => ({
              ...s,
              addresses: s.addresses.map((a) =>
                a.id === address.id ? { ...a, ...address } as Address : a,
              ),
            }));
          }
          return { ...existing, ...address } as Address;
        }
      }
      return addAddress(address);
    };

    const removeAddress = async (addressId: string) => {
      const { error } = await supabase.from('addresses').delete().eq('id', addressId);
      if (error) {
        pushToast('error', `[DB Delete Error]: ${error.message} (${error.code ?? 'unknown'})`);
        return;
      }
      setState((s) => ({
        ...s,
        addresses: s.addresses.filter((a) => a.id !== addressId),
      }));
      pushToast('success', 'Address deleted from database');
    };

    const setDefaultAddress = async (addressId: string) => {
      const { error: clearError } = await supabase.from('addresses').update({ is_default: false }).neq('id', addressId);
      if (clearError) {
        pushToast('error', `[DB Error]: ${clearError.message} (${clearError.code ?? 'unknown'})`);
        return;
      }
      const { error: setError } = await supabase.from('addresses').update({ is_default: true }).eq('id', addressId);
      if (setError) {
        pushToast('error', `[DB Error]: ${setError.message} (${setError.code ?? 'unknown'})`);
        return;
      }
      setState((s) => ({
        ...s,
        addresses: s.addresses.map((a) => ({
          ...a,
          isDefault: a.id === addressId,
        })),
      }));
    };

    const addIntent = (
      intent: Omit<
        Intent,
        'id' | 'status' | 'createdAt' | 'consumerEmail' | 'expiresAt' | 'productSnapshots'
      >,
    ): Promise<Intent> => {
      const intentId = crypto.randomUUID();
      const matchingProducts = state.products.filter((p) =>
        p.keywords.some((k) => intent.searchQuery.toLowerCase().includes(k)) ||
        p.category.toLowerCase().includes(intent.searchQuery.toLowerCase()) ||
        p.title.toLowerCase().includes(intent.searchQuery.toLowerCase()),
      );
      const productSnapshots: IntentProductSnapshot[] = matchingProducts.map((p) => ({
        productId: p.id,
        baselinePrice: p.priceInr,
        baselineBounty: p.imageReviewBountyAmount ?? p.autoBounty ?? 0,
      }));
      const now = Date.now();
      const newIntent: Intent = {
        ...intent,
        id: intentId,
        consumerEmail: state.session.email,
        status: 'active',
        createdAt: now,
        expiresAt: now + INTENT_TTL,
        productSnapshots,
      };
      supabase
        .from('buyer_intents')
        .insert({
          id: intentId,
          title: intent.searchQuery,
          search_query: intent.searchQuery,
          query: intent.searchQuery,
          buyer_id: state.authUser?.id ?? null,
          buyer_email: state.session.email,
          status: 'active',
          created_at: new Date(now).toISOString(),
          expires_at: new Date(now + INTENT_TTL).toISOString(),
        })
        .then(({ error }) => {
          if (error) pushToast('error', `Failed to save intent to cloud: ${error.message}`);
        });
      return new Promise<Intent>((resolve) => {
        resolverRef.current = (next) => {
          const arr = (next as MarketState).intents;
          const confirmed = arr.find((i) => i.id === newIntent.id);
          resolve(confirmed ?? newIntent);
        };
        setState((s) => ({ ...s, intents: [newIntent, ...s.intents] }));
      });
    };

    const fulfillIntent = (
      intentId: string,
      product: Product,
      size: string,
      color: string,
      addressId?: string,
      appliedBrandCredit?: number,
      bountyOverride?: number,
    ) => {
      const activeWave = state.syndicateWaves.find(
        (w) => w.status === 'active' && w.productId === product.id && Date.now() < w.startTime + w.durationMs,
      );
      if (activeWave && state.authUser) {
        const hasImageBounty = Boolean(activeWave.hasImageBounty && Number(activeWave.imageBountyAmount) > 0);
        const imageBountyAmount = hasImageBounty ? Number(activeWave.imageBountyAmount) : 0;
        supabase
          .rpc('process_syndicate_order', {
            p_wave_id: activeWave.id,
            p_product_id: product.id,
            p_unit_price: product.priceInr,
            p_has_image_bounty: hasImageBounty,
            p_image_bounty_amount: imageBountyAmount,
          })
          .then(({ data, error }) => {
            if (error) {
              pushToast('error', `Order failed: ${error.message}`);
              return;
            }
            const rpcData = data as { bounty_locked: number; unlocked_tier: number } | null;
            const bountyEarned = Math.round(rpcData?.bounty_locked ?? 0);
            const tierUnlocked = rpcData?.unlocked_tier ?? 1;
            deleteIntentsFromSupabase([intentId]);
            setState((s2) => ({
              ...s2,
              intents: s2.intents.filter((i) => i.id !== intentId),
              consumerWallet: {
                ...s2.consumerWallet,
                lockedEscrow: s2.consumerWallet.lockedEscrow + bountyEarned + (hasImageBounty ? imageBountyAmount : 0),
              },
            }));
            const syndicateOrderId = crypto.randomUUID();
            void insertOrderToSupabase({
              id: syndicateOrderId,
              productId: product.id,
              productTitle: product.title,
              productImage: product.images[0] ?? '',
              brandName: product.brandName,
              brandId: product.brandId ?? null,
              buyerId: state.authUser?.id ?? null,
              consumerEmail: state.session.email,
              unitPrice: product.priceInr,
              quantity: 1,
              productBounty: bountyEarned,
              imageReviewBounty: hasImageBounty ? imageBountyAmount : 0,
              size,
              color,
              hasImageBounty,
              isSyndicateOrder: true,
              waveId: activeWave.id,
              syndicateTierUnlocked: tierUnlocked,
              reviewStatus: hasImageBounty ? 'pending' : 'none',
              toast: pushToast,
            }).then(() => {
              void refreshSyndicateWaves();
            });
            void syncSoldCountToSupabase(product.id, 1, pushToast).then((newSold) => {
              if (newSold != null) setState((s3) => ({ ...s3, products: setProductSoldCount(s3.products, product.id, newSold) }));
            });
            void refetchProducts();
            refetchUserState(state.authUser!.id);
            pushToast('success', `Purchase complete! \u20b9${bountyEarned.toLocaleString('en-IN')} locked in escrow (Tier ${tierUnlocked} unlocked).`);
          });
        return;
      }
      setState((s) => {
        const intent = s.intents.find((i) => i.id === intentId);
        if (!intent || intent.status === 'fulfilled') return s;
        const validCreditApplied = Math.min(appliedBrandCredit ?? 0, product.priceInr);
        const netPaid = Math.max(0, product.priceInr - validCreditApplied);
        const record: SalesRecord = {
          id: makeId(),
          productId: product.id,
          brandName: product.brandName,
          productTitle: product.title,
          category: product.category,
          salePrice: product.priceInr,
          bountyPaid: product.autoBounty,
          buyerEmail: intent.consumerEmail,
          timestamp: Date.now(),
        };
        const platformFee = Math.round(product.priceInr * 0.05);
        const productBounty = bountyOverride != null
          ? Math.max(0, Math.round(bountyOverride))
          : Math.max(Math.round(product.priceInr * 0.05), product.autoBounty);
        const imageReviewBounty = bountyOverride != null ? 0 : Math.max(0, product.autoBounty - productBounty);
        const totalBounty = productBounty + imageReviewBounty;
        const brandNet = product.priceInr - platformFee - totalBounty;
        const order: Order = {
          id: crypto.randomUUID(),
          consumerEmail: intent.consumerEmail,
          productId: product.id,
          productTitle: product.title,
          brandName: product.brandName,
          priceInr: product.priceInr,
          bountyAmount: product.autoBounty,
          size,
          color,
          image: product.images[0] ?? '',
          trackingStatus: 'Placed',
          trackingNumber: '',
          timestamp: Date.now(),
          addressId,
          disputeStatus: 'resolved',
          priceAtPurchase: product.priceInr,
          settlementStatus: 'pending' as const,
          bountyEscrow: totalBounty,
          brandNetPayout: brandNet,
          platformFee,
          escrowStatus: 'locked' as EscrowStatus,
          reviewStatus: 'pending_upload' as ReviewStatus,
          bountyReleased: false,
          brandPayoutReleased: false,
          productBounty,
          imageReviewBounty,
          productBountyReleased: false,
          imageReviewBountyReleased: false,
          brandCreditApplied: validCreditApplied,
          netPaid,
        };
        const paymentTx: WalletTransaction = {
          id: makeId(),
          type: 'SANDBOX_PAYMENT',
          amount: netPaid,
          description: `Sandbox Instant Pay — Order #${order.id.slice(-6).toUpperCase()} (PAID)`,
          timestamp: Date.now(),
          orderId: order.id,
          wallet: 'consumer',
          direction: 'debit',
          category: 'debit',
          runningBalance: s.consumerWallet.withdrawable,
        };
        const creditTx: WalletTransaction | null = validCreditApplied > 0
          ? {
              id: makeId(),
              type: 'BRAND_CREDIT_REDEEMED',
              amount: validCreditApplied,
              description: `Applied ₹${validCreditApplied.toLocaleString('en-IN')} ${product.brandName} credit on Order #${order.id.slice(-6).toUpperCase()}`,
              timestamp: Date.now(),
              orderId: order.id,
              wallet: 'consumer',
              direction: 'debit',
              category: 'debit',
              runningBalance: s.consumerWallet.withdrawable,
            }
          : null;
        const updatedCredits = validCreditApplied > 0
          ? s.brandCredits
              .map((c) =>
                c.brandId === product.brandName
                  ? { ...c, amount: Math.max(0, c.amount - validCreditApplied), updatedAt: Date.now() }
                  : c,
              )
              .filter((c) => c.amount > 0)
          : s.brandCredits;
        const waveResult = addOrderToActiveWave(s.syndicateWaves, s.orders, order);
        const updatedOrder = waveResult.orders.find((o) => o.id === order.id) ?? order;
        const lockedBounty = updatedOrder.productBounty ?? updatedOrder.bountyAmount ?? product.autoBounty;
        const fulfillUpgradeDelta = waveResult.upgradeTxs.reduce((sum, t) => sum + t.amount, 0);
        void insertOrderToSupabase({
          id: order.id,
          productId: product.id,
          productTitle: product.title,
          productImage: product.images[0] ?? '',
          brandName: product.brandName,
          brandId: product.brandId ?? null,
          buyerId: s.authUser?.id ?? null,
          consumerEmail: intent.consumerEmail,
          unitPrice: product.priceInr,
          quantity: 1,
          productBounty,
          imageReviewBounty,
          size,
          color,
          trackingNumber: order.trackingNumber,
          hasImageBounty: false,
          isSyndicateOrder: !!order.waveId,
          waveId: order.waveId,
          reviewStatus: order.reviewStatus,
          storeCreditUsed: validCreditApplied,
          netCashPaid: netPaid,
          toast: pushToast,
        }).then(() => {
          void refreshAllMarketData().then(() => {
            pushToast('success', 'Vault Sealed — Order Protected', 3500);
          });
        });
        void syncSoldCountToSupabase(product.id, 1, pushToast).then((newSold) => {
          if (newSold != null) setState((s2) => ({ ...s2, products: setProductSoldCount(s2.products, product.id, newSold) }));
        });
        void refetchProducts();
        deleteIntentsFromSupabase([intentId]);
        return {
          ...s,
          intents: s.intents.filter((i) => i.id !== intentId),
          syndicateWaves: waveResult.waves,
          consumerWallet: {
            ...s.consumerWallet,
            lockedEscrow: s.consumerWallet.lockedEscrow + lockedBounty + fulfillUpgradeDelta,
          },
          brandWallet: {
            globalBudget: Math.max(0, s.brandWallet.globalBudget - product.autoBounty),
          },
          brandCredits: updatedCredits,
          salesAnalytics: [record, ...s.salesAnalytics],
          orders: waveResult.orders,
          mainEscrowBalance: s.mainEscrowBalance + netPaid,
          walletTransactions: [...waveResult.upgradeTxs, paymentTx, ...(creditTx ? [creditTx] : []), ...s.walletTransactions],
        };
      });
    };

    const refetchUserState = async (userId: string) => {
      const [profileRes, ledgerRes] = await Promise.all([
        supabase.from('profiles').select('*').eq('id', userId).maybeSingle(),
        supabase.from('wallet_ledger').select('*').eq('user_id', userId).order('created_at', { ascending: false }),
      ]);
      const profile = profileRes.data as DbProfile | null;
      setState((s) => ({
        ...s,
        authProfile: profile,
        consumerWallet: profile
          ? { lockedEscrow: Number(profile.pending_escrow_bounty), withdrawable: Number(profile.wallet_balance) }
          : s.consumerWallet,
        walletTransactions: ledgerRes.data && ledgerRes.data.length > 0
          ? ledgerRes.data.map((entry: { id: string; type: string; amount: number; description: string; created_at: string; order_id: string | null; balance_after: number }) => ({
              id: entry.id,
              type: entry.type as WalletTransaction['type'],
              amount: Number(entry.amount),
              description: entry.description,
              timestamp: new Date(entry.created_at).getTime(),
              orderId: entry.order_id ?? undefined,
              runningBalance: Number(entry.balance_after),
            }))
          : s.walletTransactions,
      }));
    };

    const placeDirectOrder = (
      product: Product,
      size: string,
      color: string,
      addressId?: string,
      appliedBrandCredit?: number,
    ) => {
      const activeWave = state.syndicateWaves.find(
        (w) => w.status === 'active' && w.productId === product.id && Date.now() < w.startTime + w.durationMs,
      );
      if (activeWave && state.authUser) {
        const hasImageBounty = Boolean(activeWave.hasImageBounty && Number(activeWave.imageBountyAmount) > 0);
        const imageBountyAmount = hasImageBounty ? Number(activeWave.imageBountyAmount) : 0;
        supabase
          .rpc('process_syndicate_order', {
            p_wave_id: activeWave.id,
            p_product_id: product.id,
            p_unit_price: product.priceInr,
            p_has_image_bounty: hasImageBounty,
            p_image_bounty_amount: imageBountyAmount,
          })
          .then(({ data, error }) => {
            if (error) {
              pushToast('error', `Order failed: ${error.message}`);
              return;
            }
            const rpcData = data as { bounty_locked: number; unlocked_tier: number } | null;
            const bountyEarned = Math.round(rpcData?.bounty_locked ?? 0);
            const tierUnlocked = rpcData?.unlocked_tier ?? 1;
            setState((s2) => ({
              ...s2,
              consumerWallet: {
                ...s2.consumerWallet,
                lockedEscrow: s2.consumerWallet.lockedEscrow + bountyEarned + (hasImageBounty ? imageBountyAmount : 0),
              },
            }));
            const directSyndicateOrderId = crypto.randomUUID();
            void insertOrderToSupabase({
              id: directSyndicateOrderId,
              productId: product.id,
              productTitle: product.title,
              productImage: product.images[0] ?? '',
              brandName: product.brandName,
              brandId: product.brandId ?? null,
              buyerId: state.authUser?.id ?? null,
              consumerEmail: state.session.email,
              unitPrice: product.priceInr,
              quantity: 1,
              productBounty: bountyEarned,
              imageReviewBounty: hasImageBounty ? imageBountyAmount : 0,
              size,
              color,
              hasImageBounty,
              isSyndicateOrder: true,
              waveId: activeWave.id,
              syndicateTierUnlocked: tierUnlocked,
              reviewStatus: hasImageBounty ? 'pending' : 'none',
              toast: pushToast,
            }).then(() => {
              void refreshSyndicateWaves();
            });
            void syncSoldCountToSupabase(product.id, 1, pushToast).then((newSold) => {
              if (newSold != null) setState((s3) => ({ ...s3, products: setProductSoldCount(s3.products, product.id, newSold) }));
            });
            void refetchProducts();
            refetchUserState(state.authUser!.id);
            pushToast('success', `Purchase complete! \u20b9${bountyEarned.toLocaleString('en-IN')} locked in escrow (Tier ${tierUnlocked} unlocked).`);
          });
        return;
      }
      setState((s) => {
        const validCreditApplied = Math.min(appliedBrandCredit ?? 0, product.priceInr);
        const netPaid = Math.max(0, product.priceInr - validCreditApplied);
        const activeWave = s.syndicateWaves.find(
          (w) => w.status === 'active' && w.productId === product.id && Date.now() < w.startTime + w.durationMs,
        );
        let productBounty: number;
        let hasImageBounty = false;
        let imageReviewBounty = 0;
        if (activeWave) {
          const existingCount = s.orders.filter(
            (o) => activeWave.orderIds.includes(o.id) && o.status !== 'cancelled',
          ).length;
          const projectedCount = existingCount + 1;
          const sortedTiers = [...activeWave.tiers].sort((a, b) => b.thresholdUnits - a.thresholdUnits);
          const projectedTier = sortedTiers.find((t) => projectedCount >= t.thresholdUnits) ?? activeWave.tiers[0];
          productBounty = Math.round(product.priceInr * (projectedTier.bountyPercent / 100));
          hasImageBounty = Boolean(activeWave.hasImageBounty && Number(activeWave.imageBountyAmount) > 0);
          imageReviewBounty = hasImageBounty ? Number(activeWave.imageBountyAmount) : 0;
        } else {
          productBounty = Math.max(Math.round(product.priceInr * 0.05), product.autoBounty);
          hasImageBounty = false;
          imageReviewBounty = 0;
        }
        const totalBounty = productBounty + imageReviewBounty;
        const platformFee = Math.round(product.priceInr * 0.05);
        const brandNet = product.priceInr - platformFee - totalBounty;
        const record: SalesRecord = {
          id: makeId(),
          productId: product.id,
          brandName: product.brandName,
          productTitle: product.title,
          category: product.category,
          salePrice: product.priceInr,
          bountyPaid: productBounty,
          buyerEmail: s.session.email,
          timestamp: Date.now(),
        };
        const order: Order = {
          id: crypto.randomUUID(),
          consumerEmail: s.session.email,
          productId: product.id,
          productTitle: product.title,
          brandName: product.brandName,
          priceInr: product.priceInr,
          bountyAmount: productBounty,
          size,
          color,
          selectedSize: size,
          selectedColor: color,
          image: product.images[0] ?? '',
          trackingStatus: 'Placed',
          trackingNumber: '',
          timestamp: Date.now(),
          addressId,
          disputeStatus: 'resolved',
          priceAtPurchase: product.priceInr,
          settlementStatus: 'pending' as const,
          bountyEscrow: totalBounty,
          brandNetPayout: brandNet,
          platformFee,
          escrowStatus: 'locked' as EscrowStatus,
          reviewStatus: (hasImageBounty ? 'pending' : 'none') as ReviewStatus,
          bountyReleased: false,
          brandPayoutReleased: false,
          productBounty,
          imageReviewBounty,
          productBountyReleased: false,
          imageReviewBountyReleased: false,
          brandCreditApplied: validCreditApplied,
          netPaid,
          isSyndicateOrder: !!activeWave,
          waveId: activeWave?.id,
          hasImageBounty,
          imageEscrowHeld: hasImageBounty,
        };
        const paymentTx: WalletTransaction = {
          id: makeId(),
          type: 'SANDBOX_PAYMENT',
          amount: netPaid,
          description: `Sandbox Instant Pay — Order #${order.id.slice(-6).toUpperCase()} (PAID)`,
          timestamp: Date.now(),
          orderId: order.id,
          wallet: 'consumer',
          direction: 'debit',
          category: 'debit',
          runningBalance: s.consumerWallet.withdrawable,
        };
        const creditTx: WalletTransaction | null = validCreditApplied > 0
          ? {
              id: makeId(),
              type: 'BRAND_CREDIT_REDEEMED',
              amount: validCreditApplied,
              description: `Applied ₹${validCreditApplied.toLocaleString('en-IN')} ${product.brandName} credit on Order #${order.id.slice(-6).toUpperCase()}`,
              timestamp: Date.now(),
              orderId: order.id,
              wallet: 'consumer',
              direction: 'debit',
              category: 'debit',
              runningBalance: s.consumerWallet.withdrawable,
            }
          : null;
        const updatedCredits = validCreditApplied > 0
          ? s.brandCredits
              .map((c) =>
                c.brandId === product.brandName
                  ? { ...c, amount: Math.max(0, c.amount - validCreditApplied), updatedAt: Date.now() }
                  : c,
              )
              .filter((c) => c.amount > 0)
          : s.brandCredits;
        const waveResult = addOrderToActiveWave(s.syndicateWaves, s.orders, order);
        const updatedOrder = waveResult.orders.find((o) => o.id === order.id) ?? order;
        const lockedBounty = updatedOrder.productBounty ?? updatedOrder.bountyAmount ?? productBounty;
        const upgradeDelta = waveResult.upgradeTxs.reduce((sum, t) => sum + t.amount, 0);
        void insertOrderToSupabase({
          id: order.id,
          productId: product.id,
          productTitle: product.title,
          productImage: product.images[0] ?? '',
          brandName: product.brandName,
          brandId: product.brandId ?? null,
          buyerId: s.authUser?.id ?? null,
          consumerEmail: s.session.email,
          unitPrice: product.priceInr,
          quantity: 1,
          productBounty,
          imageReviewBounty,
          size,
          color,
          trackingNumber: order.trackingNumber,
          hasImageBounty,
          isSyndicateOrder: !!activeWave,
          waveId: activeWave?.id,
          syndicateTierUnlocked: order.syndicateTierUnlocked,
          reviewStatus: order.reviewStatus,
          storeCreditUsed: validCreditApplied,
          netCashPaid: netPaid,
          toast: pushToast,
        }).then(() => {
          void refreshAllMarketData().then(() => {
            pushToast('success', 'Vault Sealed — Order Protected', 3500);
          });
        });
        void syncSoldCountToSupabase(product.id, 1, pushToast).then((newSold) => {
          if (newSold != null) setState((s2) => ({ ...s2, products: setProductSoldCount(s2.products, product.id, newSold) }));
        });
        void refetchProducts();
        const completedIntentIds: string[] = [];
        s.intents.forEach((i) => {
          if (i.status !== 'active' || i.consumerEmail !== s.session.email) return;
          const query = i.searchQuery.toLowerCase().trim();
          if (!query) return;
          const matches = intentMatchesProductTitle(query, product.title);
          if (matches) completedIntentIds.push(i.id);
        });
        deleteIntentsFromSupabase(completedIntentIds);
        return {
          ...s,
          syndicateWaves: waveResult.waves,
          consumerWallet: {
            ...s.consumerWallet,
            lockedEscrow: s.consumerWallet.lockedEscrow + lockedBounty + (updatedOrder.imageReviewBounty ?? 0) + upgradeDelta,
          },
          brandWallet: {
            globalBudget: Math.max(0, s.brandWallet.globalBudget - productBounty),
          },
          brandCredits: updatedCredits,
          salesAnalytics: [record, ...s.salesAnalytics],
          orders: waveResult.orders,
          intents: s.intents.filter((i) => !completedIntentIds.includes(i.id)),
          mainEscrowBalance: s.mainEscrowBalance + netPaid,
          walletTransactions: [...waveResult.upgradeTxs, paymentTx, ...(creditTx ? [creditTx] : []), ...s.walletTransactions],
        };
      });
    };

    const advanceOrderStatus = (orderId: string) =>
      setState((s) => {
        const order = s.orders.find((o) => o.id === orderId);
        if (!order) return s;
        const flow: TrackingStatus[] = ['Placed', 'Dispatched', 'In Transit', 'Delivered'];
        const idx = flow.indexOf(order.trackingStatus);
        if (idx >= flow.length - 1) return s;
        const nextStatus = flow[idx + 1];
        if (nextStatus === 'Delivered') {
          window.setTimeout(() => confirmDelivery(orderId), 0);
        }
        return {
          ...s,
          orders: s.orders.map((o) =>
            o.id === orderId
              ? { ...o, trackingStatus: nextStatus }
              : o,
          ),
        };
      });

    const confirmDelivery = (orderId: string) => {
      const order0 = state.orders.find((o) => o.id === orderId);
      if (!order0) return;
      const isRefundedOrCancelled = ['refunded', 'cancelled'].includes(String(order0.status || '').toLowerCase()) || order0.dispute_status === 'resolved_refunded';
      const isDelivered = Boolean(order0.is_delivered) || String(order0.status || '').toLowerCase() === 'delivered' || String(order0.delivery_status || '').toLowerCase() === 'delivered' || order0.trackingStatus === 'Delivered';
      const isInTransit = !isDelivered && !isRefundedOrCancelled && (
        Boolean(order0.is_shipped) ||
        ['shipped', 'in_transit'].includes(String(order0.status || '').toLowerCase()) ||
        ['shipped', 'in_transit'].includes(String(order0.delivery_status || '').toLowerCase()) ||
        ['shipped', 'in_transit'].includes(String(order0.tracking_status || '').toLowerCase()) ||
        order0.trackingStatus === 'Dispatched'
      );
      if (!isInTransit) {
        pushToast('error', 'Cannot confirm delivery — order has not shipped yet.');
        return;
      }
      const wasReshippedOrDisputed = !!order0 && (
        order0.disputeStatus === 'resolved_reshipped' ||
        order0.reshipped === true ||
        ['open', 'opened_under_review', 'escalated', 'replacement_issued_by_admin', 'resolved_reshipped'].includes(order0.disputeStatus)
      );
      if (state.authUser && !order0?.waveId) {
        supabase
          .rpc('deliver_order_and_release_escrow', { p_order_id: String(orderId) })
          .then(({ error }) => {
            if (error) {
              pushToast('error', `Delivery confirmation failed: ${error.message}`);
              return;
            }
            refetchUserState(state.authUser!.id);
            void supabase.from('disputes').update({ status: 'resolved_released', updated_at: new Date().toISOString() }).eq('order_id', String(orderId))
              .then(({ error: disputeError }) => { if (disputeError) pushToast('error', `Dispute release failed: ${disputeError.message}`); });
            if (wasReshippedOrDisputed) {
              void syncDisputeResolutionToSupabase(orderId, 'resolved_released', 'Buyer confirmed delivery of replacement. Escrow released.', pushToast);
            }
            void refreshAllMarketData();
            pushToast('success', 'Delivery confirmed and flip released.');
          });
      } else {
        void syncOrderStatusToSupabase(orderId, {
          status: 'delivered',
          order_status: 'delivered',
          delivery_status: 'delivered',
          is_delivered: true,
          buyer_confirmed_delivery: true,
          delivered_at: new Date().toISOString(),
          escrow_status: 'released',
          bounty_status: 'released',
          dispute_status: 'resolved_released',
          dispute_resolved: true,
        }, pushToast);
        void supabase.from('disputes').update({ status: 'resolved_released', updated_at: new Date().toISOString() }).eq('order_id', String(orderId))
          .then(({ error }) => { if (error) console.error('disputes release update error:', error.message); });
        if (wasReshippedOrDisputed) {
          void syncDisputeResolutionToSupabase(orderId, 'resolved_released', 'Buyer confirmed delivery of replacement. Escrow released.', pushToast);
        }
        void refreshAllMarketData();
      }
      setState((s) => {
        const order = s.orders.find((o) => o.id === orderId);
        if (!order) return s;
        if (order.disputeStatus === 'open' || order.disputeStatus === 'opened_under_review' || order.disputeStatus === 'escalated') return s;
        const now = Date.now();
        const productBounty = order.productBounty ?? order.bountyAmount;
        const releaseProductBounty = !order.productBountyReleased && productBounty > 0;
        const newWithdrawable = s.consumerWallet.withdrawable + productBounty;
        const tx: WalletTransaction | null = releaseProductBounty
          ? {
              id: makeId(),
              type: 'PRODUCT_BOUNTY_CASHBACK',
              amount: productBounty,
              description: `Product flips released for ${order.productTitle}`,
              timestamp: now,
              orderId,
              wallet: 'consumer',
              runningBalance: newWithdrawable,
            }
          : null;
        const updatedBountyPool = releaseProductBounty
          ? (() => {
              const existing = s.brandBountyPool.find((b) => b.brandId === order.brandName);
              if (existing) {
                return s.brandBountyPool.map((b) =>
                  b.brandId === order.brandName
                    ? { ...b, convertibleBountyAmount: b.convertibleBountyAmount + productBounty }
                    : b,
                );
              }
              return [
                { brandId: order.brandName, brandName: order.brandName, convertibleBountyAmount: productBounty },
                ...s.brandBountyPool,
              ];
            })()
          : s.brandBountyPool;
        return {
          ...s,
          orders: s.orders.map((o) =>
            o.id === orderId
              ? {
                  ...o,
                  status: 'delivered' as OrderStatus,
                  trackingStatus: 'Delivered' as TrackingStatus,
                  escrowStatus: 'released' as EscrowStatus,
                  disputeStatus: 'resolved_released' as DisputeStatus,
                  dispute_status: 'resolved_released',
                  isDelivered: true,
                  deliveredAt: o.deliveredAt ?? now,
                  disputeExpiresAt: now + 7 * 24 * 60 * 60 * 1000,
                  reviewExpiresAt: now + 15 * 24 * 60 * 60 * 1000,
                  reviewStatus: 'pending_upload' as ReviewStatus,
                  imageEscrowHeld: order.hasImageBounty && (order.imageReviewBounty ?? 0) > 0 ? true : o.imageEscrowHeld,
                  productBountyReleased: releaseProductBounty ? true : o.productBountyReleased,
                  bountyReleased: true,
                }
              : o,
          ),
          consumerWallet: releaseProductBounty
            ? {
                lockedEscrow: Math.max(0, s.consumerWallet.lockedEscrow - productBounty),
                withdrawable: s.consumerWallet.withdrawable + productBounty,
              }
            : s.consumerWallet,
          brandBountyPool: updatedBountyPool,
          walletTransactions: tx ? [tx, ...s.walletTransactions] : s.walletTransactions,
        };
      });
    };

    const withdrawCash = (amount: number) =>
      setState((s) => {
        const newWithdrawable = Math.max(0, s.consumerWallet.withdrawable - amount);
        const tx: WalletTransaction = {
          id: makeId(),
          type: 'WITHDRAWAL',
          amount,
          description: `Bank transfer payout`,
          timestamp: Date.now(),
          wallet: 'consumer',
          direction: 'debit',
          category: 'debit',
          runningBalance: newWithdrawable,
        };
        return {
          ...s,
          consumerWallet: {
            ...s.consumerWallet,
            withdrawable: newWithdrawable,
          },
          walletTransactions: [tx, ...s.walletTransactions],
        };
      });

    const convertCashToBrandCredit = (brandId: string, brandName: string, cashAmount: number) =>
      setState((s) => {
        if (s.consumerWallet.withdrawable < cashAmount) return s;
        const boostedAmount = Math.round(cashAmount * 1.25);
        const newWithdrawable = Math.max(0, s.consumerWallet.withdrawable - cashAmount);
        const existing = s.brandCredits.find((c) => c.brandId === brandId);
        const updatedCredits: BrandCredit[] = existing
          ? s.brandCredits.map((c) =>
              c.brandId === brandId
                ? { ...c, amount: c.amount + boostedAmount, updatedAt: Date.now() }
                : c,
            )
          : [
              { brandId, brandName, amount: boostedAmount, updatedAt: Date.now() },
              ...s.brandCredits,
            ];
        const tx: WalletTransaction = {
          id: makeId(),
          type: 'BRAND_CREDIT_CONVERSION',
          amount: cashAmount,
          description: `Converted ₹${cashAmount.toLocaleString('en-IN')} Cash to ₹${boostedAmount.toLocaleString('en-IN')} ${brandName} Credit (+25% Bonus)`,
          timestamp: Date.now(),
          wallet: 'consumer',
          direction: 'debit',
          category: 'debit',
          runningBalance: newWithdrawable,
        };
        return {
          ...s,
          consumerWallet: {
            ...s.consumerWallet,
            withdrawable: newWithdrawable,
          },
          brandCredits: updatedCredits,
          walletTransactions: [tx, ...s.walletTransactions],
        };
      });

    const convertBountyToBrandCredit = (brandId: string, convertAmount: number) =>
      setState((s) => {
        if (convertAmount <= 0) return s;
        if (s.consumerWallet.withdrawable < convertAmount) return s;
        const bountyEntry = s.brandBountyPool.find((b) => b.brandId === brandId);
        if (!bountyEntry || bountyEntry.convertibleBountyAmount < convertAmount) return s;
        const boostedCredit = Math.round(convertAmount * 1.25);
        const newWithdrawable = Math.max(0, s.consumerWallet.withdrawable - convertAmount);
        const updatedBountyPool = s.brandBountyPool
          .map((b) =>
            b.brandId === brandId
              ? { ...b, convertibleBountyAmount: b.convertibleBountyAmount - convertAmount }
              : b,
          )
          .filter((b) => b.convertibleBountyAmount > 0);
        const existing = s.brandCredits.find((c) => c.brandId === brandId);
        const updatedCredits: BrandCredit[] = existing
          ? s.brandCredits.map((c) =>
              c.brandId === brandId
                ? { ...c, amount: c.amount + boostedCredit, updatedAt: Date.now() }
                : c,
            )
          : [
              { brandId, brandName: bountyEntry.brandName, amount: boostedCredit, updatedAt: Date.now() },
              ...s.brandCredits,
            ];
        const tx: WalletTransaction = {
          id: makeId(),
          type: 'BOUNTY_BRAND_BOOST',
          amount: convertAmount,
          description: `Converted ₹${convertAmount.toLocaleString('en-IN')} flip cash to ₹${boostedCredit.toLocaleString('en-IN')} ${bountyEntry.brandName} Credit (+25% Bonus)`,
          timestamp: Date.now(),
          wallet: 'consumer',
          direction: 'debit',
          category: 'debit',
          runningBalance: newWithdrawable,
        };
        return {
          ...s,
          consumerWallet: {
            ...s.consumerWallet,
            withdrawable: newWithdrawable,
          },
          brandBountyPool: updatedBountyPool,
          brandCredits: updatedCredits,
          walletTransactions: [tx, ...s.walletTransactions],
        };
      });

    const applyBrandCredit = (brandId: string, amount: number) =>
      setState((s) => {
        const credit = s.brandCredits.find((c) => c.brandId === brandId);
        if (!credit || credit.amount < amount) return s;
        const updatedCredits = s.brandCredits
          .map((c) =>
            c.brandId === brandId
              ? { ...c, amount: c.amount - amount, updatedAt: Date.now() }
              : c,
          )
          .filter((c) => c.amount > 0);
        return {
          ...s,
          brandCredits: updatedCredits,
        };
      });

    const adminForceRefund = (orderId: string) =>
      setState((s) => {
        const order = s.orders.find((o) => o.id === orderId);
        if (!order) return s;
        const refundAmount = order.priceInr;
        const newWithdrawable = s.consumerWallet.withdrawable + refundAmount;
        const tx: WalletTransaction = {
          id: makeId(),
          type: 'admin_refund',
          amount: refundAmount,
          description: `Admin override: Full refund for order #${orderId.slice(-6).toUpperCase()} — ${order.productTitle}`,
          timestamp: Date.now(),
          orderId,
          wallet: 'consumer',
          runningBalance: newWithdrawable,
        };
        return {
          ...s,
          orders: s.orders.map((o) =>
            o.id === orderId
              ? { ...o, status: 'refunded' as OrderStatus, disputeStatus: 'resolved_refunded' as DisputeStatus, dispute_status: 'resolved_refunded', escrowFrozen: false, escrowStatus: 'refunded' as EscrowStatus, refunded: true, trackingStatus: 'Delivered' as TrackingStatus }
              : o,
          ),
          consumerWallet: {
            lockedEscrow: Math.max(0, s.consumerWallet.lockedEscrow - order.bountyAmount),
            withdrawable: s.consumerWallet.withdrawable + refundAmount,
          },
          walletTransactions: [tx, ...s.walletTransactions],
        };
      });

    const adminForceRelease = (orderId: string) =>
      setState((s) => {
        const order = s.orders.find((o) => o.id === orderId);
        if (!order) return s;
        const newWithdrawable = s.consumerWallet.withdrawable + order.bountyAmount;
        const tx: WalletTransaction = {
          id: makeId(),
          type: 'admin_release',
          amount: order.bountyAmount,
          description: `Admin override: Escrow released to brand for order #${orderId.slice(-6).toUpperCase()} — ${order.productTitle}`,
          timestamp: Date.now(),
          orderId,
          wallet: 'consumer',
          runningBalance: newWithdrawable,
        };
        return {
          ...s,
          orders: s.orders.map((o) =>
            o.id === orderId
              ? { ...o, status: 'delivered' as OrderStatus, disputeStatus: 'resolved_released' as DisputeStatus, dispute_status: 'resolved_released', escrowFrozen: false, escrowStatus: 'released' as EscrowStatus, trackingStatus: 'Delivered' as TrackingStatus }
              : o,
          ),
          consumerWallet: {
            lockedEscrow: Math.max(0, s.consumerWallet.lockedEscrow - order.bountyAmount),
            withdrawable: s.consumerWallet.withdrawable + order.bountyAmount,
          },
          brandWallet: {
            globalBudget: s.brandWallet.globalBudget + order.priceInr - order.bountyAmount,
          },
          walletTransactions: [tx, ...s.walletTransactions],
        };
      });

    const setBrandStatus = (brandId: string, status: BrandStatus) =>
      setState((s) => ({
        ...s,
        brandRecords: s.brandRecords.map((b) =>
          b.id === brandId ? { ...b, status } : b,
        ),
      }));

    const setBrandVerification = async (brandName: string, status: BrandStatus): Promise<boolean> => {
      const normalized = normalizeBrand(brandName);
      setState((s) => ({
        ...s,
        brandVerifications: { ...s.brandVerifications, [normalized]: status },
      }));
      const { error } = await supabase.from('brand_verifications').upsert(
        { brand_name: normalized, status, updated_at: new Date().toISOString() },
        { onConflict: 'brand_name' },
      );
      if (error) {
        pushToast('error', `Failed to save brand status: ${error.message}`);
        return false;
      }
      return true;
    };

    const approveRefundFromBrand = (orderId: string, resolutionNote?: string) => {
      void syncDisputeResolutionToSupabase(orderId, 'resolved_refunded', resolutionNote || 'Refund approved and inventory restocked.', pushToast);
      refundOrderFromBrand(orderId);
      pushToast('success', 'Refund approved! Product stock and brand sales metrics have been automatically adjusted.');
    };

    const scheduleDoorstepPickupFromBrand = (orderId: string) => {
      const awb = `REV-DLV-${Math.random().toString(36).substring(2, 8).toUpperCase()}`;
      void syncDisputeResolutionToSupabase(
        orderId,
        'pickup_scheduled',
        `Doorstep Reverse Pickup Scheduled (AWB: ${awb}).`,
        pushToast,
        { return_status: 'pickup_scheduled', return_tracking_number: awb },
        { return_status: 'pickup_scheduled', return_tracking_number: awb, escrow_status: 'frozen' },
      );
      void syncDisputeMessagesToSupabase(orderId, appendSystemMessage([], `🚚 Doorstep Reverse Pickup Scheduled (AWB: ${awb}). Courier agent will verify Variant at buyer's doorstep. Refund releases automatically upon Doorstep QC pass.`), pushToast);
      setState((s) => {
        const order = s.orders.find((o) => o.id === orderId);
        if (!order) return s;
        const now = Date.now();
        const sysMsg: DisputeMessage = {
          id: `sys-${now}-${Math.random().toString(36).slice(2, 6)}`,
          senderRole: 'brand',
          text: `🚚 Doorstep Reverse Pickup Scheduled (AWB: ${awb}). Courier agent will verify Variant (${order.selectedSize || order.size} • ${order.selectedColor || order.color}) at buyer's doorstep. Refund releases automatically upon Doorstep QC pass.`,
          timestamp: now,
        };
        return {
          ...s,
          orders: s.orders.map((o) => o.id === orderId ? {
            ...o,
            disputeStatus: 'pickup_scheduled' as DisputeStatus,
            returnStatus: 'pickup_scheduled',
            returnTrackingNumber: awb,
            escrowFrozen: true,
            escrowStatus: 'disputed' as EscrowStatus,
            disputeMessages: [...(o.disputeMessages ?? []), sysMsg],
          } : o),
        };
      });
      void refreshDbOrders();
      pushToast('success', `Doorstep pickup scheduled! AWB: ${awb}`);
    };

    const verifyDoorstepQCAndRefundFromBrand = (orderId: string) => {
      void syncDisputeResolutionToSupabase(
        orderId,
        'resolved_refunded',
        'Doorstep QC Passed — Full Refund released to buyer.',
        pushToast,
        { return_status: 'qc_passed_refunded' },
        { return_status: 'qc_passed_refunded', status: 'refunded', order_status: 'refunded', delivery_status: 'refunded', escrow_status: 'cancelled', bounty_status: 'cancelled' },
      );
      void syncDisputeMessagesToSupabase(orderId, appendSystemMessage([], `✅ Doorstep QC Passed — Full Refund released to buyer.`), pushToast);
      refundOrderFromBrand(orderId);
      pushToast('success', 'Doorstep QC verified! Full refund issued to buyer wallet.');
    };

    const dismissDisputeFromBrand = (orderId: string, resolutionNote?: string) => {
      void syncDisputeResolutionToSupabase(orderId, 'resolution_proposed', resolutionNote || 'Brand proposed resolution. Waiting for Buyer to confirm and release escrow.', pushToast)
        .then(() => refreshDbOrders());
      void syncDisputeMessagesToSupabase(orderId, appendSystemMessage([], `🛡️ Brand proposed resolution. Waiting for Buyer to confirm and release escrow.`), pushToast);
      setState((s) => {
        const order = s.orders.find((o) => o.id === orderId);
        if (!order) return s;
        const now = Date.now();
        const sysMsg: DisputeMessage = {
          id: `sys-${now}-${Math.random().toString(36).slice(2, 6)}`,
          senderRole: 'brand',
          text: '🛡️ Brand proposed resolution. Waiting for Buyer to confirm and release escrow.',
          timestamp: now,
        };
        return {
          ...s,
          orders: s.orders.map((o) => o.id === orderId ? {
            ...o,
            disputeStatus: 'resolution_proposed' as DisputeStatus,
            escrowFrozen: true,
            escrowStatus: 'disputed' as EscrowStatus,
            disputeMessages: [...(o.disputeMessages ?? []), sysMsg],
          } : o),
        };
      });
      void refreshDbOrders();
      pushToast('info', 'Resolution proposed. Buyer must confirm to release escrow.');
    };

    const acceptProposedResolution = (orderId: string) => {
      void syncDisputeResolutionToSupabase(orderId, 'resolved_released', 'Buyer accepted resolution. Escrow released.', pushToast)
        .then(() => refreshDbOrders().then(() => refreshAllMarketData()));
      void syncDisputeMessagesToSupabase(orderId, appendSystemMessage([], `✅ Buyer accepted the proposed resolution. Escrow released to brand.`), pushToast);
      setState((s) => {
        const order = s.orders.find((o) => o.id === orderId);
        if (!order) return s;
        const now = Date.now();
        const productBounty = order.productBounty ?? order.bountyAmount;
        const newWithdrawable = s.consumerWallet.withdrawable + productBounty;
        const tx: WalletTransaction = {
          id: makeId(),
          type: 'PRODUCT_BOUNTY_CASHBACK',
          amount: productBounty,
          description: `Resolution accepted — flip released for Order #${order.id.slice(-6).toUpperCase()}`,
          timestamp: now,
          orderId: order.id,
          wallet: 'consumer',
          runningBalance: newWithdrawable,
        };
        const sysMsg: DisputeMessage = {
          id: `sys-${now}-${Math.random().toString(36).slice(2, 6)}`,
          senderRole: 'consumer',
          text: '✅ Buyer accepted the proposed resolution. Escrow released to brand.',
          timestamp: now,
        };
        return {
          ...s,
          orders: s.orders.map((o) => o.id === orderId ? {
            ...o,
            status: 'delivered' as OrderStatus,
            trackingStatus: 'Delivered' as TrackingStatus,
            disputeStatus: 'resolved_released' as DisputeStatus,
            isDisputed: false,
            escrowFrozen: false,
            escrowStatus: 'released' as EscrowStatus,
            deliveredAt: o.deliveredAt ?? now,
            productBountyReleased: true,
            bountyReleased: true,
            disputeMessages: [...(o.disputeMessages ?? []), sysMsg],
          } : o),
          consumerWallet: {
            lockedEscrow: Math.max(0, s.consumerWallet.lockedEscrow - productBounty),
            withdrawable: newWithdrawable,
          },
          walletTransactions: [tx, ...s.walletTransactions],
        };
      });
      void refreshDbOrders();
      pushToast('success', 'Resolution accepted! Escrow released.');
    };

    const rejectProposedResolution = (orderId: string) => {
      void syncDisputeResolutionToSupabase(orderId, 'open', 'Buyer rejected the proposed resolution. Dispute reopened.', pushToast, {}, { is_disputed: true, escrow_status: 'frozen' })
        .then(() => refreshDbOrders());
      void syncDisputeMessagesToSupabase(orderId, appendSystemMessage([], `❌ Buyer rejected the proposed resolution. Dispute remains open — escrow still frozen.`), pushToast);
      setState((s) => {
        const order = s.orders.find((o) => o.id === orderId);
        if (!order) return s;
        const now = Date.now();
        const sysMsg: DisputeMessage = {
          id: `sys-${now}-${Math.random().toString(36).slice(2, 6)}`,
          senderRole: 'consumer',
          text: '❌ Buyer rejected the proposed resolution. Dispute remains open — escrow still frozen.',
          timestamp: now,
        };
        return {
          ...s,
          orders: s.orders.map((o) => o.id === orderId ? {
            ...o,
            disputeStatus: 'open' as DisputeStatus,
            escrowFrozen: true,
            escrowStatus: 'disputed' as EscrowStatus,
            disputeMessages: [...(o.disputeMessages ?? []), sysMsg],
          } : o),
        };
      });
      void refreshDbOrders();
      pushToast('info', 'Resolution rejected. Dispute reopened — escrow still frozen.');
    };

    const simulateDoorstepQCPass = (orderId: string) => {
      void syncDisputeResolutionToSupabase(
        orderId,
        'resolved_refunded',
        'Doorstep QC Passed — buyer handed item to courier. Full refund released.',
        pushToast,
        { return_status: 'qc_passed_refunded' },
        { return_status: 'qc_passed_refunded', status: 'refunded', order_status: 'refunded', delivery_status: 'refunded', escrow_status: 'cancelled', bounty_status: 'cancelled' },
      );
      void syncDisputeMessagesToSupabase(orderId, appendSystemMessage([], `✅ Doorstep QC Passed — buyer handed item to courier rider. Full refund of ₹${0} released to buyer wallet instantly.`), pushToast);
      refundOrderFromBrand(orderId);
      pushToast('success', 'Doorstep QC passed! Refund released to your wallet instantly.');
    };

    const cancelFailedDelivery = (orderId: string, cancelReason: string, notes: string) => {
      void syncOrderStatusToSupabase(orderId, {
        status: 'refunded',
        escrow_status: 'cancelled',
        bounty_status: 'cancelled',
        dispute_status: 'closed_cancelled',
        is_disputed: false,
        brand_response: `Delivery failed: ${cancelReason}. ${notes}`,
        resolved_at: new Date().toISOString(),
      }, pushToast);
      setState((s) => {
        const order = s.orders.find((o) => o.id === orderId);
        if (!order) return s;
        const now = Date.now();
        const refundAmount = order.priceAtPurchase ?? order.priceInr;
        const newWithdrawable = s.consumerWallet.withdrawable + refundAmount;
        const tx: WalletTransaction = {
          id: makeId(),
          type: 'FAILED_DELIVERY_REFUND',
          amount: refundAmount,
          description: `Refund for undelivered Order #${order.id.slice(-6).toUpperCase()} (${cancelReason})`,
          timestamp: now,
          orderId: order.id,
          wallet: 'consumer',
          runningBalance: newWithdrawable,
        };
        const remainingLockedBounty = order.productBountyReleased
          ? (order.imageReviewBounty ?? 0) - (order.imageReviewBountyReleased ? (order.imageReviewBounty ?? 0) : 0)
          : (order.bountyEscrow ?? order.bountyAmount);
        const cancelledOrders = s.orders.map((o) => o.id === orderId
          ? { ...o, status: 'cancelled' as OrderStatus, settlementStatus: 'refunded' as const, disputeStatus: 'closed_cancelled' as DisputeStatus, disputeFrozen: false, escrowFrozen: false, escrowStatus: 'refunded' as EscrowStatus, refunded: true, cancelReason, cancelNotes: notes, cancelledAt: now }
          : o);

        const clawback = applySyndicateClawback(s.syndicateWaves, cancelledOrders, orderId, 'ORDER_CANCELLATION');
        const waveResult = reconcileWaveOrders(clawback.waves, clawback.orders);
        const affectedWave = order.waveId ? waveResult.waves.find((wave) => wave.id === order.waveId) : undefined;
        const activeCount = affectedWave ? getActiveWaveOrders(affectedWave, waveResult.orders).length : 0;
        const newTier = affectedWave ? getCurrentWaveTier(affectedWave, activeCount) : undefined;
        const extraTxs = clawback.clawbackTx ? [clawback.clawbackTx] : [];
        const extraNotifications = clawback.clawbackNotification ? [clawback.clawbackNotification] : [];
        return {
          ...s,
          orders: waveResult.orders,
          syndicateWaves: waveResult.waves,
          consumerWallet: {
            ...s.consumerWallet,
            lockedEscrow: Math.max(0, s.consumerWallet.lockedEscrow - remainingLockedBounty - clawback.clawbackAmount),
            withdrawable: s.consumerWallet.withdrawable + refundAmount,
          },
          mainEscrowBalance: Math.max(0, s.mainEscrowBalance - refundAmount),
          walletTransactions: [...extraTxs, tx, ...s.walletTransactions],
          notifications: [
            ...extraNotifications,
            ...(newTier && affectedWave ? [{ id: makeId(), consumerEmail: order.consumerEmail, type: 'order' as const, title: 'Waves Flips Adjusted', description: `Waves flips adjusted to ${newTier.bountyPercent}% due to a participant cancellation.`, link: '/consumer/orders', timestamp: now, read: false }] : []),
            {
              id: makeId(), consumerEmail: order.consumerEmail, type: 'order' as const, title: 'Delivery Failed & Order Cancelled', description: `Order #${order.id.slice(-6).toUpperCase()} was cancelled. ₹${refundAmount.toLocaleString('en-IN')} refunded to your wallet.`, link: '/consumer/orders', timestamp: now, read: false,
            },
            ...s.notifications,
          ],
        };
      });
    };

    const expireUnclaimedReview = (orderId: string) =>
      setState((s) => {
        const order = s.orders.find((o) => o.id === orderId);
        if (!order) return s;
        if (order.imageReviewBountyReleased || order.reviewBountyClaimed) return s;
        const imageBounty = order.imageReviewBounty ?? 0;
        if (imageBounty <= 0) return s;
        const now = Date.now();
        const tx: WalletTransaction = {
          id: makeId(),
          type: 'IMAGE_REVIEW_BOUNTY_EXPIRED',
          amount: imageBounty,
          description: `15-day photo review window expired — ₹${imageBounty.toLocaleString('en-IN')} refunded to brand for ${order.productTitle}`,
          timestamp: now,
          orderId,
          wallet: 'brand',
          direction: 'credit',
          category: 'credit',
        };
        return {
          ...s,
          orders: s.orders.map((o) =>
            o.id === orderId
              ? { ...o, imageReviewBountyReleased: true, reviewStatus: 'expired' as ReviewStatus, imageEscrowHeld: false }
              : o,
          ),
          consumerWallet: {
            ...s.consumerWallet,
            lockedEscrow: Math.max(0, s.consumerWallet.lockedEscrow - imageBounty),
          },
          brandWalletBalance: s.brandWalletBalance + imageBounty,
          walletTransactions: [tx, ...s.walletTransactions],
        };
      });

    // Realized bounties use the SAME strict delivered-order filter as the
    // boost RPC: delivered only, excluding refunded/cancelled/disputed and
    // open-dispute statuses. lockedInEscrow / frozenInDispute still derive
    // from the shared classifier.
    const BLOCKING_DISPUTE_STATUSES = ['open', 'pending', 'in_review', 'escalated', 'resolved_refunded'];
    const isDeliveredOrder = (o: Order): boolean => {
      const rec = o as unknown as Record<string, unknown>;
      const status = String(o.status ?? rec.order_status ?? '').trim().toLowerCase();
      const deliveryStatus = String(rec.delivery_status ?? '').trim().toLowerCase();
      const isDelivered = rec.is_delivered === true || status === 'delivered' || deliveryStatus === 'delivered';
      if (!isDelivered) return false;
      if (['refunded', 'cancelled', 'disputed'].includes(status)) return false;
      const disputeStatus = String(o.disputeStatus ?? rec.dispute_status ?? 'none').trim().toLowerCase();
      return !BLOCKING_DISPUTE_STATUSES.includes(disputeStatus);
    };
    const realizedBounties = state.orders.reduce((sum, o) => {
      if (!isDeliveredOrder(o)) return sum;
      return sum + orderEscrowBounty(o);
    }, 0);

    const lockedInEscrow = state.orders.reduce((sum, o) => {
      if (classifyOrderEscrow(o, state.disputes) === 'locked') return sum + orderEscrowBounty(o);
      return sum;
    }, 0);

    const frozenInDispute = state.orders.reduce((sum, o) => {
      if (classifyOrderEscrow(o, state.disputes) === 'frozen') return sum + orderEscrowBounty(o);
      return sum;
    }, 0);

    // Boost totals come ONLY from token_boost ledger rows in
    // wallet_transactions, so a brand-new RPC boost reduces the available
    // balance immediately (brand_tokens.principal_boosted is derived data).
    const totalPrincipalBoosted = state.walletTxns
      .filter((t) => String(t.txType ?? '').toLowerCase() === 'token_boost')
      .reduce((sum, t) => sum + Number(t.cashAmount ?? 0), 0);

    const totalUpiPayouts = state.walletTxns
      .filter((t) => t.txType === 'upi_withdrawal')
      .reduce((sum, t) => sum + Number(t.cashAmount ?? 0), 0);


    const availableBalance = Math.max(0, Math.round((realizedBounties - totalPrincipalBoosted - totalUpiPayouts) * 100) / 100);
    // Only ever cleared explicitly (new submit, input edit, tab switch) — never
    // by listeners, effects, or sign-out, so the banner can't be wiped mid-view.
    const clearAuthError = () =>
      setState((s) => (s.authError === null ? s : { ...s, authError: null }));
    return {
      ...state,
      availableBalance,
      realizedBounties,
      lockedInEscrow,
      frozenInDispute,
      totalPrincipalBoosted,
      totalUpiPayouts,
      clearAuthError,
      signIn,
      verifyConsumer,
      signOut,
      supabaseSignIn,
      supabaseSignUp,
      supabaseSignOut,
      addProduct,
      removeProduct,
      updateProduct,
      toggleImageReviewBounty,
      canSendPitchForProduct,
      addCampaign,
      removeCampaign,
      launchVIPPitch,
      acceptPitch,
      acceptPitchWithOrder,
      declinePitch,
      expireVipPitch,
      openDispute,
      raiseDispute,
      escalateDispute,
      addKeywordAlert,
      removeKeywordAlert,
      addToBag,
      removeFromBag,
      updateBagQuantity,
      clearBag,
      checkoutBag,
      markShipped,
      resolveDispute,
      resolveDisputeByAdmin,
      addDisputeMessage,
      addConsumerDisputeMessage,
      addSuperAdminDisputeMessage,
      reshipOrder,
      refundOrderFromBrand,
      approveRefundFromBrand,
      scheduleDoorstepPickupFromBrand,
      verifyDoorstepQCAndRefundFromBrand,
      dismissDisputeFromBrand,
      reshipOrderFromBrand,
      fullRefundOrder,
      deleteSalesRecord,
      verifyGstin,
      setMiddeskVerified,
      connectStripe,
      addIntent,
      removeIntent,
      extendIntent,
      fulfillIntent,
      placeDirectOrder,
      verifyBrand,
      addReview,
      addAddress,
      updateAddress,
      saveAddress,
      removeAddress,
      setDefaultAddress,
      advanceOrderStatus,
      confirmDelivery,
      pushToast,
      dismissToast,
      pushNotification,
      markNotificationRead,
      markAllNotificationsRead,
      removeNotification,
      withdrawCash,
      convertCashToBrandCredit,
      convertBountyToBrandCredit,
      applyBrandCredit,
      adminForceRefund,
      adminForceRelease,
      setBrandStatus,
      cancelFailedDelivery,
      expireUnclaimedReview,
      acceptProposedResolution,
      rejectProposedResolution,
      simulateDoorstepQCPass,
      createSyndicateWave,
      refreshSyndicateWaves,
      refreshDbOrders,
      refreshDailyAnalytics,
      refreshBrandTokensAndWalletTxns,
      setBrandVerification,
      refreshAllMarketData,
      refetchProducts,
      refetchBrandPitches,
      boostBrandToken,
      processUpiWithdrawal,
      spendBrandToken,
      toggleBrandTokens,
      convertBountyToBrandToken,
      redeemBrandTokens,
    };

    async function createSyndicateWave(params: {
      productId: string;
      brandId: string;
      tiers: SyndicateTier[];
      durationMs: number;
      hasImageBounty: boolean;
      imageBountyAmount: number;
    }): Promise<string> {
      const product = state.products.find((p) => p.id === params.productId);
      if (!product) {
        pushToast('error', 'Product not found for wave creation.');
        return '';
      }

      let userId: string | null = null;
      try {
        const { data: authData } = await supabase.auth.getUser();
        userId = authData?.user?.id ?? null;
        if (userId) {
          await supabase.from('profiles').upsert(
            { id: userId, role: 'brand' },
            { onConflict: 'id' },
          );
        }
      } catch (e) {
        console.error('Auth/profile lookup failed:', e);
      }

      const startTime = new Date();
      const endTime = new Date(Date.now() + params.durationMs);
      const waveId = crypto.randomUUID();

      const { error: waveError } = await supabase
        .from('syndicate_waves')
        .insert({
          id: waveId,
          product_id: params.productId,
          brand_id: userId,
          status: 'active',
          start_time: startTime.toISOString(),
          end_time: endTime.toISOString(),
          has_image_bounty: Boolean(params.hasImageBounty),
          image_bounty_amount: Number(params.imageBountyAmount || 0),
        });

      if (waveError) {
        console.error('Wave insert error:', waveError);
        pushToast('error', `Wave launch failed: ${waveError.message}`);
        return '';
      }

      const tiersToInsert = (params.tiers ?? []).map((tier, idx) => ({
        wave_id: waveId,
        tier_number: tier.tierNumber || idx + 1,
        threshold_units: Number(tier.thresholdUnits || 1),
        bounty_percent: Number(tier.bountyPercent || 10),
      }));

      if (tiersToInsert.length > 0) {
        const { error: tierError } = await supabase.from('wave_tiers').insert(tiersToInsert);
        if (tierError) {
          console.error('Tier insert error:', tierError);
          pushToast('error', `Tiers creation failed: ${tierError.message}`);
          return '';
        }
      }

      const { data: refreshed, error: refetchErr } = await supabase
        .from('syndicate_waves')
        .select('*, wave_tiers(*)')
        .eq('status', 'active')
        .order('created_at', { ascending: false });

      if (refetchErr || !refreshed) {
        pushToast('error', 'Wave saved but failed to refresh from database.');
        return '';
      }

      setState((s) => {
        const mappedWaves: SyndicateWave[] = (refreshed as Array<{
          id: string; product_id: string; brand_id: string | null;
          status: string; start_time: string; end_time: string;
          has_image_bounty: boolean; image_bounty_amount: number;
          current_units: number;
          peak_units: number | null;
          locked_tier_number: number | null;
          locked_bounty_percent: number | null;
          wave_tiers: Array<{ tier_number: number; threshold_units: number; bounty_percent: number }>;
        }>).map((w) => {
          const tiers: SyndicateTier[] = (w.wave_tiers ?? [])
            .sort((a, b) => a.tier_number - b.tier_number)
            .map((t) => ({
              tierNumber: t.tier_number,
              thresholdUnits: t.threshold_units,
              bountyPercent: Number(t.bounty_percent),
            }));
          return {
            id: w.id,
            brandId: w.brand_id ?? '',
            brandName: product.brandName,
            productId: w.product_id,
            productTitle: product.title,
            productPrice: product.priceInr,
            hasImageBounty: w.has_image_bounty,
            imageBountyAmount: Math.round(Number(w.image_bounty_amount)),
            startTime: new Date(w.start_time).getTime(),
            durationMs: Math.max(0, new Date(w.end_time).getTime() - new Date(w.start_time).getTime()),
            tiers,
            orderIds: [],
            currentUnits: Number(w.current_units ?? 0),
            peakUnits: Number(w.peak_units ?? 0),
            lockedTierNumber: Number(w.locked_tier_number ?? 0),
            lockedBountyPercent: Number(w.locked_bounty_percent ?? 0),
            status: 'active' as SyndicateWave['status'],
          };
        });
        return { ...s, syndicateWaves: mappedWaves };
      });

      pushToast('success', 'Wave launched and saved to cloud!');
      return waveId;
    }

    async function refreshSyndicateWaves(): Promise<void> {
      try {
        const { data: dbWavesRaw, error: fetchErr } = await supabase
          .from('syndicate_waves')
          .select('*')
          .eq('status', 'active')
          .order('created_at', { ascending: false });

        if (fetchErr) {
          console.error('Wave refresh error:', fetchErr);
          return;
        }

        const { data: dbTiersRaw } = await supabase
          .from('wave_tiers')
          .select('*');

        const dbWaves = (dbWavesRaw ?? []) as Array<{
          id: string;
          product_id: string;
          brand_id: string | null;
          status: string;
          start_time: string;
          end_time: string;
          has_image_bounty: boolean;
          image_bounty_amount: number;
          current_units: number;
          peak_units: number | null;
          locked_tier_number: number | null;
          locked_bounty_percent: number | null;
        }>;

        const dbTiers = (dbTiersRaw ?? []) as Array<{
          wave_id: string;
          tier_number: number;
          threshold_units: number;
          bounty_percent: number;
        }>;

        setState((s) => {
          const mappedWaves: SyndicateWave[] = dbWaves.map((w) => {
            const product = s.products.find((p) => p.id === w.product_id);
            const tiers: SyndicateTier[] = dbTiers
              .filter((t) => t.wave_id === w.id)
              .sort((a, b) => a.tier_number - b.tier_number)
              .map((t) => ({
                tierNumber: t.tier_number,
                thresholdUnits: t.threshold_units,
                bountyPercent: Number(t.bounty_percent),
              }));
            const startMs = new Date(w.start_time).getTime();
            const endMs = new Date(w.end_time).getTime();
            return {
              id: w.id,
              brandId: w.brand_id ?? '',
              brandName: product?.brandName ?? '',
              productId: w.product_id,
              productTitle: product?.title ?? w.product_id,
              productPrice: product?.priceInr ?? 0,
              hasImageBounty: w.has_image_bounty,
              imageBountyAmount: Math.round(Number(w.image_bounty_amount)),
              startTime: startMs,
              durationMs: Math.max(0, endMs - startMs),
              tiers,
              orderIds: [],
              currentUnits: Number(w.current_units ?? 0),
              peakUnits: Number(w.peak_units ?? 0),
              lockedTierNumber: Number(w.locked_tier_number ?? 0),
              lockedBountyPercent: Number(w.locked_bounty_percent ?? 0),
              status: (w.status === 'active' ? 'active' : w.status === 'completed' ? 'completed' : 'expired') as SyndicateWave['status'],
            };
          });
          return { ...s, syndicateWaves: mappedWaves };
        });
      } catch (e) {
        console.error('refreshSyndicateWaves fatal error:', e);
      }
    }

    async function refreshDbOrders(): Promise<void> {
      try {
        const userId = state.authUser?.id;
        const email = state.authUser?.email ?? '';
        // Scope to this account's orders (buyer side + brand side); superadmin sees all.
        const ordersQuery = state.isSuperAdmin || !userId
          ? supabase.from('orders').select('*').order('created_at', { ascending: false })
          : supabase.from('orders').select('*').or(`buyer_id.eq.${userId},consumer_email.eq.${email},brand_id.eq.${userId}`).order('created_at', { ascending: false });
        const ordersRes = await ordersQuery;
        // Disputes: this account's email + disputes filed against the orders
        // just fetched (brand side). Never send an empty order_id.in.().
        const fetchedOrderIds = ((ordersRes.data ?? []) as Record<string, unknown>[])
          .map((o) => String(o.id ?? ''))
          .filter(Boolean);
        const disputesQuery = state.isSuperAdmin || !userId
          ? supabase.from('disputes').select('*')
          : supabase.from('disputes').select('*').or(
              fetchedOrderIds.length > 0
                ? `consumer_email.eq.${email},order_id.in.(${fetchedOrderIds.join(',')})`
                : `consumer_email.eq.${email}`,
            );
        const disputesRes = await disputesQuery;
        if (ordersRes.error) {
          console.error('Order refresh error:', ordersRes.error);
          return;
        }
        const dbOrdersData = (ordersRes.data ?? []) as Record<string, unknown>[];
        const disputesData = (disputesRes.data ?? []) as Record<string, unknown>[];
        const newDbOrders = dbOrdersData.map(normalizeDbOrder);
        const disputes = disputesData.map(normalizeDbDispute);
        const disputeByOrderId = new Map<string, DisputeRow>();
        for (const d of disputes) disputeByOrderId.set(d.order_id, d);
        setState((s) => {
          const derivedOrders = newDbOrders.map((db) => dbOrderToOrder(db, s.products, disputeByOrderId.get(db.id)));
          const mergedOrders = derivedOrders.length > 0 ? mergeDisputesIntoOrders(derivedOrders, disputes) : s.orders;
          return { ...s, dbOrders: newDbOrders, orders: mergedOrders, disputes };
        });
        // Also refresh daily_analytics so the Live Analytics tab stays in sync.
        const { data: daData, error: daErr } = await supabase
          .from('daily_analytics')
          .select('*')
          .order('analytics_date', { ascending: true });
        if (!daErr && daData) {
          setState((s) => {
            const allRows = (daData as Record<string, unknown>[]).map(normalizeDbDailyAnalytics);
            if (state.isSuperAdmin) return { ...s, dailyAnalytics: allRows };
            const ownProductIds = new Set(s.products.filter((p) => p.brandId && p.brandId === userId).map((p) => String(p.id)));
            return { ...s, dailyAnalytics: allRows.filter((d) => ownProductIds.has(String(d.productId))) };
          });
        }
      } catch (e) {
        console.error('refreshDbOrders fatal error:', e);
      }
    }

    async function refreshDailyAnalytics(): Promise<void> {
      try {
        const { data, error } = await supabase
          .from('daily_analytics')
          .select('*')
          .order('analytics_date', { ascending: true });
        if (error) {
          console.error('daily_analytics refresh error:', error);
          return;
        }
        const daData = (data ?? []) as Record<string, unknown>[];
        setState((s) => {
          const allRows = daData.map(normalizeDbDailyAnalytics);
          if (state.isSuperAdmin) return { ...s, dailyAnalytics: allRows };
          const userId = state.authUser?.id;
          const ownProductIds = new Set(s.products.filter((p) => p.brandId && p.brandId === userId).map((p) => String(p.id)));
          return { ...s, dailyAnalytics: allRows.filter((d) => ownProductIds.has(String(d.productId))) };
        });
      } catch (e) {
        console.error('refreshDailyAnalytics fatal error:', e);
      }
    }

    // Full parallel refetch of every wallet/escrow source of truth. Called after
    // every order/dispute/token write so all wallet buckets reflect the DB immediately.
    async function refreshAllMarketData(): Promise<void> {
      try {
        const userId = state.authUser?.id;
        const email = state.authUser?.email ?? '';
        const buyerKey = resolveBuyerKey(email, userId);
        const ordersQuery = state.isSuperAdmin || !userId
          ? supabase.from('orders').select('*').order('created_at', { ascending: false })
          : supabase.from('orders').select('*').or(`buyer_id.eq.${userId},consumer_email.eq.${email},brand_id.eq.${userId}`).order('created_at', { ascending: false });
        const ordersRes = await ordersQuery;
        // Disputes: this account's email + disputes filed against the orders
        // just fetched (brand side). Never send an empty order_id.in.().
        const fetchedOrderIds = ((ordersRes.data ?? []) as Record<string, unknown>[])
          .map((o) => String(o.id ?? ''))
          .filter(Boolean);
        const disputesRes = await (state.isSuperAdmin || !userId
          ? supabase.from('disputes').select('*').order('created_at', { ascending: false })
          : supabase.from('disputes').select('*').or(
              fetchedOrderIds.length > 0
                ? `consumer_email.eq.${email},order_id.in.(${fetchedOrderIds.join(',')})`
                : `consumer_email.eq.${email}`,
            ).order('created_at', { ascending: false }));
        const [tokensRes, txnsRes, settingsRes, verificationsRes] = await Promise.all([
          // Superadmin oversees every brand's ledger — no buyer filter.
          state.isSuperAdmin
            ? supabase.from('brand_tokens').select('*').order('updated_at', { ascending: false })
            : supabase.from('brand_tokens').select('*').or(`consumer_email.eq.${buyerKey},consumer_email.eq.${email},user_id.eq.${userId}`).order('updated_at', { ascending: false }),
          state.isSuperAdmin
            ? supabase.from('wallet_transactions').select('*').order('created_at', { ascending: false })
            : supabase.from('wallet_transactions').select('*').or(`consumer_email.eq.${buyerKey},consumer_email.eq.${email}`).order('created_at', { ascending: false }),
          supabase.from('brand_token_settings').select('*'),
          supabase.from('brand_verifications').select('*'),
        ]);
        if (ordersRes.error) console.error('refreshAllMarketData orders error:', ordersRes.error.message);
        if (disputesRes.error) console.error('refreshAllMarketData disputes error:', disputesRes.error.message);
        if (tokensRes.error) console.error('refreshAllMarketData brand_tokens error:', tokensRes.error.message);
        if (txnsRes.error) console.error('refreshAllMarketData wallet_transactions error:', txnsRes.error.message);
        if (settingsRes.error) console.error('refreshAllMarketData settings error:', settingsRes.error.message);

        setState((s) => {
          const dbOrdersData = (ordersRes.data ?? []) as Record<string, unknown>[];
          const dbOrders = dbOrdersData.length > 0 ? dbOrdersData.map(normalizeDbOrder) : s.dbOrders;
          const disputesData = (disputesRes.data ?? []) as Record<string, unknown>[];
          const disputes = disputesData.length > 0 ? disputesData.map(normalizeDbDispute) : s.disputes;
          const disputeByOrderId = new Map<string, DisputeRow>();
          for (const d of disputes) disputeByOrderId.set(String(d.order_id), d);
          const derivedOrders = dbOrders.length > 0
            ? mergeDisputesIntoOrders(dbOrders.map((db) => dbOrderToOrder(db, s.products, disputeByOrderId.get(String(db.id)))), disputes)
            : s.orders;
          return {
            ...s,
            dbOrders,
            orders: derivedOrders,
            disputes,
            brandTokens: (tokensRes.data ?? []).map((r) => normalizeDbBrandToken(r as Record<string, unknown>)),
            walletTxns: (txnsRes.data ?? []).map((r) => normalizeDbWalletTxn(r as Record<string, unknown>)),
            brandTokenSettings: normalizeTokenSettings(settingsRes.data),
            brandVerifications: verificationsRes
              ? Object.fromEntries((verificationsRes.data ?? []).map((v) => [String(v.brand_name), v.status as BrandStatus]))
              : s.brandVerifications,
          };
        });
      } catch (e) {
        console.error('refreshAllMarketData fatal error:', e);
      }
    }

    async function refreshBrandTokensAndWalletTxns(): Promise<void> {
      try {
        const userId = state.authUser?.id;
        const email = state.authUser?.email ?? '';
        const buyerKey = resolveBuyerKey(email, userId);
        const [tokensRes, txnsRes, settingsRes, verificationsRes] = await Promise.all([
          state.isSuperAdmin
            ? supabase.from('brand_tokens').select('*').order('updated_at', { ascending: false })
            : supabase.from('brand_tokens').select('*').or(`consumer_email.eq.${buyerKey},consumer_email.eq.${email},user_id.eq.${userId}`).order('updated_at', { ascending: false }),
          state.isSuperAdmin
            ? supabase.from('wallet_transactions').select('*').order('created_at', { ascending: false })
            : supabase.from('wallet_transactions').select('*').or(`consumer_email.eq.${buyerKey},consumer_email.eq.${email}`).order('created_at', { ascending: false }),
          supabase.from('brand_token_settings').select('*'),
          supabase.from('brand_verifications').select('*'),
        ]);
        if (tokensRes.error) console.error('brand_tokens fetch error:', tokensRes.error);
        if (txnsRes.error) console.error('wallet_transactions fetch error:', txnsRes.error);
        if (settingsRes.error) console.error('brand_token_settings fetch error:', settingsRes.error);
        setState((s) => ({
          ...s,
          brandTokens: (tokensRes.data ?? []).map((r) => normalizeDbBrandToken(r as Record<string, unknown>)),
          walletTxns: (txnsRes.data ?? []).map((r) => normalizeDbWalletTxn(r as Record<string, unknown>)),
          brandTokenSettings: normalizeTokenSettings(settingsRes.data),
          brandVerifications: verificationsRes
            ? Object.fromEntries((verificationsRes.data ?? []).map((v) => [String(v.brand_name), v.status as BrandStatus]))
            : s.brandVerifications,
        }));
      } catch (e) {
        console.error('refreshBrandTokensAndWalletTxns fatal error:', e);
      }
    }

    async function boostBrandToken(brandName: string, principalAmount: number): Promise<void> {
      try {
        const email = state.session.email;
        if (!email) return;
        const existing = state.brandTokens.find(
          (t) => t.brandName.toUpperCase() === brandName.toUpperCase(),
        );
        const principal = Math.round(principalAmount);
        const bonus = Math.round(principal * 0.25);
        const mintedCredit = principal + bonus;
        const nowIso = new Date().toISOString();

        const { error: upsertError } = await supabase.from('brand_tokens').upsert({
          consumer_email: email,
          user_id: resolveBuyerKey(email, state.authUser?.id),
          brand_name: brandName,
          principal_boosted: (existing?.principalBoosted ?? 0) + principal,
          bonus_earned: (existing?.bonusEarned ?? 0) + bonus,
          total_credit_minted: (existing?.totalCreditMinted ?? 0) + mintedCredit,
          credit_spent: existing?.creditSpent ?? 0,
          available_credit: (existing?.availableCredit ?? 0) + mintedCredit,
          updated_at: nowIso,
        }, { onConflict: 'consumer_email,brand_name' });

        if (upsertError) {
          pushToast('error', `Boost failed: ${upsertError.message}`);
          return;
        }

        await supabase.from('wallet_transactions').insert({
          consumer_email: email,
          user_id: resolveBuyerKey(email, state.authUser?.id),
          tx_type: 'brand_boost',
          brand_name: brandName,
          cash_amount: principal,
          bonus_amount: bonus,
          credit_amount: mintedCredit,
        });

        await refreshBrandTokensAndWalletTxns();
        pushToast('success', `₹${mintedCredit.toLocaleString('en-IN')} ${brandName} Store Credit added! (+25% Bonus)`);
      } catch (e) {
        console.error('boostBrandToken error:', e);
        pushToast('error', 'Boost failed. Please try again.');
      }
    }

    async function processUpiWithdrawal(upiId: string, amount: number): Promise<void> {
      try {
        const email = state.session.email;
        if (!email) return;
        const { error } = await supabase.from('wallet_transactions').insert({
          consumer_email: email,
          user_id: resolveBuyerKey(email, state.authUser?.id),
          tx_type: 'upi_withdrawal',
          upi_id: upiId,
          cash_amount: Math.round(amount),
        });
        if (error) {
          pushToast('error', `Withdrawal failed: ${error.message}`);
          return;
        }
        await refreshBrandTokensAndWalletTxns();
      } catch (e) {
        console.error('processUpiWithdrawal error:', e);
        pushToast('error', 'Withdrawal failed. Please try again.');
      }
    }

    async function spendBrandToken(brandName: string, creditAmount: number, orderId: string): Promise<void> {
      try {
        if (creditAmount <= 0) return;
        const buyerKey = resolveBuyerKey(state.authUser?.email, state.authUser?.id);
        if (!buyerKey || buyerKey === 'default_buyer') return;
        const normalized = normalizeBrand(brandName);
        const { data: matchingRows, error: fetchError } = await supabase.from('brand_tokens').select('*')
          .or(`consumer_email.eq.${buyerKey},user_id.eq.${buyerKey}`)
          .eq('brand_name', normalized);
        if (fetchError) {
          pushToast('error', `Store credit lookup failed: ${fetchError.message}`);
          return;
        }
        const candidateRows = (matchingRows ?? []).filter((row) => Number(row.available_credit || 0) > 0);
        if (candidateRows.length === 0) {
          pushToast('error', `No ${normalized} store credit row found for this account — deduction skipped.`);
          return;
        }
        const nowIso = new Date().toISOString();
        let remainingToDeduct = creditAmount;
        for (const row of candidateRows) {
          if (remainingToDeduct <= 0) break;
          const { data: liveRes, error: liveErr } = await supabase.from('brand_tokens')
            .select('*').eq('id', row.id).single();
          if (liveErr || !liveRes) {
            pushToast('error', `Store credit row ${row.id} could not be loaded: ${liveErr?.message ?? 'not found'}`);
            return;
          }
          const deductHere = Math.min(Number(liveRes.available_credit || 0), remainingToDeduct);
          if (deductHere <= 0) continue;
          const newCredit = Math.max(0, Number(liveRes.available_credit || 0) - deductHere);
          const { data: updatedRows, error: updateError } = await supabase.from('brand_tokens')
            .update({
              credit_spent: Number(liveRes.credit_spent || 0) + deductHere,
              available_credit: newCredit,
              updated_at: nowIso,
            })
            .eq('id', liveRes.id)
            .select();
          if (updateError || !updatedRows || updatedRows.length === 0) {
            pushToast('error', `Store credit deduction failed${updateError ? `: ${updateError.message}` : ' — row not updated'}`);
            return;
          }
          remainingToDeduct -= deductHere;
        }
        if (remainingToDeduct > 0) {
          pushToast('error', `Store credit deduction incomplete: ₹${remainingToDeduct.toLocaleString('en-IN')} could not be deducted.`);
          return;
        }

        const { error: txError } = await supabase.from('wallet_transactions').insert({
          consumer_email: buyerKey,
          user_id: buyerKey,
          tx_type: 'token_redeem',
          brand_name: normalized,
          credit_amount: Math.round(creditAmount),
          order_id: orderId,
        });
        if (txError) {
          pushToast('error', `Wallet ledger error: ${txError.message}`);
        }

        await refreshAllMarketData();
      } catch (e) {
        console.error('spendBrandToken error:', e);
        pushToast('error', 'Store credit deduction failed unexpectedly.');
      }
    }

    async function toggleBrandTokens(brandName: string, enabled: boolean): Promise<void> {
      const normalized = normalizeBrand(brandName);
      setState((s) => ({
        ...s,
        brandTokenSettings: {
          ...s.brandTokenSettings,
          [normalized]: {
            tokens_enabled: enabled,
            max_redemption_pct: s.brandTokenSettings[normalized]?.max_redemption_pct ?? 100,
          },
        },
      }));
      const { error } = await supabase.from('brand_token_settings').upsert({
        brand_name: normalized,
        tokens_enabled: enabled,
        max_redemption_pct: 100,
        updated_at: new Date().toISOString(),
      }, { onConflict: 'brand_name' });
      if (error) {
        pushToast('error', `Failed to save token program setting: ${error.message}`);
        void refreshBrandTokensAndWalletTxns();
        return;
      }
      pushToast('success', enabled
        ? 'Token Boost Program active — buyers can convert flips into 1.25x store credit.'
        : 'Token Boost Program paused — existing buyer credit remains redeemable.');
    }

    async function convertBountyToBrandToken(brandName: string, principalAmount: number): Promise<boolean> {
      try {
        const buyerKey = resolveBuyerKey(state.authUser?.email, state.authUser?.id);
        if (!buyerKey || buyerKey === 'default_buyer') {
          pushToast('error', 'Sign in to convert flips into store credit.');
          return false;
        }
        const settingsEnabled = state.brandTokenSettings[normalizeBrand(brandName)]?.tokens_enabled ?? true;
        if (!settingsEnabled) {
          pushToast('error', 'New conversions are paused by this brand.');
          return false;
        }
        const principal = Math.max(0, Math.round(Number(principalAmount) || 0));
        if (principal <= 0) return false;
        const mintedCredit = Math.round(principal * 1.25);
        const normalized = normalizeBrand(brandName);

        const { error: rpcError } = await supabase.rpc('boost_bounty_to_brand_tokens', {
          p_brand_name: normalized,
          p_amount: principal,
        });
        if (rpcError) {
          pushToast('error', `Boost failed: ${rpcError.message}`);
          return false;
        }

        // Reload ALL THREE tables so the new token_boost row and refreshed
        // token/credit state hit the wallet instantly — no browser refresh.
        await Promise.all([
          refreshBrandTokensAndWalletTxns(),
          refreshDbOrders(),
        ]);
        pushToast('success', `₹${principal.toLocaleString('en-IN')} flip boosted to ₹${mintedCredit.toLocaleString('en-IN')} ${normalized} store credit (+25%).`);
        return true;
      } catch (e) {
        console.error('convertBountyToBrandToken error:', e);
        pushToast('error', 'Boost failed. Please try again.');
        return false;
      }
    }

    async function redeemBrandTokens(brandName: string, amountUsed: number): Promise<void> {
      try {
        const buyerKey = resolveBuyerKey(state.authUser?.email, state.authUser?.id);
        if (!buyerKey || buyerKey === 'default_buyer' || amountUsed <= 0) return;
        const normalized = normalizeBrand(brandName);
        const existing = state.brandTokens.find((t) => normalizeBrand(t.brandName) === normalized);
        const newAvailable = Math.max(0, (existing?.availableCredit ?? 0) - amountUsed);
        const { error: updateError } = await supabase.from('brand_tokens').update({
          credit_spent: (existing?.creditSpent ?? 0) + amountUsed,
          available_credit: newAvailable,
          updated_at: new Date().toISOString(),
        }).or(`consumer_email.eq.${buyerKey},user_id.eq.${buyerKey}`).eq('brand_name', normalized);

        if (updateError) {
          console.error('Token redeem error:', updateError);
          return;
        }

        await supabase.from('wallet_transactions').insert({
          consumer_email: buyerKey,
          user_id: buyerKey,
          tx_type: 'token_redeem',
          brand_name: normalized,
          credit_amount: Math.round(amountUsed),
        });

        await refreshAllMarketData();
      } catch (e) {
        console.error('redeemBrandTokens error:', e);
      }
    }
  }, [state]);

  useEffect(() => {
    const syncSyndicateWaves = async () => {
      try {
        const { data: dbWavesRaw, error: fetchErr } = await supabase
          .from('syndicate_waves')
          .select('*')
          .eq('status', 'active')
          .order('created_at', { ascending: false });

        if (fetchErr) {
          console.error('Wave fetch error:', fetchErr);
          return;
        }

        const { data: dbTiersRaw } = await supabase
          .from('wave_tiers')
          .select('*');

        const dbWaves = (dbWavesRaw ?? []) as Array<{
          id: string;
          product_id: string;
          brand_id: string | null;
          status: string;
          start_time: string;
          end_time: string;
          has_image_bounty: boolean;
          image_bounty_amount: number;
          current_units: number;
          peak_units: number | null;
          locked_tier_number: number | null;
          locked_bounty_percent: number | null;
        }>;

        const dbTiers = (dbTiersRaw ?? []) as Array<{
          wave_id: string;
          tier_number: number;
          threshold_units: number;
          bounty_percent: number;
        }>;

        setState((s) => {
          const mappedWaves: SyndicateWave[] = dbWaves.map((w) => {
            const product = s.products.find((p) => p.id === w.product_id);
            const tiers: SyndicateTier[] = dbTiers
              .filter((t) => t.wave_id === w.id)
              .sort((a, b) => a.tier_number - b.tier_number)
              .map((t) => ({
                tierNumber: t.tier_number,
                thresholdUnits: t.threshold_units,
                bountyPercent: Number(t.bounty_percent),
              }));
            const startMs = new Date(w.start_time).getTime();
            const endMs = new Date(w.end_time).getTime();
            return {
              id: w.id,
              brandId: w.brand_id ?? '',
              brandName: product?.brandName ?? '',
              productId: w.product_id,
              productTitle: product?.title ?? w.product_id,
              productPrice: product?.priceInr ?? 0,
              hasImageBounty: w.has_image_bounty,
              imageBountyAmount: Math.round(Number(w.image_bounty_amount)),
              startTime: startMs,
              durationMs: Math.max(0, endMs - startMs),
              tiers,
              orderIds: [],
              currentUnits: Number(w.current_units ?? 0),
              peakUnits: Number(w.peak_units ?? 0),
              lockedTierNumber: Number(w.locked_tier_number ?? 0),
              lockedBountyPercent: Number(w.locked_bounty_percent ?? 0),
              status: (w.status === 'active' ? 'active' : w.status === 'completed' ? 'completed' : 'expired') as SyndicateWave['status'],
            };
          });
          return { ...s, syndicateWaves: mappedWaves };
        });
      } catch (e) {
        console.error('syncSyndicateWaves fatal error:', e);
      }
    };
    syncSyndicateWaves();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const checkWaveExpirations = () => {
      setState((s) => {
        const now = Date.now();
        const expiredWaves = s.syndicateWaves.filter(
          (w) => w.status === 'active' && now >= w.startTime + w.durationMs,
        );
        if (expiredWaves.length === 0) return s;
        return {
          ...s,
          syndicateWaves: s.syndicateWaves.map((w) =>
            w.status === 'active' && now >= w.startTime + w.durationMs
              ? { ...w, status: 'completed' as const }
              : w,
          ),
        };
      });
    };
    checkWaveExpirations();
    const id = window.setInterval(checkWaveExpirations, 10_000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    const interval = setInterval(() => {
      setState((s) => {
        const now = Date.now();
        let newPlatformRevenue = s.platformRevenue;
        let newBrandWalletBalance = s.brandWalletBalance;
        let lockedEscrow = s.consumerWallet.lockedEscrow;
        let withdrawable = s.consumerWallet.withdrawable;
        const newTxs: WalletTransaction[] = [];

        const updatedOrders = s.orders.map((o) => {
          if (!o.deliveredAt) return o;
          let updated = o;

          const disputeWindowPassed = o.disputeExpiresAt ? now > o.disputeExpiresAt : false;
          const reviewWindowPassed = o.reviewExpiresAt ? now > o.reviewExpiresAt : false;

          if (disputeWindowPassed && !updated.brandPayoutReleased && !updated.disputeFrozen && updated.escrowStatus !== 'disputed') {
            const imageBountyForDeduction = updated.hasImageBounty ? (updated.imageReviewBounty ?? 0) : 0;
            const payout = updated.brandNetPayout ?? Math.max(0, updated.priceInr - updated.bountyAmount - imageBountyForDeduction - (updated.platformFee ?? 0));
            const fee = updated.platformFee ?? Math.round(updated.priceInr * 0.05);
            newBrandWalletBalance += payout;
            newPlatformRevenue += fee;
            updated = { ...updated, brandPayoutReleased: true, escrowStatus: 'released' as EscrowStatus };
            newTxs.push({
              id: makeId(),
              type: 'ESCROW_RELEASE',
              amount: payout,
              description: `Escrow released to brand for ${updated.productTitle}`,
              timestamp: now,
              orderId: updated.id,
              wallet: 'brand',
              direction: 'credit',
              category: 'credit',
              runningBalance: newBrandWalletBalance,
            });
            newTxs.push({
              id: makeId(),
              type: 'BOUNTY_ESCROW_DEDUCTION',
              amount: updated.bountyEscrow ?? updated.bountyAmount,
              description: `Flips funded for Order #${updated.id.slice(-6).toUpperCase()}`,
              timestamp: now,
              orderId: updated.id,
              wallet: 'brand',
              direction: 'debit',
              category: 'debit',
              runningBalance: newBrandWalletBalance,
            });
          }

          if (reviewWindowPassed && !updated.imageReviewBountyReleased && !updated.reviewBountyClaimed && !updated.disputeFrozen && updated.escrowStatus !== 'disputed') {
            const imageBounty = updated.imageReviewBounty ?? 0;
            if (imageBounty > 0) {
              lockedEscrow = Math.max(0, lockedEscrow - imageBounty);
              newBrandWalletBalance += imageBounty;
              newTxs.push({
                id: makeId(),
                type: 'IMAGE_REVIEW_BOUNTY_EXPIRED',
                amount: imageBounty,
                description: `Unclaimed photo review flip refunded to brand for ${updated.productTitle}`,
                timestamp: now,
                orderId: updated.id,
                wallet: 'brand',
                direction: 'credit',
                category: 'credit',
                runningBalance: newBrandWalletBalance,
              });
            }
            updated = { ...updated, imageReviewBountyReleased: true, reviewStatus: 'expired' as ReviewStatus };
          }

          return updated;
        });

        if (newTxs.length === 0) return s;

        return {
          ...s,
          orders: updatedOrders,
          consumerWallet: { lockedEscrow, withdrawable },
          platformRevenue: newPlatformRevenue,
          brandWalletBalance: newBrandWalletBalance,
          walletTransactions: [...newTxs, ...s.walletTransactions],
        };
      });
    }, 60_000);

    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    const runMaintenance = () => {
      supabase.rpc('run_syndicate_maintenance').then(({ error }) => {
        if (error) return;
      });
    };
    runMaintenance();
    const id = window.setInterval(runMaintenance, 30_000);
    return () => window.clearInterval(id);
  }, []);

  return <MarketContext.Provider value={value}>{children}</MarketContext.Provider>;
}

export function useMarket(): MarketContextValue {
  const ctx = useContext(MarketContext);
  if (!ctx) throw new Error('useMarket must be used within MarketProvider');
  return ctx;
}
