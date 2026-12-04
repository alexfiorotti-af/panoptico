// Testes da integração Asaas com banco e Asaas simulados (sem rede).
import {
  validCpfCnpj, safeEqual, buildPayment, buildCustomer, buildInvoice, planFromEvent, handleWebhook, handleCobranca, todayBR, httpsOrNull,
} from '../supabase/functions/_shared/asaas-core.js';

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓', m); } else { fail++; console.log('  ✗', m); } };
const TODAY = '2026-12-03';
const ORG = '11111111-1111-4111-8111-111111111111';
const CLI = '22222222-2222-4222-8222-222222222222';
const E1 = '33333333-3333-4333-8333-333333333333';

function world() {
  const entries = new Map([[E1, { id: E1, org_id: ORG, client_id: CLI, service_id: null, description: 'Site', amount: 850, currency: 'BRL', stage: 'a_faturar',
    due_date: '2026-11-20', issued_date: null, paid_date: null, invoice_number: null, payment_id: null, payment_url: null, payment_status: null, payment_provider: null,
    nf_id: null, nf_status: null, nf_number: null, nf_pdf_url: null, nf_xml_url: null, nf_error: null }]]);
  const events = new Map();
  const settings = { nf_auto: true, nf_service_code: '01.07', nf_service_name: 'Suporte técnico em informática', nf_iss_rate: 2, nf_taxes_extra: {} };
  const clients = new Map([[CLI, { id: CLI, name: 'Padaria Aurora', tax_id: '11.222.333/0001-81', email: 'dono@aurora.com', phone: '+55 11 98765-4321', asaas: null }]]);
  const calls = [];
  let n = 0;
  const asaas = {
    fail: null,
    async req(method, path, body) {
      calls.push({ method, path, body });
      if (this.fail && path.startsWith(this.fail.path)) { const e = new Error(this.fail.msg); e.status = 502; throw e; }
      if (method === 'GET' && path.startsWith('/customers')) return { data: [] };
      if (method === 'POST' && path === '/customers') return { id: 'cus_1' };
      if (method === 'POST' && path === '/payments') return { id: 'pay_' + (++n), status: 'PENDING', invoiceUrl: 'https://sandbox.asaas.com/i/abc', dueDate: body.dueDate };
      if (method === 'POST' && path === '/invoices') return { id: 'inv_1', status: 'SCHEDULED' };
      if (method === 'DELETE') return { deleted: true };
      if (method === 'GET' && path.startsWith('/payments/')) return { id: path.split('/')[2], status: 'RECEIVED', paymentDate: '2026-12-03' };
      return {};
    },
  };
  const db = {
    async insertEvent(r) { if (events.has(r.id)) return events.get(r.id).processed ? 'done' : 'retry'; events.set(r.id, { ...r }); return 'new'; },
    async finishEvent(id, o) { Object.assign(events.get(id), o); },
    async findEntryByPayment(pid, ref) { for (const e of entries.values()) if (pid && e.payment_id === pid) return { ...e }; const e = ref && entries.get(ref); return e && !e.payment_id ? { ...e } : null; },
    async findEntryByInvoice(nf, pid) { for (const e of entries.values()) if ((nf && e.nf_id === nf) || (pid && e.payment_id === pid)) return { ...e }; return null; },
    async getEntry(id) { return entries.has(id) ? { ...entries.get(id) } : null; },
    async updateEntry(id, p) { Object.assign(entries.get(id), p); return { ...entries.get(id) }; },
    async updateEntryIfNoPayment(id, p) { const e = entries.get(id); if (e.payment_id) return null; Object.assign(e, p); return { ...e }; },
    async claimNf(id) { const e = entries.get(id); if (e.nf_id || !(e.nf_status == null || e.nf_status === 'erro')) return false; e.nf_status = 'agendada'; return true; },
    async getSettings() { return settings; },
    async getServiceName() { return 'Suporte'; },
    async getClientAsaasId(c) { return clients.get(c).asaas; },
    async setClientAsaasId(c, a) { clients.get(c).asaas = a; },
  };
  const user = (role = 'owner') => ({
    getEntry: async (id) => (entries.has(id) ? { ...entries.get(id) } : null),
    getRole: async () => role,
    getClient: async (o, c) => clients.get(c) || null,
  });
  return { entries, events, settings, clients, calls, asaas, db, user };
}
const tryErr = async (p) => { try { await p; return null; } catch (e) { return e; } };
const hook = (w, evt, token = 'tok-123') => handleWebhook({ token, expectedToken: 'tok-123', bodyText: JSON.stringify(evt), db: w.db, asaas: w.asaas, today: TODAY });

