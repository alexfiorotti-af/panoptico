// Séries de faturas recorrentes: gera as futuras a partir da primeira.
// Funções puras (testadas em tests/series.test.mjs).
import { iso, parseISO, uid } from './util.js';

export const SERIES_MAX = { mensal: 60, anual: 10 };
export const OPEN_STAGES = ['oportunidade', 'orcamento', 'previsto', 'a_faturar'];
const MES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

/** Soma k meses (ou anos) a uma data ISO, preservando o dia e travando no fim do mês (31/01 → 28/02). */
export function addPeriod(isoDate, k, recurrence = 'mensal') {
  const d = parseISO(isoDate);
  const months = recurrence === 'anual' ? 12 * k : k;
  const target = new Date(d.getFullYear(), d.getMonth() + months, 1);
  const last = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  target.setDate(Math.min(d.getDate(), last));
  return iso(target);
}

/** Data-base da série: faturado/recebido → emissão; demais → previsão; senão hoje. */
export function baseDateOf(e, today = new Date()) {
  if ((e.stage === 'faturado' || e.stage === 'pago') && e.issued_date) return e.issued_date;
  return e.expected_date || e.issued_date || iso(today);
}

export function clampTotal(n, recurrence) {
  const max = SERIES_MAX[recurrence] || 1;
  const v = parseInt(n, 10);
  if (!Number.isFinite(v) || v < 1) return 1;
  return Math.min(v, max);
}

/** Monta a série completa: [primeira (com campos da série), ...futuras]. */
export function buildSeries(first, total, recurrence, futureStage = 'previsto', seriesId = uid(), today = new Date()) {
  const n = clampTotal(total, recurrence);
  if (n < 2 || !['mensal', 'anual'].includes(recurrence)) return [first];
  const base = baseDateOf(first, today);
  const stage = futureStage === 'a_faturar' ? 'a_faturar' : 'previsto';
  const head = { ...first, recurrence, series_id: seriesId, series_index: 1, series_total: n };
  const rest = [];
  for (let k = 1; k < n; k++) {
    rest.push({
      client_id: first.client_id, service_id: first.service_id ?? null, description: first.description || '',
      amount: first.amount, currency: first.currency, recurrence,
      stage, probability: 100,
      expected_date: addPeriod(base, k, recurrence),
      issued_date: null, due_date: null, paid_date: null, invoice_number: null,
      series_id: seriesId, series_index: k + 1, series_total: n,
    });
  }
  return [head, ...rest];
}

const mesAno = (s) => { const d = parseISO(s); return `${MES[d.getMonth()]}/${d.getFullYear()}`; };

/** Resumo para a prévia do formulário. */
export function seriesSummary(first, total, recurrence, today = new Date()) {
  const n = clampTotal(total, recurrence);
  const base = baseDateOf(first, today);
  return { count: n, from: mesAno(base), to: mesAno(addPeriod(base, n - 1, recurrence)), sum: (Number(first.amount) || 0) * n };
}

/** Próximas da mesma série ainda não faturadas (podem ser reajustadas ou canceladas). */
export function pendingAfter(entries, e) {
  if (!e?.series_id) return [];
  return entries.filter((x) => x.series_id === e.series_id && x.series_index > e.series_index && OPEN_STAGES.includes(x.stage));
}
