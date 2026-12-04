// Renderizadores SVG — derivados da skill executive-bi-dashboard (MIT) + radar e conduíte.
// Todo texto passa por esc(). Cores vêm dos tokens CSS (white-label em tempo real).
import { esc, css, money, moneyS } from './util.js';

export const ICONS = {
  grid: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="2" y="2" width="5" height="5" rx="1"/><rect x="9" y="2" width="5" height="5" rx="1"/><rect x="2" y="9" width="5" height="5" rx="1"/><rect x="9" y="9" width="5" height="5" rx="1"/></svg>',
  flow: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="1.8" y="2.5" width="3.4" height="11" rx="1"/><rect x="6.3" y="2.5" width="3.4" height="7" rx="1"/><rect x="10.8" y="2.5" width="3.4" height="9" rx="1"/></svg>',
  rows: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M3 4h10M3 8h10M3 12h6"/></svg>',
  users: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="6" cy="5.5" r="2.5"/><path d="M1.8 13.5c.5-2.4 2.2-3.6 4.2-3.6s3.7 1.2 4.2 3.6"/><path d="M10.5 3.2a2.4 2.4 0 0 1 0 4.6M12 10.2c1.2.5 2 1.6 2.3 3.3"/></svg>',
  eye: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8z"/><circle cx="8" cy="8" r="2.2"/></svg>',
  cog: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="8" cy="8" r="2.2"/><path d="M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M3.4 12.6l1.4-1.4M11.2 4.8l1.4-1.4"/></svg>',
  plus: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2"><path d="M8 3v10M3 8h10"/></svg>',
  x: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 4l8 8M12 4l-8 8"/></svg>',
  right: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M6 3.5 10.5 8 6 12.5"/></svg>',
  left: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M10 3.5 5.5 8l4.5 4.5"/></svg>',
  edit: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M10.8 2.7l2.5 2.5L6 12.5H3.5V10z"/></svg>',
  trash: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 9h5.8l.6-9"/></svg>',
  copy: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="5" y="5" width="8.5" height="8.5" rx="1.5"/><path d="M3 10.5V3.5A1 1 0 0 1 4 2.5h6.5"/></svg>',
  search: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6"><circle cx="7" cy="7" r="4.5"/><path d="M10.5 10.5 14 14"/></svg>',
  download: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M8 2.5v8M4.5 7 8 10.5 11.5 7M3 13.5h10"/></svg>',
  lock: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="3" y="7" width="10" height="7" rx="1.5"/><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2"/></svg>',
  shield: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M8 1.8 13 3.8v4c0 3-2.2 5.3-5 6.4-2.8-1.1-5-3.4-5-6.4v-4z"/><path d="M5.8 8.2 7.4 9.8l3-3.2"/></svg>',
  logout: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M6 2.5H3.5v11H6M10 5l3 3-3 3M13 8H6"/></svg>',
  dot: '<svg viewBox="0 0 16 16" fill="none"><circle cx="8" cy="8" r="5.5" stroke="currentColor" stroke-width="1.6"/><circle cx="8" cy="8" r="2" fill="currentColor"/></svg>',
  trend: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M2 11.5l3.5-4 3 2.5 5-6"/><path d="M10 4h3.5V7.5"/></svg>',
  star: '<svg viewBox="0 0 16 16" fill="currentColor"><path d="M8 1.8l1.9 3.9 4.3.6-3.1 3 .7 4.2L8 11.5l-3.8 2 .7-4.2-3.1-3 4.3-.6z"/></svg>',
  doc: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="3" y="2" width="10" height="12" rx="1.5"/><path d="M5.5 5.5h5M5.5 8h5M5.5 10.5h3"/></svg>',
  check: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7"><circle cx="8" cy="8" r="5.5"/><path d="M5.5 8.2l1.8 1.8 3.2-3.8"/></svg>',
  warn: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M8 2.5 14 13H2z"/><path d="M8 6.5v3M8 11.5v.1"/></svg>',
  clock: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="8" cy="8" r="5.5"/><path d="M8 5v3.2l2 1.3"/></svg>',
  loop: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M12.5 6.5A4.6 4.6 0 0 0 4 5.2M3.5 9.5A4.6 4.6 0 0 0 12 10.8"/><path d="M4 2.6v2.8h2.8M12 13.4v-2.8H9.2"/></svg>',
  term: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M3 4.5 6.5 8 3 11.5M8 12h5"/></svg>',
};

