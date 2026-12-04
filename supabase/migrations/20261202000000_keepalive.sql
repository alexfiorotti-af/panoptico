-- =====================================================================
--  PANÓPTICO · Migração 003 — "mantenedor" contra a pausa do plano gratuito
--  O Supabase Free pausa o projeto após 7 dias sem atividade. Um robô no
--  GitHub (.github/workflows/keepalive.yml) chama esta função a cada 2 dias.
--  Ela NÃO lê nenhuma tabela: só devolve a hora do banco. Idempotente.
-- =====================================================================

create or replace function public.keepalive()
returns timestamptz
language sql stable set search_path = '' as $$
  select now();
$$;

revoke all on function public.keepalive() from public;
grant execute on function public.keepalive() to anon, authenticated;

notify pgrst, 'reload schema';
