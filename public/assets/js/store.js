// Camada de dados. Duas implementações com a MESMA interface:
//  - SupabaseStore: produção (RLS + RPC + realtime). Nenhum segredo no código:
//    URL e anon key vêm de config.json (públicos por design; quem protege é a RLS).
//  - DemoStore: dados fictícios em memória, só para o protótipo/preview.
import { uid, iso, addDays, docOk } from './util.js';

const DEFAULT_SETTINGS = {
  brand_name: 'PANÓPTICO', brand_tagline: 'Controle de clientes e faturas', brand_owner: 'Sua empresa',
  logo_url: null, color_accent: '#FD5917', color_primary: '#00C0FF',
  base_currency: 'BRL', fx_usd_brl: 5.4, annual_target: 0, require_mfa: false, idle_lock_minutes: 15,
  nf_auto: true, nf_service_code: null, nf_service_name: null, nf_description: null, nf_observations: null, nf_iss_rate: 0, nf_taxes_extra: {},
};
/** Campos de cobrança/NF: escritos só pelo servidor (o app apenas lê). */
export const BILL_KEYS = ['payment_provider', 'payment_id', 'payment_url', 'payment_status', 'nf_id', 'nf_status', 'nf_number', 'nf_pdf_url', 'nf_xml_url', 'nf_error'];

/* ===================================================================
   SUPABASE
   =================================================================== */
export class SupabaseStore {
  constructor(client) { this.sb = client; this.mode = 'supabase'; this.org = null; this.role = null; this.user = null; }

