/**
 * Charts dock. Renders content only: fills the container the shell gives it (full width,
 * roughly 230–280 px tall). Small-multiple canvas line charts fed by the telemetry recorder.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import '../styles/instruments.css';
import { client } from '../../app/runtime';
import { useStore, type Units } from '../../app/store';
import {
  ELEMENT_KEYS, ELEMENT_LABEL, grPrecessionRate, linearFit, specChannels, specHelp, specKey, specQuantity, specTitle, telemetry, useCharts,
  type ChartEntry, type ChartSpec, type Quantity, type Series,
} from '../../app/telemetry';
import { fmtAngleDeg, fmtDuration, fmtEnergy, fmtLength, fmtNum, fmtSpeed } from '../../app/units';
import { orbitOf } from '../../physics/analysis';
import { ARCSEC, YEAR } from '../../physics/constants';
import { Button, IconButton, Icons } from '../components/primitives';
import { getLive } from '../inspector/report';
import { compact, sci } from '../inspector/format';
import { CHART_STYLE, drawChart, timeUnit } from './draw';

const PARTS_COLORS = ['#ffb454', '#6cc7ff', '#e6eaf0'];
const SHORT: Record<string, string> = { Kinetic: 'K', Potential: 'U', Total: 'K+U' };

function fmtValue(q: Quantity, v: number, u: Units, wrapAngle = false, short = false): string {
  if (!Number.isFinite(v)) return '—';
  if (short) return `${compact(v, 4)}${q === 'energy' ? ' J' : ''}`;
  switch (q) {
    case 'relerr': return sci(v);
    case 'length': return fmtLength(v, u, 6);
    case 'angle': return fmtAngleDeg(wrapAngle ? ((v % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI) : v, 6);
    case 'time': return fmtDuration(v, u, 6);
    case 'speed': return fmtSpeed(v, u, 6);
    case 'energy': return fmtEnergy(v, u, 5);
    case 'momentum': return `${fmtNum(v, 4)} kg·m/s`;
    default: return v.toPrecision(7).replace('-', '−');
  }
}

/** Measured drift of an angle series and, for the longitude of periapsis, the GR prediction. */
function precessionInfo(entry: ChartEntry, series: Series): { fit: { slope: number; intercept: number }; text: string; tip: string } | null {
  const s = entry.spec;
  if (s.kind !== 'element' || (s.element !== 'lonPeri' && s.element !== 'argPeri' && s.element !== 'lonAscNode')) return null;
  const fit = linearFit(series);
  if (!fit || !(fit.span > 0)) return null;
  const perCentury = (rate: number) => rate / ARCSEC * 100 * YEAR;
  const fmt = (v: number) => (Math.abs(v) >= 1e5 ? `${(v / 3600).toFixed(2)}°` : `${v.toFixed(Math.abs(v) < 100 ? 2 : 1)}″`).replace('-', '−');
  let text = `fit ${fmt(perCentury(fit.slope))}/century`;
  let tip = 'Least-squares slope of the series shown (dashed line).';
  if (s.element === 'lonPeri') {
    const live = getLive();
    const i = client.indexOf(s.body);
    if (live && i >= 0) {
      const o = orbitOf(live.view, live.config.G, i);
      if (o && o.elements.bound) {
        const mu = live.config.G * (o.primary.mass + live.bodies[i].mass);
        const gr = perCentury(grPrecessionRate(mu, o.elements.a, o.elements.e, live.config.cScale));
        text += live.config.gr ? ` · GR predicts ${fmt(gr)}` : ` · GR (off) would add ${fmt(gr)}`;
        tip += ' General relativity predicts 6πGM / c²a(1−e²) per orbit for the two-body problem; other planets add their own Newtonian precession on top.';
      }
    }
  }
  return { fit, text, tip };
}

