import type { Product, SyndicateWave } from '../types';

export type NormalizedTier = {
  tierNumber: number;
  thresholdUnits: number;
  bountyPercent: number;
};

export type WaveSummary = {
  price: number;
  tiers: NormalizedTier[];
  currentTier: NormalizedTier | null;
  nextTier: NormalizedTier | null;
  effectiveUnits: number;
  activeBountyPercent: number;
  activeCashbackRupees: number;
  storeCreditRupees: number;
  isMaxTier: boolean;
  statusMessage: string;
};

type LooseRecord = Record<string, unknown>;

const num = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

// First positive number from a candidate list — rupee math never lands on ₹0
// just because a differently-named (or snake_case) field was checked first.
const pickPositive = (...values: unknown[]): number => {
  for (const v of values) {
    const n = Number(v);
    if (Number.isFinite(n) && n > 0) return n;
  }
  return 0;
};

export function getProductPrice(product: Product | LooseRecord | null | undefined): number {
  if (!product) return 0;
  const p = product as LooseRecord;
  return pickPositive(
    p.price,
    p.retailPrice,
    p.retail_price,
    p.salePrice,
    p.sale_price,
    p.basePrice,
    p.base_price,
    p.mrp,
    p.priceInr,
  );
}

export function normalizeTier(tier: unknown): NormalizedTier {
  const t = (tier ?? {}) as LooseRecord;
  return {
    tierNumber: num(t.tier_number ?? t.tierNumber),
    thresholdUnits: num(t.threshold_units ?? t.thresholdUnits ?? t.min_units ?? t.minUnits),
    bountyPercent: num(t.bounty_percent ?? t.bountyPercent ?? t.cashback_percent ?? t.cashbackPercent ?? t.percent),
  };
}

// Single source of truth for live-wave rupee math across feed, detail page,
// bag, and checkout. Accepts both camelCase and snake_case wave/tier fields.
export function getWaveSummary(
  wave: SyndicateWave | LooseRecord | null | undefined,
  product: Product | LooseRecord | null | undefined,
): WaveSummary {
  const price = getProductPrice(product);
  const w = (wave ?? {}) as LooseRecord;
  const p = (product ?? {}) as LooseRecord;

  const rawTiers = Array.isArray(w.tiers) ? (w.tiers as unknown[]) : [];
  const tiers = rawTiers
    .map(normalizeTier)
    .sort((a, b) => a.thresholdUnits - b.thresholdUnits || a.tierNumber - b.tierNumber);

  const effectiveUnits = Math.max(
    num(w.peak_units ?? w.peakUnits),
    num(w.current_units ?? w.currentUnits),
  );
  const lockedTierNum = num(w.locked_tier_number ?? w.lockedTierNumber);
  const lockedPct = num(w.locked_bounty_percent ?? w.lockedBountyPercent);

  let currentTier: NormalizedTier | null = null;
  for (const tier of tiers) {
    if (tier.thresholdUnits <= effectiveUnits || (lockedTierNum > 0 && tier.tierNumber <= lockedTierNum)) {
      if (!currentTier || tier.tierNumber > currentTier.tierNumber) currentTier = tier;
    }
  }

  const activeBountyPercent = Math.max(lockedPct, currentTier?.bountyPercent ?? 0);
  const fallbackRupees = Math.round(
    num(p.bounty_amount ?? p.auto_bounty ?? p.cashback_amount ?? p.autoBounty),
  );
  const activeCashbackRupees =
    activeBountyPercent > 0 ? Math.round((price * activeBountyPercent) / 100) : fallbackRupees;
  const storeCreditRupees = Math.round(activeCashbackRupees * 1.25);

  const nextTier =
    tiers.find(
      (t) => t.thresholdUnits > effectiveUnits && t.tierNumber > (currentTier?.tierNumber || 0),
    ) ?? null;

  let statusMessage: string;
  if (nextTier) {
    const diff = Math.max(1, nextTier.thresholdUnits - effectiveUnits);
    const nextRupees = Math.round((price * nextTier.bountyPercent) / 100);
    statusMessage = `Only ${diff} more ${diff === 1 ? 'unit' : 'units'} to upgrade everyone to ₹${nextRupees.toLocaleString('en-IN')}`;
  } else {
    statusMessage = `Max Tier Unlocked! Everyone in this wave gets ₹${activeCashbackRupees.toLocaleString('en-IN')}`;
  }

  return {
    price,
    tiers,
    currentTier,
    nextTier,
    effectiveUnits,
    activeBountyPercent,
    activeCashbackRupees,
    storeCreditRupees,
    isMaxTier: !nextTier,
    statusMessage,
  };
}
