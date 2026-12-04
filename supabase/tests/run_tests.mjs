// Testes de segurança da migração em Postgres real (PGlite / WASM).
// Uso: node supabase/tests/run_tests.mjs
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const db = new PGlite({ extensions: { pgcrypto } });
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓', m); } else { fail++; console.log('  ✗', m); } };

const A = '11111111-1111-1111-1111-111111111111';
const B = '22222222-2222-2222-2222-222222222222';

async function as(uid, fn, aal = 'aal1') {
  await db.exec(`reset role;`);
  if (uid === 'anon') {
    await db.exec(`select set_config('request.jwt.claim.sub','',false); select set_config('request.jwt.claims','{}',false); set role anon;`);
  } else {
    await db.exec(`select set_config('request.jwt.claim.sub','${uid}',false);
                   select set_config('request.jwt.claims','{"sub":"${uid}","aal":"${aal}"}',false);
                   set role authenticated;`);
  }
  try { return await fn(); } finally { await db.exec('reset role;'); }
}
const q = (sql, p) => db.query(sql, p);
async function throws(fn) { try { await fn(); return false; } catch (e) { return e.message; } }

await db.exec(readFileSync(join(here, 'supabase_mock.sql'), 'utf8'));
const migs = readdirSync(join(here, '../migrations')).filter((f) => f.endsWith('.sql')).sort();
for (let pass = 0; pass < 2; pass++) for (const f of migs) await db.exec(readFileSync(join(here, '../migrations', f), 'utf8').replace("notify pgrst, 'reload schema';", ''));
console.log(`${migs.length} migrações aplicadas 2x (idempotentes) ✓`);
await q(`insert into auth.users values ($1,'alex@af.test'),($2,'intruso@x.test')`, [A, B]);

console.log('\n[1] Bootstrap');
const orgA = await as(A, async () => (await q(`select public.app_bootstrap('AF Control') as id`)).rows[0].id);
const orgA2 = await as(A, async () => (await q(`select public.app_bootstrap('outra') as id`)).rows[0].id);
ok(orgA && orgA === orgA2, 'bootstrap cria org uma vez e é idempotente');
const orgB = await as(B, async () => (await q(`select public.app_bootstrap('Intruso') as id`)).rows[0].id);
ok(orgB && orgB !== orgA, 'outro usuário recebe org separada');
const nServ = await as(A, async () => (await q(`select count(*)::int n from public.services`)).rows[0].n);
ok(nServ === 7, 'catálogo inicial de serviços criado (7)');

console.log('\n[2] Clientes cifrados');
const origin = await as(A, async () => (await q(`select id from public.origins where name='Nova York - NY'`)).rows[0].id);
const cid = await as(A, async () => (await q(
  `select public.client_upsert($1,null,'Padaria Aurora',$2,'Meta Ads','dono@aurora.com','+1 973 555 0100','12.345.678/0001-90','cliente VIP') as id`,
  [orgA, origin])).rows[0].id);
ok(!!cid, 'client_upsert cria cliente');
const raw = (await q(`select email_enc, notes_enc from public.clients where id=$1`, [cid])).rows[0];
const rawTxt = Buffer.from(raw.email_enc).toString('latin1');
ok(raw.email_enc && !rawTxt.includes('aurora'), 'e-mail está cifrado em repouso (bytea, sem texto claro)');
const listed = await as(A, async () => (await q(`select * from public.client_list($1)`, [orgA])).rows[0]);
ok(listed.email === 'dono@aurora.com' && listed.tax_id === '12.345.678/0001-90', 'client_list decifra para membro');
const directEnc = await as(A, () => throws(() => q(`select email_enc from public.clients`)));
ok(!!directEnc, 'leitura direta da coluna cifrada é negada (permission denied)');
const directIns = await as(A, () => throws(() => q(`insert into public.clients(org_id,name) values ($1,'x y')`, [orgA])));
ok(!!directIns, 'insert direto em clients é negado (só via RPC)');
const badMail = await as(A, () => throws(() => q(`select public.client_upsert($1,null,'Teste',null,null,'nao-e-email',null,null,null)`, [orgA])));
ok(!!badMail, 'validação de e-mail no servidor');

