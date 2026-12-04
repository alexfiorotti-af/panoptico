// PANÓPTICO · ações de cobrança chamadas pelo app (gerar, cancelar, sincronizar, emitir NF).
// O navegador nunca vê a chave do Asaas nem a chave secreta do Supabase.
import { createAsaas, handleCobranca, HttpError, todayBR } from '../_shared/asaas-core.js';
import { adminClient, json, makeDb, makeUser, userClient } from '../_shared/supabase.ts';

// Domínio(s) do app, separados por vírgula (ex.: https://app.seudominio.com). Obrigatório.
const ORIGINS = (Deno.env.get('APP_ORIGIN') || '').split(',').map((s) => s.trim()).filter((s) => /^https:\/\/[^\s/]+$/.test(s));

Deno.serve(async (req) => {
  const origin = req.headers.get('origin') || '';
  const cors = {
    'Access-Control-Allow-Origin': ORIGINS.includes(origin) ? origin : (ORIGINS[0] || 'null'),
    'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Max-Age': '600',
    Vary: 'Origin',
  };
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (req.method !== 'POST') return json(405, { error: 'Método não permitido.' }, cors);
  if (origin && !ORIGINS.includes(origin)) return json(403, { error: 'Origem não autorizada.' }, cors);

  const jwt = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();
  if (!jwt) return json(401, { error: 'Sessão ausente.' }, cors);
  const sbUser = userClient(jwt, req.headers.get('apikey') || undefined);
  const { data, error } = await sbUser.auth.getUser(jwt);
  if (error || !data?.user) return json(401, { error: 'Sessão inválida ou expirada. Entre de novo.' }, cors);

  const raw = await req.text();
  if (raw.length > 4096) return json(413, { error: 'Requisição grande demais.' }, cors);
  let input: unknown;
  try { input = JSON.parse(raw || '{}'); } catch { return json(400, { error: 'JSON inválido.' }, cors); }

  try {
    const asaas = createAsaas({ apiKey: Deno.env.get('ASAAS_API_KEY') || '', env: Deno.env.get('ASAAS_ENV') || 'sandbox' });
    const out = await handleCobranca({ input, user: makeUser(sbUser, data.user.id), db: makeDb(adminClient()), asaas, today: todayBR() });
    return json(200, out, cors);
  } catch (e) {
    const err = e as HttpError & { entry?: unknown };
    if (err instanceof HttpError) return json(err.status, { error: err.message, entry: err.entry ?? null }, cors);
    const code = (e as { code?: string })?.code || '';
    if (code === '42703' || code === 'PGRST204' || /payment_|nf_|asaas_customer_id/.test((e as Error)?.message || '')) {
      return json(503, { error: 'Falta rodar a migração de cobrança no Supabase (supabase/migrations/20261203000000_cobranca_nf.sql).' }, cors);
    }
    console.error('cobranca:', (e as Error)?.message);
    return json(500, { error: 'Falha interna. Tente de novo em instantes.' }, cors);
  }
});
