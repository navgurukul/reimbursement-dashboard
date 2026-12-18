-- Row-Level Security for every public table.
--
-- Same policies as the Tech & Product and Sama projects, plus a lock-down of the
-- expense_approvers view and of SECURITY DEFINER functions the app does not call (end of file).
--
-- Who sees what (roles come from organization_users.role):
--   member   own expenses, vouchers, bank details; org members' names/signatures; org settings, policies.
--   manager  + expenses where they are (or were, before a transfer) the approver; reads bank details.
--   admin / owner ("Finance")  everything in their org, as the Finance exports need it:
--            Payment Processing (bank_details + expense_new), Records Excel (expense_new, vouchers,
--            profiles), expense PDF (organizations, profiles, expense_new, vouchers, signatures).
--   anon     nothing. Invite look-ups and joins go through server routes using the service role.
--
-- The service role (server routes using supabaseAdmin, migration scripts) bypasses RLS.
-- SECURITY DEFINER functions/triggers (create_organization_properly, handle_new_user,
-- assign_expense_sequence_numbers) are not affected.
--
-- The script is idempotent: it drops every existing policy on the tables it covers and recreates them.

begin;

-- ---------------------------------------------------------------------------
-- Helper functions. SECURITY DEFINER so policies can look at organization_users without
-- recursing into its own RLS. Kept in a schema the API does not expose.
-- ---------------------------------------------------------------------------
create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated;

-- Highest role the current user has in an org, or null.
create or replace function private.org_role(p_org uuid)
returns text language sql stable security definer set search_path = '' as $$
  select ou.role from public.organization_users ou
  where ou.org_id = p_org and ou.user_id = auth.uid()
  order by array_position(array['owner','admin','manager','member'], ou.role)
  limit 1
$$;

create or replace function private.is_member(p_org uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.organization_users ou where ou.org_id = p_org and ou.user_id = auth.uid())
$$;

-- Finance = owner or admin of the org.
create or replace function private.is_finance(p_org uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.organization_users ou
                 where ou.org_id = p_org and ou.user_id = auth.uid() and ou.role in ('owner','admin'))
$$;

-- Org ids the current user belongs to / is owner or admin of. Policies use
-- "org_id in (select ...)" so this runs once per query, not once per row (NavGurukul has ~22k expenses).
create or replace function private.my_org_ids()
returns setof uuid language sql stable security definer set search_path = '' as $$
  select ou.org_id from public.organization_users ou where ou.user_id = auth.uid()
$$;

create or replace function private.my_finance_org_ids()
returns setof uuid language sql stable security definer set search_path = '' as $$
  select ou.org_id from public.organization_users ou where ou.user_id = auth.uid() and ou.role in ('owner','admin')
$$;

-- Has one of the roles in any org (for tables with no org_id: bank_details, lookup lists).
create or replace function private.has_role_anywhere(p_roles text[])
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.organization_users ou where ou.user_id = auth.uid() and ou.role = any (p_roles))
$$;

-- The current user and p_user are in at least one common org.
create or replace function private.shares_org(p_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.organization_users me
                 join public.organization_users them on them.org_id = me.org_id
                 where me.user_id = auth.uid() and them.user_id = p_user)
$$;

-- The current user is owner/admin of an org p_user belongs to.
create or replace function private.is_finance_over(p_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.organization_users me
                 join public.organization_users them on them.org_id = me.org_id
                 where me.user_id = auth.uid() and me.role in ('owner','admin') and them.user_id = p_user)
$$;

