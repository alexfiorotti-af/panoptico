// PANÓPTICO · controlador principal
import { esc, norm, uid, money, moneyS, pct, toBase, fmtDate, fmtDateTime, parseAmount, iso, parseISO, debounce, css, downloadFile, csvCell, MONTHS_FULL, docOk } from './util.js';
import { STAGES, ALL_STAGES, LOST, PERIODS, stageById, isOpen, isRealized, isOverdue, computeDashboard, periodRange, inPeriod, baseFilter, refDate, nextStage, prevStage, applyStageDefaults } from './metrics.js';
import { ICONS, gaugeSVG, hbarsSVG, donutHTML, stackHTML, lineSVG, radarHTML, conduitHTML } from './charts.js';
import { parseCommand, toEntry, isNavCommand, COMMAND_EXAMPLES } from './command.js';
import { SupabaseStore, DemoStore, BILL_KEYS } from './store.js';
import { buildSeries, seriesSummary, pendingAfter, clampTotal, SERIES_MAX } from './series.js';

const $ = (s, r = document) => r.querySelector(s);
const DEFAULT_LOGO = 'assets/img/logo-256.png';
const VERSION = 'v1.0';
/** Repositório oficial (aparece só no modo demo). */
const PROJECT_URL = 'https://github.com/alexfiorotti-af/panoptico';

const S = {
  store: null, data: null, view: 'painel', display: 'BRL',
  f: { period: 'ano', services: new Set(), origins: new Set() },
  list: { q: '', stage: 'all', special: null, sort: 'date', dir: -1 },
  cq: '', showArchived: false,
  drawer: null, pop: null, parse: null, syncedAt: null, unsub: null, idleT: null, mfaFactor: null,
};

const NAV = [
  { id: 'painel', label: 'Visão geral', icon: 'grid' },
  { id: 'fluxo', label: 'Fluxo', icon: 'flow' },
  { id: 'lancamentos', label: 'Lançamentos', icon: 'rows' },
  { id: 'clientes', label: 'Clientes', icon: 'users' },
  { id: 'auditoria', label: 'Auditoria', icon: 'eye' },
  { id: 'config', label: 'Configurações', icon: 'cog' },
];
const ACQ = ['Indicação', 'Instagram', 'Meta Ads', 'Google', 'LinkedIn', 'Facebook group', 'Orgânico / SEO', 'Evento', 'Outro'];
const stgBadge = (id) => `<span class="stg" style="--sc:var(--s-${id})">${esc(stageById(id).short)}</span>`;

/* =====================================================================
   BOOT
   ===================================================================== */
async function loadConfig() {
  if (window.__PNP_FORCE_DEMO__) return { demo: true };
  try {
    const r = await fetch('config.json', { cache: 'no-store', credentials: 'omit' });
    if (r.status === 404) return { demo: true };
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const c = await r.json();
    if (!/^https:\/\/[a-z0-9.-]+$/i.test(c.supabaseUrl || '') || typeof c.supabaseAnonKey !== 'string' || c.supabaseAnonKey.length < 20) throw new Error('config.json inválido');
    return c;
  } catch (e) { return { error: e.message }; }
}

async function bootSequence(mode) {
  const el = $('#boot'); if (!el) return;
  let seen = false;
  try { seen = sessionStorage.getItem('pnp-boot') === '1'; sessionStorage.setItem('pnp-boot', '1'); } catch { /* storage bloqueado */ }
  if (seen || matchMedia('(prefers-reduced-motion: reduce)').matches) { el.remove(); return; }
  const lines = mode === 'demo'
    ? ['> PANÓPTICO ' + VERSION + ' · controle de clientes e faturas', '> modo ............................ <i>DEMONSTRAÇÃO</i>', '> dados ........................... fictícios, em memória', '> motor de métricas ............... <b>OK</b>', '> vigilância de receita ........... <b>ATIVA</b>']
    : ['> PANÓPTICO ' + VERSION + ' · controle de clientes e faturas', '> canal ........................... <i>HTTPS</i>', '> isolamento por organização (RLS) <b>ATIVO</b>', '> campos sensíveis ................ cifrados no servidor', '> vigilância de receita ........... <b>ATIVA</b>'];
  const box = $('#bootLines'), bar = $('#bootBar');
  let stop = false; const skip = () => { stop = true; };
  el.addEventListener('click', skip); window.addEventListener('keydown', skip, { once: true });
  requestAnimationFrame(() => { bar.style.width = '100%'; });
  for (const l of lines) { if (stop) break; const d = document.createElement('div'); d.className = 'ln'; d.innerHTML = l; box.appendChild(d); await wait(190); }
  if (!stop) await wait(260);
  el.classList.add('out'); setTimeout(() => el.remove(), 380);
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function init() {
  const cfg = await loadConfig();
  if (cfg.error) { renderGate('error', cfg.error); bootSequence('prod'); return; }
  if (cfg.demo) {
    S.store = new DemoStore();
    bootSequence('demo');
    return enterApp();
  }
  try { S.store = await SupabaseStore.create(cfg); } catch (e) { renderGate('error', e.message); return; }
  bootSequence('prod');
  S.store.onAuth((ev) => { if (ev === 'SIGNED_OUT') { teardown(); renderGate('login'); } });
  const sess = await S.store.session();
  if (!sess) return renderGate('login');
  return afterAuth();
}

async function afterAuth() {
  try {
    const aal = await S.store.aal();
    if (aal.nextLevel === 'aal2' && aal.currentLevel !== 'aal2') {
      const f = (await S.store.factors()).find((x) => x.status === 'verified');
      S.mfaFactor = f?.id; return renderGate('mfa');
    }
    await enterApp();
  } catch (e) {
    if (String(e.code) === '42501' || /Acesso negado/i.test(e.message)) return renderGate('mfa-required');
    renderGate('login', 'Falha ao carregar: ' + e.message);
  }
}

async function enterApp() {
  await S.store.bootstrap();
  await reload();
  S.display = S.data.settings.base_currency;
  renderShell();
  S.unsub = S.store.subscribe(debounce(async () => {
    const before = new Map(S.data.entries.map((e) => [e.id, e]));
    await reload(); renderAll(); billingNews(before); refreshEntryDrawer();
  }, 600));
  armIdle();
}

async function reload() {
  S.data = await S.store.loadAll();
  S.syncedAt = new Date();
  applyBrand(S.data.settings);
}

function teardown() { if (S.unsub) S.unsub(); S.unsub = null; clearTimeout(S.idleT); }

/* =====================================================================
   GATES (login / 2FA / erro / bloqueio)
   ===================================================================== */
function renderGate(kind, msg = '') {
  closeDrawer();
  const logo = `<img src="${DEFAULT_LOGO}" alt="">`;
  const head = `${logo}<h1>PANÓPTICO</h1><div class="s">acesso restrito · ${kind === 'mfa' ? 'verificação em 2 etapas' : 'identifique-se'}</div>`;
  let body = '';
  if (kind === 'login') body = `
    <form data-form="login" autocomplete="on">
      <div class="field"><label for="lg-e">E-mail</label><input id="lg-e" name="email" type="email" required autocomplete="username" maxlength="200"></div>
      <div class="field"><label for="lg-p">Senha</label><input id="lg-p" name="password" type="password" required autocomplete="current-password" minlength="8" maxlength="200"></div>
      <div class="msg ${msg && /inatividade/.test(msg) ? 'info' : ''}" id="gmsg">${esc(msg)}</div>
      <button class="btn" type="submit">${ICONS.lock} Entrar</button>
    </form>
    <div class="foot-note">Cadastro público desativado.<br>Conexão cifrada · sessão expira ao fechar a aba.</div>`;
  if (kind === 'mfa') body = `
    <form data-form="mfa" autocomplete="off">
      <div class="field"><label for="otp">Código do autenticador</label><input id="otp" name="code" class="otp" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" required autocomplete="one-time-code"></div>
      <div class="msg" id="gmsg">${esc(msg)}</div>
      <button class="btn" type="submit">${ICONS.shield} Verificar</button>
      <button class="btn-ghost" type="button" data-act="logout">Sair</button>
    </form>`;
  if (kind === 'mfa-required') body = `
    <div class="msg info" style="text-align:center">Esta operação exige verificação em 2 etapas.</div>
    <div id="enrollBox" style="display:flex;flex-direction:column;gap:12px;align-items:center;margin-top:10px">
      <button class="btn" data-act="mfa-enroll-gate">${ICONS.shield} Configurar autenticador</button>
      <button class="btn-ghost" data-act="logout">Sair</button>
    </div>`;
  if (kind === 'error') body = `<div class="msg" style="text-align:center">Configuração indisponível.<br>${esc(msg)}</div>
    <div class="foot-note">Verifique o arquivo <b>config.json</b> no servidor (veja docs/DEPLOY.md).</div>`;
  if (kind === 'locked') body = `<div class="msg info" style="text-align:center">Sessão bloqueada por inatividade.</div>
    <button class="btn" style="width:100%;justify-content:center;margin-top:8px" data-act="unlock-demo">Desbloquear</button>`;
  $('#root').innerHTML = `<div class="gate"><div class="gate-card">${head}${body}</div></div>`;
  setTimeout(() => $('#root input')?.focus(), 50);
}

async function onLogin(form) {
  const msg = $('#gmsg'); const btn = form.querySelector('button[type=submit]');
  btn.disabled = true; msg.className = 'msg'; msg.textContent = 'autenticando…';
  try {
    await S.store.signIn(form.email.value.trim(), form.password.value);
    form.password.value = '';
    await afterAuth();
  } catch (e) {
    msg.textContent = /invalid/i.test(e.message) ? 'Credenciais inválidas.'
      : /Failed to fetch|NetworkError|network/i.test(e.message) ? 'Servidor indisponível. Verifique a conexão ou o config.json.'
      : /rate|too many/i.test(e.message) ? 'Muitas tentativas. Aguarde alguns minutos.' : errMsg(e);
    btn.disabled = false;
  }
}
async function onMfa(form) {
  const msg = $('#gmsg');
  try {
    if (!S.mfaFactor) throw new Error('Nenhum autenticador cadastrado.');
    await S.store.mfaVerify(S.mfaFactor, form.code.value.trim());
    await enterApp();
  } catch (e) { msg.textContent = 'Código inválido ou expirado.'; form.code.value = ''; form.code.focus(); }
}

/* =====================================================================
   IDLE LOCK
   ===================================================================== */
function armIdle() {
  const mins = Number(S.data?.settings?.idle_lock_minutes) || 15;
  const reset = () => { clearTimeout(S.idleT); S.idleT = setTimeout(lockNow, mins * 60000); };
  if (!S._idleBound) { ['pointerdown', 'keydown', 'wheel', 'touchstart'].forEach((ev) => window.addEventListener(ev, () => S.idleT && reset(), { passive: true })); S._idleBound = true; }
  reset();
}
async function lockNow() {
  clearTimeout(S.idleT); S.idleT = null;
  if (S.store.mode === 'demo') return renderGate('locked');
  teardown(); await S.store.signOut(); renderGate('login', 'Sessão encerrada por inatividade.');
}

/* =====================================================================
   BRAND (white-label)
   ===================================================================== */
function mix(hex, w) {
  const n = parseInt(hex.slice(1), 16); const r = n >> 16, g = (n >> 8) & 255, b = n & 255;
  const m = (c) => Math.round(c + (255 - c) * w).toString(16).padStart(2, '0');
  return `#${m(r)}${m(g)}${m(b)}`;
}
function applyBrand(s) {
  const root = document.documentElement.style;
  const ok = (h) => /^#[0-9a-f]{6}$/i.test(h || '');
  if (ok(s.color_accent)) { root.setProperty('--accent', s.color_accent); root.setProperty('--accent-2', mix(s.color_accent, 0.2)); root.setProperty('--s-faturado', s.color_accent); }
  if (ok(s.color_primary)) { root.setProperty('--cyan', s.color_primary); root.setProperty('--bar-b', s.color_primary); root.setProperty('--s-previsto', s.color_primary); }
  document.title = `${s.brand_name} · ${s.brand_tagline}`;
}
const logoSrc = () => (S.data?.settings?.logo_url && /^https:\/\//.test(S.data.settings.logo_url) ? S.data.settings.logo_url : DEFAULT_LOGO);

/* =====================================================================
   SHELL
   ===================================================================== */
function renderShell() {
  $('#root').innerHTML = `
  <div class="app">
    <aside class="side" id="side"></aside>
    <main class="main">
      <div class="ticker" id="ticker"></div>
      <div class="topbar" id="topbar"></div>
      <div class="cmd" id="cmd">
        <div class="cmd-box">
          <span class="pr">${ICONS.term.replace('<svg', '<svg width="15" height="15"')}</span>
          <input id="cmdIn" type="text" autocomplete="off" spellcheck="false" maxlength="240"
            aria-label="Terminal de comando" placeholder="Lance em linguagem natural — ex.: ${esc(COMMAND_EXAMPLES[0])}">
          <span class="kbd">Ctrl K</span>
        </div>
        <div class="cmd-parse" id="cmdParse" aria-live="polite"></div>
      </div>
      <div id="view"></div>
    </main>
  </div>`;
  const inp = $('#cmdIn');
  inp.addEventListener('input', () => updateParse(inp.value));
  inp.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); runCommand(inp.value); }
    if (e.key === 'Escape') { inp.value = ''; updateParse(''); inp.blur(); }
  });
  renderAll();
  startClock();
}

function renderAll() { if (!$('#view')) return; renderSide(); renderTicker(); renderTop(); renderView(); }

function renderSide() {
  const st = S.data.settings, demo = S.store.mode === 'demo';
  const D = computeDashboard(S.data, S.f, new Date());
  const T = D.target; const cur = S.display;
  const conv = (v) => toBase(v, st.base_currency, cur, Number(st.fx_usd_brl));
  const tgt = conv(T.target), ytd = conv(T.ytd), pace = conv(T.pace);
  const onTrack = T.target ? T.pace >= T.target : true;
  $('#side').innerHTML = `
    <div class="brand"><img src="${esc(logoSrc())}" alt="" width="42" height="42">
      <div style="min-width:0"><div class="brand-name">${esc(st.brand_name)}</div><div class="brand-sub">${esc(st.brand_tagline)}</div></div></div>
    <nav class="nav">${NAV.map((n) => `<button data-act="nav" data-view="${n.id}" class="${S.view === n.id ? 'active' : ''}" ${S.view === n.id ? 'aria-current="page"' : ''}>${ICONS[n.icon]}<span>${esc(n.label)}</span></button>`).join('')}</nav>
    <div class="side-spacer"></div>
    <div class="target-card">
      <h4>Meta anual ${new Date().getFullYear()}</h4>
      ${T.target ? `
        <div class="target-label">Faturamento alvo</div>
        <div class="target-value">${esc(money(tgt, cur))}</div>
        <div class="meter"><i style="width:${Math.min(100, T.pct).toFixed(1)}%"></i></div>
        <div class="target-row"><span>${esc(money(ytd, cur, true))} no ano</span><b>${esc(pct(T.pct, 1))}</b></div>
        <div class="target-row"><span>Ritmo projeta ${esc(money(pace, cur, true))} até dezembro</span></div>
        <div class="status-pill ${onTrack ? '' : 'bad'}"><span class="dot"></span>${onTrack ? 'No ritmo da meta' : 'Abaixo do ritmo'}</div>`
      : `<div class="target-label" style="margin-bottom:8px">Nenhuma meta definida.</div><button class="btn-ghost" data-act="nav" data-view="config">Definir meta</button>`}
    </div>
    <div class="sec-card">
      ${demo ? `<div class="row"><span>MODO</span><b style="color:var(--amber)">DEMO</b></div><div class="row"><span>DADOS</span><span>fictícios</span></div>
        <a class="oss-cta" href="${PROJECT_URL}" target="_blank" rel="noopener noreferrer">Código no GitHub ↗</a>
        <a class="oss-cta hot" href="${PROJECT_URL}/issues/new?template=versao-hospedada.yml" target="_blank" rel="noopener noreferrer">Versão hospedada ↗</a>`
      : `<div class="row"><span>RLS</span><b>ATIVA</b></div><div class="row"><span>CRIPTO</span><b>AES-256</b></div><div class="row"><span>2FA</span><b style="color:${S.aal === 'aal2' ? 'var(--pos)' : 'var(--amber)'}">${S.aal === 'aal2' ? 'VERIFICADO' : 'NÃO'}</b></div>`}
      <div class="row"><span>BLOQUEIO</span><span>${Number(st.idle_lock_minutes)} min</span></div>
    </div>
    <div class="signature">um produto da <b>${esc(st.brand_owner)}</b></div>`;
  if (!demo && S.aal === undefined) S.store.aal().then((a) => { S.aal = a.currentLevel; renderSide(); }).catch(() => {});
}

