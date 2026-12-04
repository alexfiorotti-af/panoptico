-- =====================================================================
--  PANÓPTICO · Controle de clientes e faturas
--  Migração v1 — schema multi-tenant (pronto para white-label)
--  Panóptico · open source (AGPL-3.0) · github.com/alexfiorotti-af/panoptico
--
--  Princípios:
--   1. RLS ligado em TODAS as tabelas. Sem policy = sem acesso.
--   2. Papel `anon` não enxerga nada. Só `authenticated` com vínculo à org.
--   3. Campos pessoais do cliente (e-mail, telefone, documento, notas)
--      são cifrados com AES-256 (pgcrypto). A chave vive no Supabase Vault,
--      nunca no código, nunca no navegador.
--   4. Escrita de cliente só por RPC (que cifra); escrita direta é revogada.
--   5. Toda alteração gera linha imutável no audit_log (append-only).
--   6. Funções SECURITY DEFINER com search_path vazio (anti-hijack).
--
--  Rodar no SQL Editor do Supabase (uma vez). É idempotente onde dá.
-- =====================================================================

create extension if not exists pgcrypto with schema extensions;

create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated;   -- necessário p/ policies chamarem helpers

-- ---------------------------------------------------------------------
-- 1. TABELAS
-- ---------------------------------------------------------------------

create table if not exists public.orgs (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (char_length(name) between 2 and 80),
  created_at  timestamptz not null default now()
);

create table if not exists public.org_members (
  org_id      uuid not null references public.orgs(id) on delete cascade,
  user_id     uuid not null references auth.users(id) on delete cascade,
  role        text not null default 'member'
              check (role in ('owner','admin','member','viewer')),
  created_at  timestamptz not null default now(),
  primary key (org_id, user_id)
);

create table if not exists public.org_settings (
  org_id            uuid primary key references public.orgs(id) on delete cascade,
  -- white-label
  brand_name        text not null default 'PANÓPTICO' check (char_length(brand_name) between 2 and 40),
  brand_tagline     text not null default 'Controle de clientes e faturas' check (char_length(brand_tagline) <= 80),
  brand_owner       text not null default 'Sua empresa' check (char_length(brand_owner) <= 80),
  logo_url          text check (logo_url is null or logo_url ~ '^https://[^\s"''<>]+$'),
  color_accent      text not null default '#FD5917' check (color_accent  ~ '^#[0-9A-Fa-f]{6}$'),
  color_primary     text not null default '#00C0FF' check (color_primary ~ '^#[0-9A-Fa-f]{6}$'),
  -- financeiro
  base_currency     text not null default 'BRL' check (base_currency in ('BRL','USD')),
  fx_usd_brl        numeric(10,4) not null default 5.40 check (fx_usd_brl > 0 and fx_usd_brl < 100),
  annual_target     numeric(14,2) not null default 0 check (annual_target >= 0),
  -- segurança
  require_mfa       boolean not null default false,
  idle_lock_minutes int not null default 15 check (idle_lock_minutes between 2 and 240),
  updated_at        timestamptz not null default now()
);

create table if not exists public.services (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references public.orgs(id) on delete cascade,
  name        text not null check (char_length(name) between 2 and 60),
  keywords    text not null default '' check (char_length(keywords) <= 200),
  active      boolean not null default true,
  created_at  timestamptz not null default now(),
  unique (org_id, name),
  unique (org_id, id)
);

-- "Origem" = localidade do cliente (cidade/estado/país)
create table if not exists public.origins (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references public.orgs(id) on delete cascade,
  name        text not null check (char_length(name) between 2 and 60),
  country     text not null default 'BR' check (country in ('BR','US','PT','OUTRO')),
  active      boolean not null default true,
  created_at  timestamptz not null default now(),
  unique (org_id, name),
  unique (org_id, id)
);