console.log('\n[3] Isolamento entre organizações (RLS)');
const leak = await as(B, async () => (await q(`select count(*)::int n from public.clients`)).rows[0].n);
ok(leak === 0, 'usuário B não vê clientes de A');
const leakRpc = await as(B, () => throws(() => q(`select * from public.client_list($1)`, [orgA])));
ok(!!leakRpc, 'client_list de outra org → acesso negado');
const injUpsert = await as(B, () => throws(() => q(`select public.client_upsert($1,null,'Hack',null,null,null,null,null,null)`, [orgA])));
ok(!!injUpsert, 'B não consegue criar cliente na org de A');

console.log('\n[4] Lançamentos');
const eid = await as(A, async () => (await q(
  `insert into public.entries(org_id,client_id,amount,currency,stage,issued_date) values ($1,$2,1500,'USD','faturado',current_date) returning id`,
  [orgA, cid])).rows[0].id);
ok(!!eid, 'membro cria lançamento');
const crossIns = await as(B, () => throws(() => q(
  `insert into public.entries(org_id,client_id,amount) values ($1,$2,10)`, [orgA, cid])));
ok(!!crossIns, 'B não insere lançamento na org de A');
const crossUpd = await as(B, async () => (await q(`update public.entries set amount=0 where id=$1`, [eid])).affectedRows);
ok(crossUpd === 0, 'B não altera lançamento de A (0 linhas)');
const crossDel = await as(B, async () => (await q(`delete from public.entries where id=$1`, [eid])).affectedRows);
ok(crossDel === 0, 'B não apaga lançamento de A (0 linhas)');
const spoof = await as(A, () => throws(() => q(
  `insert into public.entries(org_id,client_id,amount,created_by) values ($1,$2,10,$3)`, [orgA, cid, B])));
ok(!!spoof, 'created_by não pode ser falsificado');
const neg = await as(A, () => throws(() => q(`insert into public.entries(org_id,client_id,amount) values ($1,$2,-5)`, [orgA, cid])));
ok(!!neg, 'valor negativo rejeitado (constraint)');
const svcB = await as(B, async () => (await q(`select id from public.services limit 1`)).rows[0].id);
const fkCross = await as(A, () => throws(() => q(
  `insert into public.entries(org_id,client_id,service_id,amount) values ($1,$2,$3,10)`, [orgA, cid, svcB])));
ok(!!fkCross, 'FK composta impede usar serviço de outra org');
await as(A, () => q(`update public.entries set stage='pago', paid_date=current_date where id=$1`, [eid]));

console.log('\n[4b] Séries recorrentes');
const sid = 'aaaaaaaa-0000-4000-8000-000000000001';
const nSer = await as(A, async () => (await q(
  `insert into public.entries(org_id,client_id,amount,stage,recurrence,expected_date,series_id,series_index,series_total)
   select $1,$2,197,'previsto','mensal',(current_date + (i||' month')::interval)::date,$3,i,12 from generate_series(1,12) i returning id`,
  [orgA, cid, sid])).rows.length);
ok(nSer === 12, 'série de 12 faturas inserida em lote');
const badIdx = await as(A, () => throws(() => q(
  `insert into public.entries(org_id,client_id,amount,series_id,series_index,series_total) values ($1,$2,10,$3,13,12)`, [orgA, cid, sid])));
ok(!!badIdx, 'índice maior que o total é rejeitado');
const halfSer = await as(A, () => throws(() => q(
  `insert into public.entries(org_id,client_id,amount,series_id) values ($1,$2,10,$3)`, [orgA, cid, sid])));
ok(!!halfSer, 'série incompleta (sem índice/total) é rejeitada');
const crossSer = await as(B, async () => (await q(`delete from public.entries where series_id=$1`, [sid])).affectedRows);
ok(crossSer === 0, 'B não apaga série de A');
const cut = await as(A, async () => (await q(`delete from public.entries where series_id=$1 and series_index>3 and stage in ('previsto','a_faturar')`, [sid])).affectedRows);
await as(A, () => q(`update public.entries set series_total=3 where series_id=$1`, [sid]));
ok(cut === 9, 'cancelar próximas: 9 removidas, série vira 3/3');
await as(A, () => q(`delete from public.entries where series_id=$1`, [sid]));

