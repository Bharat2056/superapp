-- ==========================================
-- 1. CORE IDENTITY & SOCIAL GRAPH (public)
-- ==========================================
CREATE TABLE users (
  id UUID PRIMARY KEY DEFAULT uuidv7(),
  phone VARCHAR(24) UNIQUE NOT NULL,
  handle VARCHAR(32) UNIQUE NOT NULL,
  display_name VARCHAR(80) NOT NULL,
  avatar_url TEXT,
  status_text VARCHAR(140),
  qr_token UUID UNIQUE NOT NULL DEFAULT gen_random_uuid(),
  account_type VARCHAR(20) NOT NULL DEFAULT 'PERSONAL'
    CHECK (account_type IN ('PERSONAL', 'OFFICIAL')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE friendships (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  friend_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status VARCHAR(16) NOT NULL DEFAULT 'PENDING'
    CHECK (status IN ('PENDING', 'ACCEPTED', 'BLOCKED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, friend_id),
  CHECK (user_id <> friend_id)
);

-- ==========================================
-- 2. MESSAGING, RECALL & TRANSLATION CACHE
-- ==========================================
CREATE TABLE conversations (
  id UUID PRIMARY KEY DEFAULT uuidv7(),
  type VARCHAR(16) NOT NULL CHECK (type IN ('DIRECT', 'GROUP', 'OFFICIAL')),
  title VARCHAR(100),
  announcement TEXT,
  created_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE conversation_members (
  conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role VARCHAR(16) NOT NULL DEFAULT 'MEMBER'
    CHECK (role IN ('OWNER', 'ADMIN', 'MEMBER')),
  last_read_msg_id UUID,
  joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (conversation_id, user_id)
);

CREATE TABLE messages (
  id UUID PRIMARY KEY DEFAULT uuidv7(),
  conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  sender_id UUID NOT NULL REFERENCES users(id),
  client_msg_id UUID NOT NULL,                  -- Prevents duplicates on retry
  msg_type VARCHAR(20) NOT NULL
    CHECK (msg_type IN ('TEXT', 'IMAGE', 'VIDEO', 'VOICE', 'FILE', 'STICKER', 'LOCATION', 'RED_ENVELOPE')),
  body TEXT,
  media_key TEXT,                               -- R2 / MinIO object key
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,  -- Duration, file size, lat/lng
  recalled_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (sender_id, client_msg_id)
);

CREATE INDEX idx_messages_convo_id ON messages (conversation_id, id DESC);

CREATE TABLE message_translations (
  message_id UUID NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  target_lang VARCHAR(10) NOT NULL,
  translated_text TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (message_id, target_lang)
);

-- ==========================================
-- 3. MOMENTS (SOCIAL FEED + PRIVACY)
-- ==========================================
CREATE TABLE moments (
  id UUID PRIMARY KEY DEFAULT uuidv7(),
  author_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  content TEXT,
  media_keys JSONB NOT NULL DEFAULT '[]'::jsonb,
  visibility VARCHAR(16) NOT NULL DEFAULT 'FRIENDS'
    CHECK (visibility IN ('PUBLIC', 'FRIENDS', 'PRIVATE', 'CUSTOM_ALLOW', 'CUSTOM_BLOCK')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_moments_author_id ON moments (author_id, id DESC);

CREATE TABLE moment_visibility_rules (
  moment_id UUID NOT NULL REFERENCES moments(id) ON DELETE CASCADE,
  target_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (moment_id, target_user_id)
);

-- ==========================================
-- 4. DOUBLE-ENTRY IMMUTABLE LEDGER (ledger)
-- ==========================================
CREATE SCHEMA IF NOT EXISTS ledger;

CREATE TABLE ledger.accounts (
  id UUID PRIMARY KEY DEFAULT uuidv7(),
  owner_id UUID REFERENCES public.users(id),    -- NULL for system/escrow/fee accounts
  currency CHAR(3) NOT NULL,                    -- e.g., 'NPR', 'USD'
  account_type VARCHAR(24) NOT NULL
    CHECK (account_type IN ('USER_WALLET', 'MERCHANT', 'ESCROW', 'FEES', 'PSP_SETTLEMENT')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (owner_id, currency, account_type)
);

CREATE TABLE ledger.transactions (
  id UUID PRIMARY KEY DEFAULT uuidv7(),
  idempotency_key VARCHAR(128) UNIQUE NOT NULL,
  reference_type VARCHAR(30) NOT NULL
    CHECK (reference_type IN ('TOPUP', 'P2P', 'QR_PAY', 'RED_ENVELOPE', 'BILL_PAY', 'REFUND')),
  reference_id TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE ledger.entries (
  id BIGSERIAL PRIMARY KEY,
  transaction_id UUID NOT NULL REFERENCES ledger.transactions(id),
  account_id UUID NOT NULL REFERENCES ledger.accounts(id),
  amount BIGINT NOT NULL CHECK (amount <> 0),   -- Stored in minor units (paisa/cents)
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_ledger_entries_account ON ledger.entries (account_id, id DESC);

-- Enforce strict immutability: ledger rows can NEVER be updated or deleted
CREATE OR REPLACE FUNCTION ledger.prevent_entry_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'ledger.entries is append-only; insert a reversing transaction instead.';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_ledger_entries_immutable
BEFORE UPDATE OR DELETE ON ledger.entries
FOR EACH ROW EXECUTE FUNCTION ledger.prevent_entry_mutation();