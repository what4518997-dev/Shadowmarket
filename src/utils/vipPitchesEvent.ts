export const VIP_PITCHES_EVENT = 'shadowmarket:open-vip-pitches';

export function triggerOpenVipPitches(intentId?: string | null) {
  window.dispatchEvent(
    new CustomEvent(VIP_PITCHES_EVENT, { detail: { intentId: intentId ?? null } }),
  );
}