console.log('[1] Utilidades');
ok(validCpfCnpj('11.222.333/0001-81') && validCpfCnpj('529.982.247-25'), 'CPF/CNPJ válidos aceitos');
ok(!validCpfCnpj('11.111.111/1111-11') && !validCpfCnpj('123') && !validCpfCnpj('529.982.247-26'), 'CPF/CNPJ inválidos recusados');
ok(safeEqual('abc', 'abc') && !safeEqual('abc', 'abd') && !safeEqual('', '') && !safeEqual('abc', 'abcd'), 'comparação de token em tempo constante');
ok(httpsOrNull('javascript:alert(1)') === null && httpsOrNull('https://a.b/c') === 'https://a.b/c', 'só links https');
ok(/^\d{4}-\d{2}-\d{2}$/.test(todayBR()), 'data de hoje no fuso de Brasília');
const pay = buildPayment({ id: E1, amount: 850.005, due_date: '2026-11-01', description: 'Site' }, 'cus_1', TODAY, 'Web');
ok(pay.dueDate === TODAY && pay.billingType === 'UNDEFINED' && pay.value === 850.01 && pay.externalReference === E1, 'cobrança: vencimento passado vira hoje; Pix/boleto à escolha');
ok(buildPayment({ id: E1, amount: 10 }, 'c', TODAY).dueDate === '2026-12-06', 'sem vencimento: hoje + 3 dias');
const cus = buildCustomer({ id: CLI, name: 'X', tax_id: '11.222.333/0001-81', phone: '+55 11 98765-4321', email: 'ruim' });
ok(cus.cpfCnpj === '11222333000181' && cus.mobilePhone === '11987654321' && !cus.email, 'cliente: só dígitos, sem DDI, e-mail inválido omitido');
const inv = buildInvoice('pay_1', { id: E1, amount: 850 }, { nf_service_code: '01.07', nf_service_name: 'Suporte', nf_iss_rate: 2, nf_taxes_extra: { nbsCode: '1.0101' } }, TODAY, 'Web');
ok(inv.payment === 'pay_1' && inv.taxes.iss === 2 && inv.taxes.nbsCode === '1.0101' && inv.municipalServiceCode === '01.07', 'NF: vinculada ao pagamento, ISS e campos da reforma');

console.log('\n[2] Gerar cobrança');
let w = world();
const r1 = await handleCobranca({ input: { action: 'charge', entry_id: E1 }, user: w.user(), db: w.db, asaas: w.asaas, today: TODAY });
const e1 = w.entries.get(E1);
ok(e1.payment_id === 'pay_1' && e1.payment_url.startsWith('https://') && e1.stage === 'faturado' && e1.issued_date === TODAY, 'cobrança criada, link salvo, estágio → faturado');
ok(w.clients.get(CLI).asaas === 'cus_1', 'cliente criado no Asaas e vinculado');
ok(w.calls.every((c) => !JSON.stringify(c.body || {}).includes('service_role')), 'nenhuma chave interna enviada ao Asaas');
ok(!!(await tryErr(handleCobranca({ input: { action: 'charge', entry_id: E1 }, user: w.user(), db: w.db, asaas: w.asaas, today: TODAY }))), 'segunda cobrança do mesmo lançamento é recusada');
ok(r1.message.includes('Cobrança criada'), 'mensagem clara para o app');

w = world(); w.entries.get(E1).currency = 'USD';
ok((await tryErr(handleCobranca({ input: { action: 'charge', entry_id: E1 }, user: w.user(), db: w.db, asaas: w.asaas, today: TODAY })))?.status === 422, 'USD não gera cobrança Asaas (baixa manual)');
w = world(); w.clients.get(CLI).tax_id = '123';
const eDoc = await tryErr(handleCobranca({ input: { action: 'charge', entry_id: E1 }, user: w.user(), db: w.db, asaas: w.asaas, today: TODAY }));
ok(eDoc?.status === 422 && /CPF\/CNPJ/.test(eDoc.message) && w.calls.length === 0, 'sem CPF/CNPJ válido: pede o cadastro e não chama o Asaas');
w = world();
ok((await tryErr(handleCobranca({ input: { action: 'charge', entry_id: E1 }, user: w.user('viewer'), db: w.db, asaas: w.asaas, today: TODAY })))?.status === 403, 'perfil "viewer" não cobra');
ok((await tryErr(handleCobranca({ input: { action: 'charge', entry_id: 'x' }, user: w.user(), db: w.db, asaas: w.asaas, today: TODAY })))?.status === 400, 'id inválido recusado');
ok((await tryErr(handleCobranca({ input: { action: 'rm -rf', entry_id: E1 }, user: w.user(), db: w.db, asaas: w.asaas, today: TODAY })))?.status === 400, 'ação desconhecida recusada');
const u404 = { ...w.user(), getEntry: async () => null };
ok((await tryErr(handleCobranca({ input: { action: 'charge', entry_id: E1 }, user: u404, db: w.db, asaas: w.asaas, today: TODAY })))?.status === 404, 'lançamento de outra operação: 404 (RLS)');
// corrida entre duas abas
w = world(); const origUpd = w.db.updateEntryIfNoPayment; w.db.updateEntryIfNoPayment = async () => null;
const race = await tryErr(handleCobranca({ input: { action: 'charge', entry_id: E1 }, user: w.user(), db: w.db, asaas: w.asaas, today: TODAY }));
ok(race?.status === 409 && w.calls.some((c) => c.method === 'DELETE'), 'corrida: cobrança duplicada é apagada no Asaas');
w.db.updateEntryIfNoPayment = origUpd;