function ChartCard({ entry, tick }: { entry: ChartEntry; tick: number }) {
  const units = useStore((s) => s.units);
  const bodies = useStore((s) => s.bodies);
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const hoverX = useRef<number | null>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [hover, setHover] = useState<{ t: number; values: number[]; x: number } | null>(null);
  const series = telemetry.series(entry.key);
  const q = specQuantity(entry.spec);
  const channels = specChannels(entry.spec);
  const colors = entry.spec.kind === 'energyparts' ? PARTS_COLORS : [CHART_STYLE.colors[0]];
  const prec = series ? precessionInfo(entry, series) : null;
  const [yUnit, setYUnit] = useState('');

  useLayoutEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setSize({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);

  const redraw = () => {
    const cv = canvasRef.current;
    if (!cv || !series || size.w < 20 || size.h < 20) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (cv.width !== Math.round(size.w * dpr) || cv.height !== Math.round(size.h * dpr)) { cv.width = Math.round(size.w * dpr); cv.height = Math.round(size.h * dpr); }
    const ctx = cv.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const res = drawChart(ctx, size.w, size.h, { series, quantity: q, log: entry.log, units, hoverX: hoverX.current, fit: prec?.fit ?? null, channelColors: colors });
    if (res.yUnit !== yUnit) setYUnit(res.yUnit);
    const hv = res.hover;
    setHover((old) => (hv === null && old === null ? old : hv && old && hv.t === old.t && hv.x === old.x ? old : hv));
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(redraw, [tick, size.w, size.h, entry.log, units, entry.key]);

  const isAngle = q === 'angle';
  // "Current" is the sample nearest the simulation clock (the newest one unless time runs backwards).
  const nowIndex = series && series.len ? Math.max(0, series.nearest(client.frame?.time ?? series.lastT)) : 0;
  const tu = series && series.len > 1 ? timeUnit(series.lastT - series.firstT, units) : { factor: 1, label: 's' };
  return (
    <div className="chart-card">
      <div className="chart-head">
        <span className="chart-title" title={specHelp(entry.spec)}>{specTitle(entry.spec, bodies)}</span>
        {yUnit && <span className="chart-unit dim">{yUnit}</span>}
        <span className="grow" />
        {q === 'relerr' && (
          <button type="button" className={`chart-mini${entry.log ? ' on' : ''}`} onClick={() => useCharts.getState().toggleLog(entry.key)} title="Logarithmic scale of the absolute value">log</button>
        )}
        <button type="button" className="chart-mini" onClick={() => useCharts.getState().remove(entry.key)} title="Remove chart" aria-label="Remove chart">×</button>
      </div>
      <div className="chart-read num">
        {hover ? (
          <>
            <span className="dim">t = {fmtNum(hover.t / tu.factor, 6)} {tu.label}</span>
            {hover.values.map((v, c) => <span key={c} style={{ color: colors[c] }}>{channels.length > 1 ? `${SHORT[channels[c]] ?? channels[c]} ` : ''}{fmtValue(q, v, units, isAngle, channels.length > 1)}</span>)}
          </>
        ) : series && series.len ? (
          channels.map((ch, c) => <span key={ch} style={{ color: colors[c] }}>{channels.length > 1 ? `${SHORT[ch] ?? ch} ` : ''}{fmtValue(q, series.v(nowIndex, c), units, isAngle, channels.length > 1)}</span>)
        ) : <span className="dim">—</span>}
        {prec && !hover && <span className="chart-fit" title={prec.tip}>{prec.text}</span>}
      </div>
      <div
        className="chart-plot" ref={wrapRef}
        onMouseMove={(e) => { const r = e.currentTarget.getBoundingClientRect(); hoverX.current = e.clientX - r.left; redraw(); }}
        onMouseLeave={() => { hoverX.current = null; redraw(); }}
      >
        <canvas ref={canvasRef} style={{ width: size.w, height: size.h }} />
      </div>
    </div>
  );
}

function AddMenu({ onClose }: { onClose: () => void }) {
  const selectedId = useStore((s) => s.selectedId);
  const compareId = useStore((s) => s.compareId);
  const bodies = useStore((s) => s.bodies);
  const charts = useCharts((s) => s.charts);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const down = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) onClose(); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    const id = window.setTimeout(() => { window.addEventListener('mousedown', down); window.addEventListener('keydown', key); }, 0);
    return () => { window.clearTimeout(id); window.removeEventListener('mousedown', down); window.removeEventListener('keydown', key); };
  }, [onClose]);
  const sel = bodies.find((b) => b.id === selectedId);
  const cmp = bodies.find((b) => b.id === compareId);
  const has = (s: ChartSpec) => charts.some((c) => c.key === specKey(s));
  const item = (label: string, spec: ChartSpec) => (
    <button key={specKey(spec)} type="button" className="menu-item" disabled={has(spec)} onClick={() => { useCharts.getState().add(spec); onClose(); }}>
      {label}{has(spec) && <span className="dim"> · shown</span>}
    </button>
  );
  return (
    <div className="chart-menu panel" ref={ref}>
      <div className="menu-group">
        <div className="panel-title">System</div>
        {item('Energy error', { kind: 'energy' })}
        {item('Angular momentum error', { kind: 'angmom' })}
        {item('Kinetic / potential / total energy', { kind: 'energyparts' })}
        {item('Linear momentum', { kind: 'momentum' })}
      </div>
      <div className="menu-group">
        <div className="panel-title">{sel ? sel.name : 'Selected body'}</div>
        {sel ? (
          <>
            {ELEMENT_KEYS.map((k) => item(ELEMENT_LABEL[k][0].toUpperCase() + ELEMENT_LABEL[k].slice(1), { kind: 'element', body: sel.id, element: k }))}
            {item('Speed (inertial frame)', { kind: 'speed', body: sel.id })}
          </>
        ) : <div className="dim menu-hint">Select a body to chart its orbital elements.</div>}
      </div>
      <div className="menu-group">
        <div className="panel-title">Pair</div>
        {sel && cmp && sel.id !== cmp.id ? (
          <>
            {item(`${sel.name} – ${cmp.name} distance`, { kind: 'distance', a: sel.id, b: cmp.id })}
            {item(`${sel.name} speed relative to ${cmp.name}`, { kind: 'speed', body: sel.id, ref: cmp.id })}
          </>
        ) : <div className="dim menu-hint">Mark one body as the comparison body (chart icon in the inspector), then select another.</div>}
      </div>
    </div>
  );
}

