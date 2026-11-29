/** Canvas line-chart drawing: axes with nice ticks, unit-aware scaling, log scale, hover read-out. */
import { AU, DAY, YEAR } from '../../physics/constants';
import type { Units } from '../../app/store';
import type { Quantity, Series } from '../../app/telemetry';

const SUP: Record<string, string> = { '-': '⁻', '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹' };
export const sup = (n: number): string => String(n).split('').map((c) => SUP[c] ?? c).join('');

export interface AxisUnit { factor: number; label: string }

/** Display unit for the time axis, from the span being shown. */
export function timeUnit(span: number, u: Units): AxisUnit {
  if (u.system === 'si') return { factor: 1, label: 's' };
  const a = Math.abs(span);
  if (a < 300) return { factor: 1, label: 's' };
  if (a < 3 * 3600) return { factor: 60, label: 'min' };
  if (a < 3 * DAY) return { factor: 3600, label: 'h' };
  if (a < 3 * YEAR) return { factor: DAY, label: 'd' };
  if (a < 3e3 * YEAR) return { factor: YEAR, label: 'yr' };
  if (a < 3e6 * YEAR) return { factor: 1e3 * YEAR, label: 'kyr' };
  return { factor: 1e6 * YEAR, label: 'Myr' };
}

/** Display unit for a value axis, from the quantity and the largest magnitude shown. */
export function valueUnit(q: Quantity, maxAbs: number, u: Units): AxisUnit {
  switch (q) {
    case 'length':
      if (u.system === 'si') return maxAbs >= 1e4 ? { factor: 1e3, label: 'km' } : { factor: 1, label: 'm' };
      if (maxAbs >= 0.01 * AU) return { factor: AU, label: 'AU' };
      return maxAbs >= 1e3 ? { factor: 1e3, label: 'km' } : { factor: 1, label: 'm' };
    case 'angle': return { factor: Math.PI / 180, label: '°' };
    case 'time':
      if (u.system === 'si') return { factor: 1, label: 's' };
      return maxAbs >= 2 * YEAR ? { factor: YEAR, label: 'yr' } : maxAbs >= 2 * DAY ? { factor: DAY, label: 'd' } : maxAbs >= 7200 ? { factor: 3600, label: 'h' } : { factor: 1, label: 's' };
    case 'speed': return u.system !== 'si' && maxAbs >= 1e3 ? { factor: 1e3, label: 'km/s' } : { factor: 1, label: 'm/s' };
    case 'energy': return { factor: 1, label: 'J' };
    case 'momentum': return { factor: 1, label: 'kg·m/s' };
    default: return { factor: 1, label: '' };
  }
}

export function niceTicks(lo: number, hi: number, target: number): { ticks: number[]; step: number } {
  const span = hi - lo;
  if (!(span > 0) || !Number.isFinite(span)) return { ticks: [lo], step: 1 };
  const raw = span / Math.max(1, target);
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const n = raw / mag;
  const step = (n < 1.5 ? 1 : n < 3.5 ? 2 : n < 7.5 ? 5 : 10) * mag;
  const ticks: number[] = [];
  const first = Math.ceil(lo / step - 1e-9) * step;
  for (let v = first; v <= hi + step * 1e-9 && ticks.length < 50; v += step) ticks.push(Math.abs(v) < step * 1e-9 ? 0 : v);
  return { ticks, step };
}

function tickLabel(v: number, step: number): string {
  const decimals = Math.max(0, Math.min(10, -Math.floor(Math.log10(step) + 1e-9)));
  return v.toFixed(decimals).replace('-', '−');
}

export interface ChartStyle { colors: string[]; grid: string; text: string; axis: string; ref: string }
export const CHART_STYLE: ChartStyle = {
  colors: ['#6cc7ff', '#ffb454', '#e6eaf0', '#6fdc9a'],
  grid: 'rgba(255,255,255,0.06)', text: '#7b8696', axis: 'rgba(255,255,255,0.16)', ref: '#ffb454',
};