console.log('\n[3] Webhook: baixa automática + NF');
w = world();
await handleCobranca({ input: { action: 'charge', entry_id: E1 }, user: w.user(), db: w.db, asaas: w.asaas, today: TODAY });
ok((await hook(w, { id: 'evt_1', event: 'PAYMENT_RECEIVED', payment: { id: 'pay_1' } }, 'errado')).status === 401, 'token errado: 401, nada muda');
ok(w.entries.get(E1).stage === 'faturado', '…e o lançamento continua faturado');
const h1 = await hook(w, { id: 'evt_1', event: 'PAYMENT_RECEIVED', payment: { id: 'pay_1', status: 'RECEIVED', paymentDate: '2026-12-02', externalReference: E1 } });
let e = w.entries.get(E1);
ok(h1.status === 200 && e.stage === 'pago' && e.paid_date === '2026-12-02', 'pagamento recebido: baixa com a data do pagamento');
ok(e.nf_id === 'inv_1' && e.nf_status === 'agendada', 'NF solicitada automaticamente');
const nInv = w.calls.filter((c) => c.path === '/invoices').length;
await hook(w, { id: 'evt_1', event: 'PAYMENT_RECEIVED', payment: { id: 'pay_1', status: 'RECEIVED' } });
await hook(w, { id: 'evt_2', event: 'PAYMENT_CONFIRMED', payment: { id: 'pay_1', status: 'CONFIRMED' } });
ok(w.calls.filter((c) => c.path === '/invoices').length === nInv, 'reenvio e CONFIRMED depois de RECEIVED não geram 2ª nota');
await hook(w, { id: 'evt_3', event: 'PAYMENT_OVERDUE', payment: { id: 'pay_1', status: 'OVERDUE' } });
ok(w.entries.get(E1).stage === 'pago' && w.entries.get(E1).payment_status !== 'OVERDUE', 'evento atrasado fora de ordem não desfaz a baixa');
await hook(w, { id: 'evt_4', event: 'INVOICE_AUTHORIZED', invoice: { id: 'inv_1', payment: 'pay_1', number: '1234', pdfUrl: 'https://nf.asaas.com/a.pdf', xmlUrl: 'javascript:x' } });
e = w.entries.get(E1);
ok(e.nf_status === 'emitida' && e.nf_number === '1234' && e.nf_pdf_url === 'https://nf.asaas.com/a.pdf' && e.nf_xml_url === null, 'NF autorizada: número e PDF salvos; link não-https descartado');
ok(e.invoice_number === 'NF 1234', 'nº da NF preenche o nº da fatura quando vazio');
await hook(w, { id: 'evt_5', event: 'INVOICE_UPDATED', invoice: { id: 'inv_1', payment: 'pay_1' } });
await hook(w, { id: 'evt_6', event: 'INVOICE_ERROR', invoice: { id: 'inv_1', statusDescription: 'x' } });
ok(w.entries.get(E1).nf_status === 'emitida', 'eventos antigos da NF não rebaixam uma nota emitida');
await hook(w, { id: 'evt_7', event: 'PAYMENT_REFUNDED', payment: { id: 'pay_1', status: 'REFUNDED' } });
ok(w.entries.get(E1).stage === 'faturado' && w.entries.get(E1).paid_date === null, 'estorno: volta para faturado');
ok([...w.events.values()].every((v) => v.processed), 'todos os eventos marcados como processados');
ok((await hook(w, { id: 'evt_x', event: 'PAYMENT_RECEIVED', payment: { id: 'pay_999' } })).body.matched === false, 'pagamento desconhecido: 200 sem mexer em nada');

