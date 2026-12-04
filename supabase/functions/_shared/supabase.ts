// PANÓPTICO · acesso ao banco a partir das funções (Deno).
// Chaves vêm do ambiente que o próprio Supabase injeta: nada fica no código.
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2.119.0';
import { BILLING_COLS } from './asaas-core.js';

const env = (n: string) => Deno.env.get(n) ?? '';
function firstKey(name: string): string {
  try { const o = JSON.parse(env(name) || '{}'); return o.default || Object.values(o)[0] || ''; } catch { return ''; }
}
export const SUPABASE_URL = env('SUPABASE_URL');
export const secretKey = () => firstKey('SUPABASE_SECRET_KEYS') || env('SUPABASE_SERVICE_ROLE_KEY');
export const publishableKey = () => firstKey('SUPABASE_PUBLISHABLE_KEYS') || env('SUPABASE_ANON_KEY');
const NO_SESSION = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };

export function adminClient(): SupabaseClient {
  const k = secretKey();
  if (!SUPABASE_URL || !k) throw new Error('chave secreta do Supabase indisponível no ambiente da função');
  return createClient(SUPABASE_URL, k, NO_SESSION);
}
export function userClient(jwt: string, apikey?: string): SupabaseClient {
  return createClient(SUPABASE_URL, publishableKey() || apikey || '', { ...NO_SESSION, global: { headers: { Authorization: `Bearer ${jwt}` } } });
}

const COLS = BILLING_COLS.join(',');
function must<T>(r: { data: T; error: unknown }): T { if (r.error) throw r.error; return r.data; }

/** Operações privilegiadas (servidor). Sempre filtradas por id: nunca em massa. */
export function makeDb(sb: SupabaseClient) {
  return {
    async insertEvent(row: { id: string; event: string; payload: unknown }) {
      const { error } = await sb.from('payment_events').insert(row);
      if (!error) return 'new';
      if ((error as { code?: string }).code !== '23505') throw error;
      const ex = must(await sb.from('payment_events').select('processed_at').eq('id', row.id).maybeSingle()) as { processed_at: string | null } | null;
      return ex?.processed_at ? 'done' : 'retry';
    },
    async finishEvent(id: string, o: { org_id?: string; entry_id?: string; result?: string; processed?: boolean }) {
      const patch: Record<string, unknown> = { result: o.result ?? null };
      if (o.org_id) patch.org_id = o.org_id;
      if (o.entry_id) patch.entry_id = o.entry_id;
      if (o.processed) patch.processed_at = new Date().toISOString();
      must(await sb.from('payment_events').update(patch).eq('id', id));
    },
    async findEntryByPayment(paymentId: string | null, ref: string | null) {
      if (paymentId) {
        const r = must(await sb.from('entries').select(COLS).eq('payment_id', paymentId).maybeSingle());
        if (r) return r;
      }
      if (ref) return must(await sb.from('entries').select(COLS).eq('id', ref).is('payment_id', null).maybeSingle());
      return null;
    },
    async findEntryByInvoice(nfId: string | null, paymentId: string | null) {
      if (nfId) {
        const r = must(await sb.from('entries').select(COLS).eq('nf_id', nfId).maybeSingle());
        if (r) return r;
      }
      if (paymentId) return must(await sb.from('entries').select(COLS).eq('payment_id', paymentId).maybeSingle());
      return null;
    },
    async getEntry(id: string) { return must(await sb.from('entries').select(COLS).eq('id', id).maybeSingle()); },
    async updateEntry(id: string, patch: Record<string, unknown>) {
      return must(await sb.from('entries').update(patch).eq('id', id).select(COLS).maybeSingle());
    },
    async updateEntryIfNoPayment(id: string, patch: Record<string, unknown>) {
      return must(await sb.from('entries').update(patch).eq('id', id).is('payment_id', null).select(COLS).maybeSingle());
    },
    async claimNf(id: string) {
      const r = must(await sb.from('entries').update({ nf_status: 'agendada', nf_error: null }).eq('id', id).is('nf_id', null)
        .or('nf_status.is.null,nf_status.eq.erro').select('id').maybeSingle());
      return !!r;
    },
    async getSettings(org: string) {
      return must(await sb.from('org_settings').select('nf_auto,nf_service_code,nf_service_name,nf_description,nf_observations,nf_iss_rate,nf_taxes_extra').eq('org_id', org).maybeSingle());
    },
    async getServiceName(org: string, sid: string | null) {
      if (!sid) return null;
      const r = must(await sb.from('services').select('name').eq('org_id', org).eq('id', sid).maybeSingle()) as { name: string } | null;
      return r?.name ?? null;
    },
    async getClientAsaasId(cid: string) {
      const r = must(await sb.from('clients').select('asaas_customer_id').eq('id', cid).maybeSingle()) as { asaas_customer_id: string | null } | null;
      return r?.asaas_customer_id ?? null;
    },
    async setClientAsaasId(cid: string, aid: string) { must(await sb.from('clients').update({ asaas_customer_id: aid }).eq('id', cid)); },
  };
}

/** Leituras com a sessão do usuário: RLS e 2FA do banco continuam valendo. */
export function makeUser(sb: SupabaseClient, uid: string) {
  return {
    async getEntry(id: string) { return must(await sb.from('entries').select(COLS).eq('id', id).maybeSingle()); },
    async getRole(org: string) {
      const r = must(await sb.from('org_members').select('role').eq('org_id', org).eq('user_id', uid).maybeSingle()) as { role: string } | null;
      return r?.role ?? null;
    },
    async getClient(org: string, cid: string) {
      const list = must(await sb.rpc('client_list', { p_org: org })) as Array<Record<string, string>>;
      return (list || []).find((c) => c.id === cid) ?? null;
    },
  };
}

export function json(status: number, body: unknown, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...headers, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
  });
}
