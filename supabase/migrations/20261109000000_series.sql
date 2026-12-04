-- =====================================================================
--  PANÓPTICO · Migração 002 — séries de faturas recorrentes
--  Liga faturas da mesma recorrência (ex.: 3/12) para reajustar ou cancelar
--  as próximas em bloco. Rodar no SQL Editor do Supabase. Idempotente.
-- =====================================================================

alter table public.entries add column if not exists series_id    uuid;
alter table public.entries add column if not exists series_index smallint;
alter table public.entries add column if not exists series_total smallint;

do $$
begin
  -- (recria a regra: a versão com "between" sozinho deixava passar valores nulos)
  if exists (select 1 from pg_constraint where conname = 'entries_series_chk') then
    alter table public.entries drop constraint entries_series_chk;
  end if;
  begin
    alter table public.entries add constraint entries_series_chk check (
          (series_id is null and series_index is null and series_total is null)
       or (series_id is not null and series_index is not null and series_total is not null
           and series_index between 1 and 120 and series_total between 1 and 120
           and series_index <= series_total)
    );
  end;
end $$;

create index if not exists entries_series_idx
  on public.entries (org_id, series_id, series_index)
  where series_id is not null;

-- As policies de RLS da v1 (por org_id) já cobrem as colunas novas.
-- Avisa a API (PostgREST) para recarregar o schema imediatamente.
notify pgrst, 'reload schema';
