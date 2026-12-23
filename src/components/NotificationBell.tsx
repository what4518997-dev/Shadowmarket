import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { Bell, Trash2, CheckCheck, Package, Zap, Wallet, AlertTriangle, X, Info, ChevronRight, Radar } from 'lucide-react';
import { useMarket } from '../context/MarketContext';
import { triggerOpenVipPitches } from '../utils/vipPitchesEvent';
import { isPitchForBuyer, isPitchStillActive, getReadPitchNotifIds, markPitchNotifRead } from '../utils/pitchNotifications';
import { getIntentKeyword, isLiveBuyerIntent } from '../utils/productDisplay';
import type { AppNotification, NotificationType } from '../types';

const ICONS: Record<NotificationType, React.ReactNode> = {
  order: <Package size={14} className="text-[#00E676]" />,
  vip_pitch: <Zap size={14} className="text-amber-400" />,
  wallet_cashout: <Wallet size={14} className="text-[#00E676]" />,
  dispute: <AlertTriangle size={14} className="text-red-400" />,
  intent: <Zap size={14} className="text-amber-400" />,
  system: <Info size={14} className="text-platinum" />,
};

// Brand-side read tracking for derived keyword-alert notifications. Only
// notification IDs are stored — the notifications themselves are always
// re-derived from live buyer_intents x keyword_alerts.
export function getReadKeywordNotifIds(userId?: string | null): Set<string> {
  if (!userId) return new Set();
  try {
    const raw = window.localStorage.getItem(`shadowmarket_read_notifs_${userId}`);
    const arr = raw ? (JSON.parse(raw) as string[]) : [];
    return new Set(Array.isArray(arr) ? arr : []);
  } catch {
    return new Set();
  }
}

export function markKeywordNotifRead(userId: string | null | undefined, notifId: string) {
  if (!userId) return;
  try {
    const key = `shadowmarket_read_notifs_${userId}`;
    const raw = window.localStorage.getItem(key);
    const arr = raw ? (JSON.parse(raw) as string[]) : [];
    if (!Array.isArray(arr)) return;
    if (!arr.includes(notifId)) {
      window.localStorage.setItem(key, JSON.stringify([...arr, notifId]));
    }
  } catch {
    /* ignore */
  }
}

