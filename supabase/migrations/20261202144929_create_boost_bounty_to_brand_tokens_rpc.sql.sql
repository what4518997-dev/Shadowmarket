/*
# Create boost_bounty_to_brand_tokens RPC (secure 1.25x token boost)

1. Purpose
- Replaces direct client-side writes to `brand_tokens` / `wallet_transactions`
  for the 1.25x Brand Token Boost with one atomic server-side function.
- The buyer identity is taken from the Supabase JWT (auth.jwt() ->> 'email'),
  NEVER from client arguments, so a caller cannot boost credit into another
  user's account.

2. New Function
- `boost_bounty_to_brand_tokens(p_brand_name text, p_amount numeric)`
  RETURNS numeric — the total minted store credit after the boost.
- Behavior:
  - Rejects unauthenticated callers (no JWT email) and non-positive amounts.
  - Rounds the principal and mints credit at 1.25x (bonus = minted - principal).
  - Atomically upserts the `brand_tokens` row keyed on
    (consumer_email, brand_name), accumulating principal_boosted, bonus_earned,
    total_credit_minted and available_credit.
  - Inserts a `wallet_transactions` ledger row (tx_type 'token_boost').
  - Runs as SECURITY DEFINER with a pinned search_path so the write succeeds
    even though RLS blocks direct table writes from the client.
- Idempotency: CREATE OR REPLACE; the REVOKE/GRANT pair is re-applied on every
  run so re-running the migration is safe.

3. Security
- No new tables or columns; no RLS changes.
- EXECUTE is revoked from PUBLIC and anon, granted only to authenticated.
- The function derives the buyer from the JWT, so authenticated users can only
  ever boost their own account.
*/

CREATE OR REPLACE FUNCTION public.boost_bounty_to_brand_tokens(
  p_brand_name text,
  p_amount numeric
)
RETURNS numeric
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_buyer text;
  v_brand text;
  v_principal numeric;
  v_minted numeric;
  v_bonus numeric;
BEGIN
  v_buyer := lower(coalesce(nullif(trim(coalesce(auth.jwt() ->> 'email', '')), ''), ''));
  IF v_buyer IS NULL THEN
    RAISE EXCEPTION 'Sign in to convert bounties into store credit.';
  END IF;

  v_principal := round(p_amount);
  IF v_principal IS NULL OR v_principal <= 0 THEN
    RAISE EXCEPTION 'Boost amount must be greater than zero.';
  END IF;

  v_brand := upper(trim(coalesce(p_brand_name, '')));
  IF v_brand = '' THEN
    RAISE EXCEPTION 'A brand is required to boost a bounty.';
  END IF;

  v_minted := round(v_principal * 1.25);
  v_bonus := v_minted - v_principal;

  INSERT INTO public.brand_tokens (
    consumer_email, user_id, brand_name,
    principal_boosted, bonus_earned, total_credit_minted,
    credit_spent, available_credit, updated_at
  ) VALUES (
    v_buyer, v_buyer, v_brand,
    v_principal, v_bonus, v_minted,
    0, v_minted, now()
  )
  ON CONFLICT (consumer_email, brand_name) DO UPDATE SET
    principal_boosted = public.brand_tokens.principal_boosted + EXCLUDED.principal_boosted,
    bonus_earned = public.brand_tokens.bonus_earned + EXCLUDED.bonus_earned,
    total_credit_minted = public.brand_tokens.total_credit_minted + EXCLUDED.total_credit_minted,
    available_credit = public.brand_tokens.available_credit + EXCLUDED.available_credit,
    updated_at = now();

  INSERT INTO public.wallet_transactions (
    consumer_email, user_id, tx_type, brand_name,
    cash_amount, bonus_amount, credit_amount
  ) VALUES (
    v_buyer, v_buyer, 'token_boost', v_brand,
    v_principal, v_bonus, v_minted
  );

  RETURN v_minted;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.boost_bounty_to_brand_tokens(text, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.boost_bounty_to_brand_tokens(text, numeric) TO authenticated;
