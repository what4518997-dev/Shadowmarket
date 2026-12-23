import { Copy, Check, ExternalLink } from 'lucide-react';
import { useState } from 'react';
import { getTrackingUrl } from '../utils/courierTracking';
import type { Order } from '../types';

// "Track Live" link + copy-AWB button, shared by MyPurchases and Superadmin.
export function TrackingActions({ order }: { order: Order }) {
  const [copied, setCopied] = useState(false);
  const awb = String(order.trackingNumber ?? '').trim();
  if (!awb) return null;
  const url = order.trackingUrl || getTrackingUrl(String(order.courier ?? 'Shiprocket'), awb);

  const copyAwb = async () => {
    try {
      await navigator.clipboard.writeText(awb);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // clipboard unavailable (permissions / http) — ignore silently
    }
  };

  return (
    <div className="mt-3 flex flex-wrap items-center gap-2">
      <a
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex items-center gap-1.5 rounded-lg border border-sky-400/40 bg-sky-400/10 px-3 py-1.5 text-[11px] font-semibold text-sky-300 transition-all hover:bg-sky-400/20"
      >
        <ExternalLink size={12} />
        Track Live ↗
      </a>
      <button
        type="button"
        onClick={() => void copyAwb()}
        className="inline-flex items-center gap-1.5 rounded-lg border border-[#1F1F24] bg-[#060608] px-3 py-1.5 text-[11px] font-semibold text-platinum transition-all hover:text-white"
        title={`AWB: ${awb}`}
      >
        {copied ? <Check size={12} className="text-[#00E676]" /> : <Copy size={12} />}
        {copied ? 'Copied' : `AWB ${awb}`}
      </button>
    </div>
  );
}
