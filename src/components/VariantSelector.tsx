import { Lock } from 'lucide-react';

type VariantSelectorProps = {
  label: string;
  options: string[];
  selected: string | null;
  onSelect: (value: string) => void;
  // When set, only these options stay selectable; everything else is
  // disabled and dimmed (VIP Offer Mode locks the pitched variant).
  lockedOptions?: string[] | null;
  // Options with zero stock for the current pairing render with a subtle
  // muted/dashed border but stay 100% selectable — the buyer's click must
  // always register.
  mutedOptions?: string[];
};

export function VariantSelector({
  label,
  options,
  selected,
  onSelect,
  lockedOptions,
  mutedOptions,
}: VariantSelectorProps) {
  const isLockedList = Array.isArray(lockedOptions) && lockedOptions.length > 0;
  const mutedList = (mutedOptions ?? []).map((o) => o.trim().toLowerCase());
  return (
    <div>
      <p className="mb-2 text-[10px] font-medium uppercase tracking-[0.15em] text-platinum">
        {label}
        {selected && (
          <span className="ml-2 normal-case tracking-normal text-platinum/70">
            {selected}
          </span>
        )}
        {isLockedList && (
          <span className="ml-2 inline-flex items-center gap-1 normal-case tracking-normal text-[10px] font-semibold text-amber-400">
            <Lock size={9} />
            Variant locked to VIP Pitch
          </span>
        )}
      </p>
      <div className="flex flex-wrap gap-2">
        {options.map((opt) => {
          const active = selected === opt;
          const muted = mutedList.includes(opt.trim().toLowerCase());
          const allowed = !isLockedList || lockedOptions!.includes(opt);
          return (
            <button
              key={opt}
              type="button"
              onClick={() => allowed && onSelect(opt)}
              disabled={!allowed}
              className={`rounded-lg border px-3.5 py-2 text-xs font-medium transition-all duration-300 ease-in-out ${
                active
                  ? 'border-[#00E676] text-[#00E676] bg-[#00E676]/10'
                  : allowed
                    ? muted
                      ? 'border-dashed border-[#2A2A2E] text-platinum/50 hover:border-platinum/40 hover:text-platinum'
                      : 'border-[#1F1F24] text-platinum hover:border-platinum/50 hover:text-white'
                    : 'border-[#1F1F24] text-platinum/50 opacity-40 cursor-not-allowed'
              }`}
            >
              {opt}
            </button>
          );
        })}
      </div>
    </div>
  );
}
