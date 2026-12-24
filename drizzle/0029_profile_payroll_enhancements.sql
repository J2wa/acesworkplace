CREATE TABLE IF NOT EXISTS user_profiles (
  user_id TEXT PRIMARY KEY NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  preferred_name TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  emergency_contact_name TEXT NOT NULL DEFAULT '',
  emergency_contact_phone TEXT NOT NULL DEFAULT '',
  bio TEXT NOT NULL DEFAULT '',
  photo_mime TEXT,
  photo_base64 TEXT,
  photo_updated_at INTEGER,
  updated_at INTEGER NOT NULL DEFAULT 0
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS payout_profile_details (
  user_id TEXT PRIMARY KEY NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  account_number TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL DEFAULT 0
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS payment_invoice_metadata (
  invoice_id TEXT PRIMARY KEY NOT NULL REFERENCES payment_invoices(id),
  project_id TEXT,
  project_name TEXT NOT NULL DEFAULT '',
  pay_basis TEXT NOT NULL DEFAULT '',
  period_type TEXT NOT NULL DEFAULT 'custom' CHECK(period_type IN ('weekly','monthly','custom')),
  period_from TEXT NOT NULL DEFAULT '',
  period_to TEXT NOT NULL DEFAULT '',
  period_label TEXT NOT NULL DEFAULT '',
  subtotal_cents INTEGER NOT NULL DEFAULT 0,
  adjustment_cents INTEGER NOT NULL DEFAULT 0,
  adjustment_reason TEXT NOT NULL DEFAULT '',
  payout_bank_name TEXT NOT NULL DEFAULT '',
  payout_account_name TEXT NOT NULL DEFAULT '',
  payout_account_number_masked TEXT NOT NULL DEFAULT '',
  paid_by_name TEXT NOT NULL DEFAULT '',
  paid_by_email TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS payment_invoice_emails (
  id TEXT PRIMARY KEY,
  invoice_id TEXT NOT NULL UNIQUE REFERENCES payment_invoices(id),
  recipient_email TEXT NOT NULL,
  recipient_name TEXT NOT NULL,
  subject TEXT NOT NULL,
  body_text TEXT NOT NULL,
  body_html TEXT NOT NULL,
  include_proof INTEGER NOT NULL DEFAULT 1,
  state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','sent','mock_sent','failed')),
  delivery_channel TEXT NOT NULL DEFAULT 'mock_outbox',
  provider_id TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  sent_by TEXT NOT NULL REFERENCES users(id),
  sent_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_payment_invoice_emails_state ON payment_invoice_emails(state, updated_at DESC);
