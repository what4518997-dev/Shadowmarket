const INACTIVE_PITCH_STATUSES = [
  'claimed',
  'completed',
  'expired',
  'deleted',
  'cancelled',
  'revoked',
];

/**
 * Single source of truth for whether a VIP pitch is still active and
 * claimable. Used everywhere active VIP pitch counts and lists are shown so
 * the tab badge and the pitch window can never disagree.
 */
export function isPitchActive(
  pitch: {
    is_claimed?: unknown;
    claimed_at?: unknown;
    status?: unknown;
    expires_at?: unknown;
  },
  nowMs: number = Date.now(),
): boolean {
  if (!pitch) return false;
  if (pitch.is_claimed === true || pitch.claimed_at) return false;
  const status = String(pitch.status ?? '').trim().toLowerCase();
  if (INACTIVE_PITCH_STATUSES.includes(status)) return false;
  const expiresAt = pitch.expires_at;
  if (expiresAt) {
    const expiryMs =
      typeof expiresAt === 'number' ? expiresAt : new Date(String(expiresAt)).getTime();
    if (Number.isFinite(expiryMs) && expiryMs <= nowMs) return false;
  }
  return true;
}