console.log('\n[5] Anônimo');
const anonSel = await as('anon', () => throws(() => q(`select * from public.entries`)));
ok(!!anonSel, 'anon não lê entries');
const anonRpc = await as('anon', () => throws(() => q(`select public.app_bootstrap('x')`)));
ok(!!anonRpc, 'anon não executa RPC');
const ka = await as('anon', async () => (await q(`select public.keepalive() as t`)).rows[0].t);
ok(!!ka, 'anon chama keepalive() (só devolve a hora, sem dados)');
const anonKey = await as('anon', () => throws(() => q(`select private.data_key()`)));
ok(!!anonKey, 'anon não alcança a chave');
const authKey = await as(A, () => throws(() => q(`select private.data_key()`)));
ok(!!authKey, 'nem usuário autenticado alcança a chave do Vault');
const authDec = await as(A, () => throws(() => q(`select private.dec(email_enc) from public.clients`)));
ok(!!authDec, 'usuário não chama decifrador diretamente');

console.log('\n[6] Auditoria');
const logs = await as(A, async () => (await q(`select action, table_name, changed from public.audit_log order by id`)).rows);
ok(logs.length >= 3, `trilha registrada (${logs.length} eventos)`);
ok(logs.every(l => !JSON.stringify(l.changed).includes('aurora.com')), 'auditoria não vaza dado sensível');
ok(logs.some(l => l.action === 'UPDATE' && l.changed.stage), 'mudança de estágio auditada com de/para');
const audIns = await as(A, () => throws(() => q(`insert into public.audit_log(org_id,table_name,action) values ($1,'x','INSERT')`, [orgA])));
ok(!!audIns, 'audit_log é somente leitura pela API');
const audDel = await as(A, async () => { try { return (await q(`delete from public.audit_log`)).affectedRows; } catch { return 0; } });
ok(audDel === 0, 'audit_log não pode ser apagado');
const audB = await as(B, async () => (await q(`select count(*)::int n from public.audit_log where org_id=$1`, [orgA])).rows[0].n);
ok(audB === 0, 'B não vê auditoria de A');

console.log('\n[7] 2FA obrigatório');
await as(A, () => q(`update public.org_settings set require_mfa=true where org_id=$1`, [orgA]));
const aal1 = await as(A, async () => (await q(`select count(*)::int n from public.entries`)).rows[0].n, 'aal1');
ok(aal1 === 0, 'com 2FA exigido, sessão aal1 não vê dados');
const aal2 = await as(A, async () => (await q(`select count(*)::int n from public.entries`)).rows[0].n, 'aal2');
ok(aal2 === 1, 'sessão aal2 (2FA verificado) vê dados');
const settingsTamper = await as(A, () => throws(() => q(`update public.org_settings set logo_url='javascript:alert(1)' where org_id=$1`, [orgA])), 'aal2');
ok(!!settingsTamper, 'logo_url só aceita https:// (anti-injeção)');

console.log('\n[8] Cobrança e NF (Asaas)');
const bid = await as(A, async () => (await q(
  `insert into public.entries(org_id,client_id,amount,stage,due_date) values ($1,$2,850,'faturado',current_date) returning id`, [orgA, cid])).rows[0].id, 'aal2');
const fakePay = await as(A, () => throws(() => q(`update public.entries set stage='pago', payment_status='RECEIVED' where id=$1`, [bid])), 'aal2');
ok(!!fakePay, 'app não grava status de pagamento (só o servidor)');
const fakeNf = await as(A, () => throws(() => q(`update public.entries set nf_status='emitida', nf_pdf_url='https://x.y/a.pdf' where id=$1`, [bid])), 'aal2');
ok(!!fakeNf, 'app não grava dados de NF (só o servidor)');
const fakeIns = await as(A, () => throws(() => q(
  `insert into public.entries(org_id,client_id,amount,payment_id) values ($1,$2,10,'pay_x')`, [orgA, cid])), 'aal2');
