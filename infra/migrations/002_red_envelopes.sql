-- Prevent duplicate system accounts (where owner_id IS NULL)
CREATE UNIQUE INDEX IF NOT EXISTS uq_ledger_system_accounts
  ON ledger.accounts (currency, account_type)
  WHERE owner_id IS NULL;

-- Seed system treasury, escrow, and fee accounts for NPR
INSERT INTO ledger.accounts (owner_id, currency, account_type)
VALUES
  (NULL, 'NPR', 'PSP_SETTLEMENT'),
  (NULL, 'NPR', 'ESCROW'),
  (NULL, 'NPR', 'FEES')
ON CONFLICT DO NOTHING;

-- Red Envelopes (funded into ledger.accounts[ESCROW] upon creation)
CREATE TABLE IF NOT EXISTS ledger.red_envelopes (
  id UUID PRIMARY KEY DEFAULT uuidv7(),
  sender_id UUID NOT NULL REFERENCES public.users(id),
  conversation_id UUID NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  currency CHAR(3) NOT NULL DEFAULT 'NPR',
  total_amount BIGINT NOT NULL CHECK (total_amount > 0),
  remaining_amount BIGINT NOT NULL CHECK (remaining_amount >= 0),
  total_count INT NOT NULL CHECK (total_count > 0 AND total_count <= 100),
  remaining_count INT NOT NULL CHECK (remaining_count >= 0),
  greeting VARCHAR(100) NOT NULL DEFAULT 'Best wishes!',
  status VARCHAR(16) NOT NULL DEFAULT 'OPEN'
    CHECK (status IN ('OPEN', 'CLAIMED', 'EXPIRED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS ledger.red_envelope_claims (
  envelope_id UUID NOT NULL REFERENCES ledger.red_envelopes(id) ON DELETE CASCADE,
  claimer_id UUID NOT NULL REFERENCES public.users(id),
  amount BIGINT NOT NULL CHECK (amount > 0),
  transaction_id UUID NOT NULL REFERENCES ledger.transactions(id),
  claimed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (envelope_id, claimer_id)
);