function renderTicker() {
  const st = S.data.settings, demo = S.store.mode === 'demo';
  const n = S.data.entries.length, c = S.data.clients.filter((x) => !x.archived).length;
  $('#ticker').innerHTML = `
    <span class="live"><i></i>ONLINE</span>
    ${demo ? '<span class="demo">MODO DEMO · DADOS FICTÍCIOS · NADA É SALVO</span>' : '<span>RLS ATIVA</span>'}
    <span class="sep">//</span><span class="hide-m">${n} REGISTROS · ${c} CLIENTES</span>
    <span class="sep hide-m">//</span><span class="hide-m">USD/BRL ${esc(String(Number(st.fx_usd_brl).toFixed(2)).replace('.', ','))}</span>
    <span class="sep hide-m">//</span><span class="hide-m">SINCRONIA ${S.syncedAt ? S.syncedAt.toLocaleTimeString('pt-BR') : '—'}</span>
    <span class="clock" id="clock"></span>`;
  tickClock();
}
function tickClock() { const el = $('#clock'); if (el) { const d = new Date(); el.textContent = d.toLocaleDateString('pt-BR') + ' ' + d.toLocaleTimeString('pt-BR'); } }
function startClock() { if (!S._clock) S._clock = setInterval(tickClock, 1000); }

const VIEW_META = {
  painel: ['Visão geral', 'Do primeiro contato ao dinheiro na conta, num só painel'],
  fluxo: ['Fluxo de receita', 'Arraste os cards para mudar de estágio'],
  lancamentos: ['Lançamentos', 'Todas as faturas, orçamentos e oportunidades'],
  clientes: ['Clientes', 'Carteira, origem e valor de cada cliente'],
  auditoria: ['Auditoria', 'Quem fez o quê, e quando. Registro imutável'],
  config: ['Configurações', 'Identidade, metas, catálogo e segurança'],
};

function renderTop() {
  const [t, sub] = VIEW_META[S.view];
  const range = periodRange(S.f.period);
  const per = PERIODS.find((p) => p.id === S.f.period);
  const showFilters = ['painel', 'fluxo', 'lancamentos'].includes(S.view);
  const svcLabel = S.f.services.size ? (S.f.services.size === 1 ? (S.data.services.find((s) => S.f.services.has(s.id))?.name || 'Sem serviço') : `${S.f.services.size} selecionados`) : 'Todos';
  const orgLabel = S.f.origins.size ? (S.f.origins.size === 1 ? (S.data.origins.find((o) => S.f.origins.has(o.id))?.name || 'Sem origem') : `${S.f.origins.size} selecionadas`) : 'Todas';
  $('#topbar').innerHTML = `
    <div><h1>${esc(t)}</h1><p>${esc(sub)}${showFilters && range[0] ? ` · ${fmtDate(iso(range[0]), true)} a ${fmtDate(iso(range[1]), true)}` : ''}</p></div>
    <div class="topbar-right">
      ${showFilters ? `
      <div style="position:relative"><button class="chip ${S.f.period !== 'ano' ? 'on' : ''}" data-act="pop" data-pop="period" aria-expanded="${S.pop === 'period'}">Período: <b>${esc(per.label)}</b></button>${S.pop === 'period' ? popPeriod() : ''}</div>
      <div style="position:relative"><button class="chip ${S.f.services.size ? 'on' : ''}" data-act="pop" data-pop="services" aria-expanded="${S.pop === 'services'}">Serviço: <b>${esc(svcLabel)}</b></button>${S.pop === 'services' ? popMulti('services') : ''}</div>
      <div style="position:relative"><button class="chip ${S.f.origins.size ? 'on' : ''}" data-act="pop" data-pop="origins" aria-expanded="${S.pop === 'origins'}">Origem: <b>${esc(orgLabel)}</b></button>${S.pop === 'origins' ? popMulti('origins') : ''}</div>
      ${S.f.services.size || S.f.origins.size || S.f.period !== 'ano' ? `<button class="icon-btn" title="Limpar filtros" data-act="clear-filters">${ICONS.x}</button>` : ''}` : ''}
      <div class="seg" role="group" aria-label="Moeda de exibição">${['BRL', 'USD'].map((c) => `<button data-act="display" data-cur="${c}" class="${S.display === c ? 'on' : ''}">${c === 'BRL' ? 'R$' : 'US$'}</button>`).join('')}</div>
      <button class="btn" data-act="new-entry">${ICONS.plus} Lançar</button>
    </div>`;
}
function popPeriod() {
  return `<div class="pop">${PERIODS.map((p) => `<button class="opt ${S.f.period === p.id ? 'sel' : ''}" data-act="set-period" data-id="${p.id}"><span class="box"></span>${esc(p.label)}</button>`).join('')}</div>`;
}
function popMulti(kind) {
  const set = S.f[kind];
  const items = kind === 'services' ? S.data.services : S.data.origins;
  const count = (id) => S.data.entries.filter((e) => (kind === 'services' ? (e.service_id || '__none') : (S.data.clients.find((c) => c.id === e.client_id)?.origin_id || '__none')) === id).length;
  const none = { id: '__none', name: kind === 'services' ? 'Sem serviço' : 'Sem origem' };
  return `<div class="pop">${[...items, none].map((it) => `<button class="opt ${set.has(it.id) ? 'sel' : ''}" data-act="toggle-${kind === 'services' ? 'service' : 'origin'}" data-id="${esc(it.id)}"><span class="box"></span>${esc(it.name)}<span class="n">${count(it.id)}</span></button>`).join('')}
    <hr><button class="opt" data-act="clear-${kind}">Limpar seleção</button></div>`;
}

function renderView() {
  const v = $('#view');
  const fn = { painel: viewPainel, fluxo: viewFluxo, lancamentos: viewLanc, clientes: viewClientes, auditoria: viewAudit, config: viewConfig }[S.view];
  v.innerHTML = fn();
  if (S.view === 'fluxo') bindDnD();
}

/* =====================================================================
   VISÃO GERAL
   ===================================================================== */
function dash() {
  const st = { ...S.data.settings, base_currency: S.display };
  return computeDashboard({ ...S.data, settings: st }, S.f, new Date());
}

function viewPainel() {
  const D = dash(), K = D.kpi, cur = S.display, B = D.byStage;
  const c = (id) => css('s-' + id);
  const endTxt = D.range[1] ? `até ${fmtDate(iso(D.range[1]))}` : 'em aberto';
  const recPct = K.faturado ? K.recebido / K.faturado * 100 : 0;
  const tiles = [
    { label: 'Oportunidades', value: moneyS(B.oportunidade.value, cur), color: c('oportunidade'), sub: `${B.oportunidade.count} em prospecção · ${endTxt}`, stage: 'oportunidade' },
    { label: 'Orçamentos enviados', value: moneyS(B.orcamento.value, cur), color: c('orcamento'), gauge: K.winRate, gText: K.winRate == null ? '—' : Math.round(K.winRate) + '%', sub: `${B.orcamento.count} aguardando · taxa de ganho`, stage: 'orcamento' },
    { label: 'Previsto', value: moneyS(B.previsto.value, cur), color: c('previsto'), sub: `${B.previsto.count} contrato(s) fechado(s)`, stage: 'previsto' },
    { label: 'A faturar', value: moneyS(B.a_faturar.value, cur), color: c('a_faturar'), sub: `${B.a_faturar.count} pronto(s) para emitir`, stage: 'a_faturar' },
    { label: 'Faturado', value: moneyS(K.faturado, cur), color: c('faturado'), gauge: K.periodTarget ? K.faturado / K.periodTarget * 100 : null, gText: K.periodTarget ? Math.round(K.faturado / K.periodTarget * 100) + '%' : '', sub: K.periodTarget ? `Meta do período: ${money(K.periodTarget, cur, true)}` : `${B.faturado.count + B.pago.count} fatura(s) emitida(s)`, stage: 'faturado' },
    { label: 'Recebido', value: moneyS(K.recebido, cur), color: c('pago'), gauge: K.faturado ? recPct : null, gText: Math.round(recPct) + '%', delta: K.overdueValue ? `${money(K.overdueValue, cur, true)} vencido` : null, dir: 'down', sub: `Em aberto: ${money(K.emAberto, cur, true)}`, stage: 'pago' },
  ];
  const kpis = `<section class="kpis">${tiles.map((k) => `
    <button class="kpi" style="--kc:${k.color}" data-act="open-stage" data-stage="${k.stage}" title="Abrir ${esc(k.label)} no fluxo">
      ${k.gauge != null ? gaugeSVG(k.gauge, k.color, k.gText) : ''}
      <div style="min-width:0"><h3>${esc(k.label)}</h3><div class="val">${esc(k.value)}</div>
      ${k.delta ? `<div class="delta ${k.dir === 'down' ? 'down' : 'up'}">${k.dir === 'down' ? '↓' : '↑'} ${esc(k.delta)}</div>` : ''}
      <div class="sub">${esc(k.sub)}</div></div></button>`).join('')}</section>`;

  const conduit = `<section class="conduit">
    <div class="panel-head"><h2><span class="code">01</span>Fluxo de receita</h2><span class="note">clique num estágio para abrir no fluxo</span></div>
    ${conduitHTML(D.conduit, cur)}
    <div class="conduit-foot">
      <span>Pipeline aberto: <b>${esc(money(D.conduit.slice(0, 4).reduce((a, n) => a + n.value, 0), cur))}</b></span>
      <span>Projeção ponderada (valor × probabilidade): <b class="hl2">${esc(money(K.weighted, cur))}</b></span>
      <span>Perdidos no período: <b>${B.perdido.count}</b></span>
    </div></section>`;

  const r1 = `<section class="grid r1">
    <div class="panel"><div class="panel-head"><h2><span class="code">02</span>Radar de origens</h2><span class="note">clique para filtrar</span></div>${radarHTML(D.orig, cur, S.f.origins)}</div>
    <div class="panel"><div class="panel-head"><h2><span class="code">03</span>Receita por serviço</h2><span class="note hot">realizado no período</span></div>${hbarsSVG(D.svc.slice(0, 7), cur, { onClickAttr: (r) => `data-act="toggle-service" data-id="${esc(r.id)}"` })}</div>
    <div class="panel"><div class="panel-head"><h2><span class="code">04</span>Concentração</h2><span class="note">top clientes</span></div>${donutHTML(D.top, { value: D.topShare ? Math.round(D.topShare) + '%' : '—', label: 'MAIOR CLIENTE', sub: (D.top[0]?.label || '').slice(0, 18) }, cur)}</div>
  </section>`;

  const healthSeries = [{ name: 'Recebido', color: 'pos' }, { name: 'Em aberto', color: 'amber' }, { name: 'Vencido', color: 'neg' }];
  const totM = D.line.real.reduce((a, b) => a + b, 0);
  const brlShare = K.brl + K.usd ? Math.round(K.brl / (K.brl + K.usd) * 100) : 0;
  const r2 = `<section class="grid r2">
    <div class="panel"><div class="panel-head"><h2><span class="code">05</span>Trajetória 12 meses</h2><span class="note hot">média ${esc(money(totM / 12, cur, true))}/mês</span></div>${lineSVG(D.line, cur)}
      <div class="legend"><span><i style="background:var(--accent)"></i>Faturado</span><span><i style="background:var(--cyan)"></i>Projeção (pipeline ponderado + recorrência)</span></div></div>
    <div class="panel"><div class="panel-head"><h2><span class="code">06</span>Saúde de cobrança</h2><span class="note">% por mês de emissão</span></div>${stackHTML(healthSeries, D.health)}</div>
    <div class="panel"><div class="panel-head"><h2><span class="code">07</span>Anomalias</h2></div>
      <div class="subhead">Mix de mercado (realizado)</div>
      <div class="plist">
        <div class="prow"><div class="top"><span>Brasil · R$</span><b style="color:var(--cyan)">${K.brl + K.usd ? brlShare + '%' : '—'} · ${esc(money(K.brl, cur, true))}</b></div><div class="meter"><i style="width:${brlShare}%;background:var(--cyan)"></i></div></div>
        <div class="prow"><div class="top"><span>EUA · US$</span><b style="color:var(--accent)">${K.brl + K.usd ? 100 - brlShare + '%' : '—'} · ${esc(money(K.usd, cur, true))}</b></div><div class="meter"><i style="width:${K.brl + K.usd ? 100 - brlShare : 0}%"></i></div></div>
      </div>
      <div class="subhead">Sinais detectados</div>
      <div class="alerts">${D.alerts.map((a) => `<button class="alert ${a.kind}" ${a.act ? `data-act="alert" data-go="${esc(a.act)}"` : 'disabled'}>
        <span class="ic">${ICONS[a.kind === 'good' ? 'check' : 'warn']}</span>
        <span><span class="t" style="display:block">${esc(a.title)}${a.value ? ' · ' + esc(money(a.value, cur, true)) : ''}</span><span class="d">${esc(a.desc)}</span></span></button>`).join('')}</div>
    </div>
  </section>`;

  const big = K.biggest;
  const foot = `<section class="foot">
    ${hl('loop', 'Receita recorrente (MRR)', money(K.mrr, cur), `Anualizada: <span class="hotTxt">${esc(money(K.mrr * 12, cur, true))}</span>`)}
    ${hl('trend', 'Projeção ponderada', money(K.weighted, cur), 'Pipeline × probabilidade de fechamento')}
    ${hl('star', 'Maior fatura', big ? money(D.V(big), cur) : '—', big ? esc(S.data.clients.find((x) => x.id === big.client_id)?.name || '') + ' · ' + esc(fmtDate(big.issued_date)) : 'nenhuma no período')}
    ${hl('clock', 'Prazo médio de recebimento', K.avgDays == null ? '—' : `${Math.round(K.avgDays)} dias`, 'Da emissão ao pagamento')}
    ${hl('check', 'Clientes ativos', String(K.activeClients), `Ticket médio <span class="hotTxt">${esc(money(K.ticket, cur, true))}</span>`)}
  </section>
  <div class="credits"><span>Atualizado: ${esc(fmtDateTime(S.syncedAt))} · Fonte: ${S.store.mode === 'demo' ? 'DEMO (dados fictícios)' : 'Supabase · RLS'} · Valores convertidos a USD/BRL ${esc(String(S.data.settings.fx_usd_brl).replace('.', ','))}</span><span>${esc(S.data.settings.brand_name)} ${VERSION}</span></div>`;

  return kpis + conduit + r1 + r2 + foot;
}
function hl(icon, label, value, subHtml) {
  return `<div class="hl"><div class="ic">${ICONS[icon]}</div><div style="min-width:0"><h5>${esc(label)}</h5><div class="v">${esc(value)}</div><div class="s">${subHtml}</div></div></div>`;
}

