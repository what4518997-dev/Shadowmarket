import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { Lock, ShieldCheck, MapPin, Package, Loader2, AlertTriangle, Pencil } from 'lucide-react';
import { Modal } from './Modal';
import { AddressGuardModal } from './AddressGuardModal';
import { useMarket } from '../context/MarketContext';
import { calculateNetCashBounty } from '../utils/netCashBounty';
import type { BagItem } from '../types';

type CheckoutOutcome = 'succeeded' | 'partial' | null;

export function BagCheckoutConfirmModal({
  open,
  onClose,
  items,
  lineBounties,
  totalRetail,
  appliedBrandCredits,
}: {
  open: boolean;
  onClose: () => void;
  items: BagItem[];
  lineBounties: Array<{ productId: string; bounty: number }>;
  totalRetail: number;
  appliedBrandCredits: Record<string, number>;
}) {
  const { addresses, checkoutBag, refreshAllMarketData, pushToast } = useMarket();
  const navigate = useNavigate();
  const [processing, setProcessing] = useState(false);
  const [outcome, setOutcome] = useState<CheckoutOutcome>(null);
  const [addressEditorOpen, setAddressEditorOpen] = useState(false);
  const [selectedAddressId, setSelectedAddressId] = useState<string | null>(null);

  const savedAddresses = addresses;
  const selectedAddress = useMemo(
    () =>
      savedAddresses.find((a) => a.id === selectedAddressId) ??
      savedAddresses.find((a) => a.isDefault) ??
      savedAddresses[0] ??
      null,
    [savedAddresses, selectedAddressId],
  );

  const lineBountyMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const entry of lineBounties) map.set(entry.productId, entry.bounty);
    return map;
  }, [lineBounties]);

  const itemCount = items.reduce((sum, i) => sum + (Math.max(1, Number(i.quantity) || 1)), 0);

  // Per-item proportional bounty when Brand Credit is applied: each item's
  // cashback scales with the net cash actually paid for that item's brand.
  const itemBreakdowns = useMemo(
    () =>
      items.map((item) => {
        const lineBounty = lineBountyMap.get(item.productId) ?? item.autoBounty;
        const qty = Math.max(1, Number(item.quantity) || 1);
        const gross = item.priceInr * qty;
        const credit = Math.min(appliedBrandCredits[item.brandName] ?? 0, gross);
        return {
          item,
          breakdown: calculateNetCashBounty(gross, credit, lineBounty * qty),
        };
      }),
    [items, lineBountyMap, appliedBrandCredits],
  );
  const totals = itemBreakdowns.reduce(
    (acc, { breakdown }) => ({
      gross: acc.gross + breakdown.grossSubtotal,
      credit: acc.credit + breakdown.brandCreditUsed,
      netCash: acc.netCash + breakdown.netCashPaid,
      bounty: acc.bounty + breakdown.effectiveBounty,
    }),
    { gross: 0, credit: 0, netCash: 0, bounty: 0 },
  );
  const totalStoreCreditEquivalent = Math.round(totals.bounty * 1.25);

  const handleConfirm = async () => {
    if (processing || !selectedAddress) return;
    setProcessing(true);
    try {
      const result = await checkoutBag(selectedAddress.id, appliedBrandCredits);
      if (result.failedItems.length === 0) {
        setOutcome('succeeded');
        await refreshAllMarketData();
        pushToast('success', 'Checkout complete! Orders placed and flips locked in escrow.');
        // Auto-redirect to My Purchases on full success; partial failures keep
        // the buyer here with the failed items still in the bag.
        navigate('/consumer/orders');
        window.scrollTo({ top: 0, behavior: 'auto' });
        setTimeout(() => {
          setOutcome(null);
          onClose();
        }, 1400);
      } else {
        setOutcome('partial');
        const first = result.failedItems[0];
        const names = result.failedItems
          .slice(0, 2)
          .map((f) => `${f.productTitle} (${f.size} · ${f.color})`)
          .join(', ');
        const more = result.failedItems.length > 2 ? ` and ${result.failedItems.length - 2} more` : '';
        pushToast(
          'error',
          first
            ? `Checkout failed for ${names}${more}: ${first.error}. These items are still in your bag.`
            : 'Some items could not be checked out. They are still in your bag.',
        );
      }
    } catch {
      setOutcome('partial');
      pushToast('error', 'Checkout failed. Your items are still in your bag — please try again.');
    } finally {
      setProcessing(false);
    }
  };

  const handleAddressSaved = (addressId: string) => {
    setSelectedAddressId(addressId);
    setAddressEditorOpen(false);
  };

  return (
    <>
      <Modal open={open} onClose={processing ? () => {} : onClose} title="Confirm Escrow Checkout" maxWidth="max-w-lg">
        {outcome === 'succeeded' ? (
          <motion.div
            initial={{ opacity: 0, scale: 0.9 }}
            animate={{ opacity: 1, scale: 1 }}
            className="flex flex-col items-center justify-center gap-3 py-8"
          >
            <ShieldCheck size={48} className="text-[#00E676]" />
            <p className="text-lg font-bold text-white">Orders Locked in Escrow!</p>
            <p className="text-sm text-platinum/70">Your flips are safe until delivery.</p>
          </motion.div>
        ) : (
          <div className="space-y-5">
            {/* Header badge */}
            <div className="flex items-center gap-2 rounded-xl border border-[#1F1F24] bg-[#060608] px-3.5 py-2.5">
              <Package size={14} className="text-[#00E676]" />
              <span className="text-xs font-semibold text-white">
                {items.length} item{items.length === 1 ? '' : 's'} · {itemCount} unit{itemCount === 1 ? '' : 's'}
              </span>
            </div>

            {/* Delivery address */}
            {selectedAddress ? (
              <div className="rounded-xl border border-[#1F1F24] bg-[#060608] p-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="mb-1 text-[10px] font-medium uppercase tracking-[0.15em] text-platinum/60">
                      Shipping To
                    </p>
                    <p className="text-sm text-white">{selectedAddress.fullName}</p>
                    <p className="text-xs text-platinum">
                      {selectedAddress.houseNo}, {selectedAddress.area}, {selectedAddress.city}, {selectedAddress.state} {selectedAddress.pincode}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setAddressEditorOpen(true)}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[#00E676] hover:text-white"
                  >
                    <Pencil size={11} />
                    Change
                  </button>
                </div>
              </div>
            ) : (
              <div className="rounded-xl border border-amber-400/20 bg-amber-400/5 p-4">
                <p className="flex items-center gap-1.5 text-xs font-semibold text-amber-400">
                  <AlertTriangle size={13} />
                  A shipping address is required before checkout.
                </p>
                <button
                  type="button"
                  onClick={() => setAddressEditorOpen(true)}
                  className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-amber-400/40 px-3 py-2 text-xs font-semibold text-amber-400 transition-colors hover:bg-amber-400/10"
                >
                  <MapPin size={13} />
                  Add shipping address
                </button>
              </div>
            )}

            {/* Itemized summary */}
            <div className="space-y-2.5 rounded-xl border border-[#1F1F24] bg-[#060608] p-4">
              <p className="text-[10px] font-semibold uppercase tracking-[0.15em] text-platinum/60">
                Order Summary
              </p>
              {items.map((item) => {
                const qty = Math.max(1, Number(item.quantity) || 1);
                return (
                  <div key={item.id} className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-semibold text-white">{item.productTitle}</p>
                      <p className="text-[10px] text-platinum">{item.brandName}</p>
                      <p className="text-[10px] text-platinum/70">
                        {item.size} · {item.color} · × {qty}
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="text-xs font-bold text-white">
                        ₹{(item.priceInr * qty).toLocaleString('en-IN')}
                      </p>
                      <p className="text-[10px] font-semibold text-[#00E676]">
                        +₹{(itemBreakdowns.find((b) => b.item.id === item.id)?.breakdown.effectiveBounty ?? 0).toLocaleString('en-IN')}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Escrow totals */}
            <div className="space-y-2 rounded-xl border border-[#1F1F24] bg-[#060608] p-4">
              <div className="flex justify-between text-xs">
                <span className="text-platinum">Order Subtotal</span>
                <span className="font-semibold text-white">₹{totals.gross.toLocaleString('en-IN')}</span>
              </div>
              {totals.credit > 0 && (
                <div className="flex justify-between text-xs">
                  <span className="text-amber-300">Brand Credit Applied</span>
                  <span className="font-semibold text-amber-300">-₹{totals.credit.toLocaleString('en-IN')}</span>
                </div>
              )}
              <div className="flex justify-between text-xs">
                <span className="text-platinum">Net Cash Held in Escrow</span>
                <span className="font-bold text-white">₹{totals.netCash.toLocaleString('en-IN')}</span>
              </div>
              <div className="flex justify-between text-xs">
                <span className="text-platinum">Flips Unlocked on Delivery</span>
                <span className="text-right">
                  <span className="block font-semibold text-[#00E676]">₹{totals.bounty.toLocaleString('en-IN')}</span>
                  {totals.bounty > 0 && (
                    <span className="block text-[9px] font-medium text-[#00E676]/80">
                      or ₹{totalStoreCreditEquivalent.toLocaleString('en-IN')} with 1.25x Store Credit
                    </span>
                  )}
                </span>
              </div>
              {totals.credit > 0 && (
                <p className="text-[10px] italic text-platinum/60">
                  Flips are calculated proportionally on net cash paid (excluding Brand Credit).
                </p>
              )}
              <div className="flex justify-between border-t border-[#1F1F24] pt-2 text-xs">
                <span className="text-platinum">Retail Total</span>
                <span className="font-semibold text-white">₹{totalRetail.toLocaleString('en-IN')}</span>
              </div>
              <p className="flex items-start gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-2 text-[10px] leading-relaxed text-emerald-400">
                <ShieldCheck size={12} className="mt-0.5 shrink-0" />
                Payment is held safely in escrow until delivery is confirmed. Flips unlock immediately upon delivery.
              </p>
            </div>

            {/* Footer buttons */}
            <div className="flex gap-3">
              <button
                type="button"
                onClick={onClose}
                disabled={processing}
                className="flex-1 rounded-xl border border-[#1F1F24] bg-[#060608] px-4 py-3 text-sm font-semibold text-platinum transition-all duration-300 hover:text-white disabled:cursor-not-allowed disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirm}
                disabled={processing || !selectedAddress}
                className="flex-1 inline-flex items-center justify-center gap-2 rounded-xl bg-[#00E676] px-4 py-3 text-sm font-semibold text-[#060608] transition-all duration-300 hover:bg-[#00C853] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {processing ? (
                  <>
                    <Loader2 size={15} className="animate-spin" />
                    Processing...
                  </>
                ) : (
                  <>
                    <Lock size={15} />
                    {outcome === 'partial' ? 'Retry Checkout' : `Confirm & Lock ₹${totals.netCash.toLocaleString('en-IN')} in Escrow`}
                  </>
                )}
              </button>
            </div>
          </div>
        )}
      </Modal>
      <AddressGuardModal
        open={addressEditorOpen}
        onClose={() => setAddressEditorOpen(false)}
        onComplete={handleAddressSaved}
        initialAddress={selectedAddress}
      />
    </>
  );
}
