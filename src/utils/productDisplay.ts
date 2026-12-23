import type { Intent, Product } from '../types';

type IntentLike = Partial<Intent> & Record<string, unknown>;

// First non-empty of search_query || title || query || product_title || product_name.
// Live buyer_intents rows often leave `query` NULL and populate search_query/title,
// so every candidate column is checked before falling back.
export function getIntentKeyword(intent: IntentLike): string {
  const candidates = [
    intent.search_query as string | null | undefined,
    intent.title as string | null | undefined,
    intent.query as string | null | undefined,
    intent.product_title as string | null | undefined,
    intent.product_name as string | null | undefined,
    (intent as { searchQuery?: string | null }).searchQuery,
  ];
  for (const c of candidates) {
    const v = String(c ?? '').trim();
    if (v) return v;
  }
  return '';
}

// Case-insensitive bidirectional contains: "nike air" matches "Nike Air Max 90",
// and a long product-typed term matches a short stored keyword too.
export function keywordMatchesTerm(keyword: string, term: string): boolean {
  const k = String(keyword || '').trim().toLowerCase();
  const t = String(term || '').trim().toLowerCase();
  if (k.length < 2 || t.length < 2) return false;
  return t.includes(k) || k.includes(t);
}

const DEAD_INTENT_STATUSES = new Set(['fulfilled', 'completed', 'cancelled', 'deleted']);

// A buyer intent counts toward live keyword volume unless it is fulfilled,
// completed, cancelled, deleted, or its expiry has passed. Being pitched does
// NOT remove an intent — brands must keep seeing true buyer counts.
export function isLiveBuyerIntent(
  intent: { status?: unknown; expiresAt?: unknown; expires_at?: unknown },
  nowMs: number = Date.now(),
): boolean {
  if (!intent) return false;
  const status = String(intent.status ?? '').trim().toLowerCase();
  if (DEAD_INTENT_STATUSES.has(status)) return false;
  const expiresAt = intent.expiresAt ?? intent.expires_at;
  if (expiresAt) {
    const expiryMs =
      typeof expiresAt === 'number' ? expiresAt : new Date(String(expiresAt)).getTime();
    if (Number.isFinite(expiryMs) && expiryMs <= nowMs) return false;
  }
  return true;
}

type OrderLike = Record<string, unknown>;

function matchedProduct(
  order: OrderLike,
  productsList?: Product[],
): Product | undefined {
  const productId = String(order.product_id ?? order.productId ?? '');
  if (!productId || !productsList) return undefined;
  return productsList.find((p) => String(p.id) === String(productId));
}

// Exact-id product lookup first, then stored snapshot columns, then the matched
// catalog product. Never falls back to "first product" — an unmatched order is
// a deleted/archived product and says so.
export function getOrderProductTitle(
  order: OrderLike,
  productsList?: Product[],
): string {
  const candidates = [
    order.product_name,
    order.productName,
    order.product_title,
    order.productTitle,
    matchedProduct(order, productsList)?.title,
  ];
  for (const c of candidates) {
    const v = String(c ?? '').trim();
    if (v) return v;
  }
  return 'Deleted / Archived Product';
}

// No strict URL validation: any stored value is rendered as-is (may be a path,
// a data URI, or a relative asset). Empty string means "no image".
export function getOrderProductImage(
  order: OrderLike,
  productsList?: Product[],
): string {
  const matched = matchedProduct(order, productsList);
  const images = matched?.images;
  const candidates = [
    order.product_image,
    order.productImage,
    order.image_url,
    order.imageUrl,
    matched && images && images.length > 0 ? images[0] : undefined,
    order.image,
  ];
  for (const c of candidates) {
    const v = String(c ?? '').trim();
    if (v) return v;
  }
  return '';
}