/* =====================================================================
   FLUXO (kanban)
   ===================================================================== */
function scopedEntries() {
  const byId = new Map(S.data.clients.map((c) => [c.id, c]));
  const range = periodRange(S.f.period);
  return baseFilter(S.data.entries, byId, S.f).filter((e) => inPeriod(e, range));
}
const cliName = (id) => S.data.clients.find((c) => c.id === id)?.name || '—';
const svcName = (id) => S.data.services.find((s) => s.id === id)?.name || 'Sem serviço';
const fx = () => Number(S.data.settings.fx_usd_brl) || 1;
const inDisp = (e) => toBase(e.amount, e.currency, S.display, fx());

function viewFluxo() {
  const list = scopedEntries();
  const lost = list.filter((e) => e.stage === 'perdido').length;
  const cols = STAGES.map((st) => {
    const items = list.filter((e) => e.stage === st.id).sort((a, b) => (refDate(a) || 0) - (refDate(b) || 0));
    const tot = items.reduce((a, e) => a + inDisp(e), 0);
    const shown = items.slice(0, 40);
    return `<div class="col" data-drop="${st.id}" style="--sc:var(--s-${st.id})">
      <div class="col-h"><div class="t"><span>${esc(st.label)}</span><span>${items.length}</span></div><div class="v">${esc(moneyS(tot, S.display))}</div></div>
      <div class="col-b">${shown.length ? shown.map(card).join('') : '<div class="more">vazio · arraste um card para cá</div>'}
      ${items.length > shown.length ? `<button class="more btn-ghost" data-act="list-stage" data-stage="${st.id}">+${items.length - shown.length} na lista</button>` : ''}</div></div>`;
  }).join('');
  return `<div class="toolbar"><span class="subhead" style="margin:0">Faturado/Recebido respeitam o período · estágios abertos mostram tudo que está em aberto</span>
    <span style="flex:1"></span>${lost ? `<button class="btn-ghost" data-act="list-stage" data-stage="perdido">Perdidos (${lost})</button>` : ''}</div>
    <div class="board">${cols}</div>`;
}
function card(e) {
  const late = isOverdue(e);
  const lateInv = e.stage === 'a_faturar' && e.expected_date && parseISO(e.expected_date) < new Date(new Date().toDateString());
  const date = isRealized(e.stage) ? (e.stage === 'pago' ? `pago ${fmtDate(e.paid_date)}` : `vence ${fmtDate(e.due_date)}`) : `prev. ${fmtDate(e.expected_date)}`;
  const nx = nextStage(e.stage), pv = prevStage(e.stage);
  return `<div class="card" draggable="true" data-id="${esc(e.id)}" data-act="edit-entry" tabindex="0">
    <div class="mv">${pv ? `<button class="icon-btn" title="Voltar para ${esc(stageById(pv).label)}" data-act="move" data-id="${esc(e.id)}" data-to="${pv}">${ICONS.left}</button>` : ''}${nx ? `<button class="icon-btn" title="Avançar para ${esc(stageById(nx).label)}" data-act="move" data-id="${esc(e.id)}" data-to="${nx}">${ICONS.right}</button>` : ''}</div>
    <div class="c1">${esc(cliName(e.client_id))}</div>
    <div class="c2">${esc(e.description || svcName(e.service_id))}</div>
    <div class="c3"><span class="amt">${esc(money(e.amount, e.currency))}</span><span class="dt">${esc(date)}</span></div>
    ${late || lateInv || e.recurrence !== 'nenhuma' || e.series_id || (isOpen(e.stage) && e.probability) || billFlags(e) ? `<div class="flags">
      ${billFlags(e)}${late ? '<span class="flag late">VENCIDA</span>' : ''}${lateInv ? '<span class="flag late">ATRASADO</span>' : ''}
      ${e.series_id ? `<span class="flag rec" title="Fatura ${e.series_index} de ${e.series_total} da série">${e.series_index}/${e.series_total}</span>` : e.recurrence !== 'nenhuma' ? `<span class="flag rec">${e.recurrence === 'mensal' ? 'MENSAL' : 'ANUAL'}</span>` : ''}
      ${isOpen(e.stage) ? `<span class="flag usd">${e.probability}%</span>` : ''}</div>` : ''}
  </div>`;
}
function bindDnD() {
  document.querySelectorAll('.card[draggable]').forEach((c) => {
    c.addEventListener('dragstart', (ev) => { ev.dataTransfer.setData('text/plain', c.dataset.id); ev.dataTransfer.effectAllowed = 'move'; c.classList.add('dragging'); });
    c.addEventListener('dragend', () => c.classList.remove('dragging'));
  });
  document.querySelectorAll('.col[data-drop]').forEach((col) => {
    col.addEventListener('dragover', (ev) => { ev.preventDefault(); col.classList.add('drop'); });
    col.addEventListener('dragleave', () => col.classList.remove('drop'));
    col.addEventListener('drop', (ev) => { ev.preventDefault(); col.classList.remove('drop'); const id = ev.dataTransfer.getData('text/plain'); if (id) moveEntry(id, col.dataset.drop); });
  });
}
async function moveEntry(id, stage) {
  const e = S.data.entries.find((x) => x.id === id);
  if (!e || e.stage === stage) return;
  const upd = applyStageDefaults(e, stage);
  const patch = { id, stage: upd.stage, probability: upd.probability, issued_date: upd.issued_date, due_date: upd.due_date, paid_date: upd.paid_date, expected_date: upd.expected_date };
  try {
    await S.store.saveEntry({ ...e, ...patch });
    await reload(); renderAll(); refreshClientDrawer();
    toast(`${cliName(e.client_id)} → ${stageById(stage).label}`, 'ok', { label: 'Desfazer', fn: async () => { await S.store.saveEntry(e); await reload(); renderAll(); refreshClientDrawer(); } });
  } catch (err) { toast(errMsg(err), 'err'); }
}

/* =====================================================================
   LANÇAMENTOS (lista)
   ===================================================================== */
function filteredList() {
  let list = scopedEntries();
  const L = S.list;
  if (L.special === 'vencido') list = list.filter((e) => isOverdue(e));
  else if (L.stage !== 'all') list = list.filter((e) => e.stage === L.stage);
  if (L.q) {
    const q = norm(L.q);
    list = list.filter((e) => norm(`${cliName(e.client_id)} ${e.description} ${svcName(e.service_id)} ${e.invoice_number || ''} ${e.amount}`).includes(q));
  }
  const key = { date: (e) => (refDate(e) || 0).valueOf(), client: (e) => norm(cliName(e.client_id)), amount: (e) => inDisp(e), stage: (e) => ALL_STAGES.findIndex((s) => s.id === e.stage) };
  const k = key[L.sort];
  return list.sort((a, b) => (k(a) > k(b) ? 1 : k(a) < k(b) ? -1 : 0) * L.dir);
}
function viewLanc() {
  const list = filteredList();
  const L = S.list;
  const tot = list.reduce((a, e) => a + inDisp(e), 0);
  const originOf = (e) => S.data.origins.find((o) => o.id === S.data.clients.find((c) => c.id === e.client_id)?.origin_id)?.name || '—';
  const th = (k, label, r = '') => `<th class="${r}"><button data-act="sort" data-k="${k}">${esc(label)}${L.sort === k ? (L.dir > 0 ? ' ↑' : ' ↓') : ''}</button></th>`;
  const pills = [['all', 'Todos'], ...ALL_STAGES.map((s) => [s.id, s.short])];
  return `<div class="toolbar">
      <label class="search">${ICONS.search}<input id="lq" type="search" placeholder="Buscar cliente, descrição, nº fatura…" value="${esc(L.q)}" aria-label="Buscar lançamentos"></label>
      ${pills.map(([id, lb]) => `<button class="pill-f ${!L.special && L.stage === id ? 'on' : ''}" style="${id !== 'all' ? `--sc:var(--s-${id})` : ''}" data-act="list-stage" data-stage="${id}">${esc(lb)}</button>`).join('')}
      <button class="pill-f ${L.special === 'vencido' ? 'on' : ''}" style="--sc:var(--neg)" data-act="list-special" data-v="vencido">Vencidos</button>
      <span style="flex:1"></span>
      <button class="btn-ghost" data-act="export">${ICONS.download} CSV</button>
    </div>
    <div class="panel" style="padding:0"><div class="tbl-wrap" style="max-height:68vh"><table>
      <thead><tr>${th('date', 'Data')}${th('client', 'Cliente / descrição')}<th>Serviço</th><th>Origem</th>${th('stage', 'Estágio')}<th>Vencimento</th><th class="r">Valor</th>${th('amount', 'Em ' + S.display, 'r')}<th></th></tr></thead>
      <tbody>${list.length ? list.map((e) => `<tr class="clickrow" data-act="edit-entry" data-id="${esc(e.id)}">
        <td class="mono">${esc(fmtDate(iso(refDate(e) || new Date()), true))}</td>
        <td class="strong">${esc(cliName(e.client_id))}<span class="sub-t">${esc(e.description || '')}${e.invoice_number ? ' · ' + esc(e.invoice_number) : ''}</span></td>
        <td>${esc(svcName(e.service_id))}</td><td>${esc(originOf(e))}</td>
        <td>${stgBadge(e.stage)} ${billFlags(e)}${isOverdue(e) ? '<span class="flag late">VENCIDA</span>' : ''}${e.series_id ? ` <span class="flag rec">${e.series_index}/${e.series_total}</span>` : e.recurrence !== 'nenhuma' ? ' <span class="flag rec">REC</span>' : ''}</td>
        <td class="mono">${esc(fmtDate(e.due_date))}</td>
        <td class="r">${esc(money(e.amount, e.currency))}</td><td class="r strong">${esc(money(inDisp(e), S.display))}</td>
        <td class="r" style="white-space:nowrap">${nextStage(e.stage) ? `<button class="icon-btn" title="Avançar para ${esc(stageById(nextStage(e.stage)).label)}" data-act="move" data-id="${esc(e.id)}" data-to="${nextStage(e.stage)}">${ICONS.right}</button>` : ''}<button class="icon-btn" title="Duplicar" data-act="dup-entry" data-id="${esc(e.id)}">${ICONS.copy}</button></td>
      </tr>`).join('') : `<tr><td colspan="9"><div class="empty">Nada encontrado com esses filtros.</div></td></tr>`}</tbody>
      <tfoot><tr><td colspan="7">${list.length} registro(s)</td><td class="r" style="color:var(--accent)">${esc(money(tot, S.display))}</td><td></td></tr></tfoot>
    </table></div></div>`;
}

function exportCSV() {
  if (window.__PNP_FORCE_DEMO__) return toast('Exportação CSV funciona na versão instalada no seu domínio.', '');
  const list = filteredList();
  const head = ['data_ref', 'cliente', 'origem', 'servico', 'descricao', 'estagio', 'valor', 'moeda', 'valor_' + S.display, 'emissao', 'vencimento', 'pagamento', 'previsao', 'nf', 'recorrencia', 'probabilidade'];
  const rows = list.map((e) => {
    const cl = S.data.clients.find((c) => c.id === e.client_id);
    return [iso(refDate(e) || new Date()), cliName(e.client_id), S.data.origins.find((o) => o.id === cl?.origin_id)?.name || '', svcName(e.service_id), e.description, stageById(e.stage).label,
      String(e.amount).replace('.', ','), e.currency, inDisp(e).toFixed(2).replace('.', ','), e.issued_date || '', e.due_date || '', e.paid_date || '', e.expected_date || '', e.invoice_number || '', e.recurrence, e.probability];
  });
  const csv = '﻿' + [head, ...rows].map((r) => r.map(csvCell).join(';')).join('\r\n');
  downloadFile(`lancamentos-${iso(new Date())}.csv`, csv);
  toast(`${rows.length} linha(s) exportada(s)`, 'ok');
}

/* =====================================================================
   CLIENTES
   ===================================================================== */
function viewClientes() {
  const fxv = fx();
  const stats = new Map();
  for (const e of S.data.entries) {
    const s = stats.get(e.client_id) || { fat: 0, open: 0, pipe: 0, n: 0, last: null };
    const v = toBase(e.amount, e.currency, S.display, fxv);
    if (isRealized(e.stage)) s.fat += v;
    if (e.stage === 'faturado') s.open += v;
    if (isOpen(e.stage)) s.pipe += v;
    s.n++;
    const d = refDate(e); if (d && (!s.last || d > s.last)) s.last = d;
    stats.set(e.client_id, s);
  }
  let list = S.data.clients.filter((c) => S.showArchived || !c.archived);
  if (S.cq) { const q = norm(S.cq); list = list.filter((c) => norm(`${c.name} ${c.acquisition || ''} ${S.data.origins.find((o) => o.id === c.origin_id)?.name || ''}`).includes(q)); }
  list.sort((a, b) => (stats.get(b.id)?.fat || 0) - (stats.get(a.id)?.fat || 0));
  return `<div class="toolbar">
      <label class="search">${ICONS.search}<input id="cq" type="search" placeholder="Buscar cliente, origem, canal…" value="${esc(S.cq)}" aria-label="Buscar clientes"></label>
      <label class="toggle" style="gap:8px"><input type="checkbox" data-act="toggle-archived" ${S.showArchived ? 'checked' : ''}> Mostrar arquivados</label>
      <span style="flex:1"></span>
      <button class="btn" data-act="new-client">${ICONS.plus} Novo cliente</button>
    </div>
    <div class="panel" style="padding:0"><div class="tbl-wrap" style="max-height:72vh"><table>
      <thead><tr><th>Cliente</th><th>Origem</th><th>Canal</th><th class="r">Faturado (histórico)</th><th class="r">Em aberto</th><th class="r">Pipeline</th><th>Último</th><th class="r">Registros</th></tr></thead>
      <tbody>${list.length ? list.map((c) => { const s = stats.get(c.id) || { fat: 0, open: 0, pipe: 0, n: 0 }; return `<tr class="clickrow" data-act="edit-client" data-id="${esc(c.id)}">
        <td class="strong">${esc(c.name)}${c.archived ? ' <span class="flag late">ARQUIVADO</span>' : ''}${c.email ? `<span class="sub-t">${ICONS.lock.replace('<svg', '<svg width="10" height="10"')} dados protegidos</span>` : ''}</td>
        <td>${esc(S.data.origins.find((o) => o.id === c.origin_id)?.name || '—')}</td><td>${esc(c.acquisition || '—')}</td>
        <td class="r strong">${esc(money(s.fat, S.display))}</td><td class="r" style="color:${s.open ? 'var(--amber)' : 'inherit'}">${esc(money(s.open, S.display))}</td>
        <td class="r">${esc(money(s.pipe, S.display))}</td><td class="mono">${s.last ? esc(fmtDate(iso(s.last), true)) : '—'}</td><td class="r">${s.n}</td></tr>`; }).join('')
      : `<tr><td colspan="8"><div class="empty">Nenhum cliente. <b>Use "Novo cliente"</b> ou lance pelo terminal.</div></td></tr>`}</tbody>
    </table></div></div>`;
}

