// Synchronous module-level lock (not React state, so closures never go
// stale): while a portal sign-in is verifying the account's role, every
// onAuthStateChange listener must ignore auth events so no listener can
// set user/session state or mount a dashboard before a mismatched session
// is signed out.
let verifyingPortalLogin = false;

export const setVerifyingPortalLogin = (val: boolean) => {
  verifyingPortalLogin = val;
};

export const isVerifyingPortalLogin = () => verifyingPortalLogin;

export const normalizeAccountRole = (raw?: string | null): 'brand' | 'consumer' => {
  const v = String(raw || '').trim().toLowerCase();
  return ['brand', 'seller', 'merchant'].includes(v) ? 'brand' : 'consumer';
};
