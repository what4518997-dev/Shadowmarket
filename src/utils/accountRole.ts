const BRAND_ROLES = new Set(['brand', 'seller', 'merchant']);
const CONSUMER_ROLES = new Set(['consumer', 'buyer', 'customer']);

// Authoritative role resolution: public.profiles.role wins; auth
// user_metadata is only a fallback when the profile role is null/empty.
export function normalizeAccountRole(
  profileRole?: string | null,
  metadataRole?: string | null,
): 'brand' | 'consumer' | null {
  const normalize = (value?: string | null): 'brand' | 'consumer' | null => {
    const v = String(value ?? '').trim().toLowerCase();
    if (BRAND_ROLES.has(v)) return 'brand';
    if (CONSUMER_ROLES.has(v)) return 'consumer';
    return null;
  };
  return normalize(profileRole) ?? normalize(metadataRole);
}