create table if not exists public.clients (
  id           uuid primary key default gen_random_uuid(),
  org_id       uuid not null references public.orgs(id) on delete cascade,
  name         text not null check (char_length(name) between 2 and 120),
  origin_id    uuid,
  acquisition  text check (char_length(acquisition) <= 40),   -- canal: indicação, Meta Ads, orgânico...
  email_enc    bytea,   -- AES-256 (pgp_sym_encrypt) — ler só via RPC client_list
  phone_enc    bytea,
  tax_id_enc   bytea,   -- CPF / CNPJ / EIN
  notes_enc    bytea,
  archived     boolean not null default false,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (org_id, id),
  foreign key (org_id, origin_id) references public.origins(org_id, id) on delete set null (origin_id)
);

-- Lançamento = uma linha do ciclo de receita, da oportunidade ao recebimento.
create table if not exists public.entries (
  id              uuid primary key default gen_random_uuid(),
  org_id          uuid not null references public.orgs(id) on delete cascade,
  client_id       uuid not null,
  service_id      uuid,
  description     text not null default '' check (char_length(description) <= 240),
  amount          numeric(14,2) not null check (amount >= 0 and amount < 1000000000000),
  currency        text not null default 'BRL' check (currency in ('BRL','USD')),
  stage           text not null default 'faturado'
                  check (stage in ('oportunidade','orcamento','previsto','a_faturar','faturado','pago','perdido')),
  probability     smallint not null default 100 check (probability between 0 and 100),
  expected_date   date,
  issued_date     date,
  due_date        date,
  paid_date       date,
  invoice_number  text check (char_length(invoice_number) <= 40),
  recurrence      text not null default 'nenhuma' check (recurrence in ('nenhuma','mensal','anual')),
  created_by      uuid default auth.uid() references auth.users(id) on delete set null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  foreign key (org_id, client_id)  references public.clients(org_id, id)  on delete restrict,
  foreign key (org_id, service_id) references public.services(org_id, id) on delete set null (service_id)
);

-- Append-only. Sem FK para org (sobrevive a cascatas e preserva a trilha).
create table if not exists public.audit_log (
  id          bigint generated always as identity primary key,
  org_id      uuid not null,
  actor       uuid,
  actor_email text,
  table_name  text not null,
  row_id      uuid,
  action      text not null check (action in ('INSERT','UPDATE','DELETE')),
  changed     jsonb,
  at          timestamptz not null default now()
);

create index if not exists org_members_user_idx   on public.org_members(user_id);
create index if not exists services_org_idx       on public.services(org_id);
create index if not exists origins_org_idx        on public.origins(org_id);
create index if not exists clients_org_idx        on public.clients(org_id);
create index if not exists entries_org_stage_idx  on public.entries(org_id, stage);
create index if not exists entries_org_issued_idx on public.entries(org_id, issued_date);
create index if not exists entries_org_exp_idx    on public.entries(org_id, expected_date);
create index if not exists entries_client_idx     on public.entries(client_id);
create index if not exists audit_org_at_idx       on public.audit_log(org_id, at desc);

-- ---------------------------------------------------------------------
-- 2. CHAVE DE CRIPTOGRAFIA (Supabase Vault)
--    Gerada aleatoriamente aqui dentro: ninguém vê, nem você, nem o código.
--    ATENÇÃO: apagar este segredo = dados cifrados irrecuperáveis.
-- ---------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from vault.secrets where name = 'panoptico_data_key') then
    perform vault.create_secret(
      encode(extensions.gen_random_bytes(32), 'base64'),
      'panoptico_data_key',
      'PANÓPTICO: chave AES-256 dos campos sensíveis de clientes. NÃO APAGAR.'
    );
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 3. HELPERS PRIVADOS (schema não exposto pela API)
-- ---------------------------------------------------------------------

-- Usuário atual pertence à org com um dos papéis? Respeita exigência de 2FA.
create or replace function private.has_role(
  p_org uuid,
  p_roles text[] default array['owner','admin','member','viewer']
) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
      from public.org_members m
      left join public.org_settings s on s.org_id = m.org_id
     where m.org_id  = p_org
       and m.user_id = auth.uid()
       and m.role    = any (p_roles)
       and ( not coalesce(s.require_mfa, false)
             or coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2' )
  );
