// Testes do interpretador do terminal: node tests/command.test.mjs
import { parseCommand, toEntry, isNavCommand } from '../public/assets/js/command.js';
import { parseAmount } from '../public/assets/js/util.js';
const ctx = {
  baseCurrency: 'BRL',
  services: [{ id: 's1', name: 'Sites', keywords: 'site landing' }, { id: 's2', name: 'Tráfego pago', keywords: 'trafego ads meta' }, { id: 's3', name: 'Aplicações web', keywords: 'app sistema' }],
  origins: [{ id: 'o1', name: 'Newark - NJ' }, { id: 'o2', name: 'Vitória - ES' }],
  clients: [{ id: 'c1', name: 'Padaria Aurora' }, { id: 'c2', name: 'Clínica Sorriso Pleno' }, { id: 'c3', name: 'Cleaning Pro LLC' }],
};
const today = new Date(2026, 10, 8);
let ok = 0, bad = 0;
const t = (cond, msg) => { cond ? ok++ : bad++; console.log(cond ? '  ✓' : '  ✗', msg); };

let p = parseCommand('fatura 1500 site Padaria Aurora vence 20/11', ctx, today);
t(p.stage === 'faturado' && p.amount === 1500 && p.service?.id === 's1' && p.client?.id === 'c1' && p.due_date === '2026-11-20', 'fatura completa');
p = parseCommand('orçamento $2k tráfego Cleaning Pro', ctx, today);
t(p.stage === 'orcamento' && p.amount === 2000 && p.currency === 'USD' && p.service?.id === 's2' && p.client?.id === 'c3', 'orçamento em dólar com k');
p = parseCommand('pago 197 manutenção Clínica Sorriso mensal', ctx, today);
t(p.stage === 'pago' && p.amount === 197 && p.recurrence === 'mensal' && p.client?.id === 'c2' && p.description === 'Manutenção mensal', 'pago recorrente');
p = parseCommand('oportunidade 8k app Construtora Atlas prev 15/01/2027', ctx, today);
t(p.stage === 'oportunidade' && p.amount === 8000 && p.newClient === 'Construtora Atlas' && p.expected_date === '2027-01-15' && p.service?.id === 's3', 'cliente novo + previsão');
p = parseCommand('R$ 1.250,50 site Padaria Aurora', ctx, today);
t(p.amount === 1250.5 && p.currency === 'BRL' && p.stage === 'faturado', 'valor brasileiro com centavos, estágio padrão');
p = parseCommand('n', ctx, today);
t(!p.client && !p.amount, 'letra solta não casa cliente');
p = parseCommand('lead 3000 "Landing bilíngue" Newark Joe Plumbing', ctx, today);
t(p.description === 'Landing bilíngue' && p.origin?.id === 'o1' && p.newClient === 'Joe Plumbing', 'descrição entre aspas + origem');
const e = toEntry(parseCommand('fatura 900 site Padaria Aurora', ctx, today), today);
t(e.issued_date === '2026-11-08' && e.due_date === '2026-11-18' && e.probability === 100, 'datas automáticas da fatura');
t(isNavCommand('ir clientes')?.nav === 'clientes' && isNavCommand('bloquear')?.action === 'lock', 'comandos de navegação');
t(parseAmount('1,500.75') === 1500.75 && parseAmount('2.000') === 2000 && parseAmount('1,5k') === 1500 && parseAmount('12,3') === 12.3, 'parseAmount BR/US');
p = parseCommand('fatura 500 <img src=x onerror=alert(1)>', ctx, today);
t(typeof p.newClient === 'string', 'entrada maliciosa vira texto (escapado na renderização)');
console.log(`\n${ok} passaram, ${bad} falharam`); process.exit(bad ? 1 : 0);
