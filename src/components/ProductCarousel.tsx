import { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { ChevronLeft, ChevronRight, Building2 } from 'lucide-react';

function PlaceholderCanvas({ brandName, label }: { brandName?: string; label: string }) {
  const monogram = (brandName || 'SM').trim().slice(0, 2).toUpperCase();
  return (
    <div className="img-placeholder flex h-full w-full flex-col items-center justify-center gap-2">
      <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-white/10 bg-white/5">
        <Building2 size={24} className="text-platinum" />
      </div>
      <span className="text-[10px] font-bold uppercase tracking-[0.25em] text-platinum">
        {monogram}
      </span>
      <span className="text-[10px] text-platinum/60">{label}</span>
    </div>
  );
}

export function ProductCarousel({
  images,
  badge,
  ribbon,
  creditRibbon,
  brandName,
  onIndexChange,
}: {
  images: string[];
  badge?: React.ReactNode;
  ribbon?: React.ReactNode;
  creditRibbon?: React.ReactNode;
  brandName?: string;
  onIndexChange?: (index: number) => void;
}) {
  const [currentIndex, setCurrentIndex] = useState(0);
  const [imgError, setImgError] = useState(false);

  if (images.length === 0) {
    return (
      <div className="relative aspect-square overflow-hidden rounded-t-2xl">
        <PlaceholderCanvas brandName={brandName} label="Image coming soon" />
        {ribbon && <div className="absolute left-2.5 top-2.5 z-10">{ribbon}</div>}
        {creditRibbon && <div className="absolute right-2.5 top-2.5 z-10">{creditRibbon}</div>}
      </div>
    );
  }

  if (images.length === 1) {
    return (
      <div className="relative aspect-square overflow-hidden rounded-t-2xl">
        {imgError ? (
          <PlaceholderCanvas brandName={brandName} label="Image unavailable" />
        ) : (
          <img
            src={images[0]}
            alt="Product"
            className="h-full w-full object-cover"
            onError={() => setImgError(true)}
          />
        )}
        {ribbon && <div className="absolute left-2.5 top-2.5 z-10">{ribbon}</div>}
        {creditRibbon && <div className="absolute right-2.5 top-2.5 z-10">{creditRibbon}</div>}
        {badge && <div className="absolute bottom-2.5 left-2.5 z-10">{badge}</div>}
      </div>
    );
  }

  const goPrev = (e: React.MouseEvent) => {
    e.stopPropagation();
    setCurrentIndex((i) => {
      const next = i === 0 ? images.length - 1 : i - 1;
      onIndexChange?.(next);
      return next;
    });
  };
  const goNext = (e: React.MouseEvent) => {
    e.stopPropagation();
    setCurrentIndex((i) => {
      const next = i === images.length - 1 ? 0 : i + 1;
      onIndexChange?.(next);
      return next;
    });
  };

  return (
    <div className="group relative aspect-square overflow-hidden rounded-t-2xl">
      <AnimatePresence initial={false} mode="wait">
        {imgError ? (
          <PlaceholderCanvas brandName={brandName} label="Image unavailable" />
        ) : (
          <motion.img
            key={currentIndex}
            src={images[currentIndex]}
            alt={`Product view ${currentIndex + 1}`}
            className="h-full w-full object-cover"
            initial={{ opacity: 0, scale: 1.02 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.3, ease: 'easeOut' }}
            onError={() => setImgError(true)}
          />
        )}
      </AnimatePresence>

      {ribbon && <div className="absolute left-2.5 top-2.5 z-10">{ribbon}</div>}
      {creditRibbon && <div className="absolute right-2.5 top-2.5 z-10">{creditRibbon}</div>}
      {badge && <div className="absolute bottom-2.5 left-2.5 z-10">{badge}</div>}

      <button
        onClick={goPrev}
        className="absolute left-2 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full border border-white/20 bg-black/50 text-white opacity-0 backdrop-blur-md transition-all duration-300 ease-in-out group-hover:opacity-100 hover:bg-black/70"
        aria-label="Previous image"
      >
        <ChevronLeft size={18} />
      </button>
      <button
        onClick={goNext}
        className="absolute right-2 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full border border-white/20 bg-black/50 text-white opacity-0 backdrop-blur-md transition-all duration-300 ease-in-out group-hover:opacity-100 hover:bg-black/70"
        aria-label="Next image"
      >
        <ChevronRight size={18} />
      </button>

      {/* Dots */}
      <div className="absolute bottom-3 left-1/2 flex -translate-x-1/2 gap-1.5">
        {images.map((_, idx) => (
          <button
            key={idx}
            onClick={(e) => {
              e.stopPropagation();
              setCurrentIndex(idx);
              onIndexChange?.(idx);
            }}
            className={`h-1.5 rounded-full transition-all duration-300 ${
              idx === currentIndex
                ? 'w-5 bg-white'
                : 'w-1.5 bg-white/40 hover:bg-white/70'
            }`}
            aria-label={`Go to image ${idx + 1}`}
          />
        ))}
      </div>
    </div>
  );
}
