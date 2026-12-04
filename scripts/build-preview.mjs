// Gera dist/preview.html: um único arquivo, modo DEMO forçado, para mostrar o protótipo
// (artifact / apresentação). NÃO é o arquivo de produção — produção usa public/ com CSP estrita.
// Uso: node scripts/build-preview.mjs
import { build } from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const pub = join(root, 'public');
const logo = 'data:image/png;base64,' + readFileSync(join(pub, 'assets/img/logo-96.png')).toString('base64');
const logoBig = 'data:image/png;base64,' + readFileSync(join(pub, 'assets/img/logo-256.png')).toString('base64');

const res = await build({
  entryPoints: [join(pub, 'assets/js/main.js')], bundle: true, format: 'iife', minify: true, write: false, target: 'es2020',
});
let js = res.outputFiles[0].text.replaceAll('assets/img/logo-256.png', logoBig);
const css = readFileSync(join(pub, 'assets/css/app.css'), 'utf8');

const html = `<title>Panóptico AF</title>
<meta name="robots" content="noindex">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Chakra+Petch:wght@500;600;700&family=Inter:wght@400;500;600;700;800&family=JetBrains+Mono:wght@400;600;700&display=swap">
<link rel="icon" href="${logo}">
<style>${css}</style>
<div class="boot" id="boot" aria-hidden="true"><div class="boot-in"><img src="${logoBig}" alt="" width="74" height="74"><div id="bootLines"></div><div class="boot-bar"><i id="bootBar"></i></div></div></div>
<div id="root"><div class="gate"><div class="empty">carregando…</div></div></div>
<div class="scrim" id="scrim"></div>
<aside class="drawer" id="drawer" aria-hidden="true" role="dialog" aria-modal="true"></aside>
<div class="toasts" id="toasts" aria-live="polite"></div>
<script>window.__PNP_FORCE_DEMO__=true;</script>
<script>${js}</script>
`;
mkdirSync(join(root, 'dist'), { recursive: true });
writeFileSync(join(root, 'dist/preview.html'), html);
console.log('dist/preview.html', (html.length / 1024).toFixed(0) + ' KB');