const COLORS = () => ({
  accent: css('accent'), blue: css('blue'), cyan: css('cyan'), amber: css('amber'), violet: css('violet'),
  pos: css('pos'), neg: css('neg'), faint: css('faint'), muted: css('muted'), border: css('border'),
  panel2: css('panel-2'), barA: css('bar-a'), barB: css('bar-b'), text: css('text'),
});
export const CAT = ['accent', 'cyan', 'blue', 'amber', 'violet', 'faint'];
export const stageColor = (id) => `var(--s-${id})`;

/** Anel (skill): stroke-dasharray. */
export function gaugeSVG(p, color, text) {
  const C = COLORS();
  const v = Math.max(0, Math.min(100, Number(p) || 0));
  const r = 22, cx = 27, cy = 27, circ = 2 * Math.PI * r, off = circ * (1 - v / 100);
  return `<svg class="gauge" width="54" height="54" viewBox="0 0 54 54" aria-hidden="true">
    <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${C.panel2}" stroke-width="6"/>
    <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${color}" stroke-width="6" stroke-linecap="round"
      stroke-dasharray="${circ}" stroke-dashoffset="${off}" transform="rotate(-90 ${cx} ${cy})"/>
    <text x="${cx}" y="${cy + 4}" text-anchor="middle" font-size="11" font-weight="800" fill="${C.text}">${esc(text)}</text></svg>`;
}

function niceMax(v) {
  if (v <= 0) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  const n = v / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p;
}

/** Barras horizontais (skill) com pílula de valor e % dentro. */
export function hbarsSVG(rows, cur, { onClickAttr } = {}) {
  const C = COLORS();
  if (!rows.length) return `<div class="empty">Sem faturamento no recorte.<br><b>Lance uma fatura</b> para ver o ranking.</div>`;
  const tot = rows.reduce((a, r) => a + r.value, 0);
  const max = niceMax(Math.max(...rows.map((r) => r.value), 1));
  const w = 560, rowH = 40, pad = 6, lw = 128, bw = w - lw - 92;
  const h = rows.length * rowH + 26;
  let s = `<svg viewBox="0 0 ${w} ${h}" style="width:100%;height:auto" role="img" aria-label="Receita por serviço">
    <defs><linearGradient id="gBar" x1="0" x2="1"><stop offset="0" stop-color="${C.barA}"/><stop offset="1" stop-color="${C.barB}"/></linearGradient></defs>`;
  rows.forEach((r, i) => {
    const y = i * rowH + pad, bh = 19, bl = Math.max(2, bw * r.value / max);
    const share = tot ? Math.round(r.value / tot * 100) : 0;
    const label = r.label.length > 17 ? r.label.slice(0, 16) + '…' : r.label;
    s += `<g ${onClickAttr ? onClickAttr(r) : ''} style="cursor:${onClickAttr ? 'pointer' : 'default'}">`;
    s += `<text x="0" y="${y + 14}" font-size="12.5" fill="${C.text}" font-weight="600">${esc(label)}</text>`;
    s += `<rect x="${lw}" y="${y}" width="${bw}" height="${bh}" rx="3" fill="${C.panel2}"/>`;
    s += `<rect x="${lw}" y="${y}" width="${bl}" height="${bh}" rx="3" fill="url(#gBar)"/>`;
    if (bl > 38) s += `<text x="${lw + bl - 7}" y="${y + 13.5}" text-anchor="end" font-size="10.5" font-weight="700" fill="#06283D">${share}%</text>`;
    s += `<rect x="${lw + bl + 6}" y="${y}" width="80" height="${bh}" rx="3" fill="${C.panel2}"/>`;
    s += `<text x="${lw + bl + 46}" y="${y + 13.5}" text-anchor="middle" font-size="10.5" font-weight="700" fill="${C.text}">${esc(money(r.value, cur, true))}</text>`;
    if (r.pipe > 0) s += `<text x="${lw}" y="${y + 31}" font-size="9.5" fill="${C.muted}">+ ${esc(money(r.pipe, cur, true))} em pipeline</text>`;
    s += `</g>`;
  });
  [0, .25, .5, .75, 1].forEach((t) => {
    s += `<text x="${lw + bw * t}" y="${h - 4}" text-anchor="middle" font-size="9.5" fill="${C.muted}">${esc(money(max * t, cur, true))}</text>`;
  });
  return s + '</svg>';
}

