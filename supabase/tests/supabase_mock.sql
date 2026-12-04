-- Mock mínimo do ambiente Supabase para testar a migração em Postgres puro (PGlite).
-- NÃO rodar no Supabase.
create role anon nologin;
create role authenticated nologin;
create schema extensions;
create schema auth;
create table auth.users (id uuid primary key, email text);
create function auth.uid() returns uuid language sql stable as
  $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create function auth.jwt() returns jsonb language sql stable as
  $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
grant usage on schema auth to anon, authenticated;
grant execute on all functions in schema auth to anon, authenticated;

create schema vault;
create table vault.secrets (id uuid primary key default gen_random_uuid(), name text unique, secret text, description text);
create view vault.decrypted_secrets as select id, name, secret as decrypted_secret, description from vault.secrets;
create function vault.create_secret(p_secret text, p_name text, p_desc text) returns uuid language sql as
  $$ insert into vault.secrets(name, secret, description) values (p_name, p_secret, p_desc) returning id $$;
grant usage on schema public to anon, authenticated;
