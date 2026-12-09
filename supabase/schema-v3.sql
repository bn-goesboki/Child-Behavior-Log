-- Behavior Log · schema update 3 (run once, after schema.sql and schema-v2.sql).
-- 1) Only the owner of a shared log can wipe it, and only through this function. The app asks for a code first, but
--    that code is visible in the page source, so this rule is what actually protects the data.
create or replace function public.wipe_vault(p_vault uuid)
returns integer
language plpgsql security definer set search_path = public as
$$
declare n integer;
begin
  if not exists (select 1 from public.members where vault_id = p_vault and user_id = auth.uid() and role = 'owner') then
    raise exception 'only the owner of this shared log can delete it';
  end if;
  delete from public.days where vault_id = p_vault;
  get diagnostics n = row_count;
  delete from public.vault_settings where vault_id = p_vault;
  return n;
end $$;
revoke all on function public.wipe_vault(uuid) from public;
grant execute on function public.wipe_vault(uuid) to authenticated;

-- 2) Members may read, add and update days and settings, but nobody may delete rows directly (bulk deletes go through wipe_vault).
drop policy if exists days_all on public.days;
create policy days_select on public.days for select to authenticated using (public.is_member(vault_id));
create policy days_insert on public.days for insert to authenticated with check (public.is_member(vault_id) and updated_by = auth.uid());
create policy days_update on public.days for update to authenticated using (public.is_member(vault_id)) with check (public.is_member(vault_id) and updated_by = auth.uid());
drop policy if exists settings_all on public.vault_settings;
create policy settings_select on public.vault_settings for select to authenticated using (public.is_member(vault_id));
create policy settings_insert on public.vault_settings for insert to authenticated with check (public.is_member(vault_id) and updated_by = auth.uid());
create policy settings_update on public.vault_settings for update to authenticated using (public.is_member(vault_id)) with check (public.is_member(vault_id) and updated_by = auth.uid());
