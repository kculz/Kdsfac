-- 012: Independent outlet contact details (address, contact_phone, contact_email, contact_person)

ALTER TABLE outlets
  ADD COLUMN IF NOT EXISTS address TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS contact_phone TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS contact_email TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS contact_person TEXT NOT NULL DEFAULT '';