function exportCsv(charts: ChartEntry[]): void {
  const bodies = client.bodies;
  const lines: string[] = ['# Astrolabe chart export', `# universe: ${client.structure?.name ?? ''}`, '# time is simulated seconds since the epoch; values are SI (angles in radians)'];
  for (const c of charts) {
    const s = telemetry.series(c.key);
    if (!s) continue;
    lines.push('', `# ${specTitle(c.spec, bodies)}`, ['time_s', ...specChannels(c.spec).map((ch) => (ch === 'value' ? c.key.replace(/[:,]/g, '_') : ch.toLowerCase()))].join(','));
    for (let i = 0; i < s.len; i++) {
      const row = [s.t(i).toPrecision(12)];
      for (let ch = 0; ch < s.channels.length; ch++) row.push(s.v(i, ch).toPrecision(12));
      lines.push(row.join(','));
    }
  }
  const blob = new Blob([lines.join('\n')], { type: 'text/csv' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `astrolabe-charts-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

export function ChartsPanel() {
  const charts = useCharts((s) => s.charts);
  const [tick, setTick] = useState(0);
  const [menu, setMenu] = useState(false);
  // Redraw at most ten times a second, and only when new samples arrived (or while hovering).
  useEffect(() => {
    let seen = -1;
    const id = window.setInterval(() => { if (telemetry.version !== seen) { seen = telemetry.version; setTick((t) => t + 1); } }, 100);
    return () => window.clearInterval(id);
  }, []);
  return (
    <div className="charts">
      <div className="charts-bar">
        <span className="panel-title">Charts</span>
        <span className="dim charts-hint">Plotted against simulated time. Conservation errors restart at every edit.</span>
        <span className="grow" />
        <div style={{ position: 'relative' }}>
          <Button small onClick={() => setMenu((m) => !m)} active={menu}>{Icons.plus} Add chart</Button>
          {menu && <AddMenu onClose={() => setMenu(false)} />}
        </div>
        <IconButton tip="Clear recorded history" tipPos="left" onClick={() => telemetry.clear()}>{Icons.reset}</IconButton>
        <IconButton tip="Export shown series as CSV" tipPos="left" onClick={() => exportCsv(charts)} disabled={!charts.length}>{Icons.download}</IconButton>
      </div>
      <div className="charts-grid">
        {charts.length === 0 && <div className="dim charts-empty">No charts. Use “Add chart” to plot conservation errors, orbital elements or distances.</div>}
        {charts.map((c) => <ChartCard key={c.key} entry={c} tick={tick} />)}
      </div>
    </div>
  );
}