$$;
revoke all on function private.has_role(uuid, text[]) from public;
grant execute on function private.has_role(uuid, text[]) to authenticated;

create or replace function private.data_key() returns text
language sql stable security definer set search_path = '' as $$
  select decrypted_secret from vault.decrypted_secrets where name = 'panoptico_data_key' limit 1;
$$;
revoke all on function private.data_key() from public;   -- ninguém além do owner (postgres)

create or replace function private.enc(p text) returns bytea
language plpgsql volatile security definer set search_path = '' as $$
declare k text;
begin
  if p is null or btrim(p) = '' then return null; end if;
  k := private.data_key();
  if k is null then raise exception 'Chave de criptografia ausente no Vault'; end if;
  return extensions.pgp_sym_encrypt(btrim(p), k, 'cipher-algo=aes256, compress-algo=0');
end $$;
revoke all on function private.enc(text) from public;

create or replace function private.dec(p bytea) returns text
language plpgsql stable security definer set search_path = '' as $$
declare k text;
begin
  if p is null then return null; end if;
  k := private.data_key();
  return extensions.pgp_sym_decrypt(p, k);
end $$;
revoke all on function private.dec(bytea) from public;

create or replace function private.touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin new.updated_at := now(); return new; end $$;

-- Trilha de auditoria: registra quem, quando e o que mudou (campos cifrados mascarados).
create or replace function private.audit() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_old jsonb := case when tg_op in ('UPDATE','DELETE') then to_jsonb(old) end;
  v_new jsonb := case when tg_op in ('INSERT','UPDATE') then to_jsonb(new) end;
  v_chg jsonb := '{}'::jsonb;
  v_uid uuid  := auth.uid();
  v_mail text;
  k text;
begin
  if tg_op = 'UPDATE' then
    for k in select jsonb_object_keys(v_new) loop
      continue when k = 'updated_at';
      if (v_new -> k) is distinct from (v_old -> k) then
        v_chg := v_chg || jsonb_build_object(k,
          case when right(k, 4) = '_enc' then to_jsonb('[cifrado]'::text)
               else jsonb_build_object('de', v_old -> k, 'para', v_new -> k) end);
      end if;
    end loop;
    if v_chg = '{}'::jsonb then return new; end if;
  else
    v_chg := coalesce(v_new, v_old) - 'email_enc' - 'phone_enc' - 'tax_id_enc' - 'notes_enc';
  end if;

  if v_uid is not null then
    select u.email into v_mail from auth.users u where u.id = v_uid;
  end if;

  insert into public.audit_log (org_id, actor, actor_email, table_name, row_id, action, changed)
  values (
    coalesce((v_new ->> 'org_id')::uuid, (v_old ->> 'org_id')::uuid),
    v_uid, v_mail, tg_table_name,
    coalesce((v_new ->> 'id')::uuid, (v_old ->> 'id')::uuid),
    tg_op, v_chg
  );
  return coalesce(new, old);
end $$;
revoke all on function private.audit() from public;

-- ---------------------------------------------------------------------
-- 4. TRIGGERS
-- ---------------------------------------------------------------------
drop trigger if exists t_touch on public.clients;
create trigger t_touch before update on public.clients      for each row execute function private.touch_updated_at();
drop trigger if exists t_touch on public.entries;
create trigger t_touch before update on public.entries      for each row execute function private.touch_updated_at();
drop trigger if exists t_touch on public.org_settings;
create trigger t_touch before update on public.org_settings for each row execute function private.touch_updated_at();

drop trigger if exists t_audit on public.entries;
create trigger t_audit after insert or update or delete on public.entries      for each row execute function private.audit();
drop trigger if exists t_audit on public.clients;
create trigger t_audit after insert or update or delete on public.clients      for each row execute function private.audit();
drop trigger if exists t_audit on public.services;
create trigger t_audit after insert or update or delete on public.services     for each row execute function private.audit();
drop trigger if exists t_audit on public.origins;
create trigger t_audit after insert or update or delete on public.origins      for each row execute function private.audit();
drop trigger if exists t_audit on public.org_settings;
create trigger t_audit after update on public.org_settings                     for each row execute function private.audit();

