// Motor de métricas: transforma lançamentos em visão macro.
import { parseISO, toBase, iso, addDays, daysBetween, MONTHS, pct100 } from './util.js';

export const STAGES = [
  { id: 'oportunidade', label: 'Oportunidade',      short: 'Oportunidade', prob: 15,  open: true },
  { id: 'orcamento',    label: 'Orçamento enviado', short: 'Orçamento',    prob: 40,  open: true },
  { id: 'previsto',     label: 'Previsto',          short: 'Previsto',     prob: 85,  open: true },
  { id: 'a_faturar',    label: 'A faturar',         short: 'A faturar',    prob: 100, open: true },
  { id: 'faturado',     label: 'Faturado',          short: 'Faturado',     prob: 100, open: false },
  { id: 'pago',         label: 'Recebido',          short: 'Recebido',     prob: 100, open: false },
];
export const LOST = { id: 'perdido', label: 'Perdido', short: 'Perdido', prob: 0, open: false };
export const ALL_STAGES = [...STAGES, LOST];
export const stageById = (id) => ALL_STAGES.find((s) => s.id === id) || STAGES[0];
export const stageIndex = (id) => STAGES.findIndex((s) => s.id === id);
export const isRealized = (st) => st === 'faturado' || st === 'pago';
export const isOpen = (st) => ['oportunidade', 'orcamento', 'previsto', 'a_faturar'].includes(st);

export const PERIODS = [
  { id: 'mes', label: 'Mês atual' },
  { id: 'tri', label: 'Trimestre atual' },
  { id: 'ano', label: 'Ano atual' },
  { id: '12m', label: 'Últimos 12 meses' },
  { id: 'tudo', label: 'Todo o histórico' },
];

export function periodRange(p, now = new Date()) {
  const y = now.getFullYear(), m = now.getMonth();
  switch (p) {
    case 'mes': return [new Date(y, m, 1), new Date(y, m + 1, 0)];
    case 'tri': { const q = Math.floor(m / 3); return [new Date(y, q * 3, 1), new Date(y, q * 3 + 3, 0)]; }
    case 'ano': return [new Date(y, 0, 1), new Date(y, 11, 31)];
    case '12m': return [new Date(y, m - 11, 1), new Date(y, m + 1, 0)];
    default: return [null, null];
  }
}
/** Fração da meta anual que corresponde ao período (para a régua da meta). */
export function periodTargetShare(p) {
  return { mes: 1 / 12, tri: 1 / 4, ano: 1, '12m': 1 }[p] ?? null;
}

/** Data de referência: realizado → emissão; aberto → previsão; senão criação. */
export function refDate(e) {
  if (isRealized(e.stage)) return parseISO(e.issued_date || e.expected_date || String(e.created_at).slice(0, 10));
  return parseISO(e.expected_date || e.issued_date || String(e.created_at).slice(0, 10));
}

export function isOverdue(e, today = new Date()) {
  if (e.stage !== 'faturado' || !e.due_date) return false;
  return parseISO(e.due_date) < new Date(today.getFullYear(), today.getMonth(), today.getDate());
}

/** Aplica filtros de serviço/origem (não de período). */
export function baseFilter(entries, clientsById, f) {
  return entries.filter((e) => {
    if (f.services.size && !f.services.has(e.service_id || '__none')) return false;
    if (f.origins.size) {
      const c = clientsById.get(e.client_id);
      if (!f.origins.has((c && c.origin_id) || '__none')) return false;
    }
    if (f.currency !== 'ALL' && f.currencyOnly && e.currency !== f.currency) return false;
    return true;
  });
}

/** Regra do período:
 *  - realizados (faturado/recebido): data de emissão dentro do período;
 *  - em aberto (pipeline): tudo que ainda está aberto com previsão até o fim do período
 *    (o funil é uma fotografia do "agora", não some só porque foi criado mês passado);
 *  - perdidos: data dentro do período. */
export function inPeriod(e, [start, end]) {
  if (!start) return true;
  const d = refDate(e);
  if (!d) return true;
  if (isOpen(e.stage)) return d <= end;
  return d >= start && d <= end;
}

