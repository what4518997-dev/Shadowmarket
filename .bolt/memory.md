# Project memory

## Product intent & audience

- **Shadowmarket** — Vite + React consumer marketplace with India context (GSTIN, Indian couriers: Delhivery, Blue Dart, DTDC, India Post, Shiprocket); production-ready and fully featured.
- Core entities: products, orders, disputes, brand tokens (+ settings), wallet transactions, seller profiles, waves (tiered cashback bounties), buyer intents, VIP brand pitches (`pitches` table).
- Multi-role: consumers, brands, admins, Superadmin (seller verification approvals); separate Consumer and Brand sign-in portals.
- Consumer surfaces: full-screen product detail, Amazon-style My Purchases (+ Tax Invoice), buyer bag with escrow confirmation modal, Live Waves, Intents tab, dedicated VIP Pitches full-screen window, Activity Center popover.

## Brand personality & voice

- Sleek, edgy/underground aesthetic implied by name; trust-forward escrow messaging central to buyer-facing copy.

## Visual design & UX direction

- JSX + Tailwind; icons from `lucide-react` only; no other UI/theme/icon packages. Light-first with Dark theme toggle; mobile-app-style tap-first buyer UI, not modal-heavy.
- **Product detail (full page):** sticky top bar; square image stage + thumbnails; brand row with "Official Brand"/"Authorized Store" badge; price card with escrow callout (cashback + whole-rupee 1.25x store credit); size/color pills with stock indicator; 3-point Escrow Protection strip; verified-buyer reviews.
- **Action bar:** outlined "Add to Bag" (flips to "Added ✓" ~1.5s) + primary emerald "Buy Now • Escrow"; product page renders its own toast with clickable "View Bag". Header bag button: icon + "Bag" label + bright green count badge — labels required on primary actions.
- **Cashback badge convention:** single total bounty per order; qty > 1 shows "Cashback: ₹2,000 (₹1,000 × 2)" — never double-multiplied (same rule in Tax Invoice).
- **`BagCheckoutConfirmModal`:** "Confirm Escrow Checkout" header with item count badge; saved shipping address with inline edit (blocks if empty); escrow totals card (Subtotal / Brand Credit Applied / Net Cash Held in Escrow / Cashback Unlocked on Delivery + 1.25x credit line) with trust notice; green "Confirm & Lock ₹{netCashPaid} in Escrow" with spinner. Style matches DirectCheckoutModal.
- **Cashback breakdown convention:** with Brand Credit, always show subtotal → credit → net cash → cashback rows; 100%-credit payment shows ₹0 cashback.
- **VipPitchesView (full-screen):** `fixed inset-0 z-50` body portal at app root, highest render priority. Sticky header (← Back, count badge, intent-scoping pill with clear). Cards: brand + verified badge, image, VIP Offer pills, "View & Claim Offer" CTA. Global event-based open mechanism — treat as protected.
- **Activity Center popover:** centered near top on mobile, anchored dropdown on desktop; human-readable action labels, never raw URLs.
- **Wave copy:** unit-accurate ("1 unit joined"), tier tiles "2+ units", Indian-format rupees.
- **My Purchases:** expandable "(i)" bar; horizontal 4-step tracker (Ordered → Shipped → Delivered → Bounty Unlocked); Track Live ↗ / copy-AWB / Confirm Delivery / Report Issue.
- Established patterns: multi-step publish wizard; dashboard status banners; verification queue with type badges; one-tap copy-AWB; D2C vs Authorized Store toggles; graceful empty/error states; loading spinners instead of guessing during auth checks.

## Decisions, constraints & rationale

