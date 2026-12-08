-- Behavior Log · shared storage schema (Supabase / Postgres). Paste into SQL Editor → Run. Safe to re-run.
-- The server stores only ciphertext: every `blob` is AES-256-GCM encrypted in the browser with the shared password.

create extension if not exists pgcrypto;

create table if not exists public.vaults (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (char_length(name) between 1 and 60),
  salt        text not null check (char_length(salt) = 24),          -- PBKDF2 salt, base64 (not secret)
  check_blob  jsonb not null,                                         -- encrypt("ok"): lets a device test the password before use
  join_code   text not null unique default encode(gen_random_bytes(6), 'hex'),
  created_by  uuid not null references auth.users(id) on delete cascade,
  created_at  timestamptz not null default now()
);

create table if not exists public.members (
  vault_id    uuid not null references public.vaults(id) on delete cascade,
  user_id     uuid not null references auth.users(id) on delete cascade,
  role        text not null default 'editor' check (role in ('owner', 'editor')),
  joined_at   timestamptz not null default now(),
  primary key (vault_id, user_id)
);

create table if not exists public.days (
  vault_id    uuid not null references public.vaults(id) on delete cascade,
  ds          date not null,
  blob        jsonb not null,                                         -- { iv, data, iterations } ciphertext of the day's entry
  updated_at  timestamptz not null,                                   -- the editing device's clock (last write wins)
  updated_by  uuid not null references auth.users(id),
  primary key (vault_id, ds)
);

create table if not exists public.vault_settings (
  vault_id    uuid primary key references public.vaults(id) on delete cascade,
  blob        jsonb not null,
  updated_at  timestamptz not null,
  updated_by  uuid not null references auth.users(id)
);

create index if not exists days_vault_updated on public.days (vault_id, updated_at);

-- Row-level security: a signed-in user sees only vaults they are a member of.
alter table public.vaults enable row level security;
alter table public.members enable row level security;
alter table public.days enable row level security;
alter table public.vault_settings enable row level security;

create or replace function public.is_member(v uuid) returns boolean
language sql stable security definer set search_path = public as
$$ select exists (select 1 from public.members where vault_id = v and user_id = auth.uid()) $$;

drop policy if exists vaults_select on public.vaults;
create policy vaults_select on public.vaults for select to authenticated using (public.is_member(id));
drop policy if exists members_select on public.members;
create policy members_select on public.members for select to authenticated using (public.is_member(vault_id));
drop policy if exists days_all on public.days;
create policy days_all on public.days for all to authenticated using (public.is_member(vault_id)) with check (public.is_member(vault_id) and updated_by = auth.uid());
drop policy if exists settings_all on public.vault_settings;
create policy settings_all on public.vault_settings for all to authenticated using (public.is_member(vault_id)) with check (public.is_member(vault_id) and updated_by = auth.uid());
-- No insert/update/delete policies on vaults and members: only the two functions below can change them.

-- Create a vault and make the caller its owner. Returns id and join code.
create or replace function public.create_vault(p_name text, p_salt text, p_check jsonb)
returns table (id uuid, join_code text)
language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_code text;
begin
  if auth.uid() is null then raise exception 'sign in first'; end if;
  if (select count(*) from public.vaults where created_by = auth.uid()) >= 5 then raise exception 'limit of 5 shared logs per account'; end if;
  insert into public.vaults (name, salt, check_blob, created_by) values (p_name, p_salt, p_check, auth.uid()) returning vaults.id, vaults.join_code into v_id, v_code;
  insert into public.members (vault_id, user_id, role) values (v_id, auth.uid(), 'owner');
  return query select v_id, v_code;
end $$;

-- Join an existing vault with its code. Returns the vault id.
create or replace function public.join_vault(p_code text)
returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if auth.uid() is null then raise exception 'sign in first'; end if;
  select id into v_id from public.vaults where join_code = lower(trim(p_code));
  if v_id is null then
    perform pg_sleep(1);                                              -- slows down code guessing
    raise exception 'no shared log has that code';
  end if;
  insert into public.members (vault_id, user_id) values (v_id, auth.uid()) on conflict do nothing;
  return v_id;
end $$;

-- Vault details for a member (salt + check blob), used after joining on a new device.
create or replace function public.my_vaults()
returns table (id uuid, name text, salt text, check_blob jsonb, join_code text, role text)
language sql stable security definer set search_path = public as
$$ select v.id, v.name, v.salt, v.check_blob, case when m.role = 'owner' then v.join_code else null end, m.role
   from public.vaults v join public.members m on m.vault_id = v.id where m.user_id = auth.uid() order by m.joined_at $$;

revoke all on function public.create_vault(text, text, jsonb) from public;
revoke all on function public.join_vault(text) from public;
revoke all on function public.my_vaults() from public;
grant execute on function public.create_vault(text, text, jsonb), public.join_vault(text), public.my_vaults(), public.is_member(uuid) to authenticated;