  static async create(cfg) {
    if (!window.supabase?.createClient) {
      await new Promise((res, rej) => {
        const s = document.createElement('script');
        s.src = 'assets/vendor/supabase.min.js'; s.onload = res; s.onerror = () => rej(new Error('Falha ao carregar supabase-js'));
        document.head.appendChild(s);
      });
    }
    const client = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, {
      auth: {
        persistSession: true, autoRefreshToken: true, detectSessionInUrl: true,
        // sessionStorage: a sessão morre ao fechar a aba (menor janela de exposição)
        storage: window.sessionStorage, storageKey: 'pnp-auth',
      },
    });
    const st = new SupabaseStore(client); st.url = cfg.supabaseUrl; return st;
  }

  async session() { const { data } = await this.sb.auth.getSession(); this.user = data.session?.user || null; return data.session; }
  async signIn(email, password) {
    const { data, error } = await this.sb.auth.signInWithPassword({ email, password });
    if (error) throw error; this.user = data.user; return data;
  }
  async signOut(scope = 'local') { await this.sb.auth.signOut({ scope }); this.user = null; }
  onAuth(cb) { return this.sb.auth.onAuthStateChange((ev, s) => cb(ev, s)); }

  // ---- MFA (TOTP)
  async aal() { const { data, error } = await this.sb.auth.mfa.getAuthenticatorAssuranceLevel(); if (error) throw error; return data; }
  async factors() { const { data, error } = await this.sb.auth.mfa.listFactors(); if (error) throw error; return data.totp || []; }
  async mfaEnroll() {
    const { data, error } = await this.sb.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'Panóptico ' + new Date().toISOString().slice(0, 10) });
    if (error) throw error; return data; // { id, totp: { qr_code, secret, uri } }
  }
  async mfaVerify(factorId, code) {
    const { data: ch, error: e1 } = await this.sb.auth.mfa.challenge({ factorId });
    if (e1) throw e1;
    const { error: e2 } = await this.sb.auth.mfa.verify({ factorId, challengeId: ch.id, code });
    if (e2) throw e2;
  }
  async mfaUnenroll(factorId) { const { error } = await this.sb.auth.mfa.unenroll({ factorId }); if (error) throw error; }

  // ---- dados
  async bootstrap() {
    const { data, error } = await this.sb.rpc('app_bootstrap', { p_name: 'Minha operação' });
    if (error) throw error;
    this.org = data;
    const { data: m } = await this.sb.from('org_members').select('role').eq('org_id', this.org).eq('user_id', this.user.id).maybeSingle();
    this.role = m?.role || 'viewer';
    return this.org;
  }

  async loadAll() {
    const o = this.org;
    const [st, sv, og, cl, en, au] = await Promise.all([
      this.sb.from('org_settings').select('*').eq('org_id', o).maybeSingle(),
      this.sb.from('services').select('*').eq('org_id', o).order('name'),
      this.sb.from('origins').select('*').eq('org_id', o).order('name'),
      this.sb.rpc('client_list', { p_org: o }),
      this.sb.from('entries').select('*').eq('org_id', o).order('created_at', { ascending: false }).limit(5000),
      ['owner', 'admin'].includes(this.role)
        ? this.sb.from('audit_log').select('*').eq('org_id', o).order('at', { ascending: false }).limit(300)
        : Promise.resolve({ data: [] }),
    ]);
    for (const r of [st, sv, og, cl, en, au]) if (r.error) throw r.error;
    return {
      settings: { ...DEFAULT_SETTINGS, ...(st.data || {}) },
      services: sv.data, origins: og.data, clients: cl.data, entries: en.data, audit: au.data,
    };
  }

  async saveEntry(e) {
    const row = pick(e, ENTRY_COLS);
    row.org_id = this.org;
    if (e.id) {
      const { data, error } = await this.sb.from('entries').update(row).eq('id', e.id).eq('org_id', this.org).select().single();
      if (error) throw error; return data;
    }
    const { data, error } = await this.sb.from('entries').insert(row).select().single();
    if (error) throw error; return data;
  }
  async deleteEntry(id) { const { error } = await this.sb.from('entries').delete().eq('id', id).eq('org_id', this.org); if (error) throw error; }
  /** Insere várias de uma vez (um único comando = tudo ou nada). */
  async saveEntries(list) {
    const rows = list.map((e) => ({ ...pick(e, ENTRY_COLS), org_id: this.org }));
    const { data, error } = await this.sb.from('entries').insert(rows).select();
    if (error) throw error; return data;
  }
  /** Aplica um patch às próximas não faturadas da série. */
  async updateSeriesAfter(seriesId, index, patch) {
    const { data, error } = await this.sb.from('entries').update(pick(patch, ENTRY_COLS)).eq('org_id', this.org)
      .eq('series_id', seriesId).gt('series_index', index).in('stage', OPEN).select('id');
    if (error) throw error; return data.length;
  }
  /** Cancela (exclui) as próximas não faturadas e fecha a série no índice atual. */
  async cutSeriesAfter(seriesId, index) {
    const { data, error } = await this.sb.from('entries').delete().eq('org_id', this.org)
      .eq('series_id', seriesId).gt('series_index', index).in('stage', OPEN).select('id');
    if (error) throw error;
    const { error: e2 } = await this.sb.from('entries').update({ series_total: index }).eq('org_id', this.org).eq('series_id', seriesId).lte('series_index', index);
    if (e2) throw e2;
    return data.length;
  }

  async saveClient(c) {
    const { data, error } = await this.sb.rpc('client_upsert', {
      p_org: this.org, p_id: c.id || null, p_name: c.name, p_origin: c.origin_id || null, p_acquisition: c.acquisition || null,
      p_email: c.email || null, p_phone: c.phone || null, p_tax_id: c.tax_id || null, p_notes: c.notes || null, p_archived: !!c.archived,
    });
    if (error) throw error;
    return { ...c, id: data };
  }
  async deleteClient(id) { const { error } = await this.sb.from('clients').delete().eq('id', id).eq('org_id', this.org); if (error) throw error; }

  async saveService(s) { return this._upsert('services', { id: s.id, name: s.name, keywords: s.keywords || '', active: s.active !== false }); }
  async saveOrigin(o) { return this._upsert('origins', { id: o.id, name: o.name, country: o.country || 'BR', active: o.active !== false }); }
  async _upsert(table, row) {
    row.org_id = this.org;
    if (!row.id) delete row.id;
    const q = row.id ? this.sb.from(table).update(row).eq('id', row.id).eq('org_id', this.org) : this.sb.from(table).insert(row);
    const { data, error } = await q.select().single();
    if (error) throw error; return data;
  }
  async saveSettings(s) {
    const row = pick(s, SETTINGS_COLS);
    const { data, error } = await this.sb.from('org_settings').update(row).eq('org_id', this.org).select().single();
    if (error) throw error; return data;
  }

  /** Ações de cobrança/NF: rodam na função "cobranca" do servidor (chave do Asaas nunca vem ao navegador). */
  async billing(action, entryId) {
    const { data, error } = await this.sb.functions.invoke('cobranca', { body: { action, entry_id: entryId } });
    if (error) {
      let msg = error.message;
      try { const j = await error.context.json(); msg = j.error || j.message || msg; } catch { /* sem corpo */ }
      throw Object.assign(new Error(msg), { billing: true });
    }
    return data;
  }

  subscribe(onChange) {
    const ch = this.sb.channel('pnp-entries')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'entries', filter: `org_id=eq.${this.org}` }, onChange)
      .subscribe();
    return () => this.sb.removeChannel(ch);
  }
}