/** Rosca (skill) com legenda lateral. */
export function donutHTML(slices, center, cur) {
  const C = COLORS();
  if (!slices.length) return `<div class="empty">Sem receita realizada no recorte.</div>`;
  const cx = 88, cy = 88, R = 78, r = 50; let a0 = -Math.PI / 2;
  const tot = slices.reduce((s, x) => s + x.value, 0);
  const col = (i, sl) => (sl.id === '__rest' ? C.faint : C[CAT[i % 5]]);
  let s = `<svg width="176" height="176" viewBox="0 0 176 176" style="flex:none" role="img" aria-label="Concentração de receita">`;
  if (slices.length === 1) {
    s += `<circle cx="${cx}" cy="${cy}" r="${(R + r) / 2}" fill="none" stroke="${col(0, slices[0])}" stroke-width="${R - r}"/>`;
  } else slices.forEach((sl, i) => {
    const a1 = a0 + 2 * Math.PI * sl.value / tot, gap = .025;
    const p = (a, rr) => [cx + rr * Math.cos(a), cy + rr * Math.sin(a)];
    const [x0, y0] = p(a0 + gap, R), [x1, y1] = p(a1 - gap, R), [x2, y2] = p(a1 - gap, r), [x3, y3] = p(a0 + gap, r);
    const big = (a1 - a0) > Math.PI ? 1 : 0;
    s += `<path d="M${x0} ${y0} A${R} ${R} 0 ${big} 1 ${x1} ${y1} L${x2} ${y2} A${r} ${r} 0 ${big} 0 ${x3} ${y3} Z" fill="${col(i, sl)}"/>`;
    a0 = a1;
  });
  s += `<text x="${cx}" y="${cy - 5}" text-anchor="middle" font-size="21" font-weight="800" fill="${C.text}">${esc(center.value)}</text>`;
  s += `<text x="${cx}" y="${cy + 12}" text-anchor="middle" font-size="9" font-weight="800" fill="${C.accent}" letter-spacing=".1em">${esc(center.label)}</text>`;
  s += `<text x="${cx}" y="${cy + 25}" text-anchor="middle" font-size="9" fill="${C.muted}">${esc(center.sub)}</text></svg>`;
  s += `<div class="legend-col" style="flex:1">` + slices.map((sl, i) => {
    const share = tot ? Math.round(sl.value / tot * 100) : 0;
    return `<div class="row"><i class="cat-dot" style="background:${col(i, sl)}"></i><span title="${esc(sl.label)}">${esc(sl.label)}</span>
      <b style="color:${i === 0 ? C.accent : C.text}">${share}%</b></div>`;
  }).join('') + `<div class="row" style="color:var(--faint);font-size:11px">Total <b style="color:var(--muted)">${esc(money(tot, cur, true))}</b></div></div>`;
  return `<div style="display:flex;gap:16px;align-items:center">${s}</div>`;
}