function timeAgo(ts: number): string {
  const diff = Date.now() - ts;
  const m = Math.floor(diff / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

export function NotificationBell() {
  const {
    notifications,
    markAllNotificationsRead,
    removeNotification,
    markNotificationRead,
    session,
    pitches,
    intents,
    authUser,
    keywordAlerts,
  } = useMarket();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<'all' | 'unread'>('all');

  // VIP pitch notifications are derived DIRECTLY from the live Supabase
  // pitches list — never from a brand-written localStorage array, which
  // cannot cross accounts or browsers.
  const vipPitchNotifs = useMemo<AppNotification[]>(() => {
    if (!authUser) return [];
    const myIntentIds = new Set(intents.map((i) => i.id));
    const readSet = getReadPitchNotifIds(authUser.id);
    return pitches
      .filter((p) => {
        const rec = p as unknown as Record<string, unknown>;
        return (
          isPitchStillActive(rec) &&
          isPitchForBuyer(rec, {
            userId: authUser.id,
            email: authUser.email,
            myIntentIds,
          })
        );
      })
      .map((p) => ({
        id: `pitch-${p.id}`,
        consumerEmail: authUser.email,
        type: 'vip_pitch' as const,
        title: `VIP Pitch from ${p.brandName}`,
        description: `${p.productTitle} — ₹${p.bountyAmount.toLocaleString('en-IN')} flips offer`,
        link: 'vip-pitches',
        timestamp: (() => {
          const t = new Date(p.createdAt).getTime();
          return Number.isFinite(t) ? t : Date.now();
        })(),
        read: readSet.has(p.id),
      }));
  }, [pitches, intents, authUser]);

  const userNotifs = notifications.filter(
    (n) => n.consumerEmail === session.email,
  );

  // Brand keyword-alert notifications are derived DIRECTLY from live
  // buyer_intents matched against this brand's saved keyword_alerts — there is
  // no notifications table. Read IDs live in localStorage per user.
  const keywordAlertNotifs = useMemo<AppNotification[]>(() => {
    if (!authUser || keywordAlerts.length === 0) return [];
    const readSet = getReadKeywordNotifIds(authUser.id);
    const nowMs = Date.now();
    const items: AppNotification[] = [];
    for (const intent of intents) {
      if (!isLiveBuyerIntent(intent, nowMs)) continue;
      const intentKw = getIntentKeyword(intent).trim().toLowerCase();
      if (!intentKw) continue;
      for (const alert of keywordAlerts) {
        const alertKw = alert.keyword.trim().toLowerCase();
        if (!alertKw) continue;
        if (!(intentKw.includes(alertKw) || alertKw.includes(intentKw))) continue;
        // Only intents created at/after the alert was set (60s skew buffer).
        if (intent.createdAt < alert.createdAt - 60000) continue;
        items.push({
          id: `kw_alert_${alert.id}_${intent.id}`,
          consumerEmail: session.email,
          type: 'intent' as const,
          title: `Keyword Alert: ${alert.keyword}`,
          description: `New live buyer looking for '${getIntentKeyword(intent)}'`,
          link: `/brand/radar?keyword=${encodeURIComponent(alert.keyword)}`,
          timestamp: intent.createdAt,
          read: readSet.has(`kw_alert_${alert.id}_${intent.id}`),
        });
        break;
      }
    }
    return items;
  }, [intents, keywordAlerts, authUser, session.email]);

  const merged = [...vipPitchNotifs, ...keywordAlertNotifs, ...userNotifs].sort(
    (a, b) => b.timestamp - a.timestamp,
  );
  const unreadCount = merged.filter((n) => !n.read).length;
  const display = tab === 'unread' ? merged.filter((n) => !n.read) : merged;

  const isPitchNotif = (n: AppNotification) => n.id.startsWith('pitch-');
  const isKeywordNotif = (n: AppNotification) => n.id.startsWith('kw_alert_');

  const handleKeywordNotifClick = (n: AppNotification) => {
    // Persist read by deterministic notification ID, close, then open Demand
    // Radar pre-filled with the matched keyword via sessionStorage handoff.
    markKeywordNotifRead(authUser?.id, n.id);
    const keyword = decodeURIComponent(
      (n.link ?? '').split('keyword=')[1] ?? '',
    ).replace(/\+/g, ' ');
    try {
      window.sessionStorage.setItem('brandradar_prefill_keyword', keyword);
    } catch {
      /* ignore */
    }
    setOpen(false);
    navigate('/brand/radar');
  };

  const handlePitchNotifClick = (n: AppNotification) => {
    markPitchNotifRead(authUser?.id, n.id.replace(/^pitch-/, ''));
    setOpen(false);
    const intentId = n.id.replace(/^pitch-/, '');
    const pitch = pitches.find((p) => p.id === intentId);
    triggerOpenVipPitches(pitch?.intentId ?? null);
  };

  const handleNotificationClick = (n: AppNotification) => {
    if (isPitchNotif(n)) {
      handlePitchNotifClick(n);
      return;
    }
    if (isKeywordNotif(n)) {
      handleKeywordNotifClick(n);
      return;
    }
    markNotificationRead(n.id);
    setOpen(false);
    const link = n.link ?? '';
    const intentMatch = link.match(/\/consumer\/intent\/([\w-]+)/);
    if (intentMatch) {
      triggerOpenVipPitches(intentMatch[1]);
    } else if (link.startsWith('/')) {
      navigate(link);
    }
  };

  const handleMarkAllRead = () => {
    markAllNotificationsRead();
    vipPitchNotifs
      .filter((n) => !n.read)
      .forEach((n) => markPitchNotifRead(authUser?.id, n.id.replace(/^pitch-/, '')));
    keywordAlertNotifs
      .filter((n) => !n.read)
      .forEach((n) => markKeywordNotifRead(authUser?.id, n.id));
  };

  return (
    <div className="relative">
      <button
        onClick={() => setOpen((v) => !v)}
        className="relative flex h-9 w-9 items-center justify-center rounded-xl border border-[#1F1F24] bg-[#111114] text-platinum transition-all duration-300 ease-in-out hover:border-platinum/30 hover:text-white"
        aria-label="Notifications"
      >
        <Bell size={16} />
        {unreadCount > 0 && (
          <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#00E676] px-1 text-[9px] font-bold text-black shadow-[0_0_8px_rgba(0,230,118,0.6)]">
            {unreadCount}
          </span>
        )}
      </button>

      <AnimatePresence>
        {open && (
          <>
            <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
            <motion.div
              initial={{ opacity: 0, y: -8, scale: 0.97 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -8, scale: 0.97 }}
              transition={{ duration: 0.2, ease: 'easeOut' }}
              className="fixed inset-x-3 top-16 z-50 mx-auto max-w-md overflow-hidden rounded-2xl border border-[#1F1F24] bg-[#111114]/95 shadow-2xl backdrop-blur-lg md:absolute md:inset-x-auto md:right-0 md:top-12 md:w-[calc(100vw-2rem)]"
            >
              {/* Header */}
              <div className="flex items-center justify-between border-b border-[#1F1F24] px-4 py-3">
                <h3 className="text-sm font-semibold text-white">Activity Center</h3>
                <button
                  onClick={() => setOpen(false)}
                  className="text-platinum/60 transition-colors duration-300 hover:text-white"
                  aria-label="Close"
                >
                  <X size={16} />
                </button>
              </div>

              {/* Tabs */}
              <div className="flex gap-1 border-b border-[#1F1F24] px-4 py-2">
                {(['all', 'unread'] as const).map((t) => (
                  <button
                    key={t}
                    onClick={() => setTab(t)}
                    className={`rounded-lg px-3 py-1.5 text-xs font-medium capitalize transition-all duration-300 ${
                      tab === t
                        ? 'bg-[#00E676]/10 text-[#00E676]'
                        : 'text-platinum hover:text-white'
                    }`}
                  >
                    {t === 'all' ? 'All Activity' : 'Unread'}
                  </button>
                ))}
                <button
                  onClick={handleMarkAllRead}
                  className="ml-auto flex items-center gap-1 rounded-lg px-2 py-1.5 text-[10px] text-platinum transition-colors duration-300 hover:text-[#00E676]"
                >
                  <CheckCheck size={12} />
                  Mark all read
                </button>
              </div>

              {/* List */}
              <div className="max-h-80 overflow-y-auto scrollbar-thin">
                {display.length === 0 ? (
                  <p className="py-10 text-center text-xs text-platinum/60">
                    No notifications.
                  </p>
                ) : (
                  display.map((n: AppNotification) => (
                    <div
                      key={n.id}
                      role="button"
                      tabIndex={0}
                      onClick={() => handleNotificationClick(n)}
                      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') handleNotificationClick(n); }}
                      className={`group flex items-start gap-3 border-b border-[#1F1F24] px-4 py-3 transition-colors duration-300 hover:bg-[#060608]/60 ${
                        !n.read ? 'bg-[#00E676]/[0.03]' : ''
                      } cursor-pointer`}
                    >
                      <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-[#1F1F24] bg-[#060608]">
                        {ICONS[n.type]}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-semibold text-white">{n.title}</p>
                        <p className="mt-0.5 text-[11px] leading-relaxed text-platinum">
                          {n.description}
                        </p>
                        <div className="mt-1.5 flex items-center gap-3">
                          <span className="text-[10px] text-platinum/50">
                            {timeAgo(n.timestamp)}
                          </span>
                          {n.link && (
                            <span className="inline-flex items-center gap-0.5 text-[10px] font-bold text-[#00E676]">
                          {isPitchNotif(n) ? (
                            'View VIP Pitch'
                          ) : isKeywordNotif(n) ? (
                            <span className="inline-flex items-center gap-0.5"><Radar size={10} /> Inspect in Demand Radar</span>
                          ) : n.link && n.link.match(/\/consumer\/intent\/[\w-]+/) ? (
                              'View VIP Pitch'
                            ) : n.link && n.link.startsWith('/') ? (
                              'View Details'
                            ) : n.link ? (
                              n.link
                            ) : (
                              'View'
                            )}
                              <ChevronRight size={10} />
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="flex shrink-0 flex-col gap-1">
                        {!n.read && (
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              if (isPitchNotif(n)) {
                                markPitchNotifRead(authUser?.id, n.id.replace(/^pitch-/, ''));
                              } else if (isKeywordNotif(n)) {
                                markKeywordNotifRead(authUser?.id, n.id);
                              } else {
                                markNotificationRead(n.id);
                              }
                            }}
                            className="h-2 w-2 rounded-full bg-[#00E676] shadow-[0_0_6px_rgba(0,230,118,0.6)] transition-transform duration-300 hover:scale-125"
                            aria-label="Mark read"
                          />
                        )}
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            removeNotification(n.id);
                          }}
                          className="text-platinum/40 transition-colors duration-300 hover:text-red-400"
                          aria-label="Delete notification"
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </div>
  );
}