/* =====================================================================
   AUDITORIA
   ===================================================================== */
const TBL = { entries: 'lançamento', clients: 'cliente', services: 'serviço', origins: 'origem', org_settings: 'configurações', orgs: 'organização' };
function describeChange(ev) {
  const ch = ev.changed || {};
  if (ev.action === 'UPDATE') {
    return Object.entries(ch).slice(0, 6).map(([k, v]) => v && typeof v === 'object' && 'para' in v
      ? `<b>${esc(k)}</b>: ${esc(fmtVal(v.de))} → ${esc(fmtVal(v.para))}` : `<b>${esc(k)}</b>: ${esc(fmtVal(v))}`).join(' · ');
  }
  const bits = [];
  if (ch.client_id) bits.push(`cliente <b>${esc(cliName(ch.client_id))}</b>`);
  if (ch.name) bits.push(`<b>${esc(ch.name)}</b>`);
  if (ch.amount != null) bits.push(`${esc(money(ch.amount, ch.currency || 'BRL'))}`);
  if (ch.stage) bits.push(esc(stageById(ch.stage).label));
  return bits.join(' · ') || '—';
}
const fmtVal = (v) => (v == null ? '∅' : typeof v === 'object' ? JSON.stringify(v).slice(0, 60) : String(v).slice(0, 60));
function viewAudit() {
  if (!['owner', 'admin'].includes(S.store.role)) return `<div class="panel"><div class="empty">Somente administradores veem a auditoria.</div></div>`;
  const ev = S.data.audit || [];
  return `<div class="panel"><div class="panel-head"><h2><span class="code">LOG</span>Trilha de auditoria</h2><span class="note">gravada pelo banco · imutável pela aplicação · campos cifrados mascarados</span></div>
    <div class="log">${ev.length ? ev.map((e) => `<div class="ev"><span class="ts">${esc(fmtDateTime(e.at))}</span><span class="ac ${esc(e.action)}">${esc({ INSERT: 'CRIOU', UPDATE: 'ALTEROU', DELETE: 'EXCLUIU' }[e.action] || e.action)}</span>
      <span class="ds">${esc(e.actor_email || 'sistema')} · ${esc(TBL[e.table_name] || e.table_name)} — ${describeChange(e)}</span></div>`).join('') : '<div class="empty">Nenhum evento ainda.</div>'}</div></div>`;
}

/* =====================================================================
   CONFIGURAÇÕES
   ===================================================================== */
function viewConfig() {
  const st = S.data.settings, admin = ['owner', 'admin'].includes(S.store.role), demo = S.store.mode === 'demo';
  return `<div class="set-grid">
    <form class="panel" data-form="brand">
      <div class="panel-head"><h2><span class="code">WL</span>Identidade (white-label)</h2><span class="note">prévia ao vivo</span></div>
      <div class="field"><label for="b1">Nome do produto</label><input id="b1" name="brand_name" maxlength="40" required value="${esc(st.brand_name)}"></div>
      <div class="field"><label for="b2">Subtítulo</label><input id="b2" name="brand_tagline" maxlength="80" value="${esc(st.brand_tagline)}"></div>
      <div class="field"><label for="b3">Assinatura ("um produto da…")</label><input id="b3" name="brand_owner" maxlength="80" value="${esc(st.brand_owner)}"></div>
      <div class="field"><label for="b4">URL da logo (https, opcional)</label><input id="b4" name="logo_url" type="url" pattern="https://.*" maxlength="300" placeholder="vazio = logo AF" value="${esc(st.logo_url || '')}"></div>
      <div class="row2"><div class="field"><span class="lb">Cor de destaque</span><div class="swatches"><input type="color" name="color_accent" value="${esc(st.color_accent)}" data-live="accent"><span class="mono">${esc(st.color_accent)}</span></div></div>
        <div class="field"><span class="lb">Cor primária</span><div class="swatches"><input type="color" name="color_primary" value="${esc(st.color_primary)}" data-live="primary"><span class="mono">${esc(st.color_primary)}</span></div></div></div>
      <div style="display:flex;gap:8px"><button class="btn" type="submit" ${admin ? '' : 'disabled'}>Salvar identidade</button><button class="btn-ghost" type="button" data-act="brand-reset">Padrão AF</button></div>
    </form>

    <form class="panel" data-form="finance">
      <div class="panel-head"><h2><span class="code">FIN</span>Financeiro</h2></div>
      <div class="row2">
        <div class="field"><label for="f1">Moeda base</label><select id="f1" name="base_currency"><option value="BRL" ${st.base_currency === 'BRL' ? 'selected' : ''}>BRL · Real</option><option value="USD" ${st.base_currency === 'USD' ? 'selected' : ''}>USD · Dólar</option></select></div>
        <div class="field"><label for="f2">Câmbio USD → BRL</label><input id="f2" name="fx_usd_brl" inputmode="decimal" required value="${esc(String(st.fx_usd_brl).replace('.', ','))}"><span class="hint">Usado para consolidar as duas moedas no painel.</span></div>
      </div>
      <div class="field"><label for="f3">Meta anual de faturamento (na moeda base)</label><input id="f3" name="annual_target" inputmode="decimal" value="${esc(String(st.annual_target || 0).replace('.', ','))}"></div>
      <button class="btn" type="submit" ${admin ? '' : 'disabled'}>Salvar financeiro</button>
    </form>

    <div class="panel">
      <div class="panel-head"><h2><span class="code">CAT</span>Serviços</h2><span class="note">palavras-chave alimentam o terminal</span></div>
      <div class="taglist">${S.data.services.map((s) => `<span class="tag ${s.active === false ? 'off' : ''}" title="${esc(s.keywords || '')}">${esc(s.name)}<button class="icon-btn" title="${s.active === false ? 'Reativar' : 'Desativar'}" data-act="toggle-svc-active" data-id="${esc(s.id)}">${s.active === false ? ICONS.plus : ICONS.x}</button></span>`).join('')}</div>
      <form class="inline-add" data-form="add-service"><input name="name" placeholder="Novo serviço" maxlength="60" required><input name="keywords" placeholder="palavras-chave (opcional)" maxlength="200"><button class="btn-ghost" type="submit">${ICONS.plus}</button></form>
    </div>

    <div class="panel">
      <div class="panel-head"><h2><span class="code">GEO</span>Origens (localidades)</h2></div>
      <div class="taglist">${S.data.origins.map((o) => `<span class="tag ${o.active === false ? 'off' : ''}"><span class="mono" style="font-size:9.5px;color:var(--muted)">${esc(o.country)}</span> ${esc(o.name)}</span>`).join('')}</div>
      <form class="inline-add" data-form="add-origin"><input name="name" placeholder="Cidade - UF (ex.: Orlando - FL)" maxlength="60" required><select name="country"><option>BR</option><option>US</option><option>PT</option><option>OUTRO</option></select><button class="btn-ghost" type="submit">${ICONS.plus}</button></form>
    </div>

    ${nfPanel(st, admin, demo)}

    <form class="panel" data-form="security">
      <div class="panel-head"><h2><span class="code">SEC</span>Segurança</h2></div>
      <label class="toggle"><span>Exigir verificação em 2 etapas<small>Sem 2FA verificado, o banco não entrega nenhum dado (RLS).</small></span><input type="checkbox" name="require_mfa" ${st.require_mfa ? 'checked' : ''} ${admin ? '' : 'disabled'}></label>
      <div class="field"><label for="s1">Bloqueio por inatividade (minutos)</label><input id="s1" name="idle_lock_minutes" type="number" min="2" max="240" value="${Number(st.idle_lock_minutes)}"></div>
      <div id="mfaBox" class="field"><span class="lb">Autenticador (TOTP)</span>${demo ? '<span class="hint">Disponível na versão conectada ao Supabase.</span>' : '<button class="btn-ghost" type="button" data-act="mfa-status">Verificar status do 2FA</button>'}</div>
      <button class="btn" type="submit" ${admin ? '' : 'disabled'}>Salvar segurança</button>
    </form>

    <div class="panel">
      <div class="panel-head"><h2><span class="code">SYS</span>Dados e sessão</h2></div>
      <div class="hint" style="font-size:12px;color:var(--muted)">Usuário: <b class="mono">${esc(S.store.user?.email || '')}</b> · papel: <b class="mono">${esc(S.store.role)}</b></div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button class="btn-ghost" data-act="export">${ICONS.download} Exportar lançamentos (CSV)</button>
        <button class="btn-ghost" data-act="help">${ICONS.term} Atalhos e comandos</button>
        <button class="btn-ghost" data-act="lock">${ICONS.lock} Bloquear agora</button>
        ${demo ? '' : `<button class="btn-ghost danger" data-act="logout-all">${ICONS.logout} Sair de todos os dispositivos</button>`}
      </div>
    </div>
  </div>`;
}

/* =====================================================================
   DRAWER: lançamento / cliente / ajuda
   ===================================================================== */
function openDrawer(html, wide = false) {
  $('#drawer').innerHTML = html; $('#drawer').classList.toggle('wide', wide); $('#drawer').classList.add('show'); $('#scrim').classList.add('show');
  $('#drawer').setAttribute('aria-hidden', 'false');
  setTimeout(() => $('#drawer [autofocus]')?.focus(), 60);
}
function closeDrawer() {
  S.drawer = null; $('#drawer')?.classList.remove('show'); $('#scrim')?.classList.remove('show'); $('#drawer')?.setAttribute('aria-hidden', 'true');
}
/** Fecha o lançamento e, se ele foi aberto pela ficha de um cliente, volta para ela (mesma aba, filtro e rolagem). */
function backOrClose() {
  const r = S.drawer?.returnTo;
  if (r) { const c = S.data.clients.find((x) => x.id === r.id); if (c) return clientForm(c, r); }
  closeDrawer();
}
/** Redesenha o drawer de cliente aberto (após mudanças nos dados). */
function refreshClientDrawer() {
  if (S.drawer?.kind !== 'client' || !S.drawer.id) return;
  const c = S.data.clients.find((x) => x.id === S.drawer.id);
  if (c) clientForm(c, { tab: S.drawer.tab, filter: S.drawer.filter, scroll: $('#drawer .drawer-b')?.scrollTop || 0 });
}
const drawerScroll = () => $('#drawer .drawer-b')?.scrollTop || 0;

