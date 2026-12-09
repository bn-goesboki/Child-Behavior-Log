# Is schema-v4.sql applied?

Run this in the Supabase **SQL Editor**. It prints one row per check; every row should say `ok`.

```sql
select 'server_at column'  as what, case when exists (select 1 from information_schema.columns where table_name = 'days' and column_name = 'server_at') then 'ok' else 'MISSING - run schema-v4.sql' end as status
union all
select 'stamp_row trigger', case when exists (select 1 from pg_trigger where tgname in ('days_stamp', 'settings_stamp')) then 'ok' else 'MISSING - run schema-v4.sql' end
union all
select 'remove_member rpc', case when exists (select 1 from pg_proc where proname = 'remove_member') then 'ok' else 'MISSING - run schema-v4.sql' end
union all
select 'wipe_vault rpc (v3)', case when exists (select 1 from pg_proc where proname = 'wipe_vault') then 'ok' else 'MISSING - run schema-v3.sql first' end
union all
select 'vault_members rpc (v2)', case when exists (select 1 from pg_proc where proname = 'vault_members') then 'ok' else 'MISSING - run schema-v2.sql first' end;
```

Order if anything is missing: `schema.sql` → `schema-v2.sql` → `schema-v3.sql` → `schema-v4.sql`. Each script is safe to run once; running one twice reports "already exists" errors and changes nothing.