const ENTRY_COLS = ['client_id', 'service_id', 'description', 'amount', 'currency', 'stage', 'probability', 'expected_date', 'issued_date', 'due_date', 'paid_date', 'invoice_number', 'recurrence', 'series_id', 'series_index', 'series_total'];
const SETTINGS_COLS = ['brand_name', 'brand_tagline', 'brand_owner', 'logo_url', 'color_accent', 'color_primary', 'base_currency', 'fx_usd_brl', 'annual_target', 'require_mfa', 'idle_lock_minutes',
  'nf_auto', 'nf_service_code', 'nf_service_name', 'nf_description', 'nf_observations', 'nf_iss_rate', 'nf_taxes_extra'];
const OPEN = ['oportunidade', 'orcamento', 'previsto', 'a_faturar'];
function pick(o, keys) { const r = {}; keys.forEach((k) => { if (k in o) r[k] = o[k] === '' ? null : o[k]; }); return r; }

/* ===================================================================
   DEMO (dados fictícios, em memória — somem ao recarregar)
   =================================================================== */
function rng(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }

export class DemoStore {
  constructor() { this.mode = 'demo'; this.org = 'demo'; this.role = 'owner'; this.user = { email: 'demo@panoptico.local', id: 'demo-user' }; this._seed(); }
  async session() { return { user: this.user }; }
  async signOut() {}
  async bootstrap() { return this.org; }
  async loadAll() { return structuredClone({ settings: this.settings, services: this.services, origins: this.origins, clients: this.clients, entries: this.entries, audit: this.audit }); }
  _log(table, action, row, changed) {
    this.audit.unshift({ id: this.audit.length + 1, org_id: 'demo', actor_email: this.user.email, table_name: table, row_id: row?.id, action, changed: changed || row, at: new Date().toISOString() });
  }
  async saveEntry(e) {
    const now = new Date().toISOString();
    if (e.id) {
      const i = this.entries.findIndex((x) => x.id === e.id);
      const old = this.entries[i];
      const upd = { ...old, ...e, updated_at: now };
      const ch = {}; Object.keys(e).forEach((k) => { if (k !== 'updated_at' && JSON.stringify(old[k]) !== JSON.stringify(upd[k])) ch[k] = { de: old[k], para: upd[k] }; });
      this.entries[i] = upd; if (Object.keys(ch).length) this._log('entries', 'UPDATE', upd, ch); return structuredClone(upd);
    }
    const row = { ...e, id: uid(), org_id: 'demo', created_at: now, updated_at: now };
    this.entries.unshift(row); this._log('entries', 'INSERT', row); return structuredClone(row);
  }
  async deleteEntry(id) { const r = this.entries.find((x) => x.id === id); this.entries = this.entries.filter((x) => x.id !== id); this._log('entries', 'DELETE', r); }
  async saveEntries(list) { const out = []; for (const e of list) out.push(await this.saveEntry(e)); return out; }
  async updateSeriesAfter(sid, idx, patch) {
    const hit = this.entries.filter((x) => x.series_id === sid && x.series_index > idx && OPEN.includes(x.stage));
    for (const x of hit) await this.saveEntry({ ...x, ...patch, id: x.id });
    return hit.length;
  }
  async cutSeriesAfter(sid, idx) {
    const hit = this.entries.filter((x) => x.series_id === sid && x.series_index > idx && OPEN.includes(x.stage));
    for (const x of hit) await this.deleteEntry(x.id);
    this.entries.filter((x) => x.series_id === sid && x.series_index <= idx).forEach((x) => { x.series_total = idx; });
    return hit.length;
  }
  async saveClient(c) {
    const now = new Date().toISOString();
    if (c.id) { const i = this.clients.findIndex((x) => x.id === c.id); this.clients[i] = { ...this.clients[i], ...c, updated_at: now }; this._log('clients', 'UPDATE', { id: c.id }, { name: { para: c.name }, email: '[cifrado]' }); return structuredClone(this.clients[i]); }
    const row = { ...c, id: uid(), created_at: now, updated_at: now, archived: false };
    this.clients.push(row); this._log('clients', 'INSERT', { id: row.id }, { name: row.name, origin_id: row.origin_id }); return structuredClone(row);
  }
  async deleteClient(id) {
    if (this.entries.some((e) => e.client_id === id)) throw new Error('Cliente possui lançamentos. Arquive em vez de excluir.');
    this.clients = this.clients.filter((c) => c.id !== id); this._log('clients', 'DELETE', { id }, {});
  }
  async saveService(s) { return this._up('services', s); }
  async saveOrigin(o) { return this._up('origins', o); }
  _up(t, r) {
    if (r.id) { const i = this[t].findIndex((x) => x.id === r.id); this[t][i] = { ...this[t][i], ...r }; this._log(t, 'UPDATE', r, r); return structuredClone(this[t][i]); }
    if (this[t].some((x) => x.name.toLowerCase() === r.name.toLowerCase())) throw new Error('Já existe um item com esse nome.');
    const row = { active: true, ...r, id: uid() }; this[t].push(row); this._log(t, 'INSERT', row); return structuredClone(row);
  }
  async saveSettings(s) { this.settings = { ...this.settings, ...s }; this._log('org_settings', 'UPDATE', {}, { configuracoes: 'atualizadas' }); return structuredClone(this.settings); }
  subscribe(fn) { this._onChange = fn; return () => { this._onChange = null; }; }

