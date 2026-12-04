// =====================================================================
//  PANÓPTICO · núcleo da integração Asaas (cobrança Pix/boleto + NFS-e)
//  JavaScript puro, sem dependência de Deno ou Node: as funções do
//  Supabase (Deno) importam este arquivo e os testes (Node) também.
//  Tudo que fala com banco ou rede chega por injeção (db, asaas, now).
// =====================================================================

export const ASAAS_BASE = {
  production: 'https://api.asaas.com/v3',
  sandbox: 'https://api-sandbox.asaas.com/v3',
};
const UA = 'panoptico/1.0 (+https://github.com/alexfiorotti-af/panoptico)';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const OPEN_STAGES = ['oportunidade', 'orcamento', 'previsto', 'a_faturar'];
const PAID_EVENTS = new Set(['PAYMENT_RECEIVED', 'PAYMENT_CONFIRMED']);
const MIN_VALUE = 5; // Asaas não emite cobrança abaixo de R$ 5,00

export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

// ---------------------------------------------------------------- util
export const isUuid = (v) => typeof v === 'string' && UUID.test(v);
export const onlyDigits = (v) => String(v ?? '').replace(/\D/g, '');
export const clip = (v, n) => (v == null ? null : String(v).slice(0, n));
export function httpsOrNull(u) {
  if (typeof u !== 'string') return null;
  const s = u.trim();
  return /^https:\/\/[^\s"'<>]+$/.test(s) && s.length <= 2000 ? s : null;
}
/** Data de hoje no fuso de Brasília (vencimento e data da NF). */
export function todayBR(d = new Date()) { return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(d); }
export function isoDate(d) { return new Date(d).toISOString().slice(0, 10); }
export function addDays(iso, n) { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return isoDate(d); }

/** Compara segredos em tempo constante (não vaza o tamanho do acerto). */
export function safeEqual(a, b) {
  const enc = new TextEncoder();
  const x = enc.encode(String(a ?? '')), y = enc.encode(String(b ?? ''));
  const n = Math.max(x.length, y.length, 1);
  let diff = x.length ^ y.length;
  for (let i = 0; i < n; i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0 && x.length > 0;
}

/** CPF (11) ou CNPJ (14) com dígitos verificadores válidos. */
export function validCpfCnpj(raw) {
  const d = onlyDigits(raw);
  if (/^(\d)\1+$/.test(d)) return false;
  const calc = (base, weights) => {
    const s = weights.reduce((acc, w, i) => acc + Number(base[i]) * w, 0);
    const r = s % 11; return r < 2 ? 0 : 11 - r;
  };
  if (d.length === 11) {
    const w1 = [10, 9, 8, 7, 6, 5, 4, 3, 2], w2 = [11, 10, 9, 8, 7, 6, 5, 4, 3, 2];
    return calc(d, w1) === +d[9] && calc(d, w2) === +d[10];
  }
  if (d.length === 14) {
    const w1 = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2], w2 = [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    return calc(d, w1) === +d[12] && calc(d, w2) === +d[13];
  }
  return false;
}

// --------------------------------------------------------- cliente HTTP
export function createAsaas({ apiKey, env = 'sandbox', fetchImpl = fetch }) {
  if (!apiKey) throw new HttpError(503, 'Integração Asaas não configurada (ASAAS_API_KEY ausente).');
  const base = env === 'production' ? ASAAS_BASE.production : ASAAS_BASE.sandbox;
  async function req(method, path, body) {
    const res = await fetchImpl(base + path, {
      method,
      headers: { access_token: apiKey, 'Content-Type': 'application/json', 'User-Agent': UA, Accept: 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout ? AbortSignal.timeout(20000) : undefined,
    });
    let data = null;
    try { data = await res.json(); } catch { /* corpo vazio */ }
    if (!res.ok) {
      const msg = (data?.errors || []).map((e) => e.description).filter(Boolean).join(' · ') || `Asaas respondeu HTTP ${res.status}`;
      throw new HttpError(res.status === 404 ? 404 : 502, clip('Asaas: ' + msg, 480));
    }
    return data;
  }
  return { env, base, req };
}

// ------------------------------------------------------ montar payloads
export function buildCustomer(client) {
  const c = {
    name: clip(client.name, 100),
    cpfCnpj: onlyDigits(client.tax_id),
    externalReference: client.id,
    notificationDisabled: false,
  };
  if (client.email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(client.email)) c.email = clip(client.email.trim(), 100);
  const phone = onlyDigits(client.phone);
  if (phone.length >= 10 && phone.length <= 13) c.mobilePhone = phone.replace(/^55(?=\d{10,11}$)/, '');
  return c;
}

export function buildPayment(entry, customerId, today, serviceName) {
  let due = entry.due_date && /^\d{4}-\d{2}-\d{2}$/.test(entry.due_date) ? entry.due_date : addDays(today, 3);
  if (due < today) due = today; // Asaas não aceita vencimento no passado
  const desc = [serviceName, entry.description].filter(Boolean).join(' · ') || 'Prestação de serviços';
  return {
    customer: customerId,
    billingType: 'UNDEFINED', // o cliente escolhe Pix, boleto ou cartão na fatura
    value: Math.round(Number(entry.amount) * 100) / 100,
    dueDate: due,
    description: clip(desc, 500),
    externalReference: entry.id,
  };
}

export function nfConfigProblem(s) {
  if (!s) return 'Configure os dados fiscais em Configurações → Nota fiscal.';
  if (!s.nf_service_name) return 'Falta a descrição do serviço municipal em Configurações → Nota fiscal.';
  if (!s.nf_service_code) return 'Falta o código do serviço (item da lista / código nacional) em Configurações → Nota fiscal.';
  return null;
}

export function buildInvoice(paymentId, entry, s, today, serviceName) {
  const base = s.nf_description || [serviceName, entry.description].filter(Boolean).join(' · ') || 'Prestação de serviços';
  const extra = s.nf_taxes_extra && typeof s.nf_taxes_extra === 'object' ? s.nf_taxes_extra : {};
  return {
    payment: paymentId,
    serviceDescription: clip(base, 1000),
    observations: clip(s.nf_observations || 'Documento emitido por ME/EPP optante pelo Simples Nacional.', 1000),
    value: Math.round(Number(entry.amount) * 100) / 100,
    deductions: 0,
    effectiveDate: today,
    municipalServiceCode: s.nf_service_code,
    municipalServiceName: clip(s.nf_service_name, 250),
    externalReference: entry.id,
    taxes: { retainIss: false, iss: Number(s.nf_iss_rate) || 0, cofins: 0, csll: 0, inss: 0, ir: 0, pis: 0, ...extra },
  };
}

// --------------------------------------------- eventos do webhook → patch
const NF_FINAL = new Set(['emitida', 'cancelada']);

/** Traduz o evento em alterações no lançamento, respeitando a ordem lógica
 *  (eventos chegam fora de ordem e repetidos). Retorna { patch, emitNf, note }. */
export function planFromEvent(evt, row, today) {
  const ev = String(evt.event || '');
  if (ev.startsWith('PAYMENT_')) {
    const p = evt.payment || {};
    const st = clip(p.status, 40);
    if (PAID_EVENTS.has(ev)) {
      const paid = [p.paymentDate, p.clientPaymentDate, p.confirmedDate].find((d) => /^\d{4}-\d{2}-\d{2}/.test(d || ''));
      return {
        patch: { stage: 'pago', paid_date: row.paid_date || (paid ? paid.slice(0, 10) : today), payment_status: st || 'RECEIVED' },
        emitNf: !row.nf_id && (!row.nf_status || row.nf_status === 'erro'),
        note: 'baixa automática',
      };
    }
    if (ev === 'PAYMENT_REFUNDED' || ev === 'PAYMENT_RECEIVED_IN_CASH_UNDONE' || ev === 'PAYMENT_CHARGEBACK_REQUESTED') {
      return { patch: { stage: row.stage === 'pago' ? 'faturado' : row.stage, paid_date: null, payment_status: st || ev.slice(8) }, emitNf: false, note: 'estorno: volta para faturado' };
    }
    if (ev === 'PAYMENT_DELETED') {
      if (row.stage === 'pago') return { patch: { payment_status: 'DELETED' }, emitNf: false, note: 'cobrança removida após pagamento' };
      return { patch: { payment_provider: null, payment_id: null, payment_url: null, payment_status: null }, emitNf: false, note: 'cobrança removida no Asaas' };
    }
    if (row.stage === 'pago' && st && !['RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH'].includes(st)) {
      return { patch: {}, emitNf: false, note: 'ignorado: evento antigo após pagamento' };
    }
    const patch = st ? { payment_status: st } : {};
    const url = httpsOrNull(p.invoiceUrl);
    if (url && !row.payment_url) patch.payment_url = url;
    return { patch, emitNf: false, note: ev === 'PAYMENT_OVERDUE' ? 'vencida' : 'status atualizado' };
  }
  if (ev.startsWith('INVOICE_')) {
    const i = evt.invoice || {};
    const patch = {};
    if (i.id && !row.nf_id) patch.nf_id = clip(i.id, 60);
    if (ev === 'INVOICE_AUTHORIZED') {
      Object.assign(patch, {
        nf_status: 'emitida', nf_error: null,
        nf_number: clip(i.number, 40), nf_pdf_url: httpsOrNull(i.pdfUrl), nf_xml_url: httpsOrNull(i.xmlUrl),
      });
      if (!row.invoice_number && i.number) patch.invoice_number = clip('NF ' + i.number, 60);
      return { patch, emitNf: false, note: 'NF autorizada' };
    }
    if (ev === 'INVOICE_CANCELED') return { patch: { ...patch, nf_status: 'cancelada' }, emitNf: false, note: 'NF cancelada' };
    if (ev === 'INVOICE_ERROR') {
      if (row.nf_status === 'emitida') return { patch: {}, emitNf: false, note: 'ignorado: erro antigo após autorização' };
      return { patch: { ...patch, nf_status: 'erro', nf_error: clip(i.statusDescription || 'A prefeitura recusou a nota. Veja o motivo no Asaas.', 500) }, emitNf: false, note: 'NF com erro' };
    }
    if (ev === 'INVOICE_CANCELLATION_DENIED') return { patch: { ...patch, nf_status: 'emitida' }, emitNf: false, note: 'cancelamento negado' };
    // CREATED / UPDATED / SYNCHRONIZED / PROCESSING_CANCELLATION: só registra se ainda não há estado final
    if (!NF_FINAL.has(row.nf_status)) patch.nf_status = row.nf_status === 'erro' && ev !== 'INVOICE_CREATED' ? 'erro' : 'agendada';
    return { patch, emitNf: false, note: 'NF em processamento' };
  }
  return { patch: {}, emitNf: false, note: 'evento ignorado' };
}

function samePatch(row, patch) { return Object.keys(patch).every((k) => (row[k] ?? null) === (patch[k] ?? null)); }

// ------------------------------------------------------------- emitir NF
/** Reserva o lançamento (nf_status := agendada só se ninguém reservou) e
 *  agenda a NF no Asaas. Nunca emite duas notas para o mesmo lançamento. */
export async function emitNf({ db, asaas, row, today }) {
  const settings = await db.getSettings(row.org_id);
  const problem = nfConfigProblem(settings);
  if (problem) { await db.updateEntry(row.id, { nf_status: 'erro', nf_error: problem }); return { ok: false, error: problem }; }
  if (!row.payment_id) return { ok: false, error: 'Lançamento sem cobrança Asaas.' };
  const claimed = await db.claimNf(row.id);
  if (!claimed) return { ok: false, error: 'A nota deste lançamento já foi solicitada.' };
  const serviceName = await db.getServiceName(row.org_id, row.service_id);
  try {
    const inv = await asaas.req('POST', '/invoices', buildInvoice(row.payment_id, row, settings, today, serviceName));
    await db.updateEntry(row.id, { nf_id: clip(inv?.id, 60), nf_status: 'agendada', nf_error: null });
    return { ok: true, nf_id: inv?.id };
  } catch (e) {
    const msg = clip(e.message, 500);
    await db.updateEntry(row.id, { nf_status: 'erro', nf_error: msg });
    return { ok: false, error: msg };
  }
}

// ---------------------------------------------------------------- webhook
export async function handleWebhook({ token, expectedToken, bodyText, db, asaas, today }) {
  if (!expectedToken) return { status: 503, body: { error: 'webhook não configurado' } };
  if (!safeEqual(token, expectedToken)) return { status: 401, body: { error: 'não autorizado' } };
  if (!bodyText || bodyText.length > 512_000) return { status: 413, body: { error: 'corpo inválido' } };
  let evt;
  try { evt = JSON.parse(bodyText); } catch { return { status: 400, body: { error: 'JSON inválido' } }; }
  const id = clip(evt?.id, 120), ev = clip(evt?.event, 80);
  if (!id || !ev) return { status: 400, body: { error: 'evento sem id' } };

  const ins = await db.insertEvent({ id, event: ev, payload: evt });
  if (ins === 'done') return { status: 200, body: { ok: true, duplicate: true } };

  try {
    let row = null;
    if (ev.startsWith('PAYMENT_')) {
      const p = evt.payment || {};
      row = await db.findEntryByPayment(clip(p.id, 60), isUuid(p.externalReference) ? p.externalReference : null);
    } else if (ev.startsWith('INVOICE_')) {
      const i = evt.invoice || {};
      row = await db.findEntryByInvoice(clip(i.id, 60), clip(i.payment, 60));
    }
    if (!row) { await db.finishEvent(id, { result: 'sem lançamento correspondente' }); return { status: 200, body: { ok: true, matched: false } }; }

    const plan = planFromEvent(evt, row, today);
    if (ev.startsWith('PAYMENT_') && evt.payment?.id && !row.payment_id && plan.patch.payment_id !== null) {
      plan.patch.payment_id = clip(evt.payment.id, 60); plan.patch.payment_provider = 'asaas';
    }
    let cur = row;
    if (Object.keys(plan.patch).length && !samePatch(row, plan.patch)) cur = (await db.updateEntry(row.id, plan.patch)) || { ...row, ...plan.patch };
    let note = plan.note;
    if (plan.emitNf) {
      const settings = await db.getSettings(row.org_id);
      if (settings?.nf_auto === false) note += ' · NF automática desligada';
      else {
        const r = await emitNf({ db, asaas, row: cur, today });
        note += r.ok ? ' · NF solicitada' : ' · NF: ' + r.error;
      }
    }
    await db.finishEvent(id, { org_id: row.org_id, entry_id: row.id, result: clip(note, 300), processed: true });
    return { status: 200, body: { ok: true, entry: row.id, note } };
  } catch (e) {
    // sem processed_at: o Asaas reenvia e o reenvio reprocessa (tudo aqui é idempotente)
    await db.finishEvent(id, { result: clip('falha: ' + e.message, 300) }).catch(() => {});
    return { status: 500, body: { error: 'falha ao processar; o Asaas vai reenviar' } };
  }
}

// --------------------------------------------------------- ações do app
const CAN_BILL = ['owner', 'admin', 'member'];

/** user: operações sob a sessão do usuário (RLS + 2FA valem).
 *  db: operações privilegiadas (servidor). */
export async function handleCobranca({ input, user, db, asaas, today }) {
  const action = input?.action, entryId = input?.entry_id;
  if (!['charge', 'cancel', 'nf', 'sync'].includes(action)) throw new HttpError(400, 'Ação inválida.');
  if (!isUuid(entryId)) throw new HttpError(400, 'Lançamento inválido.');

  const entry = await user.getEntry(entryId); // RLS: só lê se for membro (e 2FA se exigido)
  if (!entry) throw new HttpError(404, 'Lançamento não encontrado.');
  const role = await user.getRole(entry.org_id);
  if (!CAN_BILL.includes(role)) throw new HttpError(403, 'Seu perfil não pode emitir cobranças.');

  if (action === 'charge') {
    if (entry.payment_id) throw new HttpError(409, 'Este lançamento já tem cobrança.');
    if (entry.currency !== 'BRL') throw new HttpError(422, 'Cobrança Asaas só em reais (BRL). Para USD, dê baixa manual.');
    if (['pago', 'perdido'].includes(entry.stage)) throw new HttpError(422, 'Lançamento já pago ou perdido.');
    if (!(Number(entry.amount) >= MIN_VALUE)) throw new HttpError(422, `Valor mínimo para cobrança: R$ ${MIN_VALUE},00.`);
    const client = await user.getClient(entry.org_id, entry.client_id); // decifra via RPC, sob RLS
    if (!client) throw new HttpError(422, 'Cliente do lançamento não encontrado.');
    if (!validCpfCnpj(client.tax_id)) throw new HttpError(422, `Cadastre um CPF/CNPJ válido para ${client.name} (Clientes → Dados).`);

    const body = buildCustomer(client);
    let customerId = await db.getClientAsaasId(client.id);
    if (customerId) {
      try { await asaas.req('POST', `/customers/${encodeURIComponent(customerId)}`, body); }
      catch (e) { if (e.status === 404) customerId = null; else throw e; }
    }
    if (!customerId) {
      const found = await asaas.req('GET', `/customers?externalReference=${encodeURIComponent(client.id)}&limit=1`);
      customerId = found?.data?.[0]?.id || (await asaas.req('POST', '/customers', body)).id;
      await db.setClientAsaasId(client.id, customerId);
    }
    const serviceName = await db.getServiceName(entry.org_id, entry.service_id);
    const pay = await asaas.req('POST', '/payments', buildPayment(entry, customerId, today, serviceName));
    const patch = {
      payment_provider: 'asaas', payment_id: clip(pay.id, 60), payment_url: httpsOrNull(pay.invoiceUrl),
      payment_status: clip(pay.status || 'PENDING', 40), due_date: pay.dueDate || entry.due_date,
      issued_date: entry.issued_date || today,
    };
    if (OPEN_STAGES.includes(entry.stage)) patch.stage = 'faturado';
    const saved = await db.updateEntryIfNoPayment(entry.id, patch);
    if (!saved) { // outra aba ganhou a corrida: desfaz a cobrança duplicada
      await asaas.req('DELETE', `/payments/${encodeURIComponent(pay.id)}`).catch(() => {});
      throw new HttpError(409, 'Cobrança já criada em outra sessão.');
    }
    return { entry: saved, message: 'Cobrança criada. Envie o link ao cliente.' };
  }

  if (action === 'cancel') {
    if (!entry.payment_id) throw new HttpError(409, 'Lançamento sem cobrança.');
    if (entry.stage === 'pago') throw new HttpError(422, 'Cobrança paga não pode ser cancelada aqui: estorne no Asaas.');
    try { await asaas.req('DELETE', `/payments/${encodeURIComponent(entry.payment_id)}`); }
    catch (e) { if (e.status !== 404) throw e; }
    const saved = await db.updateEntry(entry.id, { payment_provider: null, payment_id: null, payment_url: null, payment_status: null });
    return { entry: saved, message: 'Cobrança cancelada no Asaas.' };
  }

  if (action === 'sync') {
    if (!entry.payment_id) throw new HttpError(409, 'Lançamento sem cobrança.');
    const p = await asaas.req('GET', `/payments/${encodeURIComponent(entry.payment_id)}`);
    const fake = { event: ['RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH'].includes(p.status) ? 'PAYMENT_RECEIVED' : 'PAYMENT_UPDATED', payment: p };
    const plan = planFromEvent(fake, entry, today);
    let saved = entry;
    if (Object.keys(plan.patch).length && !samePatch(entry, plan.patch)) saved = await db.updateEntry(entry.id, plan.patch);
    if (plan.emitNf) {
      const settings = await db.getSettings(entry.org_id);
      if (settings?.nf_auto !== false) { await emitNf({ db, asaas, row: saved, today }); saved = await db.getEntry(entry.id); }
    }
    return { entry: saved, message: `Status no Asaas: ${p.status}` };
  }

  // action === 'nf' (reemitir manualmente)
  if (entry.stage !== 'pago') throw new HttpError(422, 'A nota sai depois do pagamento.');
  if (!entry.payment_id) throw new HttpError(422, 'Este lançamento não foi cobrado pelo Asaas: emita a nota no painel do Asaas.');
  if (entry.nf_id || ['agendada', 'emitida'].includes(entry.nf_status)) throw new HttpError(409, 'A nota deste lançamento já foi solicitada.');
  const r = await emitNf({ db, asaas, row: entry, today });
  const saved = await db.getEntry(entry.id);
  if (!r.ok) throw Object.assign(new HttpError(422, r.error), { entry: saved });
  return { entry: saved, message: 'Nota fiscal solicitada. O número chega em instantes.' };
}

export const BILLING_COLS = ['id', 'org_id', 'client_id', 'service_id', 'description', 'amount', 'currency', 'stage', 'issued_date', 'due_date', 'paid_date', 'invoice_number',
  'payment_provider', 'payment_id', 'payment_url', 'payment_status', 'nf_id', 'nf_status', 'nf_number', 'nf_pdf_url', 'nf_xml_url', 'nf_error', 'updated_at'];