export function computeDashboard(data, filters, now = new Date()) {
  const { entries, clients, services, origins, settings } = data;
  const base = settings.base_currency, fx = Number(settings.fx_usd_brl) || 1;
  const V = (e) => toBase(e.amount, e.currency, base, fx);
  const clientsById = new Map(clients.map((c) => [c.id, c]));
  const servicesById = new Map(services.map((s) => [s.id, s]));
  const originsById = new Map(origins.map((o) => [o.id, o]));
  const range = periodRange(filters.period, now);
  const scoped = baseFilter(entries, clientsById, filters);
  const inP = scoped.filter((e) => inPeriod(e, range));
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());

  // ---- estágios
  const byStage = {};
  for (const s of ALL_STAGES) byStage[s.id] = { value: 0, count: 0, items: [] };
  for (const e of inP) { const b = byStage[e.stage]; if (!b) continue; b.value += V(e); b.count++; b.items.push(e); }

  const realized = inP.filter((e) => isRealized(e.stage));
  const faturado = byStage.faturado.value + byStage.pago.value;
  const recebido = byStage.pago.value;
  const overdue = inP.filter((e) => isOverdue(e, today));
  const overdueValue = overdue.reduce((a, e) => a + V(e), 0);
  const emAberto = byStage.faturado.value;

  // taxa de ganho histórica (com filtros de serviço/origem)
  const won = scoped.filter((e) => ['previsto', 'a_faturar', 'faturado', 'pago'].includes(e.stage)).length;
  const lost = scoped.filter((e) => e.stage === 'perdido').length;
  const winRate = won + lost ? (won / (won + lost)) * 100 : null;

  // projeção ponderada do pipeline aberto
  const weighted = inP.filter((e) => isOpen(e.stage)).reduce((a, e) => a + V(e) * (Number(e.probability) / 100), 0);

  // meta
  const share = periodTargetShare(filters.period);
  const target = Number(settings.annual_target) || 0;
  const periodTarget = share && target ? target * share : 0;

  // ---- conduíte
  const conduit = STAGES.map((s, i) => {
    const b = byStage[s.id];
    const downstream = STAGES.slice(i + 1).reduce((a, x) => a + byStage[x.id].count, 0);
    return { ...s, value: b.value, count: b.count, conv: i < STAGES.length - 1 && (b.count + downstream) ? Math.round((downstream / (b.count + downstream)) * 100) : null };
  });

  // ---- serviços (realizado no período)
  const svcAgg = new Map();
  for (const e of realized) {
    const k = e.service_id || '__none';
    const a = svcAgg.get(k) || { id: k, label: servicesById.get(k)?.name || 'Sem serviço', value: 0, count: 0, pipe: 0 };
    a.value += V(e); a.count++; svcAgg.set(k, a);
  }
  for (const e of inP.filter((x) => isOpen(x.stage))) {
    const k = e.service_id || '__none';
    const a = svcAgg.get(k) || { id: k, label: servicesById.get(k)?.name || 'Sem serviço', value: 0, count: 0, pipe: 0 };
    a.pipe += V(e); svcAgg.set(k, a);
  }
  const svc = [...svcAgg.values()].sort((a, b) => b.value - a.value || b.pipe - a.pipe);

  // ---- origens (realizado + pipeline)
  const orgAgg = new Map();
  for (const e of inP.filter((x) => x.stage !== 'perdido')) {
    const c = clientsById.get(e.client_id);
    const k = (c && c.origin_id) || '__none';
    const o = originsById.get(k);
    const a = orgAgg.get(k) || { id: k, label: o?.name || 'Sem origem', country: o?.country || '—', value: 0, pipe: 0, clients: new Set() };
    if (isRealized(e.stage)) a.value += V(e); else a.pipe += V(e);
    a.clients.add(e.client_id);
    orgAgg.set(k, a);
  }
  const orig = [...orgAgg.values()].map((a) => ({ ...a, clients: a.clients.size })).sort((a, b) => b.value - a.value || b.pipe - a.pipe);

  // ---- concentração de clientes
  const cliAgg = new Map();
  for (const e of realized) cliAgg.set(e.client_id, (cliAgg.get(e.client_id) || 0) + V(e));
  const cliSorted = [...cliAgg.entries()].sort((a, b) => b[1] - a[1]);
  const top = cliSorted.slice(0, 4).map(([id, v]) => ({ id, label: clientsById.get(id)?.name || '—', value: v }));
  const rest = cliSorted.slice(4).reduce((a, [, v]) => a + v, 0);
  if (rest > 0) top.push({ id: '__rest', label: `Outros (${cliSorted.length - 4})`, value: rest });
  const topShare = faturado ? (cliSorted[0]?.[1] || 0) / faturado * 100 : 0;

  // ---- trajetória 12 meses + projeção 3 meses (ignora período; respeita serviço/origem)
  const months = [];
  for (let i = 11; i >= 0; i--) months.push(new Date(now.getFullYear(), now.getMonth() - i, 1));
  const fut = [1, 2, 3].map((i) => new Date(now.getFullYear(), now.getMonth() + i, 1));
  const key = (d) => `${d.getFullYear()}-${d.getMonth()}`;
  const realM = new Map(months.map((d) => [key(d), 0]));
  const fcM = new Map([...months.slice(-1), ...fut].map((d) => [key(d), 0]));
  for (const e of scoped) {
    if (isRealized(e.stage)) {
      const d = parseISO(e.issued_date); if (!d) continue;
      const k = key(d); if (realM.has(k)) realM.set(k, realM.get(k) + V(e));
    } else if (isOpen(e.stage)) {
      const d = parseISO(e.expected_date); if (!d) continue;
      const k = key(d < months[11] ? months[11] : d);
      if (fcM.has(k)) fcM.set(k, fcM.get(k) + V(e) * (Number(e.probability) / 100));
    }
  }
  // recorrência mensal projetada para frente (último lançamento recorrente por cliente+serviço)
  const recur = new Map();
  for (const e of scoped) {
    if (e.recurrence !== 'mensal' || e.stage === 'perdido') continue;
    const k = e.client_id + '|' + (e.service_id || '');
    const prev = recur.get(k);
    if (!prev || (refDate(e) || 0) > (refDate(prev) || 0)) recur.set(k, e);
  }
  const mrr = [...recur.values()].reduce((a, e) => a + V(e), 0);
  // recorrência projetada só onde ainda NÃO existe lançamento para aquele cliente+serviço no mês
  // (faturas futuras de uma série já entram acima pelo valor real — evita contar em dobro)
  const booked = new Set();
  for (const e of scoped) {
    if (e.stage === 'perdido') continue;
    const d = isRealized(e.stage) ? parseISO(e.issued_date) : parseISO(e.expected_date);
    if (d) booked.add(e.client_id + '|' + (e.service_id || '') + '|' + key(d));
  }
  for (const d of fut) {
    let add = 0;
    for (const [k, e] of recur) if (!booked.has(k + '|' + key(d))) add += V(e);
    fcM.set(key(d), fcM.get(key(d)) + add);
  }
  const line = {
    labels: [...months.map((d) => MONTHS[d.getMonth()]), ...fut.map((d) => MONTHS[d.getMonth()])],
    real: months.map((d) => realM.get(key(d))),
    forecast: [months[11], ...fut].map((d) => (d === months[11] ? realM.get(key(d)) + fcM.get(key(d)) : fcM.get(key(d)))),
  };

  // ---- saúde de cobrança: últimos 6 meses (% recebido / em aberto / vencido)
  const health = [];
  for (let i = 5; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const k = key(d);
    let p = 0, o = 0, v = 0;
    for (const e of scoped) {
      if (!isRealized(e.stage)) continue;
      const di = parseISO(e.issued_date); if (!di || key(di) !== k) continue;
      if (e.stage === 'pago') p += V(e); else if (isOverdue(e, today)) v += V(e); else o += V(e);
    }
    health.push({ label: MONTHS[d.getMonth()], values: p + o + v ? pct100([p, o, v]) : null, total: p + o + v });
  }

  // ---- mix de moeda (realizado)
  const brl = realized.filter((e) => e.currency === 'BRL').reduce((a, e) => a + V(e), 0);
  const usd = realized.filter((e) => e.currency === 'USD').reduce((a, e) => a + V(e), 0);

  // ---- prazos
  const paidWithDates = scoped.filter((e) => e.stage === 'pago' && e.paid_date && e.issued_date);
  const avgDays = paidWithDates.length ? paidWithDates.reduce((a, e) => a + Math.max(0, daysBetween(parseISO(e.issued_date), parseISO(e.paid_date))), 0) / paidWithDates.length : null;
  const ticket = realized.length ? faturado / realized.length : 0;
  const activeClients = new Set(realized.map((e) => e.client_id)).size;
  const biggest = realized.reduce((m, e) => (!m || V(e) > V(m) ? e : m), null);

  // ---- meta anual (sidebar) — sempre ano corrente
  const y0 = new Date(now.getFullYear(), 0, 1);
  const ytd = scoped.filter((e) => isRealized(e.stage) && parseISO(e.issued_date) >= y0 && parseISO(e.issued_date) <= now).reduce((a, e) => a + V(e), 0);
  const dayOfYear = daysBetween(y0, today) + 1;
  const pace = ytd / Math.max(dayOfYear, 1) * 365;

  // ---- anomalias / alertas
  const alerts = [];
  if (overdue.length) alerts.push({ kind: 'crit', title: `${overdue.length} fatura${overdue.length > 1 ? 's' : ''} vencida${overdue.length > 1 ? 's' : ''}`, value: overdueValue, desc: 'Cobrança pendente após o vencimento', act: 'filter:vencido' });
  const toInvoiceLate = scoped.filter((e) => e.stage === 'a_faturar' && e.expected_date && parseISO(e.expected_date) < today);
  if (toInvoiceLate.length) alerts.push({ kind: 'warn', title: `${toInvoiceLate.length} item(ns) a faturar atrasado(s)`, value: toInvoiceLate.reduce((a, e) => a + V(e), 0), desc: 'Data de faturamento já passou e a fatura não foi emitida', act: 'stage:a_faturar' });
  const stale = scoped.filter((e) => e.stage === 'orcamento' && daysBetween(new Date(e.updated_at || e.created_at), now) > 10);
  if (stale.length) alerts.push({ kind: 'warn', title: `${stale.length} orçamento(s) parado(s) há +10 dias`, value: stale.reduce((a, e) => a + V(e), 0), desc: 'Hora de fazer follow-up', act: 'stage:orcamento' });
  if (topShare > 35 && cliSorted.length > 1) alerts.push({ kind: 'warn', title: `Dependência: ${Math.round(topShare)}% em um cliente`, desc: `${clientsById.get(cliSorted[0][0])?.name || ''} concentra a receita do período`, act: 'view:clientes' });
  if (periodTarget && faturado >= periodTarget) alerts.push({ kind: 'good', title: 'Meta do período atingida', desc: `Faturado ${Math.round(faturado / periodTarget * 100)}% da meta proporcional` });
  if (faturado > 0 && recebido >= faturado) alerts.push({ kind: 'good', title: '100% do faturado já recebido', desc: 'Nenhuma pendência de cobrança no período' });
  if (!alerts.length) alerts.push({ kind: 'good', title: 'Nenhuma anomalia detectada', desc: 'Fluxo dentro dos parâmetros' });

  return {
    base, fx, range, scoped, inP, byStage, conduit,
    kpi: { faturado, recebido, emAberto, overdueValue, overdueCount: overdue.length, winRate, weighted, periodTarget, mrr, ticket, avgDays, activeClients, biggest, brl, usd },
    svc, orig, top, topShare, line, health,
    target: { target, ytd, pace, pct: target ? ytd / target * 100 : 0 },
    alerts: alerts.slice(0, 4),
    V,
  };
}

/** Ordem natural de próximo estágio (para o botão "avançar"). */
export function nextStage(id) {
  const i = stageIndex(id);
  return i >= 0 && i < STAGES.length - 1 ? STAGES[i + 1].id : null;
}
export function prevStage(id) {
  const i = stageIndex(id);
  return i > 0 ? STAGES[i - 1].id : null;
}

/** Ajusta datas e probabilidade ao mudar de estágio (sem sobrescrever o que o usuário preencheu). */
export function applyStageDefaults(e, stage, today = new Date()) {
  const t = iso(today);
  const out = { ...e, stage };
  const st = stageById(stage);
  out.probability = st.prob;
  if (stage === 'faturado' || stage === 'pago') {
    if (!out.issued_date) out.issued_date = t;
    if (!out.due_date) out.due_date = iso(addDays(today, 10));
  }
  if (stage === 'pago' && !out.paid_date) out.paid_date = t;
  if (stage !== 'pago') out.paid_date = stage === 'perdido' ? out.paid_date : null;
  if (isOpen(stage) && !out.expected_date) out.expected_date = iso(addDays(today, stage === 'a_faturar' ? 0 : 30));
  return out;
}
