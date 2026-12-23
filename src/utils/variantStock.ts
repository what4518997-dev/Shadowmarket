export type NormalizedVariant = {
  size: string;
  color: string;
  sku: string;
  stock: number;
};

type VariantRow = {
  size?: unknown;
  color?: unknown;
  sku?: unknown;
  stock?: unknown;
  quantity?: unknown;
};

export type ProductRowLike = {
  variants?: unknown;
  variant_combinations?: unknown;
  stock?: unknown;
  total_stock?: unknown;
  stock_quantity?: unknown;
  stockQuantity?: unknown;
} & Record<string, unknown>;

const toNumber = (value: unknown): number => {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};

/**
 * Normalizes the per-variant stock rows of a product. Reads either the
 * `variants` or the `variant_combinations` array; falls back to a single
 * synthetic variant carrying the product-level stock when the product has
 * no stored variant rows.
 */
export function getProductVariants(product: ProductRowLike): NormalizedVariant[] {
  if (!product) return [];
  const raw = Array.isArray(product.variants)
    ? product.variants
    : Array.isArray(product.variant_combinations)
      ? product.variant_combinations
      : [];
  const rows = raw as VariantRow[];
  if (rows.length > 0) {
    return rows.map((v) => ({
      size: String(v.size ?? ''),
      color: String(v.color ?? ''),
      sku: String(v.sku ?? ''),
      stock: Math.max(0, toNumber(v.stock)),
    }));
  }
  const total = Math.max(
    0,
    toNumber(product.stock ?? product.total_stock ?? product.stock_quantity ?? product.stockQuantity ?? 0),
  );
  return total > 0
    ? [{ size: '', color: '', sku: '', stock: total }]
    : [];
}

export function getTotalProductStock(product: ProductRowLike): number {
  const variants = getProductVariants(product);
  if (variants.length > 0 && !(variants.length === 1 && variants[0].size === '' && variants[0].color === '')) {
    return variants.reduce((sum, v) => sum + Math.max(0, v.stock), 0);
  }
  return Math.max(
    0,
    toNumber(product.stock ?? product.total_stock ?? product.stock_quantity ?? product.stockQuantity ?? 0),
  );
}

export function isProductCompletelySoldOut(product: ProductRowLike): boolean {
  return getTotalProductStock(product) <= 0;
}

export function getVariantStock(
  product: ProductRowLike,
  size: string,
  color: string,
): number {
  const variants = getProductVariants(product);
  if (variants.length === 0) return 0;
  if (variants.length === 1 && variants[0].size === '' && variants[0].color === '') {
    return variants[0].stock;
  }
  const s = String(size ?? '').trim().toLowerCase();
  const c = String(color ?? '').trim().toLowerCase();
  const match = variants.find(
    (v) => v.size.trim().toLowerCase() === s && v.color.trim().toLowerCase() === c,
  );
  return match ? match.stock : 0;
}

export function getSizeTotalStock(product: ProductRowLike, size: string): number {
  const variants = getProductVariants(product);
  if (variants.length === 0) return 0;
  if (variants.length === 1 && variants[0].size === '' && variants[0].color === '') {
    return variants[0].stock;
  }
  const s = String(size ?? '').trim().toLowerCase();
  return variants
    .filter((v) => v.size.trim().toLowerCase() === s)
    .reduce((sum, v) => sum + Math.max(0, v.stock), 0);
}

export function getColorTotalStock(product: ProductRowLike, color: string): number {
  const variants = getProductVariants(product);
  if (variants.length === 0) return 0;
  if (variants.length === 1 && variants[0].size === '' && variants[0].color === '') {
    return variants[0].stock;
  }
  const c = String(color ?? '').trim().toLowerCase();
  return variants
    .filter((v) => v.color.trim().toLowerCase() === c)
    .reduce((sum, v) => sum + Math.max(0, v.stock), 0);
}

export function getFirstInStockVariant(
  product: ProductRowLike,
): { size: string; color: string } | null {
  const variants = getProductVariants(product);
  const match = variants.find((v) => v.stock > 0);
  if (match && match.size !== '' && match.color !== '') {
    return { size: match.size, color: match.color };
  }
  return null;
}
