-- =====================================================================
--  PANÓPTICO · Migração 004 — cobrança (Asaas) e nota fiscal (NFS-e)
--  - campos de cobrança e NF nos lançamentos
--  - configuração fiscal da operação
--  - registro de eventos do Asaas (idempotência + trilha)
--  - o NAVEGADOR não consegue alterar status de pagamento/NF: só as funções
--    do servidor (chave secreta) escrevem nesses campos
--  Rodar no SQL Editor do Supabase. Idempotente.
-- =====================================================================

alter table public.entries add column if not exists payment_provider text;
alter table public.entries add column if not exists payment_id       text;
alter table public.entries add column if not exists payment_url      text;
alter table public.entries add column if not exists payment_status   text;
alter table public.entries add column if not exists nf_id            text;
alter table public.entries add column if not exists nf_status        text;
alter table public.entries add column if not exists nf_number        text;
alter table public.entries add column if not exists nf_pdf_url       text;
alter table public.entries add column if not exists nf_xml_url       text;
alter table public.entries add column if not exists nf_error         text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'entries_billing_chk') then
    alter table public.entries add constraint entries_billing_chk check (
          (payment_provider is null or payment_provider in ('asaas'))
      and (payment_url is null or payment_url ~ '^https://[^\s"''<>]+$')
      and (nf_pdf_url  is null or nf_pdf_url  ~ '^https://[^\s"''<>]+$')
      and (nf_xml_url  is null or nf_xml_url  ~ '^https://[^\s"''<>]+$')
      and (nf_status   is null or nf_status in ('agendada','emitida','erro','cancelada'))
      and char_length(coalesce(payment_id,''))     <= 60
      and char_length(coalesce(payment_status,'')) <= 40
      and char_length(coalesce(nf_id,''))          <= 60
      and char_length(coalesce(nf_number,''))      <= 40
      and char_length(coalesce(nf_error,''))       <= 500
    );
  end if;
end $$;

create unique index if not exists entries_payment_id_uidx on public.entries (payment_id) where payment_id is not null;
create unique index if not exists entries_nf_id_uidx      on public.entries (nf_id)      where nf_id is not null;

alter table public.clients add column if not exists asaas_customer_id text;

-- configuração fiscal (por operação: pronta para white-label)
alter table public.org_settings add column if not exists nf_auto          boolean not null default true;
alter table public.org_settings add column if not exists nf_service_code  text;
alter table public.org_settings add column if not exists nf_service_name  text;
alter table public.org_settings add column if not exists nf_description   text;
alter table public.org_settings add column if not exists nf_observations  text;
alter table public.org_settings add column if not exists nf_iss_rate      numeric(5,2) not null default 0;
alter table public.org_settings add column if not exists nf_taxes_extra   jsonb not null default '{}'::jsonb;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'org_settings_nf_chk') then
    alter table public.org_settings add constraint org_settings_nf_chk check (
          char_length(coalesce(nf_service_code,'')) <= 40
      and char_length(coalesce(nf_service_name,'')) <= 250
      and char_length(coalesce(nf_description,''))  <= 1000
      and char_length(coalesce(nf_observations,'')) <= 1000
      and nf_iss_rate between 0 and 10
      and jsonb_typeof(nf_taxes_extra) = 'object'
    );
  end if;
end $$;

-- eventos recebidos do Asaas: o id do evento é a chave (reenvio = ignorado)
create table if not exists public.payment_events (
  id           text primary key,
  provider     text not null default 'asaas',
  event        text not null,
  org_id       uuid,
  entry_id     uuid,
  payload      jsonb not null,
  received_at  timestamptz not null default now(),
  processed_at timestamptz,
  result       text
);
create index if not exists payment_events_org_idx on public.payment_events (org_id, received_at desc);
alter table public.payment_events enable row level security;
revoke all on public.payment_events from anon, authenticated;
grant select on public.payment_events to authenticated;
drop policy if exists payment_events_sel on public.payment_events;
create policy payment_events_sel on public.payment_events for select to authenticated
  using (org_id is not null and private.has_role(org_id, array['owner','admin']));

-- ---------------------------------------------------------------------
-- Proteção por coluna: o app (papel authenticated) só escreve os campos
-- comerciais. Cobrança e NF: somente as funções do servidor.
-- org_id e created_by também deixam de ser alteráveis depois de criados.
-- ---------------------------------------------------------------------
revoke insert, update on public.entries from authenticated;
grant insert (org_id, client_id, service_id, description, amount, currency, stage, probability,
              expected_date, issued_date, due_date, paid_date, invoice_number, recurrence,
              series_id, series_index, series_total)
  on public.entries to authenticated;
grant update (org_id, client_id, service_id, description, amount, currency, stage, probability,
              expected_date, issued_date, due_date, paid_date, invoice_number, recurrence,
              series_id, series_index, series_total)
  on public.entries to authenticated;

-- (org_id continua atualizável só porque o upsert do app o reenvia; a RLS
--  WITH CHECK e a FK composta impedem mover o lançamento para outra operação.)

-- ---------------------------------------------------------------------
-- Trava de coerência: com cobrança emitida, valor/moeda/cliente ficam
-- congelados para o app (a cobrança no Asaas não mudaria junto), e o
-- lançamento não pode ser excluído antes de cancelar a cobrança.
-- As funções do servidor (service_role) não passam por esta trava.
-- ---------------------------------------------------------------------
create or replace function private.entries_billing_lock()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user not in ('authenticated', 'anon') then
    return coalesce(new, old);
  end if;
  if tg_op = 'DELETE' then
    if old.payment_id is not null and old.stage <> 'pago' then
      raise exception 'Cancele a cobrança antes de excluir este lançamento.' using errcode = 'P0001';
    end if;
    return old;
  end if;
  if old.payment_id is not null and (
       new.amount is distinct from old.amount
    or new.currency is distinct from old.currency
    or new.client_id is distinct from old.client_id) then
    raise exception 'Cobrança já emitida: valor, moeda e cliente não podem mudar. Cancele a cobrança para editar.' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
revoke all on function private.entries_billing_lock() from public;

drop trigger if exists entries_billing_lock on public.entries;
create trigger entries_billing_lock before update or delete on public.entries
  for each row execute function private.entries_billing_lock();

notify pgrst, 'reload schema';
