import { useEffect, useState } from 'react';
import KrayarkLogo from './KrayarkLogo';

const SPLASH_SEEN_KEY = 'krayark_splash_seen';

export default function SplashScreen() {
  const [visible, setVisible] = useState(false);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    if (sessionStorage.getItem(SPLASH_SEEN_KEY) === '1') return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    sessionStorage.setItem(SPLASH_SEEN_KEY, '1');
    setMounted(true);
    setVisible(true);

    const fadeTimer = window.setTimeout(() => setVisible(false), 950);
    const unmountTimer = window.setTimeout(() => setMounted(false), 1250);
    return () => {
      window.clearTimeout(fadeTimer);
      window.clearTimeout(unmountTimer);
    };
  }, []);

  if (!mounted) return null;

  return (
    <div
      className={`fixed inset-0 z-[9999] flex flex-col items-center justify-center bg-[#070B09] transition-opacity duration-300 ${
        visible ? 'opacity-100' : 'opacity-0 pointer-events-none'
      }`}
    >
      <style>{`
        @keyframes krayark-splash-rise {
          0% { transform: translateY(10px) scale(0.94); opacity: 0; }
          100% { transform: translateY(0) scale(1); opacity: 1; }
        }
        @keyframes krayark-splash-glow {
          0%, 100% { filter: brightness(1); }
          50% { filter: brightness(1.18) drop-shadow(0 0 22px rgba(16, 185, 129, 0.35)); }
        }
        @keyframes krayark-splash-sub {
          0%, 30% { opacity: 0; }
          100% { opacity: 1; }
        }
      `}</style>
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'radial-gradient(circle, rgba(16,185,129,0.14) 0%, transparent 65%)',
        }}
      />
      <div
        className="relative flex flex-col items-center"
        style={{
          animation: 'krayark-splash-rise 400ms cubic-bezier(0.16, 1, 0.3, 1) both',
        }}
      >
        <div style={{ animation: 'krayark-splash-glow 550ms ease-in-out 300ms both' }}>
          <KrayarkLogo variant="hero" />
        </div>
      </div>
      <p
        className="relative mt-5 text-[10px] uppercase tracking-[0.3em] text-slate-400"
        style={{ animation: 'krayark-splash-sub 550ms ease-out 300ms both' }}
      >
        Verified Reverse Marketplace
      </p>
    </div>
  );
}