-- ---------------------------------------------------------------------
-- 5. ROW LEVEL SECURITY
-- ---------------------------------------------------------------------
alter table public.orgs         enable row level security;
alter table public.org_members  enable row level security;
alter table public.org_settings enable row level security;
alter table public.services     enable row level security;
alter table public.origins      enable row level security;
alter table public.clients      enable row level security;
alter table public.entries      enable row level security;
alter table public.audit_log    enable row level security;

-- anon: zero.
revoke all on public.orgs, public.org_members, public.org_settings, public.services,
              public.origins, public.clients, public.entries, public.audit_log from anon;

-- authenticated: só o necessário (RLS filtra as linhas).
revoke all on public.orgs, public.org_members, public.org_settings, public.services,
              public.origins, public.clients, public.entries, public.audit_log from authenticated;
grant select, update                 on public.orgs         to authenticated;
grant select                         on public.org_members  to authenticated;
grant select, update                 on public.org_settings to authenticated;
grant select, insert, update, delete on public.services     to authenticated;
grant select, insert, update, delete on public.origins      to authenticated;
grant select, insert, update, delete on public.entries      to authenticated;
grant select                         on public.audit_log    to authenticated;
-- clients: colunas cifradas NÃO são legíveis direto; escrita só via RPC.
grant select (id, org_id, name, origin_id, acquisition, archived, created_at, updated_at)
  on public.clients to authenticated;
grant delete on public.clients to authenticated;

-- orgs
drop policy if exists orgs_sel on public.orgs;
create policy orgs_sel on public.orgs for select to authenticated
  using (private.has_role(id));
drop policy if exists orgs_upd on public.orgs;
create policy orgs_upd on public.orgs for update to authenticated
  using (private.has_role(id, array['owner'])) with check (private.has_role(id, array['owner']));

-- org_members (gestão de equipe virá por RPC dedicada na fase white-label)
drop policy if exists members_sel on public.org_members;
create policy members_sel on public.org_members for select to authenticated
  using (user_id = (select auth.uid()) or private.has_role(org_id, array['owner','admin']));

-- org_settings
drop policy if exists settings_sel on public.org_settings;
create policy settings_sel on public.org_settings for select to authenticated
  using (private.has_role(org_id));
drop policy if exists settings_upd on public.org_settings;
create policy settings_upd on public.org_settings for update to authenticated
  using (private.has_role(org_id, array['owner','admin']))
  with check (private.has_role(org_id, array['owner','admin']));

-- services / origins
drop policy if exists services_sel on public.services;
create policy services_sel on public.services for select to authenticated using (private.has_role(org_id));
drop policy if exists services_ins on public.services;
create policy services_ins on public.services for insert to authenticated with check (private.has_role(org_id, array['owner','admin','member']));
drop policy if exists services_upd on public.services;
create policy services_upd on public.services for update to authenticated
  using (private.has_role(org_id, array['owner','admin','member'])) with check (private.has_role(org_id, array['owner','admin','member']));
drop policy if exists services_del on public.services;
create policy services_del on public.services for delete to authenticated using (private.has_role(org_id, array['owner','admin']));

drop policy if exists origins_sel on public.origins;
create policy origins_sel on public.origins for select to authenticated using (private.has_role(org_id));
drop policy if exists origins_ins on public.origins;
create policy origins_ins on public.origins for insert to authenticated with check (private.has_role(org_id, array['owner','admin','member']));
drop policy if exists origins_upd on public.origins;
create policy origins_upd on public.origins for update to authenticated
  using (private.has_role(org_id, array['owner','admin','member'])) with check (private.has_role(org_id, array['owner','admin','member']));