/** Colunas 100% empilhadas (skill). cols: [{label, values|null}] */
export function stackHTML(series, cols) {
  const C = COLORS();
  const w = 440, h = 236, padL = 38, padB = 26, top = 8, cw = 40;
  const n = cols.length, gap = (w - padL - n * cw) / (n + 1);
  let s = `<svg viewBox="0 0 ${w} ${h}" style="width:100%;height:auto" role="img" aria-label="Saúde de cobrança por mês">`;
  [0, 25, 50, 75, 100].forEach((t) => {
    const y = h - padB - (h - padB - top) * t / 100;
    s += `<line x1="${padL}" y1="${y}" x2="${w - 6}" y2="${y}" stroke="${C.border}"/>`;
    s += `<text x="${padL - 7}" y="${y + 3.5}" text-anchor="end" font-size="9.5" fill="${C.muted}">${t}%</text>`;
  });
  cols.forEach((col, i) => {
    const x = padL + gap + (cw + gap) * i; let acc = 0;
    if (!col.values) {
      s += `<rect x="${x}" y="${top}" width="${cw}" height="${h - padB - top}" rx="2.5" fill="none" stroke="${C.border}" stroke-dasharray="3 4"/>`;
      s += `<text x="${x + cw / 2}" y="${(h - padB + top) / 2}" text-anchor="middle" font-size="9" fill="${C.faint}">—</text>`;
    } else col.values.forEach((v, j) => {
      if (!v) return;
      const hh = (h - padB - top) * v / 100, y = h - padB - (h - padB - top) * (acc + v) / 100;
      const fill = C[series[j].color];
      s += `<rect x="${x}" y="${y}" width="${cw}" height="${Math.max(hh - 1.5, 1)}" rx="2.5" fill="${fill}"/>`;
      if (v >= 12) s += `<text x="${x + cw / 2}" y="${y + hh / 2 + 3.5}" text-anchor="middle" font-size="10" font-weight="700" fill="${['cyan', 'pos', 'amber'].includes(series[j].color) ? '#06283D' : '#fff'}">${v}%</text>`;
      acc += v;
    });
    s += `<text x="${x + cw / 2}" y="${h - 9}" text-anchor="middle" font-size="10" fill="${C.muted}">${esc(col.label)}</text>`;
  });
  s += '</svg><div class="legend">' + [...series].reverse().map((se) => `<span><i style="background:${C[se.color]}"></i>${esc(se.name)}</span>`).join('') + '</div>';
  return s;
}

