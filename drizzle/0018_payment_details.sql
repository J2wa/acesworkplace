CREATE TABLE IF NOT EXISTS payout_profiles (
  user_id TEXT PRIMARY KEY NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  bank_name TEXT NOT NULL,
  account_name TEXT NOT NULL,
  qr_image TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS payment_proofs (
  invoice_id TEXT PRIMARY KEY NOT NULL REFERENCES payment_invoices(id),
  image TEXT NOT NULL,
  uploaded_by TEXT NOT NULL REFERENCES users(id),
  uploaded_at INTEGER NOT NULL
);