drop policy if exists origins_del on public.origins;
create policy origins_del on public.origins for delete to authenticated using (private.has_role(org_id, array['owner','admin']));

-- clients
drop policy if exists clients_sel on public.clients;
create policy clients_sel on public.clients for select to authenticated using (private.has_role(org_id));
drop policy if exists clients_del on public.clients;
create policy clients_del on public.clients for delete to authenticated using (private.has_role(org_id, array['owner','admin']));

-- entries
drop policy if exists entries_sel on public.entries;
create policy entries_sel on public.entries for select to authenticated using (private.has_role(org_id));
drop policy if exists entries_ins on public.entries;
create policy entries_ins on public.entries for insert to authenticated
  with check (private.has_role(org_id, array['owner','admin','member']) and created_by = (select auth.uid()));
drop policy if exists entries_upd on public.entries;
create policy entries_upd on public.entries for update to authenticated
  using (private.has_role(org_id, array['owner','admin','member']))
  with check (private.has_role(org_id, array['owner','admin','member']));
drop policy if exists entries_del on public.entries;
create policy entries_del on public.entries for delete to authenticated
  using (private.has_role(org_id, array['owner','admin','member']));

-- audit_log: leitura para owner/admin; NINGUÉM escreve pela API.
drop policy if exists audit_sel on public.audit_log;
create policy audit_sel on public.audit_log for select to authenticated
  using (private.has_role(org_id, array['owner','admin']));

-- ---------------------------------------------------------------------
-- 6. RPCs (API pública controlada)
-- ---------------------------------------------------------------------

-- Primeiro acesso: cria a operação (org) do usuário e o catálogo inicial.
create or replace function public.app_bootstrap(p_name text default 'Minha operação')
returns uuid
language plpgsql volatile security definer set search_path = '' as $$
declare v_uid uuid := auth.uid(); v_org uuid;
begin
  if v_uid is null then raise exception 'Não autenticado' using errcode = '28000'; end if;

  select m.org_id into v_org from public.org_members m
   where m.user_id = v_uid order by m.created_at limit 1;
  if v_org is not null then return v_org; end if;

  insert into public.orgs (name)
  values (left(coalesce(nullif(btrim(p_name), ''), 'Minha operação'), 80))
  returning id into v_org;

  insert into public.org_members (org_id, user_id, role) values (v_org, v_uid, 'owner');
  insert into public.org_settings (org_id) values (v_org);

  insert into public.services (org_id, name, keywords) values
    (v_org, 'Sites',          'site sites landing lp pagina wordpress'),
    (v_org, 'Tráfego pago',   'trafego ads meta google anuncio campanha gestao'),
    (v_org, 'Automação',      'automacao make n8n bot whatsapp fluxo'),
    (v_org, 'Consultoria IA', 'ia ai consultoria agente gpt claude prompt'),
    (v_org, 'Social media',   'social instagram conteudo posts carrossel'),
    (v_org, 'Aplicações web', 'app aplicacao sistema saas software'),
    (v_org, 'SEO / GEO',      'seo geo blog organico llm');

  insert into public.origins (org_id, name, country) values
    (v_org, 'São Paulo - SP',      'BR'),
    (v_org, 'Rio de Janeiro - RJ', 'BR'),
    (v_org, 'Belo Horizonte - MG', 'BR'),
    (v_org, 'Nova York - NY',      'US');

  return v_org;
end $$;

-- Lista de clientes com campos sensíveis decifrados (só para membros).
create or replace function public.client_list(p_org uuid)
returns table (
  id uuid, name text, origin_id uuid, acquisition text,
  email text, phone text, tax_id text, notes text,
  archived boolean, created_at timestamptz, updated_at timestamptz
)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.has_role(p_org) then
    raise exception 'Acesso negado' using errcode = '42501';
  end if;
  return query
    select c.id, c.name, c.origin_id, c.acquisition,
           private.dec(c.email_enc), private.dec(c.phone_enc),
           private.dec(c.tax_id_enc), private.dec(c.notes_enc),
           c.archived, c.created_at, c.updated_at
      from public.clients c
     where c.org_id = p_org
     order by c.name;