- **Hard preservation rules (explicit):** NEVER run DB migrations, NEVER modify `src/lib/supabase.ts`, `.env`, `boost_bounty_to_brand_tokens` RPC, wallet 1.25x math, `src/utils/courierTracking.ts`, `src/utils/waveMath.ts`, `src/utils/vipPitchesEvent.ts`, `src/utils/variantStock.ts`, `src/utils/netCashBounty.ts`, VipPitchesView body portal/global event, Seller Verification Gate, or RLS policies. External production Supabase via env vars.
- **Auth architecture:** no separate AuthContext — a single `AuthModal` serves both portals; auth state lives in `MarketContext.tsx`, which contains the app's **only** `onAuthStateChange` listener (line ~1601).
- **Auth race fix (implemented):** new `src/utils/authPortalLock.ts` — module-level synchronous lock (`setVerifyingPortalLogin` / `isVerifyingPortalLogin`) plus `normalizeAccountRole` (strictly `'brand'` for brand/seller/merchant, else `'consumer'`). Not React state, so closures can never be stale.
- **Listener guard:** every `onAuthStateChange` callback must start with `if (isVerifyingPortalLogin()) return;` so no auth event can set user/session or mount a dashboard while portal verification is running (audit found one listener, now guarded).
- **Atomic sign-in:** all portal sign-ins go through `supabaseSignIn(email, password, expectedPortalRole)` in MarketContext — never call `supabase.auth.signInWithPassword` directly in UI components. Flow: set lock → sign in → query `public.profiles.role` → `normalizeAccountRole` → on mismatch: local+server signOut, purge cached Supabase auth keys from local/sessionStorage, clear all auth React state, return portal-specific error (never set user/session/navigate); on match: commit state via an explicit `hydrate` ref (listener event deliberately suppressed by the lock). Lock released in `finally`; failed credentials also release the hydration/loading guard.
- **Login form discipline:** error results return early — no `navigate(...)` or modal close on error; cross-portal error copy offers one-click switch to correct portal.
- **Strict role isolation:** role resolved from `public.profiles.role` first, `user_metadata.role` only as fallback; localStorage/URL params/login tabs can never override it during sign-in. Sign-up writes `role:'consumer'|'brand'` into both `user_metadata` and `profiles`; existing emails never have role overwritten.
- **Route guards:** `App.tsx` RequireRole/LandingRoute show loading spinner while role check is in flight; brand routes require `'brand'`, consumer routes `'consumer'`; cross-role visitors redirect to Consumer Feed / Brand Dashboard.
- **Backend security & financial logic in Supabase Postgres:** RLS hardened across all 16 public tables; wallet conversion only via RPC with whole-rupee 1.25x math; DB trigger updates wave unit counts/tiers on order insert. Analytics inserts in Postgres — no client-side `daily_analytics` inserts.
- **Net-cash bounty rule:** shared `netCashBounty.ts` returns net cash paid, proportionally scaled effective bounty, 1.25x credit equivalent. Brand Credit cannot combine with VIP Pitch offers; cashback converts to credit only post-delivery.
- **Bag checkout (sequential & failure-tolerant):** re-fetch live variant stock before inserts; abort all on shortfall (toast names item + variant); `for...of` with `succeededItemIds`/`failedItems`; only succeeded items removed from bag; single success or single red error toast. Lives in `MarketContext.tsx`; bounties scaled proportionally to net cash paid and persisted exactly.
- **Multi-unit checkout:** persist exact `quantity`, `unit_price`, `total_price`; re-fetch waves/orders after save so trigger tiers appear immediately. My Purchases/Tax Invoice read stored order bounty, never re-multiply.
- **VIP pitches:** table `pitches` (written by `launchVIPPitch`); queried in `VipPitchesView.tsx` by `consumer_email` + `status='active'`, matched on `intent_id` when scoped. Entry points must call shared `openVipPitches(intentId?)` — never navigate/Link to intent routes.
- **Verified badge** keyed by normalized brand name; `BrandStatus` = `'verified' | 'pending' | 'suspended'`. **2-track seller verification** on `profiles` (`seller_type`, `gstin`, `verification_status`): brand_owner (D2C) vs authorized_store; listings hidden until Superadmin approves; store-scoped credits for resellers.
- Schema treated as fixed; typecheck + `npm run build` pass with zero errors (re-verified after auth race fix).

## Open questions & assumptions

- Full scope of `brand_tokens` vs `brand_token_settings` distinction still unclea…