/** Linha/área (skill) + trecho projetado tracejado. */
export function lineSVG(L, cur) {
  const C = COLORS();
  const all = [...L.real, ...L.forecast];
  const yMax = niceMax(Math.max(...all, 1) * 1.12);
  const w = 480, h = 262, padL = 62, padB = 26, top = 28;
  const n = L.labels.length;
  const X = (i) => padL + (w - padL - 16) * i / (n - 1);
  const Y = (v) => h - padB - (h - padB - top) * v / yMax;
  let s = `<svg viewBox="0 0 ${w} ${h}" style="width:100%;height:auto" role="img" aria-label="Faturamento mensal e projeção">
    <defs><linearGradient id="gArea" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${C.accent}" stop-opacity=".42"/><stop offset="1" stop-color="${C.accent}" stop-opacity="0"/></linearGradient></defs>`;
  for (let i = 0; i <= 4; i++) {
    const y = h - padB - (h - padB - top) * i / 4;
    s += `<line x1="${padL}" y1="${y}" x2="${w - 10}" y2="${y}" stroke="${C.border}"/>`;
    s += `<text x="${padL - 6}" y="${y + 3.5}" text-anchor="end" font-size="9.5" fill="${C.muted}">${esc(money(yMax * i / 4, cur, true))}</text>`;
  }
  const nr = L.real.length;
  // zona de projeção
  s += `<rect x="${X(nr - 1)}" y="${top - 8}" width="${X(n - 1) - X(nr - 1) + 8}" height="${h - padB - top + 8}" fill="${C.cyan}" opacity=".04"/>`;
  s += `<text x="${(X(nr - 1) + X(n - 1)) / 2}" y="${top - 12}" text-anchor="middle" font-size="9" font-family="JetBrains Mono, monospace" fill="${C.cyan}" letter-spacing=".1em">PROJEÇÃO</text>`;
  const pts = L.real.map((v, i) => `${X(i)},${Y(v)}`).join(' ');
  s += `<polygon points="${X(0)},${h - padB} ${pts} ${X(nr - 1)},${h - padB}" fill="url(#gArea)"/>`;
  s += `<polyline points="${pts}" fill="none" stroke="${C.accent}" stroke-width="2.5" stroke-linejoin="round"/>`;
  const fpts = L.forecast.map((v, i) => `${X(nr - 1 + i)},${Y(v)}`).join(' ');
  s += `<polyline points="${fpts}" fill="none" stroke="${C.cyan}" stroke-width="2" stroke-dasharray="5 5" stroke-linejoin="round"/>`;
  L.forecast.slice(1).forEach((v, i) => { s += `<circle cx="${X(nr + i)}" cy="${Y(v)}" r="3.5" fill="${C.panel2}" stroke="${C.cyan}" stroke-width="1.8"><title>${esc(L.labels[nr + i])}: ${esc(money(v, cur))} (projeção)</title></circle>`; });
  let peak = 0; L.real.forEach((v, i) => { if (v > L.real[peak]) peak = i; });
  L.real.forEach((v, i) => {
    s += `<circle cx="${X(i)}" cy="${Y(v)}" r="4" fill="${i === nr - 1 ? C.pos : '#fff'}" stroke="${C.accent}" stroke-width="2"><title>${esc(L.labels[i])}: ${esc(money(v, cur))}</title></circle>`;
  });
  if (L.real[peak] > 0) {
    const txt = 'PICO ' + money(L.real[peak], cur, true);
    const bw = Math.max(74, txt.length * 6.4);
    const bx = Math.max(padL, Math.min(X(peak) - bw / 2, w - bw - 6)), by = Math.max(2, Y(L.real[peak]) - 28);
    s += `<rect x="${bx}" y="${by}" width="${bw}" height="19" rx="3" fill="${C.pos}"/>`;
    s += `<text x="${bx + bw / 2}" y="${by + 13}" text-anchor="middle" font-size="10" font-weight="800" fill="#06283D">${esc(txt)}</text>`;
  }
  L.labels.forEach((lb, i) => {
    s += `<text x="${X(i)}" y="${h - 8}" text-anchor="middle" font-size="9" font-weight="${i === nr - 1 ? '800' : '400'}" fill="${i === nr - 1 ? C.accent : i >= nr ? C.cyan : C.muted}">${esc(lb)}</text>`;
  });
  return s + '</svg>';
}

