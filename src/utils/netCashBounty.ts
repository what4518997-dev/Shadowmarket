export type NetCashBountyBreakdown = {
  grossSubtotal: number;
  brandCreditUsed: number;
  netCashPaid: number;
  effectiveBounty: number;
  storeCreditEquivalent: number;
};

/**
 * Proportional bounty math when Brand Credit covers part of an order:
 * cashback scales with the net cash actually paid, so 100% credit payment
 * earns zero fresh cashback (no credit loop).
 */
export function calculateNetCashBounty(
  grossSubtotal: number,
  brandCreditUsed: number,
  fullOrderBounty: number,
): NetCashBountyBreakdown {
  const safeGross = Math.max(0, Number(grossSubtotal) || 0);
  const safeCredit = Math.min(safeGross, Math.max(0, Number(brandCreditUsed) || 0));
  const netCashPaid = Math.max(0, safeGross - safeCredit);
  const effectiveBounty =
    safeGross > 0
      ? Math.round((Number(fullOrderBounty) || 0) * (netCashPaid / safeGross))
      : 0;
  return {
    grossSubtotal: safeGross,
    brandCreditUsed: safeCredit,
    netCashPaid,
    effectiveBounty,
    storeCreditEquivalent: Math.round(effectiveBounty * 1.25),
  };
}