-- The org has no members yet (first owner joining right after create-organization).
create or replace function private.org_is_empty(p_org uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select not exists (select 1 from public.organization_users ou where ou.org_id = p_org)
$$;

-- The current user has an unused email invite for this org and role (old invite flow).
create or replace function private.has_invite(p_org uuid, p_role text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.invites i
                 where i.org_id = p_org and i.role = p_role and coalesce(i.used, false) = false
                   and lower(i.email) = lower(auth.jwt() ->> 'email'))
$$;

create or replace function private.my_email()
returns text language sql stable set search_path = '' as $$
  select lower(auth.jwt() ->> 'email')
$$;

revoke all on all functions in schema private from public;
grant execute on all functions in schema private to authenticated;

-- ---------------------------------------------------------------------------
-- Drop every existing policy on the covered tables, then turn RLS on.
-- ---------------------------------------------------------------------------
do $$
declare
  t text;
  p record;
  tables text[] := array[
    'bank_details','expense_new','vouchers','profiles','organizations','organization_users',
    'org_settings','policies','org_expense_columns','invites','invite_links','invite_link_usage',
    'expense_events','expense_history','expense_comments','expense_type_details',
    'project_of_expense_details','removed_users','expense_sequences','expenses','expense_approvers_view'];
begin
  foreach t in array tables loop
    if to_regclass('public.' || t) is null then continue; end if;
    for p in select policyname from pg_policies where schemaname = 'public' and tablename = t loop
      execute format('drop policy %I on public.%I', p.policyname, t);
    end loop;
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- bank_details: no org_id / user_id; rows belong to the email that added them.
-- Members: their own rows (including payees they added). Managers: read all (expense creation on
-- someone's behalf). Owner/admin: read and manage all (Bank Details page, Payment Processing export).
-- ---------------------------------------------------------------------------
create policy bank_details_select on public.bank_details for select to authenticated
  using (lower(email) = (select private.my_email()) or (select private.has_role_anywhere(array['owner','admin','manager'])));
create policy bank_details_insert on public.bank_details for insert to authenticated
  with check (lower(email) = (select private.my_email()) or (select private.has_role_anywhere(array['owner','admin'])));
create policy bank_details_update on public.bank_details for update to authenticated
  using (lower(email) = (select private.my_email()) or (select private.has_role_anywhere(array['owner','admin'])))
  with check (lower(email) = (select private.my_email()) or (select private.has_role_anywhere(array['owner','admin'])));
create policy bank_details_delete on public.bank_details for delete to authenticated
  using ((select private.has_role_anywhere(array['owner','admin'])));

-- ---------------------------------------------------------------------------
-- expense_new
-- ---------------------------------------------------------------------------
create policy expense_new_select on public.expense_new for select to authenticated
  using (
    org_id in (select private.my_org_ids()) and (
      user_id = (select auth.uid())
      or approver_id = (select auth.uid())
      or custom_fields ->> 'transferred_from_approver_id' = (select auth.uid())::text
      or org_id in (select private.my_finance_org_ids())
      or event_id is not null            -- expense events: members see the event's expenses and totals
    )
  );
create policy expense_new_insert on public.expense_new for insert to authenticated
  with check (user_id = (select auth.uid()) and org_id in (select private.my_org_ids()));
create policy expense_new_update on public.expense_new for update to authenticated
  using (
    org_id in (select private.my_org_ids()) and (
      user_id = (select auth.uid())
      or approver_id = (select auth.uid())
      or org_id in (select private.my_finance_org_ids())
      or (event_id is not null and status = 'draft')
    )
  )
  with check (org_id in (select private.my_org_ids()));   -- approver may hand the row to a second approver
create policy expense_new_delete on public.expense_new for delete to authenticated
  using (org_id in (select private.my_finance_org_ids()) or (user_id = (select auth.uid()) and status in ('draft','submitted')));

-- ---------------------------------------------------------------------------
-- vouchers: visible and editable wherever the parent expense is visible.
-- ---------------------------------------------------------------------------
create policy vouchers_select on public.vouchers for select to authenticated
  using (created_by = (select auth.uid()) or approver_id = (select auth.uid())
         or expense_id in (select e.id from public.expense_new e));
create policy vouchers_insert on public.vouchers for insert to authenticated
  with check (created_by = (select auth.uid()));
create policy vouchers_update on public.vouchers for update to authenticated
  using (created_by = (select auth.uid()) or approver_id = (select auth.uid())
         or expense_id in (select e.id from public.expense_new e))
  with check (created_by = (select auth.uid()) or expense_id in (select e.id from public.expense_new e));
create policy vouchers_delete on public.vouchers for delete to authenticated
  using (created_by = (select auth.uid())
         or expense_id in (select e.id from public.expense_new e where e.org_id in (select private.my_finance_org_ids())));

-- ---------------------------------------------------------------------------
-- profiles: everyone in the same org can see names, emails and signatures (approver lists, PDFs).
-- ---------------------------------------------------------------------------
create policy profiles_select on public.profiles for select to authenticated
  using (user_id = (select auth.uid()) or private.shares_org(user_id));
create policy profiles_insert on public.profiles for insert to authenticated
  with check (user_id = (select auth.uid()));
create policy profiles_update on public.profiles for update to authenticated
  using (user_id = (select auth.uid()) or private.is_finance_over(user_id))
  with check (user_id = (select auth.uid()) or private.is_finance_over(user_id));

-- ---------------------------------------------------------------------------
-- organizations / organization_users
-- ---------------------------------------------------------------------------
create policy organizations_select on public.organizations for select to authenticated
  using (id in (select private.my_org_ids()));
create policy organizations_insert on public.organizations for insert to authenticated
  with check (true);
create policy organizations_update on public.organizations for update to authenticated
  using (private.org_role(id) = 'owner') with check (private.org_role(id) = 'owner');
create policy organizations_delete on public.organizations for delete to authenticated
  using (private.org_role(id) = 'owner');

create policy organization_users_select on public.organization_users for select to authenticated
  using (user_id = (select auth.uid()) or org_id in (select private.my_org_ids()));
-- Joining: first owner of a brand-new org, or with a matching email invite. Invite links join
-- through the server (service role).
create policy organization_users_insert on public.organization_users for insert to authenticated
  with check (
    user_id = (select auth.uid()) and (
      (role = 'owner' and private.org_is_empty(org_id))
      or private.has_invite(org_id, role)
    )
  );
-- Owner/admin change roles; only an owner can make someone owner.
create policy organization_users_update on public.organization_users for update to authenticated
  using (org_id in (select private.my_finance_org_ids()))
  with check (org_id in (select private.my_finance_org_ids()) and (role <> 'owner' or private.org_role(org_id) = 'owner'));
create policy organization_users_delete on public.organization_users for delete to authenticated
  using (private.org_role(org_id) = 'owner');

-- ---------------------------------------------------------------------------
-- Org-wide configuration: members read, owner/admin write.
-- ---------------------------------------------------------------------------
create policy org_settings_select on public.org_settings for select to authenticated using (org_id in (select private.my_org_ids()));
create policy org_settings_insert on public.org_settings for insert to authenticated with check (org_id in (select private.my_finance_org_ids()));
create policy org_settings_update on public.org_settings for update to authenticated
  using (org_id in (select private.my_finance_org_ids())) with check (org_id in (select private.my_finance_org_ids()));

create policy policies_select on public.policies for select to authenticated using (org_id in (select private.my_org_ids()));
create policy policies_insert on public.policies for insert to authenticated with check (org_id in (select private.my_finance_org_ids()));
create policy policies_update on public.policies for update to authenticated
  using (org_id in (select private.my_finance_org_ids())) with check (org_id in (select private.my_finance_org_ids()));
create policy policies_delete on public.policies for delete to authenticated using (org_id in (select private.my_finance_org_ids()));

create policy org_expense_columns_select on public.org_expense_columns for select to authenticated using (org_id in (select private.my_org_ids()));
create policy org_expense_columns_write on public.org_expense_columns for all to authenticated
  using (org_id in (select private.my_finance_org_ids())) with check (org_id in (select private.my_finance_org_ids()));

-- Lookup lists with no org_id.
create policy expense_type_details_select on public.expense_type_details for select to authenticated
  using ((select private.has_role_anywhere(array['owner','admin','manager','member'])));
create policy expense_type_details_write on public.expense_type_details for all to authenticated
  using ((select private.has_role_anywhere(array['owner','admin']))) with check ((select private.has_role_anywhere(array['owner','admin'])));
create policy project_of_expense_details_select on public.project_of_expense_details for select to authenticated
  using ((select private.has_role_anywhere(array['owner','admin','manager','member'])));
create policy project_of_expense_details_write on public.project_of_expense_details for all to authenticated
  using ((select private.has_role_anywhere(array['owner','admin']))) with check ((select private.has_role_anywhere(array['owner','admin'])));

-- ---------------------------------------------------------------------------
-- Invites. Look-ups by token and joins via links happen in server routes (service role).
-- ---------------------------------------------------------------------------
create policy invites_select on public.invites for select to authenticated
  using (lower(email) = (select private.my_email()) or org_id in (select private.my_finance_org_ids()));
create policy invites_insert on public.invites for insert to authenticated with check (org_id in (select private.my_finance_org_ids()));
create policy invites_update on public.invites for update to authenticated
  using (lower(email) = (select private.my_email()) or org_id in (select private.my_finance_org_ids()))
  with check (lower(email) = (select private.my_email()) or org_id in (select private.my_finance_org_ids()));
create policy invites_delete on public.invites for delete to authenticated using (org_id in (select private.my_finance_org_ids()));

create policy invite_links_select on public.invite_links for select to authenticated using (org_id in (select private.my_finance_org_ids()));
create policy invite_links_write on public.invite_links for all to authenticated
  using (org_id in (select private.my_finance_org_ids())) with check (org_id in (select private.my_finance_org_ids()));

create policy invite_link_usage_select on public.invite_link_usage for select to authenticated
  using (user_id = (select auth.uid())
         or invite_link_id in (select l.id from public.invite_links l where l.org_id in (select private.my_finance_org_ids())));

-- ---------------------------------------------------------------------------
-- Expense events, history, comments
-- ---------------------------------------------------------------------------
create policy expense_events_select on public.expense_events for select to authenticated using (org_id in (select private.my_org_ids()));
create policy expense_events_insert on public.expense_events for insert to authenticated with check (org_id in (select private.my_finance_org_ids()));
create policy expense_events_update on public.expense_events for update to authenticated
  using (org_id in (select private.my_finance_org_ids()) or (org_id in (select private.my_org_ids()) and status = 'draft'))
  with check (org_id in (select private.my_org_ids()));
create policy expense_events_delete on public.expense_events for delete to authenticated
  using (org_id in (select private.my_finance_org_ids()) or (org_id in (select private.my_org_ids()) and status = 'draft'));

create policy expense_history_select on public.expense_history for select to authenticated
  using (expense_id in (select e.id from public.expense_new e));
create policy expense_history_insert on public.expense_history for insert to authenticated
  with check (user_id = (select auth.uid()) and expense_id in (select e.id from public.expense_new e));
create policy expense_history_delete on public.expense_history for delete to authenticated
  using (expense_id in (select e.id from public.expense_new e where e.org_id in (select private.my_finance_org_ids())));

-- expense_comments.user_id is profiles.id, not the auth user id.
create policy expense_comments_select on public.expense_comments for select to authenticated
  using (expense_id in (select e.id from public.expense_new e));
create policy expense_comments_insert on public.expense_comments for insert to authenticated
  with check (user_id in (select p.id from public.profiles p where p.user_id = (select auth.uid()))
              and expense_id in (select e.id from public.expense_new e));
create policy expense_comments_update on public.expense_comments for update to authenticated
  using (user_id in (select p.id from public.profiles p where p.user_id = (select auth.uid())))
  with check (user_id in (select p.id from public.profiles p where p.user_id = (select auth.uid())));
create policy expense_comments_delete on public.expense_comments for delete to authenticated
  using (user_id in (select p.id from public.profiles p where p.user_id = (select auth.uid()))
         or expense_id in (select e.id from public.expense_new e where e.org_id in (select private.my_finance_org_ids())));

-- ---------------------------------------------------------------------------
-- removed_users: the removed person sees their own row (sidebar realtime); owners write.
-- ---------------------------------------------------------------------------
create policy removed_users_select on public.removed_users for select to authenticated
  using (user_id = (select auth.uid()) or (select private.has_role_anywhere(array['owner','admin'])));
create policy removed_users_insert on public.removed_users for insert to authenticated
  with check ((select private.has_role_anywhere(array['owner'])));

-- expense_sequences (written by a SECURITY DEFINER trigger), legacy expenses and
-- expense_approvers_view: RLS on, no policies -> no API access.

-- ---------------------------------------------------------------------------
-- The expense_approvers view runs as its owner, so it would skip RLS. Nothing in the app uses it.
-- ---------------------------------------------------------------------------
do $$
begin
  if to_regclass('public.expense_approvers') is not null then
    execute 'revoke all on public.expense_approvers from anon, authenticated';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- SECURITY DEFINER functions skip RLS. Anonymous visitors may call none of them, and signed-in
-- users only the two the app calls (create_organization_properly, get_expense_approver).
-- Trigger functions are left alone; the service role keeps its access.
-- ---------------------------------------------------------------------------
do $$
declare
  f record;
begin
  for f in
    select p.oid::regprocedure as sig, p.proname
    from pg_proc p
    where p.pronamespace = 'public'::regnamespace
      and p.prosecdef
      and p.prorettype <> 'trigger'::regtype
  loop
    execute format('revoke execute on function %s from public, anon', f.sig);
    if f.proname in ('create_organization_properly', 'get_expense_approver') then
      execute format('grant execute on function %s to authenticated', f.sig);
    else
      execute format('revoke execute on function %s from authenticated', f.sig);
    end if;
  end loop;
end $$;

commit;