function entryForm(e = {}, prefillClient = '', returnTo = null) {
  const isNew = !e.id;
  const locked = !!e.payment_id; // cobrança emitida: valor, moeda e cliente congelados (o banco também trava)
  const lockAttr = locked ? 'readonly title="Travado: há cobrança emitida. Cancele a cobrança para alterar."' : '';
  const st = e.stage || 'faturado';
  const cl = S.data.clients.find((c) => c.id === e.client_id);
  S.drawer = { kind: 'entry', id: e.id || null, stage: st, returnTo };
  const back = returnTo ? S.data.clients.find((c) => c.id === returnTo.id) : null;
  openDrawer(`
    <div class="drawer-h">${back ? `<button class="icon-btn" data-act="close-drawer" title="Voltar para ${esc(back.name)}" aria-label="Voltar">${ICONS.left}</button>` : ''}<div style="min-width:0"><div class="code">${back ? 'CLIENTE · ' + esc(back.name.toUpperCase()) : isNew ? 'NOVO REGISTRO' : 'REGISTRO ' + esc(String(e.id).slice(0, 8).toUpperCase())}</div><h3>${isNew ? 'Lançar' : 'Editar lançamento'}</h3></div>
      <button class="icon-btn" data-act="close-all" aria-label="Fechar">${ICONS.x}</button></div>
    <form class="drawer-b" data-form="entry" id="entryForm" novalidate>
      <div class="field"><span class="lb">Estágio</span><div class="stage-pick" style="grid-template-columns:repeat(4,1fr)">${ALL_STAGES.map((s) => `<button type="button" class="${s.id === st ? 'on' : ''}" style="--sc:var(--s-${s.id})" data-act="pick-stage" data-stage="${s.id}">${esc(s.short)}</button>`).join('')}</div></div>
      <div class="field"><label for="e-cli">Cliente</label><input id="e-cli" name="client" list="dl-cli" required maxlength="120" autocomplete="off" value="${esc(cl?.name || prefillClient)}" ${isNew && !prefillClient ? 'autofocus' : ''} ${lockAttr}>
        <datalist id="dl-cli">${S.data.clients.filter((c) => !c.archived).map((c) => `<option value="${esc(c.name)}">`).join('')}</datalist>
        <span class="hint" id="cliHint"></span></div>
      <div class="field" id="newCliOrigin" style="display:none"><label for="e-org">Origem do novo cliente</label><select id="e-org" name="origin_id"><option value="">—</option>${S.data.origins.filter((o) => o.active !== false).map((o) => `<option value="${esc(o.id)}">${esc(o.name)}</option>`).join('')}</select></div>
      <div class="field"><label for="e-svc">Serviço</label><select id="e-svc" name="service_id"><option value="">Sem serviço</option>${S.data.services.filter((s) => s.active !== false || s.id === e.service_id).map((s) => `<option value="${esc(s.id)}" ${s.id === e.service_id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></div>
      <div class="row3"><div class="field"><label for="e-amt">Valor</label><input id="e-amt" name="amount" inputmode="decimal" required placeholder="0,00" value="${e.amount != null ? esc(String(e.amount).replace('.', ',')) : ''}" ${prefillClient ? 'autofocus' : ''} ${lockAttr}></div>
        <div class="field"><label for="e-cur">Moeda</label><select id="e-cur" name="currency" ${locked ? 'disabled' : ''}>${['BRL', 'USD'].map((c) => `<option ${c === (e.currency || S.data.settings.base_currency) ? 'selected' : ''}>${c}</option>`).join('')}</select></div></div>
      <div class="field"><label for="e-desc">Descrição</label><input id="e-desc" name="description" maxlength="240" value="${esc(e.description || '')}" placeholder="ex.: Site institucional + 3 meses de manutenção"></div>
      <div id="dateFields"></div>
      ${isNew ? '' : billBox(e)}
      <details class="adv" ${e.invoice_number || e.series_id || (e.recurrence && e.recurrence !== 'nenhuma') ? 'open' : ''}><summary>Mais opções</summary><div class="inner">
        <div class="row2"><div class="field"><label for="e-nf">Nº da fatura / NF</label><input id="e-nf" name="invoice_number" maxlength="40" value="${esc(e.invoice_number || '')}"></div>
        <div class="field"><label for="e-rec">Recorrência</label><select id="e-rec" name="recurrence">${['nenhuma', 'mensal', 'anual'].map((r) => `<option value="${r}" ${r === (e.recurrence || 'nenhuma') ? 'selected' : ''}>${r[0].toUpperCase() + r.slice(1)}</option>`).join('')}</select></div></div>
        <div id="seriesBox"></div>
      </div></details>
    </form>
    <div class="drawer-f">
      ${isNew ? '' : `<button class="btn-ghost danger" data-act="del-entry">${ICONS.trash} Excluir</button><button class="btn-ghost" data-act="dup-entry" data-id="${esc(e.id)}">${ICONS.copy}</button>`}
      <span class="sp"></span><span class="kbd" title="Salvar">Ctrl ↵</span>
      <button class="btn-ghost" data-act="close-drawer">${back ? 'Voltar' : 'Cancelar'}</button>
      <button class="btn" data-act="save-entry">Salvar</button>
    </div>`);
  S.drawer.base = e;
  renderDateFields(e, st);
  $('#e-cli').addEventListener('input', cliHint); cliHint();
  renderSeriesBox();
}

/** Caixa de série: criar N faturas (lançamento novo) ou gerenciar a série existente. */
function renderSeriesBox() {
  const box = $('#seriesBox'); if (!box) return;
  const base = S.drawer.base || {};
  const fm = $('#entryForm'); const rec = fm.elements.recurrence.value;
  if (base.series_id) {
    const pend = pendingAfter(S.data.entries, base);
    box.innerHTML = `<div class="form-section">Série · fatura ${base.series_index} de ${base.series_total}</div>
      ${pend.length ? `<label class="toggle"><span>Aplicar valor, descrição e serviço às próximas<small>${pend.length} fatura(s) ainda não emitida(s) desta série</small></span><input type="checkbox" name="apply_future"></label>
      <button type="button" class="btn-ghost danger" data-act="cut-series">${ICONS.x} Cancelar as ${pend.length} próximas não emitidas</button>`
      : '<span class="hint">Nenhuma fatura futura pendente nesta série.</span>'}`;
    return;
  }
  if (rec === 'nenhuma') { box.innerHTML = ''; return; }
  const prev = box.querySelector('#e-qty')?.value;
  const qty = clampTotal(prev ?? 1, rec);
  const fut = box.querySelector('#e-fstage')?.value || 'previsto';
  box.innerHTML = `<div class="row2">
      <div class="field"><label for="e-qty">Total de faturas (com esta)</label><input id="e-qty" name="series_total" type="number" min="1" max="${SERIES_MAX[rec]}" value="${qty}"><span class="hint">1 = só esta · até ${SERIES_MAX[rec]} ${rec === 'mensal' ? 'meses' : 'anos'}</span></div>
      <div class="field"><label for="e-fstage">Futuras entram como</label><select id="e-fstage" name="future_stage"><option value="previsto" ${fut === 'previsto' ? 'selected' : ''}>Previsto</option><option value="a_faturar" ${fut === 'a_faturar' ? 'selected' : ''}>A faturar</option></select></div>
    </div><div id="seriesPrev" style="font-family:var(--mono);font-size:11px;color:var(--muted);line-height:1.6"></div>`;
  updateSeriesPreview();
}
function updateSeriesPreview() {
  const el = $('#seriesPrev'); if (!el) return;
  const fm = $('#entryForm'); const g = (n) => fm.elements[n]?.value?.trim() ?? '';
  const rec = g('recurrence'); const n = clampTotal(g('series_total'), rec);
  if (n < 2) { el.textContent = ''; return; }
  const amount = parseAmount(g('amount'));
  const first = { stage: S.drawer.stage, amount: Number.isFinite(amount) ? amount : 0, issued_date: g('issued_date') || null, expected_date: g('expected_date') || null };
  const sm = seriesSummary(first, n, rec);
  el.innerHTML = `▸ <b style="color:var(--cyan)">${sm.count} faturas</b> · ${esc(sm.from)} → ${esc(sm.to)} · total <b style="color:var(--text)">${esc(money(sm.sum, g('currency') || 'BRL'))}</b> · ${n - 1} futura(s) como ${g('future_stage') === 'a_faturar' ? 'A faturar' : 'Previsto'}`;
}
function renderDateFields(e, st) {
  const f = (name, label, val) => `<div class="field"><label for="d-${name}">${label}</label><input id="d-${name}" type="date" name="${name}" value="${esc(val || '')}"></div>`;
  let h = '';
  if (isOpen(st)) h = `<div class="row2">${f('expected_date', st === 'a_faturar' ? 'Faturar em' : 'Previsão de faturamento', e.expected_date)}<div class="field"><label for="d-prob">Probabilidade %</label><input id="d-prob" name="probability" type="number" min="0" max="100" value="${e.probability ?? stageById(st).prob}"></div></div>`;
  else if (st === 'perdido') h = f('expected_date', 'Data de referência', e.expected_date);
  else h = `<div class="row2">${f('issued_date', 'Emissão', e.issued_date)}${f('due_date', 'Vencimento', e.due_date)}</div>${st === 'pago' ? f('paid_date', 'Recebido em', e.paid_date) : ''}`;
  $('#dateFields').innerHTML = h;
}
function cliHint() {
  const v = $('#e-cli').value.trim();
  const found = S.data.clients.find((c) => norm(c.name) === norm(v));
  const hint = $('#cliHint');
  $('#newCliOrigin').style.display = v && !found ? '' : 'none';
  hint.className = 'hint' + (v && !found ? ' warn' : '');
  hint.textContent = v && !found ? 'Cliente novo: será cadastrado ao salvar.' : '';
}
function readEntryForm() {
  const fm = $('#entryForm'); const g = (n) => fm.elements[n]?.value?.trim() ?? '';
  const amount = parseAmount(g('amount'));
  const errs = [];
  if (!g('client') || g('client').length < 2) errs.push('Informe o cliente.');
  if (!Number.isFinite(amount) || amount <= 0) errs.push('Valor inválido.');
  if (amount >= 1e12) errs.push('Valor alto demais.');
  const st = S.drawer.stage;
  const out = {
    stage: st, amount, currency: g('currency') === 'USD' ? 'USD' : 'BRL', service_id: g('service_id') || null,
    description: g('description').slice(0, 240), invoice_number: g('invoice_number').slice(0, 40) || null,
    recurrence: ['nenhuma', 'mensal', 'anual'].includes(g('recurrence')) ? g('recurrence') : 'nenhuma',
    expected_date: g('expected_date') || null, issued_date: g('issued_date') || null, due_date: g('due_date') || null, paid_date: g('paid_date') || null,
    probability: isOpen(st) ? Math.max(0, Math.min(100, parseInt(g('probability') || stageById(st).prob, 10))) : stageById(st).prob,
  };
  for (const k of ['expected_date', 'issued_date', 'due_date', 'paid_date']) if (out[k] && !/^\d{4}-\d{2}-\d{2}$/.test(out[k])) errs.push('Data inválida.');
  if (out.issued_date && out.due_date && out.due_date < out.issued_date) errs.push('Vencimento antes da emissão.');
  const series = { total: clampTotal(g('series_total') || 1, out.recurrence), futureStage: g('future_stage') || 'previsto', applyFuture: !!fm.elements.apply_future?.checked };
  return { out, errs, clientName: g('client'), originId: g('origin_id') || null, series };
}
async function saveEntryFromForm() {
  const { out, errs, clientName, originId, series } = readEntryForm();
  if (errs.length) return toast(errs[0], 'err');
  try {
    let cl = S.data.clients.find((c) => norm(c.name) === norm(clientName));
    if (!cl) cl = await S.store.saveClient({ name: clientName, origin_id: originId });
    const base = S.drawer.base || {};
    const merged = applyFill({ ...base, ...out, client_id: cl.id });
    let msg;
    if (series.total > 1 && !base.series_id) {
      // série nova: primeira + futuras
      const rows = buildSeries(merged, series.total, out.recurrence, series.futureStage, uid());
      if (base.id) { await S.store.saveEntry(rows[0]); await S.store.saveEntries(rows.slice(1)); }
      else await S.store.saveEntries(rows);
      const sm = seriesSummary(merged, series.total, out.recurrence);
      msg = `${sm.count} faturas lançadas: ${cl.name} · ${sm.from} → ${sm.to}`;
    } else {
      const saved = await S.store.saveEntry(merged);
      msg = base.id ? 'Lançamento atualizado' : `Registrado: ${cl.name} · ${money(saved.amount, saved.currency)}`;
      if (base.series_id && series.applyFuture) {
        const n = await S.store.updateSeriesAfter(base.series_id, base.series_index, { amount: out.amount, currency: out.currency, description: out.description, service_id: out.service_id });
        msg += ` · ${n} próxima(s) reajustada(s)`;
      }
    }
    await reload(); renderAll(); backOrClose();
    toast(msg, 'ok');
  } catch (err) { toast(errMsg(err), 'err'); }
}
/** Completa datas obrigatórias pelo estágio sem sobrescrever o que o usuário digitou. */
function applyFill(e) {
  const filled = applyStageDefaults(e, e.stage);
  filled.probability = e.probability;
  if (e.stage === 'pago' && e.paid_date) filled.paid_date = e.paid_date;
  return filled;
}

const QUICK = { oportunidade: ['orcamento', 'Orçar'], orcamento: ['previsto', 'Fechar'], previsto: ['faturado', 'Faturar'], a_faturar: ['faturado', 'Faturar'], faturado: ['pago', 'Recebido'] };
const d2 = (s2) => { const d = parseISO(s2); return d ? `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getFullYear()).slice(2)}` : '—'; };

/** Ficha do cliente: aba Faturas (padrão quando há lançamentos) e aba Dados. */
function clientForm(c = {}, opts = {}) {
  const isNew = !c.id;
  const all = S.data.entries.filter((e) => e.client_id === c.id).sort((a, b) => (refDate(a) || 0) - (refDate(b) || 0));
  const tab = isNew ? 'dados' : (opts.tab || (all.length ? 'faturas' : 'dados'));
  const filter = opts.filter || 'all';
  S.drawer = { kind: 'client', id: c.id || null, base: c, tab, filter };
  const today = new Date(new Date().toDateString());
  const sum = (arr) => arr.reduce((a, e) => a + inDisp(e), 0);
  const emit = all.filter((e) => isRealized(e.stage)), paid = all.filter((e) => e.stage === 'pago');
  const open = all.filter((e) => e.stage === 'faturado'), late = open.filter((e) => isOverdue(e)), fut = all.filter((e) => isOpen(e.stage));
  const FIL = { all: ['Todas', all], receber: ['A receber', open], futuras: ['Futuras', fut], recebidas: ['Recebidas', paid] };
  const rows = FIL[filter][1];
  let marked = false;
  const row = (e) => {
    const d = refDate(e); let div = '';
    if (!marked && d && d > today) { marked = true; div = `<tr class="today"><td colspan="5"><span>hoje · ${d2(iso(today))}</span></td></tr>`; }
    const realized = isRealized(e.stage), overdue = isOverdue(e);
    const venc = e.stage === 'pago' ? `<span class="up">pago ${d2(e.paid_date)}</span>` : e.due_date ? `<span class="${overdue ? 'down' : ''}">${d2(e.due_date)}${overdue ? ' · vencida' : ''}</span>` : '<span class="muted">—</span>';
    const q = QUICK[e.stage];
    return div + `<tr class="clickrow" data-act="edit-entry" data-id="${esc(e.id)}" title="${esc(e.description || svcName(e.service_id))}">
      <td class="mono">${d2(iso(d || today))}<span class="sub-t">${realized ? 'emitida' : e.stage === 'perdido' ? 'perdido' : 'prevista'}</span></td>
      <td class="mono">${venc}</td>
      <td>${stgBadge(e.stage)}${e.series_id ? ` <span class="flag rec">${e.series_index}/${e.series_total}</span>` : ''} ${billFlags(e)}</td>
      <td class="r strong">${esc(money(e.amount, e.currency))}<span class="sub-t">${esc(svcName(e.service_id))}</span></td>
      <td class="r">${q ? `<button class="qbtn" style="--sc:var(--s-${q[0]})" data-act="move" data-id="${esc(e.id)}" data-to="${q[0]}" title="Marcar como ${esc(stageById(q[0]).label)}">${q[1]} ${ICONS.right.replace('<svg', '<svg width="10" height="10"')}</button>` : ''}</td></tr>`;
  };
  const faturas = `
    <div class="cli-sum">
      <div style="--kc:var(--s-faturado)"><h6>Emitido</h6><b>${esc(moneyS(sum(emit), S.display))}</b><small>${emit.length} fatura(s)</small></div>
      <div style="--kc:var(--s-pago)"><h6>Recebido</h6><b>${esc(moneyS(sum(paid), S.display))}</b><small>${paid.length} paga(s)</small></div>
      <div style="--kc:${late.length ? 'var(--neg)' : 'var(--s-a_faturar)'}"><h6>A receber</h6><b>${esc(moneyS(sum(open), S.display))}</b><small class="${late.length ? 'down' : ''}">${late.length ? `${esc(moneyS(sum(late), S.display))} vencido` : `${open.length} em aberto`}</small></div>
      <div style="--kc:var(--s-previsto)"><h6>Futuras</h6><b>${esc(moneyS(sum(fut), S.display))}</b><small>${fut.length} lançamento(s)</small></div>
    </div>
    <div class="toolbar" style="margin:12px 0 8px">${Object.entries(FIL).map(([k, [lb, arr]]) => `<button type="button" class="pill-f ${k === filter ? 'on' : ''}" data-act="cli-filter" data-f="${k}">${lb} · ${arr.length}</button>`).join('')}</div>
    ${rows.length ? `<div class="tbl-wrap"><table class="inv"><thead><tr><th>Data</th><th>Vencimento</th><th>Estágio</th><th class="r">Valor</th><th></th></tr></thead><tbody>${rows.map(row).join('')}</tbody></table></div>`
      : `<div class="empty">Nenhuma fatura neste filtro.</div>`}`;

  openDrawer(`
    <div class="drawer-h"><div style="min-width:0"><div class="code">${isNew ? 'NOVO CLIENTE' : esc(S.data.origins.find((o) => o.id === c.origin_id)?.name || 'CLIENTE').toUpperCase()}</div><h3 style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${isNew ? 'Novo cliente' : esc(c.name)}</h3></div>
      ${isNew ? '' : `<div class="seg" style="margin-left:auto" role="tablist"><button type="button" class="${tab === 'faturas' ? 'on' : ''}" data-act="cli-tab" data-tab="faturas">FATURAS · ${all.length}</button><button type="button" class="${tab === 'dados' ? 'on' : ''}" data-act="cli-tab" data-tab="dados">DADOS</button></div>`}
      <button class="icon-btn" data-act="close-all" aria-label="Fechar" ${isNew ? 'style="margin-left:auto"' : ''}>${ICONS.x}</button></div>
    <div class="drawer-b">
      <div id="paneFat" ${tab === 'faturas' ? '' : 'hidden'}>${isNew ? '' : faturas}</div>
      <form data-form="client" id="clientForm" novalidate ${tab === 'dados' ? '' : 'hidden'} style="display:flex;flex-direction:column;gap:13px">
        <div class="field"><label for="c-n">Nome / empresa</label><input id="c-n" name="name" required maxlength="120" value="${esc(c.name || '')}" ${isNew ? 'autofocus' : ''}></div>
        <div class="row2">
          <div class="field"><label for="c-o">Origem (localidade)</label><select id="c-o" name="origin_id"><option value="">—</option>${S.data.origins.map((o) => `<option value="${esc(o.id)}" ${o.id === c.origin_id ? 'selected' : ''}>${esc(o.name)}</option>`).join('')}</select></div>
          <div class="field"><label for="c-a">Canal de aquisição</label><input id="c-a" name="acquisition" list="dl-acq" maxlength="40" value="${esc(c.acquisition || '')}"><datalist id="dl-acq">${ACQ.map((a) => `<option value="${esc(a)}">`).join('')}</datalist></div>
        </div>
        <div class="form-section">Dados protegidos <span style="color:var(--pos)">· cifrados AES-256 no banco</span></div>
        <div class="row2">
          <div class="field"><label for="c-e">E-mail ${ICONS.lock.replace('<svg', '<svg width="10" height="10"')}</label><input id="c-e" name="email" type="email" maxlength="200" value="${esc(c.email || '')}"></div>
          <div class="field"><label for="c-p">Telefone / WhatsApp ${ICONS.lock.replace('<svg', '<svg width="10" height="10"')}</label><input id="c-p" name="phone" maxlength="40" value="${esc(c.phone || '')}"></div>
        </div>
        <div class="field"><label for="c-t">CPF / CNPJ / EIN ${ICONS.lock.replace('<svg', '<svg width="10" height="10"')}</label><input id="c-t" name="tax_id" maxlength="40" value="${esc(c.tax_id || '')}"></div>
        <div class="field"><label for="c-x">Notas ${ICONS.lock.replace('<svg', '<svg width="10" height="10"')}</label><textarea id="c-x" name="notes" maxlength="4000">${esc(c.notes || '')}</textarea></div>
        ${isNew ? '' : `<label class="toggle"><span>Arquivado<small>Some das listas e do terminal, mantém o histórico.</small></span><input type="checkbox" name="archived" ${c.archived ? 'checked' : ''}></label>`}
      </form>
    </div>
    <div class="drawer-f" id="footFat" ${tab === 'faturas' ? '' : 'hidden'}>
      <span class="sp"></span>
      <button class="btn-ghost" data-act="close-all">Fechar</button>
      <button class="btn" data-act="new-entry-for" data-name="${esc(c.name || '')}">${ICONS.plus} Lançar fatura</button>
    </div>
    <div class="drawer-f" id="footDados" ${tab === 'dados' ? '' : 'hidden'}>
      ${isNew ? '' : `<button class="btn-ghost danger" data-act="del-client">${ICONS.trash} Excluir</button>`}
      <span class="sp"></span>
      <button class="btn-ghost" data-act="close-all">Cancelar</button>
      <button class="btn" data-act="save-client">Salvar</button>
    </div>`, true);
  if (opts.scroll) { const b = $('#drawer .drawer-b'); if (b) b.scrollTop = opts.scroll; }
}
async function saveClientFromForm() {
  const fm = $('#clientForm'); const g = (n) => fm.elements[n]?.value?.trim() ?? '';
  const name = g('name');
  if (name.length < 2) return toast('Nome muito curto.', 'err');
  const email = g('email');
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return toast('E-mail inválido.', 'err');
  const dup = S.data.clients.find((c) => norm(c.name) === norm(name) && c.id !== S.drawer.id);
  if (dup) return toast('Já existe um cliente com esse nome.', 'err');
  try {
    const saved = await S.store.saveClient({ id: S.drawer.id, name, origin_id: g('origin_id') || null, acquisition: g('acquisition'), email, phone: g('phone'), tax_id: g('tax_id'), notes: g('notes'), archived: !!fm.elements.archived?.checked });
    const wasNew = !S.drawer.id;
    await reload(); renderAll(); toast('Cliente salvo', 'ok');
    const c = S.data.clients.find((x) => x.id === saved.id);
    if (c) clientForm(c, { tab: wasNew ? 'faturas' : 'dados' }); else closeDrawer();
  } catch (err) { toast(errMsg(err), 'err'); }
}

function helpDrawer() {
  S.drawer = { kind: 'help' };
  openDrawer(`<div class="drawer-h"><div><div class="code">MANUAL</div><h3>Terminal e atalhos</h3></div><button class="icon-btn" data-act="close-drawer" aria-label="Fechar">${ICONS.x}</button></div>
    <div class="drawer-b">
      <div class="form-section">Lançar em uma linha</div>
      <div style="font-size:12.5px;color:var(--muted);line-height:1.6">Escreva como você falaria. O terminal entende <b style="color:var(--text)">estágio</b>, <b style="color:var(--text)">valor</b>, <b style="color:var(--text)">moeda</b>, <b style="color:var(--text)">serviço</b>, <b style="color:var(--text)">cliente</b>, <b style="color:var(--text)">datas</b> e <b style="color:var(--text)">recorrência</b>, mostra a interpretação antes e grava no Enter.</div>
      ${COMMAND_EXAMPLES.map((x) => `<button class="tok" style="justify-content:flex-start;font-family:var(--mono)" data-act="try-cmd" data-cmd="${esc(x)}">▸ ${esc(x)}</button>`).join('')}
      <div class="form-section">Palavras que o terminal reconhece</div>
      <table><tbody>
        <tr><td class="mono">oportunidade · lead</td><td>${stgBadge('oportunidade')}</td></tr>
        <tr><td class="mono">orçamento · proposta</td><td>${stgBadge('orcamento')}</td></tr>
        <tr><td class="mono">previsto · fechado · contrato</td><td>${stgBadge('previsto')}</td></tr>
        <tr><td class="mono">a faturar · emitir</td><td>${stgBadge('a_faturar')}</td></tr>
        <tr><td class="mono">fatura · nf · faturado</td><td>${stgBadge('faturado')} (padrão)</td></tr>
        <tr><td class="mono">pago · recebido</td><td>${stgBadge('pago')}</td></tr>
        <tr><td class="mono">$ · usd · us$</td><td>valor em dólar</td></tr>
        <tr><td class="mono">vence 20/11 · prev 15/01</td><td>vencimento · previsão</td></tr>
        <tr><td class="mono">mensal · manutenção</td><td>recorrência mensal</td></tr>
        <tr><td class="mono">mensal 12x · anual 3x</td><td>lança a série inteira (esta + futuras)</td></tr>
        <tr><td class="mono">"texto entre aspas"</td><td>descrição</td></tr>
        <tr><td class="mono">clientes · fluxo · config</td><td>navegação</td></tr>
        <tr><td class="mono">bloquear · exportar</td><td>ações</td></tr>
      </tbody></table>
      <div class="form-section">Atalhos</div>
      <table><tbody>
        <tr><td><span class="kbd">Ctrl K</span> ou <span class="kbd">/</span></td><td>abrir o terminal</td></tr>
        <tr><td><span class="kbd">N</span></td><td>novo lançamento</td></tr>
        <tr><td><span class="kbd">Ctrl ↵</span></td><td>salvar formulário</td></tr>
        <tr><td><span class="kbd">Esc</span></td><td>fechar / limpar</td></tr>
        <tr><td><span class="kbd">?</span></td><td>este manual</td></tr>
      </tbody></table>
    </div>`);
}

/* =====================================================================
   TERMINAL
   ===================================================================== */
function cmdCtx() { return { services: S.data.services, origins: S.data.origins, clients: S.data.clients, baseCurrency: S.data.settings.base_currency }; }
function updateParse(text) {
  const box = $('#cmdParse');
  if (!text.trim()) { box.classList.remove('show'); S.parse = null; return; }
  const nav = isNavCommand(text);
  if (nav) {
    S.parse = { nav };
    box.innerHTML = `<div class="lbl"><b>COMANDO</b> ${nav.nav ? 'navegar para ' + esc(VIEW_META[nav.nav][0]) : esc({ lock: 'bloquear sessão', export: 'exportar CSV', new: 'novo lançamento', help: 'abrir manual' }[nav.action])} · Enter para executar</div>`;
    box.classList.add('show'); return;
  }
  const p = parseCommand(text, cmdCtx());
  S.parse = p;
  const tok = (k, v, cls = '') => `<span class="tok ${cls}"><em>${k}</em>${v}</span>`;
  const ready = p.amount && (p.client || p.newClient);
  box.innerHTML = `<div class="lbl"><b>INTERPRETAÇÃO</b> ${ready ? (p.newClient ? 'Enter abre a ficha para confirmar o cliente novo' : 'Enter grava direto') : 'faltam dados'}</div>
    <div class="tok-row">
      ${tok('estágio', stgBadge(p.stage))}
      ${p.amount ? tok('valor', esc(money(p.amount, p.currency))) : tok('valor', 'não informado', 'miss')}
      ${p.client ? tok('cliente', esc(p.client.name)) : p.newClient ? tok('cliente novo', esc(p.newClient), 'new') : tok('cliente', 'não informado', 'miss')}
      ${p.service ? tok('serviço', esc(p.service.name)) : tok('serviço', '—', 'miss')}
      ${p.origin ? tok('origem', esc(p.origin.name)) : ''}
      ${p.due_date ? tok('vence', esc(fmtDate(p.due_date, true))) : ''}${p.expected_date ? tok('previsão', esc(fmtDate(p.expected_date, true))) : ''}${p.paid_date ? tok('pago em', esc(fmtDate(p.paid_date, true))) : ''}
      ${p.recurrence !== 'nenhuma' ? tok('recorrência', esc(p.recurrence)) : ''}${p.seriesTotal > 1 ? tok('série', esc(`${p.seriesTotal} faturas · ${seriesSummary(toEntry(p), p.seriesTotal, p.recurrence).from} → ${seriesSummary(toEntry(p), p.seriesTotal, p.recurrence).to}`)) : ''}
      ${p.description ? tok('descrição', esc(p.description)) : ''}
    </div>`;
  box.classList.add('show');
}
async function runCommand(text) {
  if (!text.trim()) return;
  updateParse(text);
  const p = S.parse;
  const inp = $('#cmdIn');
  if (p?.nav) {
    const n = p.nav; inp.value = ''; updateParse('');
    if (n.nav) return go(n.nav);
    if (n.action === 'lock') return lockNow();
    if (n.action === 'export') return exportCSV();
    if (n.action === 'new') return entryForm();
    if (n.action === 'help') return helpDrawer();
  }
  if (!p.amount && !p.client && !p.newClient) return toast('Não entendi. Digite "ajuda" para ver exemplos.', 'err');
  const e = toEntry(p);
  if (!p.amount || !p.client) {
    inp.value = ''; updateParse('');
    return entryForm({ ...e, client_id: p.client?.id || null }, p.newClient || '');
  }
  try {
    const rows = p.seriesTotal > 1 ? buildSeries({ ...e, client_id: p.client.id }, p.seriesTotal, p.recurrence, 'previsto', uid()) : [{ ...e, client_id: p.client.id }];
    const saved = rows.length > 1 ? await S.store.saveEntries(rows) : [await S.store.saveEntry(rows[0])];
    inp.value = ''; updateParse('');
    await reload(); renderAll();
    const first = saved[0];
    const label = rows.length > 1 ? `${rows.length} faturas lançadas: ${p.client.name} · ${money(first.amount, first.currency)}/${p.recurrence === 'anual' ? 'ano' : 'mês'}` : `${stageById(first.stage).label}: ${p.client.name} · ${money(first.amount, first.currency)}`;
    toast(label, 'ok', { label: 'Desfazer', fn: async () => { for (const x of saved) await S.store.deleteEntry(x.id); await reload(); renderAll(); } });
  } catch (err) { toast(errMsg(err), 'err'); }
}

/* =====================================================================
   AÇÕES (delegação de eventos — sem handlers inline, compatível com CSP)
   ===================================================================== */
function go(view) { S.view = view; S.pop = null; renderAll(); window.scrollTo({ top: 0 }); }

/* =====================================================================
   COBRANÇA E NOTA FISCAL (Asaas)
   ===================================================================== */
const PAY_ST = { PENDING: ['AGUARDANDO PAGAMENTO', 'wait'], OVERDUE: ['VENCIDA', 'late'], RECEIVED: ['PAGA', 'ok'], CONFIRMED: ['PAGA', 'ok'], RECEIVED_IN_CASH: ['PAGA EM DINHEIRO', 'ok'],
  REFUNDED: ['ESTORNADA', 'late'], REFUND_REQUESTED: ['ESTORNO PEDIDO', 'late'], CHARGEBACK_REQUESTED: ['CHARGEBACK', 'late'], AWAITING_RISK_ANALYSIS: ['EM ANÁLISE', 'wait'], DELETED: ['REMOVIDA NO ASAAS', 'late'] };
function billFlags(e) {
  if (!e.payment_id && !e.nf_status) return '';
  let h = '';
  if (e.payment_id && e.stage !== 'pago') h += `<span class="flag pix" title="Cobrança Asaas enviada">${e.payment_status === 'OVERDUE' ? 'COBRANÇA VENCIDA' : 'COBRANÇA'}</span>`;
  if (e.nf_status === 'emitida') h += `<span class="flag ok" title="Nota fiscal ${esc(e.nf_number || '')}">NF ✓</span>`;
  else if (e.nf_status === 'agendada') h += '<span class="flag pix" title="Nota fiscal em processamento">NF …</span>';
  else if (e.nf_status === 'erro') h += '<span class="flag late" title="Nota fiscal com erro">NF !</span>';
  return h;
}
function waLink(phone, text) {
  let d = String(phone || '').replace(/\D/g, '');
  if (d.length === 10 || d.length === 11) d = '55' + d;
  if (d.length < 12 || d.length > 13) return '';
  return `https://wa.me/${d}?text=${encodeURIComponent(text)}`;
}
function billBox(e) {
  const cli = S.data.clients.find((c) => c.id === e.client_id);
  const demo = S.store.mode === 'demo';
  const btn = (op, label, cls = 'btn-ghost') => `<button type="button" class="${cls}" data-act="bill" data-op="${op}">${label}</button>`;
  let h = '';
  if (!e.payment_id) {
    if (e.currency !== 'BRL') h = '<div class="bill-note">Cobrança automática é só em reais. Para USD, mova para <b>Pago</b> quando o dinheiro cair.</div>';
    else if (e.stage === 'pago') h = '<div class="bill-note">Recebido fora do Asaas (baixa manual). A nota desta fatura sai pelo painel do Asaas.</div>';
    else if (e.stage === 'perdido') h = '<div class="bill-note">Lançamento perdido: sem cobrança.</div>';
    else if (!docOk(cli?.tax_id)) h = `<div class="bill-note">Para cobrar pelo Asaas, cadastre o CPF/CNPJ de <b>${esc(cli?.name || 'cliente')}</b>. ${cli ? `<button type="button" class="link" data-act="bill-doc" data-id="${esc(cli.id)}">Abrir cadastro</button>` : ''}</div>`;
    else h = `${btn('charge', `${ICONS.doc} Gerar cobrança Pix / boleto`, 'btn')}
      <div class="bill-note">O cliente escolhe Pix, boleto ou cartão. Quando pagar, a baixa e a nota fiscal saem sozinhas.</div>`;
  } else {
    const [pl, pk] = PAY_ST[e.payment_status] || [esc(e.payment_status || '—'), 'wait'];
    const url = e.payment_url && /^https:\/\//.test(e.payment_url) ? e.payment_url : '';
    const wa = url && e.stage !== 'pago' ? waLink(cli?.phone, `Olá! Segue o link para pagamento (${money(e.amount, e.currency)}${e.due_date ? ', vence ' + fmtDate(e.due_date) : ''}): ${url}`) : '';
    h += `<div class="bill-row"><span class="bflag ${pk}">${pl}</span><span class="mono faint">${esc(e.payment_id)}</span><span class="sp"></span>${btn('sync', `${ICONS.loop} Atualizar`, 'link')}</div>`;
    if (url && e.stage !== 'pago') h += `<div class="bill-link"><input id="payUrl" readonly value="${esc(url)}" aria-label="Link da fatura">
      <button type="button" class="icon-btn" data-act="bill-copy" title="Copiar link">${ICONS.copy}</button>
      <a class="icon-btn" href="${esc(url)}" target="_blank" rel="noopener noreferrer" title="Abrir fatura">${ICONS.eye}</a>
      ${wa ? `<a class="btn-ghost sm" href="${esc(wa)}" target="_blank" rel="noopener noreferrer">WhatsApp</a>` : ''}</div>`;
    if (e.stage === 'pago') {
      if (e.nf_status === 'emitida') h += `<div class="bill-row"><span class="bflag ok">NF ${esc(e.nf_number || 'EMITIDA')}</span>
        ${e.nf_pdf_url ? `<a class="link" href="${esc(e.nf_pdf_url)}" target="_blank" rel="noopener noreferrer">PDF</a>` : ''}${e.nf_xml_url ? `<a class="link" href="${esc(e.nf_xml_url)}" target="_blank" rel="noopener noreferrer">XML</a>` : ''}</div>`;
      else if (e.nf_status === 'agendada') h += '<div class="bill-row"><span class="bflag wait">NF PROCESSANDO</span><span class="bill-note">A prefeitura devolve o número em alguns minutos.</span></div>';
      else if (e.nf_status === 'cancelada') h += '<div class="bill-row"><span class="bflag late">NF CANCELADA</span></div>';
      else if (e.nf_status === 'erro') h += `<div class="bill-row"><span class="bflag late">NF COM ERRO</span><span class="sp"></span>${btn('nf', 'Tentar de novo')}</div><div class="bill-err">${esc(e.nf_error || '')}</div>`;
      else h += `<div class="bill-row"><span class="bill-note">${S.data.settings.nf_auto === false ? 'NF automática desligada.' : 'Nota fiscal ainda não solicitada.'}</span><span class="sp"></span>${btn('nf', `${ICONS.doc} Emitir NF`)}</div>`;
    } else {
      h += `<div class="bill-note">${S.data.settings.nf_auto === false ? 'Ao pagar, a baixa é automática (NF automática desligada).' : 'Ao pagar, a baixa e a nota fiscal saem automaticamente.'}</div>
        <div class="bill-row">${demo ? btn('simulate', `${ICONS.check} Simular pagamento (demo)`) : ''}<span class="sp"></span>${btn('cancel', 'Cancelar cobrança', 'btn-ghost danger sm')}</div>`;
    }
  }
  return `<div class="bill" id="billBox"><div class="form-section">Cobrança e nota fiscal <span class="faint">· Asaas</span></div>${h}</div>`;
}
async function billAction(el) {
  const op = el.dataset.op, id = S.drawer?.kind === 'entry' ? S.drawer.id : null;
  if (!id) return;
  if (op === 'cancel' && !(await ask('Cancelar a cobrança no Asaas? O link enviado ao cliente deixa de funcionar.'))) return;
  if (op === 'charge') {
    const e = S.data.entries.find((x) => x.id === id);
    if (!(await ask(`Gerar cobrança de ${money(e.amount, e.currency)} para ${cliName(e.client_id)} no Asaas? O lançamento passa para Faturado.`))) return;
  }
  document.querySelectorAll('#billBox [data-act="bill"]').forEach((b) => { b.disabled = true; });
  el.classList.add('busy');
  try {
    const r = await S.store.billing(op, id);
    await reload(); renderAll(); refreshEntryDrawer(true);
    if (r?.message) toast(r.message, 'ok');
  } catch (err) {
    toast(errMsg(err), 'err');
    try { await reload(); renderAll(); refreshEntryDrawer(true); } catch { /* mantém a tela */ }
  }
}
/** Lançamento aberto mudou no banco (webhook/ação): redesenha preservando o caminho de volta. */
function refreshEntryDrawer(force = false) {
  if (S.drawer?.kind !== 'entry' || !S.drawer.id) { refreshClientDrawer(); return; }
  const e = S.data.entries.find((x) => x.id === S.drawer.id);
  const b = S.drawer.base || {};
  if (!e) return;
  const changed = force || ['stage', 'paid_date', 'due_date', ...BILL_KEYS].some((k) => (e[k] ?? null) !== (b[k] ?? null));
  if (!changed) return;
  const sc = drawerScroll();
  entryForm(e, '', S.drawer.returnTo);
  const body = $('#drawer .drawer-b'); if (body) body.scrollTop = sc;
}
/** Avisa quando o webhook dá baixa ou a NF sai, mesmo com o app em outra tela. */
function billingNews(before) {
  for (const e of S.data.entries) {
    const o = before.get(e.id); if (!o) continue;
    if (e.stage === 'pago' && o.stage !== 'pago' && e.payment_id) toast(`Pagamento recebido · ${cliName(e.client_id)} · ${money(e.amount, e.currency)}`, 'ok');
    if (e.nf_status === 'emitida' && o.nf_status !== 'emitida') toast(`Nota fiscal ${e.nf_number || ''} emitida · ${cliName(e.client_id)}`, 'ok');
    if (e.nf_status === 'erro' && o.nf_status !== 'erro') toast(`Nota fiscal com erro · ${cliName(e.client_id)}: abra o lançamento`, 'err');
  }
}
function nfPanel(st, admin, demo) {
  const hook = demo ? 'https://SEU-PROJETO.supabase.co/functions/v1/asaas-webhook' : `${String(S.store.url || '').replace(/\/+$/, '')}/functions/v1/asaas-webhook`;
  const extra = st.nf_taxes_extra && Object.keys(st.nf_taxes_extra).length ? JSON.stringify(st.nf_taxes_extra) : '';
  return `<form class="panel" data-form="nf">
      <div class="panel-head"><h2><span class="code">NF</span>Cobrança e nota fiscal</h2><span class="note">Asaas · NFS-e</span></div>
      <label class="toggle"><span>Emitir NF automaticamente quando o cliente pagar<small>Sem isso, a baixa continua automática e a NF fica num botão.</small></span><input type="checkbox" name="nf_auto" ${st.nf_auto !== false ? 'checked' : ''} ${admin ? '' : 'disabled'}></label>
      <div class="row2">
        <div class="field"><label for="n1">Código do serviço</label><input id="n1" name="nf_service_code" maxlength="40" placeholder="ex.: 01.07" value="${esc(st.nf_service_code || '')}"><span class="hint">Item da lista de serviços (LC 116) ou código nacional. Sua contabilidade informa.</span></div>
        <div class="field"><label for="n2">Alíquota ISS (%)</label><input id="n2" name="nf_iss_rate" inputmode="decimal" value="${esc(String(st.nf_iss_rate ?? 0).replace('.', ','))}"><span class="hint">No Simples, a da sua faixa.</span></div>
      </div>
      <div class="field"><label for="n3">Descrição do serviço municipal</label><input id="n3" name="nf_service_name" maxlength="250" placeholder="ex.: Suporte técnico, manutenção e outros serviços em TI" value="${esc(st.nf_service_name || '')}"></div>
      <div class="field"><label for="n4">Texto padrão da nota (opcional)</label><input id="n4" name="nf_description" maxlength="1000" placeholder="vazio = serviço + descrição do lançamento" value="${esc(st.nf_description || '')}"></div>
      <div class="field"><label for="n5">Observações (opcional)</label><input id="n5" name="nf_observations" maxlength="1000" placeholder="vazio = “Documento emitido por ME/EPP optante pelo Simples Nacional.”" value="${esc(st.nf_observations || '')}"></div>
      <details class="adv"><summary>Reforma tributária (obrigatório a partir de 01/01/2027)</summary><div class="inner">
        <div class="field"><label for="n6">Campos extras de impostos (JSON)</label><textarea id="n6" name="nf_taxes_extra" maxlength="2000" placeholder='{"nbsCode":"…","taxSituationCode":"…","taxClassificationCode":"…","operationIndicatorCode":"…"}'>${esc(extra)}</textarea><span class="hint">Códigos NBS e de classificação do IBS/CBS. Peça à contabilidade.</span></div>
      </div></details>
      <div class="field"><span class="lb">URL do webhook (cole no Asaas → Integrações → Webhooks)</span>
        <div class="bill-link"><input readonly value="${esc(hook)}" aria-label="URL do webhook"><button type="button" class="icon-btn" data-act="copy-text" data-text="${esc(hook)}" title="Copiar">${ICONS.copy}</button></div>
        <span class="hint">A chave do Asaas e o token do webhook ficam só no servidor (Supabase → Edge Functions → Secrets).</span></div>
      <button class="btn" type="submit" ${admin ? '' : 'disabled'}>Salvar nota fiscal</button>
    </form>`;
}