export interface DrawOptions {
  series: Series;
  quantity: Quantity;
  log: boolean;
  units: Units;
  /** Hover position in CSS px (canvas coordinates), or null. */
  hoverX: number | null;
  /** Optional straight reference line value(t) = intercept + slope (t − t0), in SI, drawn dashed. */
  fit?: { slope: number; intercept: number } | null;
  channelColors?: string[];
}

export interface DrawResult {
  /** Hover read-out, if the pointer is over data. */
  hover: { t: number; values: number[]; x: number } | null;
  yUnit: string;
  xUnit: string;
}

const LOG_FLOOR = 1e-17;

/** Draw the chart into a canvas of CSS size w×h (already scaled for the device pixel ratio). */
export function drawChart(ctx: CanvasRenderingContext2D, w: number, h: number, o: DrawOptions): DrawResult {
  const st = CHART_STYLE;
  const s = o.series;
  ctx.clearRect(0, 0, w, h);
  ctx.font = '10px ui-monospace, "SF Mono", "Cascadia Mono", Menlo, Consolas, monospace';
  ctx.textBaseline = 'middle';
  const nCh = s.channels.length;
  const out: DrawResult = { hover: null, yUnit: '', xUnit: '' };
  if (s.len < 2) {
    ctx.fillStyle = st.text; ctx.textAlign = 'center';
    ctx.fillText(s.len === 0 ? 'no data yet' : 'collecting…', w / 2, h / 2);
    return out;
  }
  const t0 = s.firstT, t1 = s.lastT;
  // Value range.
  let lo = Infinity, hi = -Infinity, maxAbs = 0;
  const tr = (v: number) => (o.log ? Math.log10(Math.max(Math.abs(v), LOG_FLOOR)) : v);
  for (let c = 0; c < nCh; c++) for (let i = 0; i < s.len; i++) {
    const raw = s.v(i, c);
    if (!Number.isFinite(raw)) continue;
    const v = tr(raw);
    if (v < lo) lo = v; if (v > hi) hi = v;
    if (Math.abs(raw) > maxAbs) maxAbs = Math.abs(raw);
  }
  if (!Number.isFinite(lo)) { lo = 0; hi = 1; }
  let unit: AxisUnit = { factor: 1, label: '' };
  let pow = 0;
  if (o.log) {
    lo = Math.floor(lo - 0.15); hi = Math.ceil(hi + 0.15);
    if (hi - lo < 2) hi = lo + 2;
  } else {
    unit = valueUnit(o.quantity, maxAbs, o.units);
    const m = maxAbs / unit.factor;
    if (m > 0 && (m >= 1e5 || m < 1e-3)) pow = Math.floor(Math.log10(m));
    const f = unit.factor * Math.pow(10, pow);
    lo /= f; hi /= f;
    if (hi - lo < Math.max(Math.abs(hi), Math.abs(lo), 1e-300) * 1e-9) { const pad = Math.abs(hi) * 1e-6 || 1; lo -= pad; hi += pad; }
    else { const pad = (hi - lo) * 0.08; lo -= pad; hi += pad; }
  }
  const yf = o.log ? 1 : unit.factor * Math.pow(10, pow);
  const yt = niceTicks(lo, hi, Math.max(2, Math.floor(h / 34)));
  const yTicks = o.log ? yt.ticks.filter((v) => Number.isInteger(v)) : yt.ticks;
  const yLabels = yTicks.map((v) => (o.log ? `1e${v}`.replace('-', '−') : tickLabel(v, yt.step)));
  let ml = 10;
  for (const l of yLabels) ml = Math.max(ml, ctx.measureText(l).width + 10);
  const mr = 8, mt = 6, mb = 17;
  const pw = Math.max(10, w - ml - mr), ph = Math.max(10, h - mt - mb);
  let tu = timeUnit(t1 - t0, o.units);
  {
    // Long spans in seconds: factor out a power of ten so tick labels stay short.
    const m = Math.max(Math.abs(t0), Math.abs(t1)) / tu.factor;
    if (m >= 1e5) { const p10 = Math.floor(Math.log10(m)); tu = { factor: tu.factor * Math.pow(10, p10), label: `×10${sup(p10)} ${tu.label}` }; }
  }
  const span = t1 - t0 || 1;
  const X = (t: number) => ml + (t - t0) / span * pw;
  const Y = (v: number) => mt + (1 - (v - lo) / (hi - lo)) * ph;
  out.yUnit = o.log ? '' : `${pow ? `×10${sup(pow)} ` : ''}${unit.label}`.trim();
  out.xUnit = tu.label;

  // Grid and labels.
  ctx.lineWidth = 1;
  ctx.strokeStyle = st.grid; ctx.fillStyle = st.text; ctx.textAlign = 'right';
  ctx.beginPath();
  yTicks.forEach((v, k) => { const y = Math.round(Y(v)) + 0.5; ctx.moveTo(ml, y); ctx.lineTo(ml + pw, y); ctx.fillText(yLabels[k], ml - 5, y); });
  const xt = niceTicks(t0 / tu.factor, t1 / tu.factor, Math.max(2, Math.floor(pw / 70)));
  ctx.textAlign = 'center'; ctx.textBaseline = 'top';
  const unitW = ctx.measureText(tu.label).width + 6;
  for (const v of xt.ticks) {
    const x = Math.round(X(v * tu.factor)) + 0.5;
    ctx.moveTo(x, mt); ctx.lineTo(x, mt + ph);
    const lab = tickLabel(v, xt.step);
    // Leave room for the unit at the right-hand end of the axis.
    if (x + ctx.measureText(lab).width / 2 < w - unitW) ctx.fillText(lab, x, mt + ph + 4);
  }
  ctx.stroke();
  ctx.textAlign = 'right';
  ctx.fillText(tu.label, w - 2, mt + ph + 4);
  ctx.strokeStyle = st.axis;
  ctx.strokeRect(ml + 0.5, mt + 0.5, pw - 1, ph - 1);

  // Reference line.
  ctx.save();
  ctx.beginPath(); ctx.rect(ml, mt, pw, ph); ctx.clip();
  if (o.fit && !o.log) {
    ctx.strokeStyle = st.ref; ctx.setLineDash([4, 3]); ctx.lineWidth = 1; ctx.globalAlpha = 0.8;
    ctx.beginPath();
    ctx.moveTo(X(t0), Y(o.fit.intercept / yf));
    ctx.lineTo(X(t1), Y((o.fit.intercept + o.fit.slope * (t1 - t0)) / yf));
    ctx.stroke();
    ctx.setLineDash([]); ctx.globalAlpha = 1;
  }
  // Series. When there are more samples than pixels, draw a min/max envelope per pixel column.
  ctx.lineWidth = 1.25; ctx.lineJoin = 'round';
  for (let c = 0; c < nCh; c++) {
    ctx.strokeStyle = o.channelColors?.[c] ?? st.colors[c % st.colors.length];
    ctx.beginPath();
    let pen = false;
    for (let i = 0; i < s.len; i++) {
      const raw = s.v(i, c);
      if (!Number.isFinite(raw)) { pen = false; continue; }
      const x = X(s.t(i)), y = Y(tr(raw) / yf);
      if (pen) ctx.lineTo(x, y); else { ctx.moveTo(x, y); pen = true; }
    }
    ctx.stroke();
  }
  // Hover crosshair.
  if (o.hoverX !== null && o.hoverX >= ml && o.hoverX <= ml + pw) {
    const th = t0 + (o.hoverX - ml) / pw * span;
    const i = s.nearest(th);
    if (i >= 0) {
      const x = X(s.t(i));
      ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(Math.round(x) + 0.5, mt); ctx.lineTo(Math.round(x) + 0.5, mt + ph); ctx.stroke();
      const values: number[] = [];
      for (let c = 0; c < nCh; c++) {
        const raw = s.v(i, c);
        values.push(raw);
        if (!Number.isFinite(raw)) continue;
        ctx.fillStyle = o.channelColors?.[c] ?? st.colors[c % st.colors.length];
        ctx.beginPath(); ctx.arc(x, Y(tr(raw) / yf), 2.6, 0, Math.PI * 2); ctx.fill();
      }
      out.hover = { t: s.t(i), values, x };
    }
  }
  ctx.restore();
  return out;
}
