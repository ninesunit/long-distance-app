-- Cat wardrobe: which accessory the cat is wearing.
-- Run this in the Supabase SQL editor (Dashboard → SQL → New query → Run).
--
-- Low-frequency (a click), so a single upsert on change is fine; live syncing
-- between partners is done over Realtime Broadcast, never the DB.

alter table public.pets add column if not exists accessory text;
