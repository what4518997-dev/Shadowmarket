import { isPitchActive } from './pitchStatus';

// Multi-field buyer ownership check for VIP pitches. A pitch belongs to the
// logged-in consumer if ANY of these match:
//   - consumer_id / recipient_id / target_user_id === user.id
//   - consumer_email / buyer_email === user.email (case-insensitive)
//   - pitch.intent_id is one of the consumer's own intent ids
export function isPitchForBuyer(
  pitch: Record<string, unknown>,
  buyer: {
    userId?: string | null;
    email?: string | null;
    myIntentIds?: Set<string> | Iterable<string>;
  },
): boolean {
  if (!pitch) return false;
  const userId = String(buyer.userId ?? '');
  const email = String(buyer.email ?? '').trim().toLowerCase();
  if (userId) {
    if (String(pitch.consumer_id ?? '') === userId) return true;
    if (String(pitch.recipient_id ?? '') === userId) return true;
    if (String(pitch.target_user_id ?? '') === userId) return true;
  }
  if (email) {
    const consumerEmail = String(pitch.consumer_email ?? pitch.consumerEmail ?? '').trim().toLowerCase();
    const buyerEmail = String(pitch.buyer_email ?? pitch.buyerEmail ?? '').trim().toLowerCase();
    if (consumerEmail === email || buyerEmail === email) return true;
  }
  if (buyer.myIntentIds) {
    const intentId = String(pitch.intent_id ?? pitch.intentId ?? '');
    for (const ownId of buyer.myIntentIds) {
      if (ownId && ownId === intentId) return true;
    }
  }
  return false;
}

// Accepts either a raw DB row (snake_case) or an app Pitch object (camelCase).
export function isPitchStillActive(pitch: Record<string, unknown>, nowMs = Date.now()): boolean {
  return isPitchActive(
    {
      is_claimed: pitch.is_claimed ?? (pitch.isClaimed as boolean | undefined),
      claimed_at: pitch.claimed_at ?? (pitch.claimedAt as string | undefined),
      status: pitch.status,
      expires_at: pitch.expires_at ?? (pitch.expiresAt as number | string | undefined),
    },
    nowMs,
  ).valueOf();
}

const READ_KEY_PREFIX = 'shadowmarket_read_notifs_';

export const readNotifsKey = (userId: string) => `${READ_KEY_PREFIX}${userId}`;

export function getReadPitchNotifIds(userId: string | null | undefined): Set<string> {
  if (!userId) return new Set();
  try {
    const raw = window.localStorage.getItem(readNotifsKey(userId));
    const parsed = raw ? (JSON.parse(raw) as string[]) : [];
    return new Set(Array.isArray(parsed) ? parsed : []);
  } catch {
    return new Set();
  }
}

export function markPitchNotifRead(userId: string | null | undefined, pitchId: string): void {
  if (!userId || !pitchId) return;
  try {
    const ids = getReadPitchNotifIds(userId);
    ids.add(pitchId);
    window.localStorage.setItem(readNotifsKey(userId), JSON.stringify(Array.from(ids)));
  } catch {
    /* ignore */
  }
}
