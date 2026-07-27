-- Shared photobooth gallery: snaps are saved to the couple's account so BOTH
-- partners see and can delete every photo (previously the gallery was local to
-- each machine's disk).
-- Run this in the Supabase SQL editor (Dashboard → SQL → New query → Run).
--
-- data_url is a compressed JPEG data URL (the booth captures at a few hundred
-- pixels, so each row is only tens of KB — comfortably within a text column).

create table if not exists public.photos (
  id         uuid        primary key default gen_random_uuid(),
  couple_key text        not null,
  data_url   text        not null,
  created_by uuid        not null,
  created_at timestamptz not null default now()
);

create index if not exists photos_couple_key_idx on public.photos (couple_key);

alter table public.photos enable row level security;

-- A member's own UUID always appears as a substring of couple_key ("uuidA-uuidB").
drop policy if exists "photos couple access" on public.photos;
create policy "photos couple access"
  on public.photos
  for all
  to authenticated
  using (couple_key like '%' || auth.uid()::text || '%')
  with check (couple_key like '%' || auth.uid()::text || '%');

grant select, insert, update, delete on public.photos to authenticated;
