-- Behavior Log · schema update 2 (run once, after schema.sql). Adds a member list for people in the same shared log.
-- Shows email, role and join date of the members of a log you belong to. Nothing else from auth.users is exposed.
create or replace function public.vault_members(p_vault uuid)
returns table (email text, role text, joined_at timestamptz)
language sql stable security definer set search_path = public as
$$ select u.email::text, m.role, m.joined_at
   from public.members m join auth.users u on u.id = m.user_id
   where m.vault_id = p_vault and public.is_member(p_vault)
   order by m.joined_at $$;
revoke all on function public.vault_members(uuid) from public;
grant execute on function public.vault_members(uuid) to authenticated;
