import { useNavigate } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { X, Zap, Sparkles, ChevronRight, ImageOff } from 'lucide-react';
import type { Pitch } from '../types';
import { EmptyState } from './EmptyState';

// Shared VIP Pitches list used by the Intents tab and the /consumer/intent/:id
// deep link. Renders inline — never routes the user back to the public Feed.
export function VipPitchesPanel({
  pitches,
  focusedIntentId,
  onClearFocus,
}: {
  pitches: Pitch[];
  focusedIntentId: string | null;
  onClearFocus: () => void;
}) {
  const navigate = useNavigate();

  if (pitches.length === 0) {
    return (
      <EmptyState
        icon={<Zap size={28} />}
        title="No VIP pitches yet."
        subtitle="When a brand wants your business, its exclusive offer lands here — inside your Intents."
      />
    );
  }

  return (
    <div className="space-y-3">
      <AnimatePresence mode="popLayout">
        {pitches.map((pitch) => {
          const creditPreview = Math.round(Number(pitch.bountyAmount || 0) * 1.25);
          return (
            <motion.div
              key={pitch.id}
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              className={`overflow-hidden rounded-2xl border transition-all duration-300 ${
                focusedIntentId === pitch.intentId
                  ? 'border-[#00E676]/50 bg-[#00E676]/[0.04]'
                  : 'border-[#1F1F24] bg-[#111114]'
              }`}
            >
              <div className="flex gap-3 p-4">
                {pitch.productImage ? (
                  <img
                    src={pitch.productImage}
                    alt={pitch.productTitle}
                    className="h-20 w-20 shrink-0 rounded-xl object-cover"
                  />
                ) : (
                  <div className="flex h-20 w-20 shrink-0 items-center justify-center rounded-xl bg-[#060608] text-platinum/40">
                    <ImageOff size={18} />
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-xs font-bold text-white">{pitch.brandName}</p>
                      <p className="mt-0.5 truncate text-[11px] text-platinum">{pitch.productTitle}</p>
                    </div>
                    <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-amber-400/40 bg-amber-400/10 px-2 py-0.5 text-[9px] font-bold text-amber-400">
                      <Sparkles size={8} />
                      VIP
                    </span>
                  </div>
                  <p className="mt-1.5 text-sm font-bold text-white">
                    ₹{Number(pitch.originalPrice || 0).toLocaleString('en-IN')}
                  </p>
                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                    <span className="rounded-md border border-[#00E676]/30 bg-[#00E676]/10 px-2 py-0.5 text-[10px] font-semibold text-[#00E676]">
                      ₹{Number(pitch.bountyAmount || 0).toLocaleString('en-IN')} flips
                    </span>
                    <span className="rounded-md border border-amber-400/30 bg-amber-400/10 px-2 py-0.5 text-[10px] font-semibold text-amber-300">
                      1.25x Store Credit — ₹{creditPreview.toLocaleString('en-IN')}
                    </span>
                  </div>
                  <p className="mt-1.5 text-[10px] italic leading-relaxed text-platinum/70">
                    "{pitch.brandName} picked your intent for an exclusive VIP offer — flips locked above the catalog rate."
                  </p>
                </div>
              </div>
              <button
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  navigate(`/consumer/product/${pitch.productId}`, {
                    state: {
                      activeVipPitch: {
                        pitchId: pitch.id,
                        intentId: pitch.intentId,
                        productId: pitch.productId,
                        brandName: pitch.brandName,
                        pitchedCashback: Math.round(Number(pitch.bountyAmount || 0)),
                      },
                    },
                  });
                }}
                className="cta-vibrant flex w-full items-center justify-center gap-1.5 py-2.5 text-xs font-bold"
              >
                View &amp; Claim Offer
                <ChevronRight size={13} />
              </button>
            </motion.div>
          );
        })}
      </AnimatePresence>

      {focusedIntentId && (
        <button
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onClearFocus();
          }}
          className="inline-flex items-center gap-1.5 rounded-full border border-[#1F1F24] bg-[#111114] px-3 py-1.5 text-[11px] font-semibold text-platinum transition-colors hover:text-white"
        >
          <X size={11} />
          Show All Pitches
        </button>
      )}
    </div>
  );
}