  /** Simulação local do fluxo Asaas (mesmas regras do servidor). */
  async billing(action, id) {
    const e = this.entries.find((x) => x.id === id);
    if (!e) throw new Error('Lançamento não encontrado.');
    const cli = this.clients.find((c) => c.id === e.client_id);
    const today = iso(new Date());
    const set = (patch, msg) => { const ch = {}; Object.keys(patch).forEach((k) => { if (e[k] !== patch[k]) ch[k] = { de: e[k] ?? null, para: patch[k] }; }); Object.assign(e, patch, { updated_at: new Date().toISOString() }); this._log('entries', 'UPDATE', e, ch); return { entry: structuredClone(e), message: msg }; };
    if (action === 'charge') {
      if (e.payment_id) throw new Error('Este lançamento já tem cobrança.');
      if (e.currency !== 'BRL') throw new Error('Cobrança Asaas só em reais (BRL). Para USD, dê baixa manual.');
      if (['pago', 'perdido'].includes(e.stage)) throw new Error('Lançamento já pago ou perdido.');
      if (!(Number(e.amount) >= 5)) throw new Error('Valor mínimo para cobrança: R$ 5,00.');
      if (!docOk(cli?.tax_id)) throw new Error(`Cadastre um CPF/CNPJ válido para ${cli?.name || 'o cliente'} (Clientes → Dados).`);
      const due = !e.due_date || e.due_date < today ? iso(addDays(new Date(), 3)) : e.due_date;
      return set({ payment_provider: 'asaas', payment_id: 'pay_demo' + id.replace(/-/g, '').slice(0, 10), payment_url: 'https://sandbox.asaas.com/i/demo' + id.slice(0, 8), payment_status: 'PENDING',
        due_date: due, issued_date: e.issued_date || today, stage: OPEN.includes(e.stage) ? 'faturado' : e.stage }, 'Cobrança criada (demo). Envie o link ao cliente.');
    }
    if (action === 'cancel') {
      if (!e.payment_id) throw new Error('Lançamento sem cobrança.');
      if (e.stage === 'pago') throw new Error('Cobrança paga não pode ser cancelada aqui: estorne no Asaas.');
      return set({ payment_provider: null, payment_id: null, payment_url: null, payment_status: null }, 'Cobrança cancelada (demo).');
    }
    if (action === 'sync') { if (!e.payment_id) throw new Error('Lançamento sem cobrança.'); return { entry: structuredClone(e), message: `Status no Asaas: ${e.payment_status}` }; }
    const emit = () => {
      const s = this.settings;
      if (!s.nf_service_code || !s.nf_service_name) return set({ nf_status: 'erro', nf_error: 'Configure os dados fiscais em Configurações → Nota fiscal.' }, 'Faltam os dados fiscais.');
      const r = set({ nf_id: 'inv_demo' + id.slice(0, 6), nf_status: 'agendada', nf_error: null }, 'Nota fiscal solicitada (demo).');
      setTimeout(() => { const n = String(2026000 + Math.floor(Math.random() * 900)); set({ nf_status: 'emitida', nf_number: n, invoice_number: e.invoice_number || 'NF ' + n }, ''); this._onChange?.(); }, 2200);
      return r;
    };
    if (action === 'simulate') {
      if (!e.payment_id || e.stage === 'pago') throw new Error('Nada a simular.');
      const r = set({ stage: 'pago', paid_date: today, payment_status: 'RECEIVED' }, 'Pagamento recebido (demo): baixa automática.');
      if (this.settings.nf_auto !== false) emit();
      setTimeout(() => this._onChange?.(), 50);
      return { ...r, entry: structuredClone(e) };
    }
    if (action === 'nf') {
      if (e.stage !== 'pago' || !e.payment_id) throw new Error('A nota sai depois do pagamento de uma cobrança Asaas.');
      if (e.nf_id || ['agendada', 'emitida'].includes(e.nf_status)) throw new Error('A nota deste lançamento já foi solicitada.');
      return emit();
    }
    throw new Error('Ação inválida.');
  }