ok(!!fakeIns, 'app não cria lançamento já "cobrado"');
// servidor (service_role/postgres) grava a cobrança
await q(`update public.entries set payment_provider='asaas', payment_id='pay_123', payment_url='https://sandbox.asaas.com/i/123', payment_status='PENDING' where id=$1`, [bid]);
const badUrl = await throws(() => q(`update public.entries set payment_url='javascript:alert(1)' where id=$1`, [bid]));
ok(!!badUrl, 'link de cobrança só aceita https:// (mesmo vindo do servidor)');
const dupPay = await throws(() => q(`update public.entries set payment_id='pay_123' where id=(select id from public.entries where id<>$1 and org_id=$2 limit 1)`, [bid, orgA]));
ok(!!dupPay, 'payment_id único: um pagamento não marca dois lançamentos');
const lockAmt = await as(A, () => throws(() => q(`update public.entries set amount=1 where id=$1`, [bid])), 'aal2');
ok(!!lockAmt && /Cobrança já emitida/.test(lockAmt), 'com cobrança emitida, valor fica travado');
const okDesc = await as(A, async () => (await q(`update public.entries set description='site institucional' where id=$1`, [bid])).affectedRows, 'aal2');
ok(okDesc === 1, 'descrição continua editável com cobrança emitida');
const lockDel = await as(A, () => throws(() => q(`delete from public.entries where id=$1`, [bid])), 'aal2');
ok(!!lockDel, 'não exclui lançamento com cobrança em aberto');
const readPay = await as(A, async () => (await q(`select payment_id, payment_url from public.entries where id=$1`, [bid])).rows[0], 'aal2');
ok(readPay.payment_id === 'pay_123', 'app lê o link da cobrança');
const readPayB = await as(B, async () => (await q(`select count(*)::int n from public.entries where payment_id='pay_123'`)).rows[0].n);
ok(readPayB === 0, 'B não vê cobrança de A');
await q(`insert into public.payment_events(id,event,org_id,entry_id,payload) values ('evt_1','PAYMENT_RECEIVED',$1,$2,'{}')`, [orgA, bid]);
const dupEvt = await throws(() => q(`insert into public.payment_events(id,event,payload) values ('evt_1','PAYMENT_RECEIVED','{}')`));
ok(!!dupEvt, 'evento repetido do Asaas é barrado (idempotência)');
const evA = await as(A, async () => (await q(`select count(*)::int n from public.payment_events`)).rows[0].n, 'aal2');
ok(evA === 1, 'dono vê os eventos da própria operação');
const evB = await as(B, async () => (await q(`select count(*)::int n from public.payment_events`)).rows[0].n);
ok(evB === 0, 'outra operação não vê eventos');
const evIns = await as(A, () => throws(() => q(`insert into public.payment_events(id,event,payload) values ('evt_x','PAYMENT_RECEIVED','{}')`)), 'aal2');
ok(!!evIns, 'app não forja evento de pagamento');
const evAnon = await as('anon', () => throws(() => q(`select * from public.payment_events`)));
ok(!!evAnon, 'anônimo não lê eventos');
const nfCfg = await as(A, async () => (await q(`update public.org_settings set nf_service_code='01.07', nf_iss_rate=2 where org_id=$1`, [orgA])).affectedRows, 'aal2');
ok(nfCfg === 1, 'dono configura dados fiscais');
const nfBad = await as(A, () => throws(() => q(`update public.org_settings set nf_iss_rate=50 where org_id=$1`, [orgA])), 'aal2');
ok(!!nfBad, 'alíquota de ISS fora da faixa é rejeitada');
await q(`update public.entries set stage='pago', paid_date=current_date, payment_status='RECEIVED' where id=$1`, [bid]);
const delPaid = await as(A, async () => (await q(`delete from public.entries where id=$1`, [bid])).affectedRows, 'aal2');
ok(delPaid === 1, 'lançamento pago pode ser excluído (histórico fica na auditoria)');

console.log(`\n${pass} passaram, ${fail} falharam`);
process.exit(fail ? 1 : 0);
