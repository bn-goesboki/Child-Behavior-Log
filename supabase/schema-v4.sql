-- Behavior Log · schema update 4 (run once, after schema.sql, schema-v2.sql and schema-v3.sql). Safe to re-run.
-- A) join code is owner-only: the table no longer exposes it; my_vaults() already hides it for editors.
revoke select on table public.vaults from anon, authenticated;
grant  select (id, name, salt, check_blob, created_by, created_at) on table public.vaults to authenticated;
revoke select on table public.members from anon;

-- B) server-set timestamps: the pull cursor uses server_at; updated_at (device clock, used for newest-wins) is clamped.
alter table public.days           add column if not exists server_at timestamptz not null default now();
alter table public.vault_settings add column if not exists server_at timestamptz not null default now();
create or replace function public.stamp_row() returns trigger language plpgsql as $$
begin
  new.server_at := now();
  if new.updated_at is null or new.updated_at > now() + interval '5 minutes' then new.updated_at := now(); end if;
  if auth.uid() is not null then new.updated_by := auth.uid(); end if;   -- belt and braces next to the RLS with-check
  return new;
end $$;
drop trigger if exists days_stamp on public.days;
create trigger days_stamp before insert or update on public.days for each row execute function public.stamp_row();
drop trigger if exists settings_stamp on public.vault_settings;
create trigger settings_stamp before insert or update on public.vault_settings for each row execute function public.stamp_row();
create index if not exists days_vault_server on public.days (vault_id, server_at);

-- C) a departed account can be deleted in Auth without breaking the log's rows.
alter table public.days           alter column updated_by drop not null;
alter table public.vault_settings alter column updated_by drop not null;
alter table public.days           drop constraint if exists days_updated_by_fkey;
alter table public.days           add  constraint days_updated_by_fkey foreign key (updated_by) references auth.users(id) on delete set null;
alter table public.vault_settings drop constraint if exists vault_settings_updated_by_fkey;
alter table public.vault_settings add  constraint vault_settings_updated_by_fkey foreign key (updated_by) references auth.users(id) on delete set null;

-- D) owner tools (used from the SQL Editor this release; buttons come in v0.8): remove a person, leave a log, new join code.
create or replace function public.is_owner(v uuid) returns boolean
language sql stable security definer set search_path = public as
$$ select exists (select 1 from public.members where vault_id = v and user_id = auth.uid() and role = 'owner') $$;

create or replace function public.remove_member(p_vault uuid, p_email text) returns integer
language plpgsql security definer set search_path = public as $$
declare v_uid uuid; n integer;
begin
  if not public.is_owner(p_vault) then raise exception 'only the owner of this shared log can remove people'; end if;
  select id into v_uid from auth.users where lower(email) = lower(trim(p_email));
  if v_uid is null or v_uid = auth.uid() then raise exception 'no such member (the owner cannot remove themself)'; end if;
  delete from public.members where vault_id = p_vault and user_id = v_uid;
  get diagnostics n = row_count;
  return n;                                        -- 1 removed, 0 was not a member
end $$;

create or replace function public.leave_vault(p_vault uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if public.is_owner(p_vault) then raise exception 'the owner cannot leave; delete the shared log instead'; end if;
  delete from public.members where vault_id = p_vault and user_id = auth.uid();
end $$;

create or replace function public.rotate_join_code(p_vault uuid) returns text
language plpgsql security definer set search_path = public as $$
declare v_code text;
begin
  if not public.is_owner(p_vault) then raise exception 'only the owner of this shared log can change the join code'; end if;
  update public.vaults set join_code = encode(gen_random_bytes(6), 'hex') where id = p_vault returning join_code into v_code;
  return v_code;
end $$;

-- E) join_vault without pg_sleep (2^48 codes; the sleep only ties up pooled connections).
create or replace function public.join_vault(p_code text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if auth.uid() is null then raise exception 'sign in first'; end if;
  select id into v_id from public.vaults where join_code = lower(trim(p_code));
  if v_id is null then raise exception 'no shared log has that code'; end if;
  insert into public.members (vault_id, user_id) values (v_id, auth.uid()) on conflict do nothing;
  return v_id;
end $$;

-- F) size limits: one oversized row must not stall every device's pull.
alter table public.days           drop constraint if exists days_blob_size;
alter table public.days           add  constraint days_blob_size     check (pg_column_size(blob) < 262144);
alter table public.vault_settings drop constraint if exists settings_blob_size;
alter table public.vault_settings add  constraint settings_blob_size check (pg_column_size(blob) < 262144);
alter table public.vaults         drop constraint if exists vaults_check_size;
alter table public.vaults         add  constraint vaults_check_size  check (pg_column_size(check_blob) < 1024);

-- G) history of overwritten days (30 days), readable only through the SQL Editor; the undo for a mistaken Replace/import.
--    If the SQL gate in docs/schema-v4-check.md cannot be run before release, this section may be omitted; nothing else depends on it.
create table if not exists public.days_history (
  vault_id uuid not null, ds date not null, blob jsonb not null, updated_at timestamptz, updated_by uuid,
  server_at timestamptz, archived_at timestamptz not null default now());
alter table public.days_history enable row level security;         -- no policies: nobody reads it via PostgREST
revoke all on table public.days_history from anon, authenticated;
create or replace function public.archive_day() returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.days_history (vault_id, ds, blob, updated_at, updated_by, server_at) values (old.vault_id, old.ds, old.blob, old.updated_at, old.updated_by, old.server_at);
  delete from public.days_history where archived_at < now() - interval '30 days';
  return new;
end $$;
drop trigger if exists days_archive on public.days;
create trigger days_archive after update on public.days for each row when (old.blob is distinct from new.blob) execute function public.archive_day();

-- H) grants
revoke all on function public.is_owner(uuid), public.remove_member(uuid, text), public.leave_vault(uuid), public.rotate_join_code(uuid), public.join_vault(text) from public;
grant execute on function public.is_owner(uuid), public.remove_member(uuid, text), public.leave_vault(uuid), public.rotate_join_code(uuid), public.join_vault(text) to authenticated;

-- I) The owner can make their current data password the log's password: a new check blob (same salt, so the days keep their key derivation).
--    The app then re-uploads every day it holds under that password; days it does not hold stay unreadable until a device that has them syncs.
create or replace function public.set_vault_check(p_vault uuid, p_check jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_owner(p_vault) then raise exception 'only the owner of this shared log can change its data password check'; end if;
  if pg_column_size(p_check) >= 1024 then raise exception 'check blob too large'; end if;
  update public.vaults set check_blob = p_check where id = p_vault;
end $$;
revoke all on function public.set_vault_check(uuid, jsonb) from public;
grant execute on function public.set_vault_check(uuid, jsonb) to authenticated;

notify pgrst, 'reload schema';