const ACT = {
  nav: (el) => go(el.dataset.view),
  pop: (el) => { S.pop = S.pop === el.dataset.pop ? null : el.dataset.pop; renderTop(); },
  'set-period': (el) => { S.f.period = el.dataset.id; S.pop = null; renderAll(); },
  'toggle-service': (el) => { toggleSet(S.f.services, el.dataset.id); renderAll(); },
  'toggle-origin': (el) => { toggleSet(S.f.origins, el.dataset.id); renderAll(); },
  'clear-services': () => { S.f.services.clear(); S.pop = null; renderAll(); },
  'clear-origins': () => { S.f.origins.clear(); S.pop = null; renderAll(); },
  'clear-filters': () => { S.f.services.clear(); S.f.origins.clear(); S.f.period = 'ano'; renderAll(); },
  display: (el) => { S.display = el.dataset.cur; renderAll(); },
  'new-entry': () => entryForm(),
  'new-entry-for': (el) => entryForm({}, el.dataset.name, S.drawer?.kind === 'client' && S.drawer.id ? { id: S.drawer.id, tab: 'faturas', filter: S.drawer.filter, scroll: drawerScroll() } : null),
  'edit-entry': (el, ev) => {
    if (ev.target.closest('[data-act="move"],[data-act="dup-entry"]')) return;
    const e = S.data.entries.find((x) => x.id === (el.dataset.id)); if (!e) return;
    const from = S.drawer?.kind === 'client' && S.drawer.id ? { id: S.drawer.id, tab: 'faturas', filter: S.drawer.filter, scroll: drawerScroll() } : (S.drawer?.kind === 'entry' ? S.drawer.returnTo : null);
    entryForm(e, '', from);
  },
  'cli-tab': (el) => {
    const t = el.dataset.tab; S.drawer.tab = t;
    $('#paneFat').hidden = t !== 'faturas'; $('#clientForm').hidden = t !== 'dados';
    $('#footFat').hidden = t !== 'faturas'; $('#footDados').hidden = t !== 'dados';
    document.querySelectorAll('[data-act="cli-tab"]').forEach((b) => b.classList.toggle('on', b.dataset.tab === t));
  },
  'cli-filter': (el) => { const c = S.data.clients.find((x) => x.id === S.drawer.id); if (c) clientForm(c, { tab: 'faturas', filter: el.dataset.f }); },
  'close-all': () => closeDrawer(),
  'dup-entry': (el) => {
    const e = S.data.entries.find((x) => x.id === el.dataset.id); if (!e) return;
    const { id, created_at, updated_at, invoice_number, series_id, series_index, series_total, ...rest } = e;
    BILL_KEYS.forEach((k) => delete rest[k]);
    entryForm({ ...rest, paid_date: null, stage: rest.stage === 'pago' ? 'faturado' : rest.stage }); toast('Cópia aberta — ajuste e salve');
  },
  bill: (el) => billAction(el),
  'bill-copy': async () => {
    const u = $('#payUrl')?.value; if (!u) return;
    try { await navigator.clipboard.writeText(u); toast('Link da fatura copiado', 'ok'); } catch { $('#payUrl').select(); toast('Selecionado: Ctrl+C para copiar'); }
  },
  'bill-doc': (el) => { const c = S.data.clients.find((x) => x.id === el.dataset.id); if (c) clientForm(c, { tab: 'dados' }); },
  'copy-text': async (el) => { try { await navigator.clipboard.writeText(el.dataset.text); toast('Copiado', 'ok'); } catch { toast(el.dataset.text); } },
  move: (el) => moveEntry(el.dataset.id, el.dataset.to),
  'open-stage': (el) => { S.list = { ...S.list, stage: el.dataset.stage, special: null }; go(['oportunidade', 'orcamento', 'previsto', 'a_faturar', 'faturado', 'pago'].includes(el.dataset.stage) ? 'fluxo' : 'lancamentos'); },
  'list-stage': (el) => { S.list.stage = el.dataset.stage; S.list.special = null; if (S.view !== 'lancamentos') go('lancamentos'); else renderView(); },
  'list-special': (el) => { S.list.special = S.list.special === el.dataset.v ? null : el.dataset.v; renderView(); },
  sort: (el) => { const k = el.dataset.k; S.list.dir = S.list.sort === k ? -S.list.dir : -1; S.list.sort = k; renderView(); },
  alert: (el) => {
    const [kind, v] = el.dataset.go.split(':');
    if (kind === 'filter') { S.list.special = v; S.list.stage = 'all'; go('lancamentos'); }
    if (kind === 'stage') { S.list.stage = v; S.list.special = null; go('lancamentos'); }
    if (kind === 'view') go(v);
  },
  export: () => exportCSV(),
  'pick-stage': (el) => {
    const st = el.dataset.stage; S.drawer.stage = st;
    document.querySelectorAll('.stage-pick button').forEach((b) => b.classList.toggle('on', b.dataset.stage === st));
    const fm = $('#entryForm'); const cur = {};
    ['expected_date', 'issued_date', 'due_date', 'paid_date'].forEach((k) => { if (fm.elements[k]) cur[k] = fm.elements[k].value; });
    renderDateFields(applyStageDefaults({ ...S.drawer.base, ...Object.fromEntries(Object.entries(cur).filter(([, v]) => v)) }, st), st);
    updateSeriesPreview();
  },
  'save-entry': () => saveEntryFromForm(),
  'del-entry': async () => {
    if (!(await ask('Excluir este lançamento? A auditoria mantém o registro da exclusão.'))) return;
    try { await S.store.deleteEntry(S.drawer.id); await reload(); renderAll(); backOrClose(); toast('Lançamento excluído', 'ok'); } catch (err) { toast(errMsg(err), 'err'); }
  },
  'cut-series': async () => {
    const b = S.drawer.base; const pend = pendingAfter(S.data.entries, b);
    if (!(await ask(`Cancelar as ${pend.length} próximas faturas não emitidas desta série? A série passa a terminar na ${b.series_index}ª.`))) return;
    try { const n = await S.store.cutSeriesAfter(b.series_id, b.series_index); await reload(); renderAll(); backOrClose(); toast(`${n} fatura(s) futura(s) cancelada(s)`, 'ok'); }
    catch (err) { toast(errMsg(err), 'err'); }
  },
  'new-client': () => clientForm(),
  'edit-client': (el) => { const c = S.data.clients.find((x) => x.id === el.dataset.id); if (c) clientForm(c); },
  'save-client': () => saveClientFromForm(),
  'del-client': async () => {
    if (!(await ask('Excluir este cliente? Só é possível se ele não tiver lançamentos.'))) return;
    try { await S.store.deleteClient(S.drawer.id); closeDrawer(); await reload(); renderAll(); toast('Cliente excluído', 'ok'); }
    catch (err) { toast(/foreign|restrict|lançamentos|23503/i.test(err.message + err.code) ? 'Cliente tem lançamentos: arquive em vez de excluir.' : errMsg(err), 'err'); }
  },
  'toggle-archived': (el) => { S.showArchived = el.checked; renderView(); },
  'close-drawer': () => backOrClose(),
  help: () => helpDrawer(),
  'try-cmd': (el) => { closeDrawer(); const i = $('#cmdIn'); i.value = el.dataset.cmd; updateParse(i.value); i.focus(); },
  lock: () => lockNow(),
  logout: async () => { teardown(); await S.store.signOut(); renderGate('login'); },
  'logout-all': async () => { if (!(await ask('Encerrar a sessão em todos os dispositivos?'))) return; teardown(); await S.store.signOut('global'); renderGate('login'); },
  'unlock-demo': () => { renderShell(); armIdle(); },
  'brand-reset': async () => {
    const def = { brand_name: 'PANÓPTICO', brand_tagline: 'Controle de clientes e faturas', brand_owner: 'Sua empresa', logo_url: null, color_accent: '#FD5917', color_primary: '#00C0FF' };
    try { await S.store.saveSettings(def); await reload(); renderAll(); toast('Identidade AF restaurada', 'ok'); } catch (err) { toast(errMsg(err), 'err'); }
  },
  'toggle-svc-active': async (el) => {
    const s = S.data.services.find((x) => x.id === el.dataset.id); if (!s) return;
    try { await S.store.saveService({ ...s, active: s.active === false }); await reload(); renderAll(); } catch (err) { toast(errMsg(err), 'err'); }
  },
  'mfa-status': async () => mfaPanel(),
  'mfa-enroll': async () => mfaEnroll($('#mfaBox')),
  'mfa-enroll-gate': async () => mfaEnroll($('#enrollBox'), true),
  'mfa-confirm': async (el) => {
    const code = $('#mfaCode').value.trim();
    try { await S.store.mfaVerify(el.dataset.id, code); toast('2FA ativado', 'ok'); S.aal = 'aal2'; if (el.dataset.gate) return enterApp(); renderSide(); mfaPanel(); }
    catch { toast('Código inválido', 'err'); }
  },
  'mfa-remove': async (el) => {
    if (!(await ask('Remover este autenticador? Se o 2FA for obrigatório, você perderá o acesso aos dados até cadastrar outro.'))) return;
    try { await S.store.mfaUnenroll(el.dataset.id); toast('Autenticador removido', 'ok'); mfaPanel(); } catch (err) { toast(errMsg(err), 'err'); }
  },
};
const toggleSet = (set, v) => (set.has(v) ? set.delete(v) : set.add(v));

