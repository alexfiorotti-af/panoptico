// Terminal de comando: linguagem natural curta → lançamento estruturado.
// Ex.: "fatura 1500 site Padaria Aurora vence 20/11"
//      "orçamento $2k tráfego Cleaning Pro Newark"
//      "pago 800 manutenção Clínica Sorriso mensal"
import { norm, parseAmount, iso, addDays, titleCase } from './util.js';

const STAGE_WORDS = [
  [/^(oportunidade|oport|op|lead|prospect)$/, 'oportunidade'],
  [/^(orcamento|orc|orç|proposta|cotacao)$/, 'orcamento'],
  [/^(previsto|fechado|fechou|contrato|ganho)$/, 'previsto'],
  [/^(afaturar|a-faturar|faturar|emitir)$/, 'a_faturar'],
  [/^(fatura|faturado|faturei|nf|nota|invoice|emitido|emitida)$/, 'faturado'],
  [/^(pago|paga|recebido|recebi|quitado)$/, 'pago'],
  [/^(perdido|perdi|lost|recusado)$/, 'perdido'],
];
const NAV_WORDS = {
  painel: 'painel', 'visao': 'painel', dashboard: 'painel', inicio: 'painel',
  fluxo: 'fluxo', kanban: 'fluxo', funil: 'fluxo',
  lancamentos: 'lancamentos', faturas: 'lancamentos', registros: 'lancamentos', lista: 'lancamentos',
  clientes: 'clientes', auditoria: 'auditoria', log: 'auditoria', config: 'config', configuracoes: 'config', ajustes: 'config',
};
const STOP = new Set(['de', 'do', 'da', 'para', 'pra', 'pro', 'com', 'em', 'no', 'na', 'o', 'a', 'e', 'cliente', 'servico', 'valor', 'r', 'reais', 'brl', 'usd', 'dolar', 'dolares', 'us']);

function parseDateTok(t, today) {
  if (t === 'hoje') return iso(today);
  if (t === 'amanha') return iso(addDays(today, 1));
  const m = t.match(/^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2,4}))?$/);
  if (!m) return null;
  const d = +m[1], mo = +m[2];
  let y = m[3] ? +m[3] : today.getFullYear();
  if (y < 100) y += 2000;
  if (d < 1 || d > 31 || mo < 1 || mo > 12) return null;
  const dt = new Date(y, mo - 1, d);
  if (dt.getMonth() !== mo - 1) return null;
  return iso(dt);
}

function scoreName(query, name) {
  const q = norm(query), n = norm(name);
  if (!q || q.length < 3) return 0;
  if (n === q) return 1;
  if ((n.includes(q) && q.length >= 4) || (q.includes(n) && n.length >= 4)) return 0.85;
  const qt = q.split(/\s+/).filter((w) => w.length > 1), nt = new Set(n.split(/\s+/));
  if (!qt.length) return 0;
  const hit = qt.filter((w) => nt.has(w) || [...nt].some((x) => x.startsWith(w) && w.length >= 3)).length;
  return hit / Math.max(qt.length, nt.size) * 0.9;
}

export function isNavCommand(text) {
  const t = norm(text).replace(/^(ir|abrir|ver|mostrar)\s+/, '');
  if (NAV_WORDS[t]) return { nav: NAV_WORDS[t] };
  if (t === 'bloquear' || t === 'lock') return { action: 'lock' };
  if (t === 'exportar' || t === 'exportar csv' || t === 'csv') return { action: 'export' };
  if (t === 'novo' || t === 'nova' || t === 'novo lancamento') return { action: 'new' };
  if (t === 'ajuda' || t === 'help' || t === '?') return { action: 'help' };
  return null;
}

