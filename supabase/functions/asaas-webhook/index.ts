// PANÓPTICO · recebe os avisos do Asaas (pagamento e nota fiscal) e dá baixa sozinho.
// Autenticação: cabeçalho asaas-access-token comparado em tempo constante.
// Sem JWT do Supabase (o Asaas não tem um): verify_jwt=false em config.toml.
import { createAsaas, handleWebhook, todayBR } from '../_shared/asaas-core.js';
import { adminClient, json, makeDb } from '../_shared/supabase.ts';

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json(405, { error: 'método não permitido' });
  const len = Number(req.headers.get('content-length') || 0);
  if (len > 512_000) return json(413, { error: 'corpo grande demais' });
  const bodyText = await req.text();
  try {
    let asaas: ReturnType<typeof createAsaas> | null = null;
    const lazy = { req: (...a: Parameters<ReturnType<typeof createAsaas>['req']>) => {
      asaas ??= createAsaas({ apiKey: Deno.env.get('ASAAS_API_KEY') || '', env: Deno.env.get('ASAAS_ENV') || 'sandbox' });
      return asaas.req(...a);
    } };
    const r = await handleWebhook({
      token: req.headers.get('asaas-access-token') || '',
      expectedToken: Deno.env.get('ASAAS_WEBHOOK_TOKEN') || '',
      bodyText, db: makeDb(adminClient()), asaas: lazy, today: todayBR(),
    });
    return json(r.status, r.body);
  } catch (e) {
    console.error('asaas-webhook:', (e as Error)?.message);
    return json(500, { error: 'falha interna' });
  }
});