async function mfaPanel() {
  const box = $('#mfaBox'); if (!box) return;
  try {
    const fs = (await S.store.factors()).filter((f) => f.status === 'verified');
    box.innerHTML = `<span class="lb">Autenticador (TOTP)</span>` + (fs.length
      ? fs.map((f) => `<div class="toggle"><span>${ICONS.shield.replace('<svg', '<svg width="13" height="13"')} ${esc(f.friendly_name || 'Autenticador')}<small>ativo desde ${esc(fmtDate(f.created_at?.slice(0, 10), true))}</small></span><button type="button" class="btn-ghost danger" data-act="mfa-remove" data-id="${esc(f.id)}">Remover</button></div>`).join('')
      : `<span class="hint warn">Nenhum autenticador ativo.</span><button type="button" class="btn-ghost" data-act="mfa-enroll">${ICONS.shield} Ativar 2FA</button>`);
  } catch (err) { toast(errMsg(err), 'err'); }
}
async function mfaEnroll(box, gate = false) {
  try {
    const d = await S.store.mfaEnroll();
    const qr = /^data:image\/svg\+xml/.test(d.totp.qr_code) ? d.totp.qr_code : '';
    box.innerHTML = `<span class="lb">Escaneie no Google Authenticator / 1Password / Authy</span>
      ${qr ? `<div class="qr"><img alt="QR code do autenticador" src="${esc(qr)}"></div>` : ''}
      <span class="hint mono" style="word-break:break-all">Chave manual: ${esc(d.totp.secret)}</span>
      <input id="mfaCode" class="otp" inputmode="numeric" maxlength="6" placeholder="000000" autocomplete="one-time-code" style="background:var(--panel);border:1px solid var(--border);border-radius:5px;padding:9px;color:var(--text)">
      <button type="button" class="btn" data-act="mfa-confirm" data-id="${esc(d.id)}" ${gate ? 'data-gate="1"' : ''}>Confirmar código</button>`;
    $('#mfaCode').focus();
  } catch (err) { toast(errMsg(err), 'err'); }
}