  _seed() {
    const R = rng(20261108);
    const pickR = (a) => a[Math.floor(R() * a.length)];
    const today = new Date();
    this.settings = { ...DEFAULT_SETTINGS, annual_target: 240000, fx_usd_brl: 5.4, nf_service_code: '01.07', nf_service_name: 'Suporte técnico, manutenção e outros serviços em tecnologia da informação', nf_iss_rate: 2 };
    const S = (name, keywords) => ({ id: uid(), name, keywords, active: true });
    this.services = [S('Sites', 'site sites landing lp pagina'), S('Tráfego pago', 'trafego ads meta google anuncio'), S('Automação', 'automacao make n8n bot whatsapp'),
      S('Consultoria IA', 'ia ai consultoria agente gpt'), S('Social media', 'social instagram conteudo'), S('Aplicações web', 'app aplicacao sistema saas'), S('SEO / GEO', 'seo geo blog')];
    const O = (name, country) => ({ id: uid(), name, country, active: true });
    this.origins = [O('Vitória - ES', 'BR'), O('Vila Velha - ES', 'BR'), O('Serra - ES', 'BR'), O('São Paulo - SP', 'BR'), O('Newark - NJ', 'US'), O('Austin - TX', 'US'), O('Orlando - FL', 'US')];
    const [vix, vv, serra, sp, nwk, aus, orl] = this.origins;
    const C = (name, origin, acq, extra = {}) => ({ id: uid(), name, origin_id: origin.id, acquisition: acq, email: null, phone: null, tax_id: null, notes: null, archived: false, created_at: today.toISOString(), updated_at: today.toISOString(), ...extra });
    this.clients = [
      C('Padaria Aurora', vix, 'Indicação', { email: 'contato@aurora.example', phone: '(27) 90000-0001', tax_id: '11.222.333/0001-81' }),
      C('Clínica Sorriso Pleno', vv, 'Instagram', { phone: '(27) 90000-0002', tax_id: '529.982.247-25' }), C('Construtora Atlas', serra, 'Indicação'), C('Studio Lumière', vix, 'Google'),
      C('Grupo Vértice', sp, 'LinkedIn'), C('Cleaning Pro LLC', nwk, 'Meta Ads', { email: 'ops@cleaningpro.example' }), C('BR Remodeling Co', nwk, 'Facebook group'),
      C('Lone Star Landscaping', aus, 'Meta Ads'), C('Sabor Mineiro Grill', orl, 'Indicação'), C('Nail Lab Austin', aus, 'Instagram'),
      C('Advocacia Prado', vix, 'Indicação'), C('Pet Center Ilha', vv, 'Google'),
    ];
    const cl = (n) => this.clients.find((c) => c.name.startsWith(n));
    const sv = (n) => this.services.find((s) => s.name.startsWith(n));
    this.entries = [];
    const add = (o) => {
      const created = o.created || o.issued || o.expected || iso(today);
      this.entries.push({ id: uid(), org_id: 'demo', description: o.desc || o.svc.name, amount: o.amount, currency: o.cur || 'BRL', stage: o.stage,
        probability: o.prob ?? { oportunidade: 15, orcamento: 40, previsto: 85, a_faturar: 100, faturado: 100, pago: 100, perdido: 0 }[o.stage],
        client_id: o.cli.id, service_id: o.svc.id, expected_date: o.expected || null, issued_date: o.issued || null, due_date: o.due || null, paid_date: o.paid || null,
        invoice_number: o.nf || null, recurrence: o.rec || 'nenhuma', created_at: created + 'T12:00:00Z', updated_at: (o.updated || created) + 'T12:00:00Z' });
    };
    const d = (m, day) => iso(new Date(today.getFullYear(), today.getMonth() + m, day));
    // 12 meses de histórico realizado
    const pool = [
      ['Padaria Aurora', 'Sites', 1800, 'BRL'], ['Clínica Sorriso', 'Tráfego', 1500, 'BRL'], ['Construtora Atlas', 'Aplicações', 6500, 'BRL'],
      ['Studio Lumière', 'Social', 1200, 'BRL'], ['Grupo Vértice', 'Consultoria', 4800, 'BRL'], ['Cleaning Pro', 'Tráfego', 900, 'USD'],
      ['BR Remodeling', 'Sites', 1400, 'USD'], ['Lone Star', 'SEO', 750, 'USD'], ['Sabor Mineiro', 'Automação', 1100, 'USD'],
      ['Nail Lab', 'Sites', 1200, 'USD'], ['Advocacia Prado', 'Sites', 2200, 'BRL'], ['Pet Center', 'Social', 950, 'BRL'],
    ];
    let nf = 1040;
    for (let m = -11; m <= 0; m++) {
      const n = 3 + Math.floor(R() * 4) + Math.floor((m + 11) / 4);
      for (let k = 0; k < n; k++) {
        const [cn, sn, base, cur] = pickR(pool);
        const day = 1 + Math.floor(R() * (m === 0 ? Math.max(today.getDate() - 1, 1) : 27));
        const issued = d(m, day), due = iso(addDays(new Date(issued + 'T00:00:00'), 10));
        const amount = Math.round(base * (0.8 + R() * 0.6) / 10) * 10;
        const late = m >= -1 && R() < 0.35;
        const unpaid = m === 0 ? R() < 0.6 : late;
        const paid = unpaid ? null : iso(addDays(new Date(issued + 'T00:00:00'), 2 + Math.floor(R() * 14)));
        add({ cli: cl(cn), svc: sv(sn), amount, cur, stage: unpaid ? 'faturado' : 'pago', issued, due, paid, nf: 'NF-' + (nf++) });
      }
    }
    // recorrências (manutenção mensal)
    add({ cli: cl('Padaria Aurora'), svc: sv('Sites'), amount: 197, stage: 'pago', issued: d(0, 2), due: d(0, 10), paid: d(0, 5), rec: 'mensal', desc: 'Manutenção mensal', nf: 'NF-' + (nf++) });
    add({ cli: cl('Clínica Sorriso'), svc: sv('Tráfego'), amount: 1500, stage: 'faturado', issued: d(0, 3), due: d(0, 13), rec: 'mensal', desc: 'Gestão de tráfego · mensal', nf: 'NF-' + (nf++) });
    add({ cli: cl('Cleaning Pro'), svc: sv('Tráfego'), amount: 900, cur: 'USD', stage: 'pago', issued: d(0, 1), due: d(0, 8), paid: d(0, 4), rec: 'mensal', desc: 'Meta Ads management', nf: 'NF-' + (nf++) });
    // pipeline aberto
    add({ cli: cl('Construtora Atlas'), svc: sv('Aplicações'), amount: 18000, stage: 'oportunidade', expected: d(2, 15), desc: 'Portal do cliente + app de obras' });
    add({ cli: cl('Grupo Vértice'), svc: sv('Consultoria'), amount: 9600, stage: 'oportunidade', expected: d(1, 20), desc: 'Agentes de IA para atendimento' });
    add({ cli: cl('Nail Lab'), svc: sv('Automação'), amount: 1800, cur: 'USD', stage: 'oportunidade', expected: d(1, 5) });
    add({ cli: cl('Lone Star'), svc: sv('Sites'), amount: 2400, cur: 'USD', stage: 'orcamento', expected: d(0, 28), created: d(0, -14), updated: d(0, -14), desc: 'Site bilíngue + GEO local' });
    add({ cli: cl('Advocacia Prado'), svc: sv('SEO'), amount: 3200, stage: 'orcamento', expected: d(1, 10), desc: 'SEO/GEO trimestral' });
    add({ cli: cl('Pet Center'), svc: sv('Tráfego'), amount: 1400, stage: 'orcamento', expected: d(0, 30) });
    add({ cli: cl('BR Remodeling'), svc: sv('Tráfego'), amount: 1200, cur: 'USD', stage: 'previsto', expected: d(1, 1), desc: 'Meta Ads · contrato 6 meses' });
    add({ cli: cl('Studio Lumière'), svc: sv('Sites'), amount: 2600, stage: 'previsto', expected: d(0, 25) });
    add({ cli: cl('Sabor Mineiro'), svc: sv('Social'), amount: 700, cur: 'USD', stage: 'a_faturar', expected: d(0, -2), desc: 'Pacote de conteúdo novembro' });
    add({ cli: cl('Padaria Aurora'), svc: sv('Automação'), amount: 1600, stage: 'a_faturar', expected: d(0, 20), desc: 'Bot de pedidos WhatsApp' });
    add({ cli: cl('Grupo Vértice'), svc: sv('Sites'), amount: 5200, stage: 'perdido', expected: d(-1, 10) });
    add({ cli: cl('Pet Center'), svc: sv('Aplicações'), amount: 7000, stage: 'perdido', expected: d(-2, 3) });

    // estados de cobrança para a demo: uma em aberto (Asaas) e uma paga com NF emitida
    const open = this.entries.find((e) => e.description === 'Gestão de tráfego · mensal');
    if (open) Object.assign(open, { payment_provider: 'asaas', payment_id: 'pay_demo0001', payment_url: 'https://sandbox.asaas.com/i/demo0001', payment_status: 'PENDING' });
    const paid = this.entries.find((e) => e.description === 'Manutenção mensal');
    if (paid) Object.assign(paid, { payment_provider: 'asaas', payment_id: 'pay_demo0002', payment_url: 'https://sandbox.asaas.com/i/demo0002', payment_status: 'RECEIVED', nf_id: 'inv_demo0002', nf_status: 'emitida', nf_number: '2026014', nf_pdf_url: null });

    this.audit = [
      { id: 2, org_id: 'demo', actor_email: 'sistema', table_name: 'org_settings', action: 'UPDATE', changed: { require_mfa: { de: false, para: true } }, at: new Date(Date.now() - 864e5).toISOString() },
      { id: 1, org_id: 'demo', actor_email: 'sistema', table_name: 'orgs', action: 'INSERT', changed: { name: 'Operação demo' }, at: new Date(Date.now() - 2 * 864e5).toISOString() },
    ];
  }
}