end $$;

-- Cria/atualiza cliente cifrando os campos sensíveis no servidor.
create or replace function public.client_upsert(
  p_org uuid, p_id uuid, p_name text, p_origin uuid, p_acquisition text,
  p_email text, p_phone text, p_tax_id text, p_notes text, p_archived boolean default false
) returns uuid
language plpgsql volatile security definer set search_path = '' as $$
declare v_id uuid;
begin
  if not private.has_role(p_org, array['owner','admin','member']) then
    raise exception 'Acesso negado' using errcode = '42501';
  end if;
  if p_name is null or char_length(btrim(p_name)) < 2 or char_length(p_name) > 120 then
    raise exception 'Nome do cliente inválido' using errcode = '22023';
  end if;
  if nullif(btrim(p_email), '') is not null and btrim(p_email) !~* '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'E-mail inválido' using errcode = '22023';
  end if;
  if char_length(coalesce(p_email,'')) > 200 or char_length(coalesce(p_phone,'')) > 40
     or char_length(coalesce(p_tax_id,'')) > 40 or char_length(coalesce(p_notes,'')) > 4000
     or char_length(coalesce(p_acquisition,'')) > 40 then
    raise exception 'Campo excede o tamanho máximo' using errcode = '22001';
  end if;
  if p_origin is not null and not exists (
       select 1 from public.origins o where o.id = p_origin and o.org_id = p_org) then
    raise exception 'Origem inválida' using errcode = '22023';
  end if;

  if p_id is null then
    insert into public.clients (org_id, name, origin_id, acquisition,
                                email_enc, phone_enc, tax_id_enc, notes_enc, archived)
    values (p_org, btrim(p_name), p_origin, nullif(btrim(p_acquisition), ''),
            private.enc(p_email), private.enc(p_phone), private.enc(p_tax_id), private.enc(p_notes),
            coalesce(p_archived, false))
    returning id into v_id;
  else
    update public.clients c set
      name        = btrim(p_name),
      origin_id   = p_origin,
      acquisition = nullif(btrim(p_acquisition), ''),
      -- só re-cifra se o valor mudou (evita ruído na auditoria)
      email_enc   = case when private.dec(c.email_enc)  is distinct from nullif(btrim(p_email),  '') then private.enc(p_email)  else c.email_enc  end,
      phone_enc   = case when private.dec(c.phone_enc)  is distinct from nullif(btrim(p_phone),  '') then private.enc(p_phone)  else c.phone_enc  end,
      tax_id_enc  = case when private.dec(c.tax_id_enc) is distinct from nullif(btrim(p_tax_id), '') then private.enc(p_tax_id) else c.tax_id_enc end,
      notes_enc   = case when private.dec(c.notes_enc)  is distinct from nullif(btrim(p_notes),  '') then private.enc(p_notes)  else c.notes_enc  end,
      archived    = coalesce(p_archived, false)
    where c.id = p_id and c.org_id = p_org
    returning c.id into v_id;
    if v_id is null then raise exception 'Cliente não encontrado' using errcode = 'P0002'; end if;
  end if;
  return v_id;
end $$;

revoke all on function public.app_bootstrap(text) from public, anon;
revoke all on function public.client_list(uuid) from public, anon;
revoke all on function public.client_upsert(uuid, uuid, text, uuid, text, text, text, text, text, boolean) from public, anon;
grant execute on function public.app_bootstrap(text) to authenticated;
grant execute on function public.client_list(uuid) to authenticated;
grant execute on function public.client_upsert(uuid, uuid, text, uuid, text, text, text, text, text, boolean) to authenticated;

-- ---------------------------------------------------------------------
-- 7. REALTIME (painel atualiza sozinho em todos os dispositivos; RLS vale)
-- ---------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables
                      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'entries') then
    alter publication supabase_realtime add table public.entries;
  end if;
end $$;
