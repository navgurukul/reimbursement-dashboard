-- Trash: soft-deleted users and expenses.
--
-- Deleting a user or an expense now copies the row (and the rows that would be lost with it) into
-- deleted_records, then removes it from the live tables. An org owner can restore it from the Trash
-- page or delete it for good (which removes the deleted_records row).
--
-- Only server routes using the service role touch this table, so RLS is enabled with no policies:
-- anon and authenticated clients can read and write nothing.

create table if not exists public.deleted_records (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  record_type text not null check (record_type in ('user', 'expense')),
  record_id uuid not null,           -- id of the original auth user / expense
  title text not null,               -- user's name, or the expense type
  subtitle text,                     -- user's email, or amount and creator
  snapshot jsonb not null,           -- the deleted row plus its related rows
  deleted_by uuid references auth.users(id) on delete set null,
  deleted_at timestamptz not null default timezone('utc'::text, now())
);

create index if not exists deleted_records_org_idx
  on public.deleted_records (org_id, record_type, deleted_at desc);

alter table public.deleted_records enable row level security;
