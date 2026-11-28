-- Seed OFFICIAL merchant identities for Mini Programs
INSERT INTO public.users (phone, handle, display_name, account_type)
VALUES
  ('+9779800090001', 'quickcafe', 'Quick Cafe', 'OFFICIAL'),
  ('+9779800090002', 'cityride', 'City Ride', 'OFFICIAL')
ON CONFLICT (handle) DO NOTHING;

-- Ensure each merchant has a dedicated MERCHANT account in the double-entry ledger
INSERT INTO ledger.accounts (owner_id, currency, account_type)
SELECT id, 'NPR', 'MERCHANT'
FROM public.users
WHERE handle IN ('quickcafe', 'cityride')
ON CONFLICT (owner_id, currency, account_type) DO NOTHING;

-- Mini Programs registry
CREATE TABLE IF NOT EXISTS mini_programs (
  id UUID PRIMARY KEY DEFAULT uuidv7(),
  slug VARCHAR(48) UNIQUE NOT NULL,
  name VARCHAR(80) NOT NULL,
  icon VARCHAR(16) NOT NULL DEFAULT '🧩',
  category VARCHAR(40) NOT NULL DEFAULT 'Services',
  description TEXT NOT NULL,
  merchant_user_id UUID NOT NULL REFERENCES public.users(id),
  permissions JSONB NOT NULL DEFAULT '["AUTH_PROFILE","PAYMENT"]'::jsonb,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO mini_programs (slug, name, icon, category, description, merchant_user_id, permissions)
SELECT
  'quick-cafe',
  'Quick Cafe',
  '☕',
  'Food & Drink',
  'Order fresh coffee, tea, and snacks with one-tap SuperApp Wallet checkout.',
  id,
  '["AUTH_PROFILE","WALLET_BALANCE","PAYMENT"]'::jsonb
FROM public.users WHERE handle = 'quickcafe'
ON CONFLICT (slug) DO NOTHING;

INSERT INTO mini_programs (slug, name, icon, category, description, merchant_user_id, permissions)
SELECT
  'city-ride',
  'City Ride',
  '🚕',
  'Mobility',
  'Book instant city rides with upfront NPR fares paid via your SuperApp ledger.',
  id,
  '["AUTH_PROFILE","WALLET_BALANCE","PAYMENT"]'::jsonb
FROM public.users WHERE handle = 'cityride'
ON CONFLICT (slug) DO NOTHING;