/** Radar de origens: cada localidade é um sinal; tamanho = receita; distância do centro = ranking. */
export function radarHTML(rows, cur, activeSet) {
  const C = COLORS();
  if (!rows.length) return `<div class="empty">Nenhum sinal captado.<br><b>Cadastre clientes com origem.</b></div>`;
  const S = 200, c = S / 2, R = 88;
  const max = Math.max(...rows.map((r) => r.value + r.pipe), 1);
  let s = `<svg width="${S}" height="${S}" viewBox="0 0 ${S} ${S}" role="img" aria-label="Radar de origens">
    <defs><linearGradient id="gSweep" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="${C.cyan}" stop-opacity="0"/><stop offset="1" stop-color="${C.cyan}" stop-opacity=".35"/></linearGradient></defs>`;
  [1, .72, .44, .16].forEach((k) => { s += `<circle cx="${c}" cy="${c}" r="${R * k}" fill="none" stroke="${C.border}" stroke-width="1"/>`; });
  s += `<line x1="${c - R}" y1="${c}" x2="${c + R}" y2="${c}" stroke="${C.border}"/><line x1="${c}" y1="${c - R}" x2="${c}" y2="${c + R}" stroke="${C.border}"/>`;
  s += `<g class="sweep"><path d="M${c} ${c} L${c + R} ${c} A${R} ${R} 0 0 0 ${c + R * Math.cos(-0.6)} ${c + R * Math.sin(-0.6)} Z" fill="url(#gSweep)"/><line x1="${c}" y1="${c}" x2="${c + R}" y2="${c}" stroke="${C.cyan}" stroke-width="1.2" opacity=".8"/></g>`;
  const n = rows.length;
  rows.forEach((r, i) => {
    const ang = -Math.PI / 2 + (2 * Math.PI * i) / n + (n > 1 ? 0.35 : 0);
    const dist = n === 1 ? R * 0.35 : R * (0.28 + 0.62 * (i / (n - 1)));
    const x = c + dist * Math.cos(ang), y = c + dist * Math.sin(ang);
    const size = 4 + 9 * Math.sqrt((r.value + r.pipe) / max);
    const col = r.country === 'US' ? C.accent : r.country === 'BR' ? C.cyan : C.violet;
    const dim = activeSet.size && !activeSet.has(r.id) ? ' dim' : '';
    s += `<g class="blip${dim}" data-act="toggle-origin" data-id="${esc(r.id)}" tabindex="0" role="button" aria-label="Filtrar ${esc(r.label)}">
      <circle class="ping" cx="${x}" cy="${y}" r="${size}" fill="none" stroke="${col}" stroke-width="1" style="animation-delay:${(i * 0.37) % 2.4}s"/>
      <circle class="core" cx="${x}" cy="${y}" r="${size}" fill="${col}" fill-opacity=".85"><title>${esc(r.label)} · ${esc(money(r.value, cur))} realizado · ${esc(money(r.pipe, cur))} em aberto</title></circle>
      <text x="${x}" y="${y - size - 4}" text-anchor="middle" font-size="9" font-weight="700" fill="${C.text}">${esc(r.label.split(' - ')[0].slice(0, 12))}</text></g>`;
  });
  s += `<circle cx="${c}" cy="${c}" r="3" fill="${C.cyan}"/></svg>`;
  const list = `<div class="legend-col" style="flex:1">` + rows.slice(0, 7).map((r) => {
    const col = r.country === 'US' ? 'var(--accent)' : r.country === 'BR' ? 'var(--cyan)' : 'var(--violet)';
    const on = activeSet.has(r.id);
    return `<div class="row" data-act="toggle-origin" data-id="${esc(r.id)}" style="cursor:pointer${on ? ';color:var(--cyan)' : ''}"><i class="cat-dot" style="background:${col}"></i><span title="${esc(r.label)}">${esc(r.label)}</span>
      <b>${esc(money(r.value, cur, true))}</b></div>`;
  }).join('') + `<div class="row" style="font-size:10.5px;color:var(--faint);font-family:var(--mono);gap:6px"><i class="cat-dot" style="background:var(--cyan)"></i>BR <i class="cat-dot" style="background:var(--accent);margin-left:6px"></i>EUA <i class="cat-dot" style="background:var(--violet);margin-left:6px"></i>outros</div></div>`;
  return `<div class="radar-wrap">${s}${list}</div>`;
}

/** Conduíte: o funil como um cano de energia entre estágios. */
const NODE_HINT = { oportunidade: 'em prospecção', orcamento: 'aguardando resposta', previsto: 'fechado, sem fatura', a_faturar: 'pronto para emitir', faturado: 'emitido, a receber', pago: 'liquidado' };
export function conduitHTML(nodes, cur) {
  return `<div class="conduit-track">` + nodes.map((n, i) => `
    <button class="node" style="--nc:${stageColor(n.id)}" data-act="open-stage" data-stage="${n.id}" title="Ver ${esc(n.label)} no fluxo">
      <span class="bar"></span>
      <div class="nm">${String(i + 1).padStart(2, '0')} · ${esc(n.short)}</div>
      <div class="nv">${esc(moneyS(n.value, cur))}</div>
      <div class="nc">${n.count} ${n.count === 1 ? 'item' : 'itens'} · ${NODE_HINT[n.id] || ''}</div>
      ${i < nodes.length - 1 ? `<span class="pipe"><svg width="22" height="12" viewBox="0 0 22 12"><line class="flow" x1="0" y1="6" x2="22" y2="6" style="stroke:${stageColor(nodes[i + 1].id)}" stroke-width="2"/><path d="M16 2 21 6 16 10" fill="none" style="stroke:${stageColor(nodes[i + 1].id)}" stroke-width="1.6"/></svg></span>` : ''}
    </button>`).join('') + `</div>`;
}
