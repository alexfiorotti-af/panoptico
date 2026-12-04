// Gera public/config.json a partir de variáveis de ambiente (GitHub Secrets ou terminal).
// Recusa qualquer chave com privilégio elevado: secret/service_role JAMAIS vai para o navegador.
// Uso local: SUPABASE_URL=... SUPABASE_PUBLISHABLE_KEY=... node scripts/write-config.mjs
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const clean = (v) => String(v || '').trim().replace(/^["'\s]+|["'\s]+$/g, '');
const fail = (m) => { console.error('✗ ' + m); process.exit(1); };

/** Aceita os formatos que aparecem no painel do Supabase e devolve só a origem do projeto:
 *  https://REF.supabase.co · https://REF.supabase.co/rest/v1/ · REF.supabase.co
 *  https://supabase.com/dashboard/project/REF/... · REF (só o id do projeto) · domínio próprio https://api.exemplo.com */
function normalizeUrl(raw) {
  const v = clean(raw);
  let m = v.match(/supabase\.com\/dashboard\/project\/([a-z0-9]{15,40})/i);
  if (m) return `https://${m[1].toLowerCase()}.supabase.co`;
  m = v.match(/^(?:https?:\/\/)?([a-z0-9]{15,40})\.supabase\.co(?:[/:?#].*)?$/i);
  if (m) return `https://${m[1].toLowerCase()}.supabase.co`;
  if (/^[a-z0-9]{15,40}$/.test(v)) return `https://${v}.supabase.co`;
  m = v.match(/^https:\/\/([a-z0-9.-]+\.[a-z]{2,})(?:[/?#].*)?$/i);
  if (m && !/supabase\.com$/i.test(m[1])) return `https://${m[1].toLowerCase()}`;
  return null;
}
const rawUrl = process.env.SUPABASE_URL || '';
const url = normalizeUrl(rawUrl);
const key = clean(process.env.SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY || '');

if (!url) {
  const v = clean(rawUrl);
  // diagnóstico sem expor o valor (os logs do Actions são visíveis a quem acessa o repo)
  fail(`SUPABASE_URL em formato não reconhecido (${v.length} caracteres; começa com https: ${/^https:/i.test(v) ? 'sim' : 'não'}; contém "supabase": ${/supabase/i.test(v) ? 'sim' : 'não'}). ` +
       'Use o "Project URL" de Project Settings › API Keys, ex.: https://abcd1234efgh5678.supabase.co');
}
if (clean(rawUrl).replace(/\/+$/, '') !== url) console.log('ℹ SUPABASE_URL normalizada para a origem do projeto.');
if (!key) fail('SUPABASE_PUBLISHABLE_KEY ausente.');
if (/^sb_secret_/i.test(key)) fail('Isso é uma SECRET key. Use a PUBLISHABLE key (sb_publishable_...).');
if (key.startsWith('eyJ')) {
  try {
    const payload = JSON.parse(Buffer.from(key.split('.')[1], 'base64url').toString('utf8'));
    if (payload.role !== 'anon') fail(`Chave com papel "${payload.role}". Use a publishable/anon key, nunca a service_role.`);
  } catch { fail('Chave legada (JWT) ilegível.'); }
} else if (!/^sb_publishable_[A-Za-z0-9_-]{10,}$/.test(key)) {
  fail('Formato de chave desconhecido. Esperado: sb_publishable_...');
}

const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'config.json');
writeFileSync(out, JSON.stringify({ supabaseUrl: url, supabaseAnonKey: key }, null, 2) + '\n');
console.log('✓ public/config.json gerado para', url);