/** Retorna interpretação estruturada + o que faltou. */
export function parseCommand(text, ctx, today = new Date()) {
  const out = { stage: null, amount: null, currency: null, service: null, client: null, newClient: null, origin: null,
    due_date: null, expected_date: null, paid_date: null, recurrence: 'nenhuma', seriesTotal: 1, description: '', tokens: [] };
  if (!text || !text.trim()) return out;

  // descrição entre aspas
  let rest = text.replace(/"([^"]{1,200})"|“([^”]{1,200})”/g, (_, a, b) => { out.description = (a || b).trim(); return ' '; });

  // moeda explícita
  if (/(us\$|\$|usd|d[oó]lar)/i.test(rest) && !/r\$/i.test(rest)) out.currency = 'USD';
  if (/(r\$|brl|reais)/i.test(rest)) out.currency = 'BRL';
  rest = rest.replace(/us\$|r\$|\$/gi, ' ');

  const raw = rest.split(/\s+/).filter(Boolean);
  const used = new Array(raw.length).fill(false);
  let dateMode = null; // 'due' | 'exp' | 'paid'

  raw.forEach((tok, i) => {
    const t = norm(tok).replace(/[,;]$/, '');
    if (!out.stage) { const hit = STAGE_WORDS.find(([re]) => re.test(t)); if (hit) { out.stage = hit[1]; used[i] = true; return; } }
    if (/^(vence|venc|vencimento|ate)$/.test(t)) { dateMode = 'due'; used[i] = true; return; }
    if (/^(prev|previsao|para|em)$/.test(t) && raw[i + 1] && parseDateTok(norm(raw[i + 1]), today)) { dateMode = 'exp'; used[i] = true; return; }
    if (/^(mensal|mes|\/mes|recorrente|mensalidade|manutencao)$/.test(t)) {
      out.recurrence = 'mensal'; used[i] = true;
      if (t === 'manutencao' && !out.description) out.description = 'Manutenção mensal';
      return;
    }
    if (/^(anual|ano)$/.test(t)) { out.recurrence = 'anual'; used[i] = true; return; }
    { const sx = t.match(/^(\d{1,2})x$/); if (sx) { out.seriesTotal = Math.max(1, Math.min(60, +sx[1])); used[i] = true; return; } }
    const d = parseDateTok(t, today);
    if (d) {
      const mode = dateMode || 'auto';
      if (mode === 'due') out.due_date = d; else if (mode === 'exp') out.expected_date = d; else out._date = d;
      dateMode = null; used[i] = true; return;
    }
    if (out.amount == null && /^\d[\d.,]*k?$/.test(t)) {
      const a = parseAmount(t);
      if (Number.isFinite(a) && a > 0) { out.amount = a; used[i] = true; return; }
    }
    if (STOP.has(t)) { used[i] = true; }
  });

  // serviço: maior casamento por nome ou palavra-chave
  let best = null;
  ctx.services.filter((s) => s.active !== false).forEach((s) => {
    const words = new Set([...norm(s.name).split(/[\s/]+/), ...norm(s.keywords || '').split(/\s+/)].filter((w) => w.length >= 2));
    raw.forEach((tok, i) => {
      if (used[i]) return;
      const t = norm(tok);
      if (t.length >= 2 && words.has(t)) { const sc = t.length; if (!best || sc > best.sc) best = { s, i, sc }; }
    });
  });
  if (best) { out.service = best.s; used[best.i] = true; }

  // origem: tokens que batem com nome de localidade (ex.: newark, austin)
  ctx.origins.forEach((o) => {
    const first = norm(o.name.split(' - ')[0]);
    raw.forEach((tok, i) => { if (!used[i] && norm(tok) === first) { out.origin = o; used[i] = true; } });
  });

  // cliente: o que sobrou
  const leftover = raw.filter((_, i) => !used[i]).join(' ').replace(/[,;]+/g, ' ').trim();
  if (leftover) {
    let bestC = null;
    ctx.clients.filter((c) => !c.archived).forEach((c) => { const sc = scoreName(leftover, c.name); if (sc > 0.5 && (!bestC || sc > bestC.sc)) bestC = { c, sc }; });
    if (bestC) out.client = bestC.c; else out.newClient = titleCase(leftover).slice(0, 120);
  }

  // defaults
  if (out.seriesTotal > 1 && out.recurrence === 'nenhuma') out.recurrence = 'mensal';
  if (out.recurrence === 'anual' && out.seriesTotal > 10) out.seriesTotal = 10;
  out.stage = out.stage || 'faturado';
  out.currency = out.currency || ctx.baseCurrency;
  if (out._date) {
    if (out.stage === 'faturado') out.due_date = out.due_date || out._date;
    else if (out.stage === 'pago') out.paid_date = out._date;
    else out.expected_date = out.expected_date || out._date;
  }
  delete out._date;
  return out;
}

/** Converte a interpretação em um lançamento pronto para salvar. */
export function toEntry(p, today = new Date()) {
  const t = iso(today);
  const e = {
    stage: p.stage, amount: p.amount, currency: p.currency,
    service_id: p.service?.id || null, client_id: p.client?.id || null,
    description: p.description || (p.service ? p.service.name : ''),
    recurrence: p.recurrence, expected_date: p.expected_date, due_date: p.due_date, paid_date: p.paid_date,
    issued_date: null, invoice_number: null,
  };
  const probs = { oportunidade: 15, orcamento: 40, previsto: 85, a_faturar: 100, faturado: 100, pago: 100, perdido: 0 };
  e.probability = probs[e.stage];
  if (e.stage === 'faturado' || e.stage === 'pago') {
    e.issued_date = t;
    e.due_date = e.due_date || iso(addDays(today, 10));
  }
  if (e.stage === 'pago') e.paid_date = e.paid_date || t;
  if (['oportunidade', 'orcamento', 'previsto', 'a_faturar'].includes(e.stage)) e.expected_date = e.expected_date || iso(addDays(today, e.stage === 'a_faturar' ? 0 : 30));
  return e;
}

export const COMMAND_EXAMPLES = [
  'fatura 1500 site Padaria Aurora vence 20/11',
  'orçamento $2k tráfego Cleaning Pro',
  'pago 197 manutenção Clínica Sorriso mensal',
  'oportunidade 8k app Construtora Atlas prev 15/01',
  'fatura 197 manutenção Padaria Aurora mensal 12x',
];