/* formulários */
async function onSubmit(form) {
  const k = form.dataset.form;
  if (k === 'login') return onLogin(form);
  if (k === 'mfa') return onMfa(form);
  const g = (n) => form.elements[n]?.value?.trim() ?? '';
  try {
    if (k === 'brand') {
      const logo = g('logo_url');
      if (logo && !/^https:\/\/[^\s"'<>]+$/.test(logo)) return toast('A logo precisa ser uma URL https://', 'err');
      await S.store.saveSettings({ brand_name: g('brand_name').slice(0, 40) || 'PANÓPTICO', brand_tagline: g('brand_tagline').slice(0, 80), brand_owner: g('brand_owner').slice(0, 80), logo_url: logo || null, color_accent: g('color_accent'), color_primary: g('color_primary') });
    } else if (k === 'finance') {
      const fxv = parseAmount(g('fx_usd_brl')), tgt = parseAmount(g('annual_target') || '0');
      if (!(fxv > 0 && fxv < 100)) return toast('Câmbio inválido.', 'err');
      if (!(tgt >= 0)) return toast('Meta inválida.', 'err');
      await S.store.saveSettings({ base_currency: g('base_currency') === 'USD' ? 'USD' : 'BRL', fx_usd_brl: fxv, annual_target: tgt || 0 });
    } else if (k === 'security') {
      const m = parseInt(g('idle_lock_minutes'), 10);
      if (!(m >= 2 && m <= 240)) return toast('Bloqueio entre 2 e 240 minutos.', 'err');
      const req = form.elements.require_mfa.checked;
      if (req && S.store.mode !== 'demo') {
        const fs = (await S.store.factors()).filter((f) => f.status === 'verified');
        if (!fs.length) return toast('Ative seu autenticador antes de exigir 2FA (senão você se tranca para fora).', 'err');
      }
      await S.store.saveSettings({ idle_lock_minutes: m, require_mfa: req });
      armIdle();
    } else if (k === 'nf') {
      const iss = parseAmount(g('nf_iss_rate') || '0');
      if (!(iss >= 0 && iss <= 10)) return toast('Alíquota de ISS entre 0 e 10%.', 'err');
      const code = g('nf_service_code'), name = g('nf_service_name');
      if (code && !/^[0-9A-Za-z.\-/ ]{1,40}$/.test(code)) return toast('Código do serviço inválido.', 'err');
      let extra = {};
      const rawX = g('nf_taxes_extra');
      if (rawX) {
        try { extra = JSON.parse(rawX); } catch { return toast('Campos da reforma: JSON inválido.', 'err'); }
        if (!extra || typeof extra !== 'object' || Array.isArray(extra) || rawX.length > 2000 || Object.values(extra).some((v) => v && typeof v === 'object')) return toast('Campos da reforma: use um objeto simples {"campo":"valor"}.', 'err');
      }
      await S.store.saveSettings({ nf_auto: form.elements.nf_auto.checked, nf_service_code: code.slice(0, 40) || null, nf_service_name: name.slice(0, 250) || null,
        nf_iss_rate: iss, nf_description: g('nf_description').slice(0, 1000) || null, nf_observations: g('nf_observations').slice(0, 1000) || null, nf_taxes_extra: extra });
    } else if (k === 'add-service') {
      await S.store.saveService({ name: g('name').slice(0, 60), keywords: norm(g('keywords')).slice(0, 200) });
    } else if (k === 'add-origin') {
      await S.store.saveOrigin({ name: g('name').slice(0, 60), country: ['BR', 'US', 'PT', 'OUTRO'].includes(g('country')) ? g('country') : 'BR' });
    } else return;
    await reload(); renderAll(); toast('Salvo', 'ok');
  } catch (err) { toast(errMsg(err), 'err'); }
}

/* =====================================================================
   UI helpers
   ===================================================================== */
function toast(msg, kind = '', action = null) {
  const t = document.createElement('div');
  t.className = 'toast ' + kind; t.setAttribute('role', 'status');
  t.innerHTML = `<span>${esc(msg)}</span>${action ? `<button>${esc(action.label)}</button>` : ''}`;
  if (action) t.querySelector('button').addEventListener('click', async () => { t.remove(); try { await action.fn(); } catch (err) { toast(errMsg(err), 'err'); } });
  $('#toasts').appendChild(t);
  setTimeout(() => t.remove(), action ? 6500 : 3200);
}
function ask(msg) {
  return new Promise((res) => {
    const d = document.createElement('div');
    d.className = 'scrim show'; d.style.zIndex = 150; d.style.display = 'flex'; d.style.alignItems = 'center'; d.style.justifyContent = 'center';
    d.innerHTML = `<div class="gate-card" role="alertdialog" aria-modal="true" style="width:min(380px,92vw)"><div style="font-size:13.5px;margin-bottom:16px">${esc(msg)}</div>
      <div style="display:flex;gap:8px;justify-content:flex-end"><button class="btn-ghost" data-r="0">Cancelar</button><button class="btn" data-r="1">Confirmar</button></div></div>`;
    d.addEventListener('click', (ev) => { const b = ev.target.closest('[data-r]'); if (b || ev.target === d) { d.remove(); res(b?.dataset.r === '1'); } });
    document.body.appendChild(d); d.querySelector('[data-r="1"]').focus();
  });
}
function errMsg(err) {
  const m = String(err?.message || err);
  if (/JWT|session|not authenticated|28000/i.test(m)) return 'Sessão expirada. Entre novamente.';
  if (/42501|Acesso negado|permission/i.test(m)) return 'Sem permissão para esta ação.';
  if (/duplicate|unique|23505/i.test(m)) return 'Já existe um item com esse nome.';
  if (/series_(id|index|total)/i.test(m) && /column|schema|PGRST204/i.test(m + (err?.code || ''))) return 'Falta rodar a migração de séries no Supabase (supabase/migrations/20261109000000_series.sql).';
  if (/function was not found|Failed to send a request to the Edge Function|NOT_FOUND/i.test(m)) return 'Cobrança ainda não ativada: publique as funções do Supabase (docs/COBRANCA-NF.md).';
  if (/(payment|nf)_[a-z]+/i.test(m) && /column|schema|PGRST204|42703/i.test(m + (err?.code || ''))) return 'Falta rodar a migração de cobrança no Supabase (supabase/migrations/20261203000000_cobranca_nf.sql).';
  if (/Failed to fetch|NetworkError/i.test(m)) return 'Sem conexão. Nada foi salvo.';
  return m.slice(0, 160);
}

/* =====================================================================
   LISTENERS GLOBAIS
   ===================================================================== */
document.addEventListener('click', (ev) => {
  if (ev.target.id === 'scrim') return closeDrawer();
  const el = ev.target.closest('[data-act]');
  if (S.pop && !ev.target.closest('.pop') && !(el && el.dataset.act === 'pop')) { S.pop = null; renderTop(); }
  if (!el || el.disabled) return;
  const fn = ACT[el.dataset.act];
  if (fn) { if (el.tagName === 'A' || (el.tagName === 'BUTTON' && el.type === 'submit')) ev.preventDefault(); fn(el, ev); }
});
document.addEventListener('submit', (ev) => { ev.preventDefault(); onSubmit(ev.target); });
document.addEventListener('change', (ev) => { if (ev.target.closest?.('#entryForm')) { if (ev.target.name === 'recurrence') renderSeriesBox(); else updateSeriesPreview(); } });
document.addEventListener('input', (ev) => {
  if (ev.target.id === 'lq') { S.list.q = ev.target.value; debouncedList(); }
  if (ev.target.id === 'cq') { S.cq = ev.target.value; debouncedCli(); }
  if (ev.target.closest?.('#entryForm')) {
    if (ev.target.name === 'recurrence') renderSeriesBox(); else updateSeriesPreview();
  }
  if (ev.target.dataset.live) {
    const v = ev.target.value; ev.target.nextElementSibling.textContent = v;
    applyBrand({ ...S.data.settings, [ev.target.dataset.live === 'accent' ? 'color_accent' : 'color_primary']: v });
  }
});
const keepFocus = (id, fn) => () => { const el = $('#' + id); const pos = el?.selectionStart; fn(); const n = $('#' + id); if (n) { n.focus(); try { n.setSelectionRange(pos, pos); } catch { /* */ } } };
const debouncedList = debounce(keepFocus('lq', renderView), 160);
const debouncedCli = debounce(keepFocus('cq', renderView), 160);
document.addEventListener('keydown', (ev) => {
  const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName);
  if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'k') { ev.preventDefault(); $('#cmdIn')?.focus(); return; }
  if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter' && S.drawer) { ev.preventDefault(); if (S.drawer.kind === 'entry') saveEntryFromForm(); if (S.drawer.kind === 'client' && S.drawer.tab === 'dados') saveClientFromForm(); return; }
  if (ev.key === 'Escape') { if (S.drawer) backOrClose(); else if (S.pop) { S.pop = null; renderTop(); } return; }
  if (typing || !$('#view')) return;
  if (ev.key === '/') { ev.preventDefault(); $('#cmdIn')?.focus(); }
  else if (ev.key === 'n' || ev.key === 'N') { ev.preventDefault(); entryForm(); }
  else if (ev.key === '?') helpDrawer();
  else if (ev.key === 'Enter' && ev.target.closest?.('.card')) entryForm(S.data.entries.find((x) => x.id === ev.target.dataset.id));
});
init().catch((e) => { console.error(e); renderGate('error', e.message); });
