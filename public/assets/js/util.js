// Utilidades puras: escape, datas, moeda, normalização.

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '`': '&#96;' };
/** Escapa QUALQUER dado antes de ir para innerHTML (anti-XSS). */
export const esc = (s) => String(s ?? '').replace(/[&<>"'`]/g, (c) => ESC[c]);

/** Normaliza para busca: sem acento, minúsculo. */
export const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

export const uid = () => (crypto.randomUUID ? crypto.randomUUID()
  : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
      const r = crypto.getRandomValues(new Uint8Array(1))[0] % 16;
      return (c === 'x' ? r : (r & 3) | 8).toString(16);
    }));

export const pad = (n) => String(n).padStart(2, '0');
export const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const todayISO = () => iso(new Date());
export const parseISO = (s) => (s ? new Date(String(s).slice(0, 10) + 'T00:00:00') : null);
export const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
export const daysBetween = (a, b) => Math.round((b - a) / 864e5);
export const MONTHS = ['JAN', 'FEV', 'MAR', 'ABR', 'MAI', 'JUN', 'JUL', 'AGO', 'SET', 'OUT', 'NOV', 'DEZ'];
export const MONTHS_FULL = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

export function fmtDate(s, withYear = false) {
  const d = parseISO(s);
  if (!d) return '—';
  return withYear ? `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}` : `${pad(d.getDate())}/${pad(d.getMonth() + 1)}`;
}
export function fmtDateTime(ts) {
  const d = new Date(ts);
  if (isNaN(d)) return '—';
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

const fmtCache = new Map();
function nf(cur, compact) {
  const k = cur + compact;
  if (!fmtCache.has(k)) {
    fmtCache.set(k, new Intl.NumberFormat(cur === 'USD' ? 'en-US' : 'pt-BR', {
      style: 'currency', currency: cur,
      notation: compact ? 'compact' : 'standard',
      maximumFractionDigits: compact ? 1 : 2, minimumFractionDigits: compact ? 0 : 2,
    }));
  }
  return fmtCache.get(k);
}
/** Formata valor monetário. compact → "R$ 12,5 mil". */
export const money = (v, cur = 'BRL', compact = false) => nf(cur, compact).format(Number(v) || 0);
/** Formato adaptativo p/ espaços estreitos: ≥1 mi compacto; ≥10 mil sem centavos. */
export function moneyS(v, cur = 'BRL') {
  const a = Math.abs(Number(v) || 0);
  if (a >= 1e6) return money(v, cur, true);
  if (a >= 1e4) {
    const k = cur + 'int';
    if (!fmtCache.has(k)) fmtCache.set(k, new Intl.NumberFormat(cur === 'USD' ? 'en-US' : 'pt-BR', { style: 'currency', currency: cur, maximumFractionDigits: 0 }));
    return fmtCache.get(k).format(Number(v) || 0);
  }
  return money(v, cur);
}
export const pct = (v, d = 0) => `${(Number(v) || 0).toFixed(d).replace('.', ',')}%`;

/** Converte valor para a moeda base usando o câmbio da operação. */
export function toBase(amount, cur, base, fx) {
  const a = Number(amount) || 0;
  if (cur === base) return a;
  if (cur === 'USD' && base === 'BRL') return a * fx;
  if (cur === 'BRL' && base === 'USD') return a / fx;
  return a;
}

/** Interpreta números escritos à brasileira ou americana: 1.500,50 | 1,500.50 | 2k | 1,5k */
export function parseAmount(raw) {
  let s = String(raw).toLowerCase().replace(/[^\d.,k]/g, '');
  let mult = 1;
  if (s.endsWith('k')) { mult = 1000; s = s.slice(0, -1); }
  if (!s) return NaN;
  const lc = s.lastIndexOf(','), ld = s.lastIndexOf('.');
  if (lc > -1 && ld > -1) {
    s = lc > ld ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  } else if (lc > -1) {
    const dec = s.length - lc - 1;
    s = dec === 3 && mult === 1 ? s.replace(/,/g, '') : s.replace(/\./g, '').replace(',', '.');
  } else if (ld > -1) {
    const dec = s.length - ld - 1;
    if (dec === 3 && mult === 1 && (s.match(/\./g) || []).length >= 1) s = s.replace(/\./g, '');
  }
  const n = parseFloat(s) * mult;
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : NaN;
}

export function debounce(fn, ms) {
  let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

/** Distribui percentuais inteiros que somam exatamente 100 (maior resto). */
export function pct100(values) {
  const tot = values.reduce((a, b) => a + b, 0);
  if (!tot) return values.map(() => 0);
  const raw = values.map((v) => (v / tot) * 100);
  const fl = raw.map(Math.floor);
  let rest = 100 - fl.reduce((a, b) => a + b, 0);
  raw.map((r, i) => [r - fl[i], i]).sort((a, b) => b[0] - a[0]).forEach(([, i]) => { if (rest > 0) { fl[i]++; rest--; } });
  return fl;
}

export function titleCase(s) {
  const small = new Set(['de', 'da', 'do', 'das', 'dos', 'e', 'of', 'and']);
  return String(s).trim().split(/\s+/).map((w, i) => (i > 0 && small.has(w.toLowerCase()) ? w.toLowerCase() : w.charAt(0).toUpperCase() + w.slice(1))).join(' ');
}

/** Lê token CSS em tempo real (white-label troca as cores). */
export const css = (n) => getComputedStyle(document.documentElement).getPropertyValue('--' + n).trim();

export function downloadFile(name, content, type = 'text/csv;charset=utf-8') {
  const blob = new Blob([content], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
/** CSV seguro contra injeção de fórmula no Excel (=, +, -, @). */
export function csvCell(v) {
  let s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[";\n,]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Checagem leve de CPF (11) ou CNPJ (14) com dígitos verificadores. O servidor revalida. */
export function docOk(raw) {
  const d = String(raw ?? '').replace(/\D/g, '');
  if (!(d.length === 11 || d.length === 14) || /^(\d)\1+$/.test(d)) return false;
  const calc = (w) => { const s = w.reduce((a, x, i) => a + Number(d[i]) * x, 0) % 11; return s < 2 ? 0 : 11 - s; };
  if (d.length === 11) return calc([10, 9, 8, 7, 6, 5, 4, 3, 2]) === +d[9] && calc([11, 10, 9, 8, 7, 6, 5, 4, 3, 2]) === +d[10];
  return calc([5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]) === +d[12] && calc([6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]) === +d[13];
}
