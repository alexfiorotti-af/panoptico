// Testes das séries recorrentes: node tests/series.test.mjs
import { addPeriod, buildSeries, seriesSummary, pendingAfter, clampTotal } from '../public/assets/js/series.js';
import { parseCommand } from '../public/assets/js/command.js';
let ok = 0, bad = 0;
const t = (c, m) => { c ? ok++ : bad++; console.log(c ? '  ✓' : '  ✗', m); };
const today = new Date(2026, 10, 9);

t(addPeriod('2026-01-31', 1) === '2026-02-28' && addPeriod('2026-01-31', 2) === '2026-03-31', '31/01 + 1 mês = 28/02; +2 = 31/03');
t(addPeriod('2027-12-31', 2) === '2028-02-29', 'ano bissexto: 29/02/2028');
t(addPeriod('2026-11-15', 11) === '2027-10-15', 'nov/2026 + 11 meses = out/2027');
t(addPeriod('2028-02-29', 1, 'anual') === '2029-02-28', 'anual a partir de 29/02');
t(clampTotal(99, 'mensal') === 60 && clampTotal(99, 'anual') === 10 && clampTotal('abc', 'mensal') === 1 && clampTotal(0, 'mensal') === 1, 'limites 60 meses / 10 anos');

const first = { client_id: 'c1', service_id: 's1', description: 'Manutenção', amount: 197, currency: 'BRL', stage: 'faturado', issued_date: '2026-11-09', due_date: '2026-11-19', recurrence: 'mensal' };
const rows = buildSeries(first, 12, 'mensal', 'previsto', 'S1', today);
t(rows.length === 12, '12 faturas geradas (esta + 11)');
t(rows[0].stage === 'faturado' && rows[0].series_index === 1 && rows[0].issued_date === '2026-11-09', 'primeira mantém estágio e datas digitados');
t(rows.slice(1).every((r) => r.stage === 'previsto' && r.probability === 100 && !r.issued_date && !r.invoice_number), 'futuras: Previsto, 100%, sem emissão/NF');
t(rows[11].expected_date === '2027-10-09' && rows[11].series_index === 12 && rows.every((r) => r.series_total === 12 && r.series_id === 'S1'), 'última em out/2027, todas ligadas à série');
t(buildSeries(first, 1, 'mensal').length === 1 && buildSeries(first, 5, 'nenhuma').length === 1, 'sem recorrência ou total 1 → só a fatura');
t(buildSeries({ ...first, stage: 'previsto', expected_date: '2026-12-05' }, 3, 'mensal', 'a_faturar', 'S2', today)[2].expected_date === '2027-02-05', 'base na previsão quando não faturada; futuras A faturar');
const sm = seriesSummary(first, 12, 'mensal', today);
t(sm.from === 'nov/2026' && sm.to === 'out/2027' && sm.sum === 2364, 'prévia: nov/2026 → out/2027 · R$ 2.364');
const ents = rows.map((r, i) => ({ ...r, id: 'e' + i, stage: i < 3 ? 'pago' : r.stage }));
t(pendingAfter(ents, ents[1]).length === 9, 'pendentes após a 2ª: só as 9 não emitidas');

const ctx = { baseCurrency: 'BRL', services: [{ id: 's1', name: 'Sites', keywords: 'site' }], origins: [], clients: [{ id: 'c1', name: 'Padaria Aurora' }] };
let p = parseCommand('fatura 197 manutenção Padaria Aurora mensal 12x', ctx, today);
t(p.seriesTotal === 12 && p.recurrence === 'mensal' && p.amount === 197 && p.client?.id === 'c1', 'terminal: "mensal 12x"');
p = parseCommand('fatura 500 site Padaria Aurora 6x', ctx, today);
t(p.seriesTotal === 6 && p.recurrence === 'mensal' && p.amount === 500, 'terminal: "6x" sem dizer mensal assume mensal');
p = parseCommand('fatura 1200 site Padaria Aurora anual 15x', ctx, today);
t(p.seriesTotal === 10 && p.recurrence === 'anual', 'terminal: anual limitado a 10');
console.log(`\n${ok} passaram, ${bad} falharam`); process.exit(bad ? 1 : 0);
