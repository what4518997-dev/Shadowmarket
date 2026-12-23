import type { CSSProperties } from 'react';

interface KrayarkLogoProps {
  variant?: 'hero' | 'nav';
}

function KrayarkEmblem({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={className} fill="none" aria-hidden="true">
      <defs>
        <linearGradient id="krayarkSilver" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#FFFFFF" />
          <stop offset="50%" stopColor="#CBD5E1" />
          <stop offset="100%" stopColor="#94A3B8" />
        </linearGradient>
        <linearGradient id="krayarkEmerald" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#6EE7B7" />
          <stop offset="50%" stopColor="#10B981" />
          <stop offset="100%" stopColor="#059669" />
        </linearGradient>
      </defs>
      <polygon points="32,4 34.5,12 34.5,52 32,60 29.5,52 29.5,12" fill="url(#krayarkEmerald)" />
      <path
        d="M28 8 L4 32 L28 56 M36 8 L60 32 L36 56"
        fill="none"
        stroke="url(#krayarkSilver)"
        strokeWidth="2.5"
        strokeLinejoin="miter"
      />
      <path
        d="M25.5 18 V46 M16 24 L25 32 L16 40 M38.5 18 V46 M48 24 L39 32 L48 40"
        fill="none"
        stroke="url(#krayarkSilver)"
        strokeWidth="2.6"
        strokeLinecap="square"
        strokeLinejoin="miter"
      />
    </svg>
  );
}

function Wordmark({ textSizeClass, containerStyle }: { textSizeClass: string; containerStyle?: CSSProperties }) {
  const metallicText: CSSProperties = {
    backgroundImage:
      'linear-gradient(180deg, #FFFFFF 0%, #F1F5F9 44%, #64748B 52%, #CBD5E1 85%, #FFFFFF 100%)',
    WebkitBackgroundClip: 'text',
    backgroundClip: 'text',
    color: 'transparent',
  };
  return (
    <span
      className={`inline-block px-2 py-1 ${textSizeClass} font-normal tracking-normal leading-none`}
      style={{ fontFamily: "'Alex Brush', cursive", fontWeight: 400, ...containerStyle }}
    >
      <span style={metallicText}>Kra</span>
      <span
        className="drop-shadow-[0_0_8px_rgba(16,185,129,0.5)]"
        style={{
          backgroundImage:
            'linear-gradient(180deg, #D1FAE5 0%, #34D399 44%, #047857 54%, #10B981 88%, #6EE7B7 100%)',
          WebkitBackgroundClip: 'text',
          backgroundClip: 'text',
          color: 'transparent',
        }}
      >
        y
      </span>
      <span style={metallicText}>ark</span>
    </span>
  );
}

export default function KrayarkLogo({ variant = 'nav' }: KrayarkLogoProps) {
  if (variant === 'hero') {
    return (
      <div className="flex flex-col items-center">
        <KrayarkEmblem className="mb-3 h-16 w-16" />
        <Wordmark
          textSizeClass="text-6xl sm:text-7xl leading-tight"
          containerStyle={{
            filter:
              'drop-shadow(0 -0.75px 0 rgba(255,255,255,0.32)) drop-shadow(0 2px 1px rgba(0,0,0,0.95)) drop-shadow(0 6px 12px rgba(0,0,0,0.65))',
          }}
        />
      </div>
    );
  }

  return (
    <div className="flex items-center gap-2">
      <KrayarkEmblem className="h-8 w-8 shrink-0" />
      <Wordmark
        textSizeClass="text-3xl leading-none"
        containerStyle={{ filter: 'drop-shadow(0 1px 1px rgba(0,0,0,0.9))' }}
      />
    </div>
  );
}