console.log('\n[4] NF com problema');
w = world(); w.settings.nf_service_code = null;
await handleCobranca({ input: { action: 'charge', entry_id: E1 }, user: w.user(), db: w.db, asaas: w.asaas, today: TODAY });
await hook(w, { id: 'evt_a', event: 'PAYMENT_RECEIVED', payment: { id: 'pay_1', status: 'RECEIVED' } });
e = w.entries.get(E1);
ok(e.stage === 'pago' && e.nf_status === 'erro' && /código do serviço/.test(e.nf_error), 'sem dados fiscais: baixa feita, NF fica "erro" com a orientação');
w.settings.nf_service_code = '01.07';
w.asaas.fail = { path: '/invoices', msg: 'Asaas: Município não habilitado' };
const rNf = await tryErr(handleCobranca({ input: { action: 'nf', entry_id: E1 }, user: w.user(), db: w.db, asaas: w.asaas, today: TODAY }));
ok(rNf?.status === 422 && /Município/.test(w.entries.get(E1).nf_error), 'erro do Asaas na NF chega ao app');
w.asaas.fail = null;
const rNf2 = await handleCobranca({ input: { action: 'nf', entry_id: E1 }, user: w.user(), db: w.db, asaas: w.asaas, today: TODAY });
ok(rNf2.entry.nf_status === 'agendada' && rNf2.entry.nf_error === null, 'reemitir NF depois de corrigir');
ok((await tryErr(handleCobranca({ input: { action: 'nf', entry_id: E1 }, user: w.user(), db: w.db, asaas: w.asaas, today: TODAY })))?.status === 409, 'não pede 2ª nota para o mesmo lançamento');
w = world(); w.settings.nf_auto = false;
await handleCobranca({ input: { action: 'charge', entry_id: E1 }, user: w.user(), db: w.db, asaas: w.asaas, today: TODAY });
await hook(w, { id: 'evt_b', event: 'PAYMENT_RECEIVED', payment: { id: 'pay_1', status: 'RECEIVED' } });
ok(w.entries.get(E1).stage === 'pago' && !w.entries.get(E1).nf_status, 'NF automática desligada: só dá baixa');

console.log('\n[5] Cancelar e sincronizar');
w = world();
await handleCobranca({ input: { action: 'charge', entry_id: E1 }, user: w.user(), db: w.db, asaas: w.asaas, today: TODAY });
await handleCobranca({ input: { action: 'cancel', entry_id: E1 }, user: w.user(), db: w.db, asaas: w.asaas, today: TODAY });
ok(!w.entries.get(E1).payment_id && w.calls.some((c) => c.method === 'DELETE' && c.path === '/payments/pay_1'), 'cancelar remove no Asaas e libera o lançamento');
await handleCobranca({ input: { action: 'charge', entry_id: E1 }, user: w.user(), db: w.db, asaas: w.asaas, today: TODAY });
const s1 = await handleCobranca({ input: { action: 'sync', entry_id: E1 }, user: w.user(), db: w.db, asaas: w.asaas, today: TODAY });
ok(s1.entry.stage === 'pago' && s1.entry.nf_status === 'agendada', 'sincronizar: se o webhook falhou, consulta o Asaas e dá baixa');
ok((await tryErr(handleCobranca({ input: { action: 'cancel', entry_id: E1 }, user: w.user(), db: w.db, asaas: w.asaas, today: TODAY })))?.status === 422, 'cobrança paga não se cancela pelo app');

console.log('\n[6] Falha no meio do processamento');
w = world();
await handleCobranca({ input: { action: 'charge', entry_id: E1 }, user: w.user(), db: w.db, asaas: w.asaas, today: TODAY });
const realUpd = w.db.updateEntry; let boom = true;
w.db.updateEntry = async (...a) => { if (boom) { boom = false; throw new Error('db caiu'); } return realUpd(...a); };
const f1 = await hook(w, { id: 'evt_f', event: 'PAYMENT_RECEIVED', payment: { id: 'pay_1', status: 'RECEIVED' } });
ok(f1.status === 500 && !w.events.get('evt_f').processed, 'erro: responde 500 para o Asaas reenviar');
const f2 = await hook(w, { id: 'evt_f', event: 'PAYMENT_RECEIVED', payment: { id: 'pay_1', status: 'RECEIVED' } });
ok(f2.status === 200 && w.entries.get(E1).stage === 'pago', 'reenvio reprocessa e conclui a baixa');

console.log(`\n${pass} passaram, ${fail} falharam`);
process.exit(fail ? 1 : 0);
