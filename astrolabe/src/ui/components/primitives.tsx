/** Small, unstyled-by-default building blocks shared by every panel. Styles live in styles/tokens.css. */
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { UnitOption } from '../../app/units';

export function Button(p: { children: ReactNode; onClick?: () => void; variant?: 'primary' | 'ghost' | 'danger'; small?: boolean; active?: boolean; disabled?: boolean; tip?: string; style?: CSSProperties; className?: string }) {
  const cls = ['btn', p.variant ?? '', p.small ? 'sm' : '', p.active ? 'active' : '', p.className ?? ''].filter(Boolean).join(' ');
  return <button type="button" className={cls} onClick={p.onClick} disabled={p.disabled} data-tip={p.tip} style={p.style}>{p.children}</button>;
}

export function IconButton(p: { children: ReactNode; onClick?: () => void; tip?: string; tipPos?: 'below' | 'left' | 'right'; active?: boolean; disabled?: boolean; label?: string; style?: CSSProperties }) {
  return (
    <button type="button" className={`icon-btn${p.active ? ' active' : ''}`} onClick={p.onClick} disabled={p.disabled} data-tip={p.tip} data-tip-pos={p.tipPos} aria-label={p.label ?? p.tip} style={p.style}>
      {p.children}
    </button>
  );
}

export function Toggle(p: { checked: boolean; onChange: (v: boolean) => void; label?: ReactNode; tip?: string }) {
  return (
    <label className="toggle" data-tip={p.tip}>
      <input type="checkbox" checked={p.checked} onChange={(e) => p.onChange(e.target.checked)} />
      <span className="track" />
      {p.label !== undefined && <span>{p.label}</span>}
    </label>
  );
}

/** Range slider. With `log`, the track is logarithmic between min and max (both > 0). */
export function Slider(p: { value: number; min: number; max: number; step?: number; log?: boolean; onChange: (v: number) => void; disabled?: boolean }) {
  const toT = (v: number) => (p.log ? (Math.log(v) - Math.log(p.min)) / (Math.log(p.max) - Math.log(p.min)) : (v - p.min) / (p.max - p.min));
  const fromT = (t: number) => (p.log ? Math.exp(Math.log(p.min) + t * (Math.log(p.max) - Math.log(p.min))) : p.min + t * (p.max - p.min));
  const t = Math.max(0, Math.min(1, toT(p.value)));
  return (
    <input
      className="slider" type="range" min={0} max={1} step={p.log ? 0.001 : p.step ? p.step / (p.max - p.min) : 0.001} value={t} disabled={p.disabled}
      style={{ ['--fill' as any]: `${t * 100}%` }}
      onChange={(e) => {
        let v = fromT(Number(e.target.value));
        if (!p.log && p.step) v = Math.round(v / p.step) * p.step;
        p.onChange(v);
      }}
    />
  );
}

export function Segmented<T extends string>(p: { value: T; options: { value: T; label: ReactNode; tip?: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="seg" role="tablist">
      {p.options.map((o) => (
        <button key={o.value} type="button" className={o.value === p.value ? 'on' : ''} onClick={() => p.onChange(o.value)} data-tip={o.tip} role="tab" aria-selected={o.value === p.value}>{o.label}</button>
      ))}
    </div>
  );
}

export function Tabs<T extends string>(p: { value: T; options: { value: T; label: ReactNode }[]; onChange: (v: T) => void }) {
  return (
    <div className="tabs" role="tablist">
      {p.options.map((o) => (
        <button key={o.value} type="button" className={o.value === p.value ? 'on' : ''} onClick={() => p.onChange(o.value)} role="tab" aria-selected={o.value === p.value}>{o.label}</button>
      ))}
    </div>
  );
}

export function Select<T extends string>(p: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; style?: CSSProperties }) {
  return (
    <select className="field" value={p.value} onChange={(e) => p.onChange(e.target.value as T)} style={p.style}>
      {p.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  );
}

export function Section(p: { title: string; children: ReactNode; defaultOpen?: boolean; right?: ReactNode }) {
  return (
    <details className="section" open={p.defaultOpen ?? true}>
      <summary><span className="panel-title grow">{p.title}</span>{p.right}</summary>
      <div className="section-body">{p.children}</div>
    </details>
  );
}

export type Provenance = 'sim' | 'derived' | 'model' | 'input';
const PROV_TIP: Record<Provenance, string> = {
  sim: 'Simulated: integrated state',
  derived: 'Derived exactly from the simulated state',
  model: 'Model estimate beyond point-mass gravity',
  input: 'Parameter you set',
};

/** One labelled read-out with a provenance marker. */
export function KV(p: { k: ReactNode; v: ReactNode; prov?: Provenance; tip?: string }) {
  return (
    <div className="kv">
      {p.prov ? <span className={`prov ${p.prov}`} data-tip={PROV_TIP[p.prov]} data-tip-pos="right" /> : <span />}
      <span className="k" title={p.tip}>{p.k}</span>
      <span className="v">{p.v}</span>
    </div>
  );
}

function parseNumber(s: string): number {
  const t = s.trim().replace(/−/g, '-').replace(/\s*[×x*]\s*10\^?\s*/i, 'e').replace(/,/g, '');
  if (t === '') return NaN;
  return Number(t);
}

function toInput(v: number): string {
  if (!Number.isFinite(v)) return '';
  if (v === 0) return '0';
  const a = Math.abs(v);
  return a >= 1e6 || a < 1e-3 ? v.toExponential(5).replace(/\.?0+e/, 'e') : String(Number(v.toPrecision(7)));
}

/**
 * Numeric text field that edits a value in SI units through a selectable display unit.
 * Commits on Enter or blur; accepts "1.5e24" and "1.5 x 10^24".
 */
export function NumberField(p: { value: number; onCommit: (si: number) => void; units?: UnitOption[]; unitId?: string; onUnit?: (id: string) => void; min?: number; disabled?: boolean; width?: number }) {
  const unit = p.units?.find((u) => u.id === p.unitId) ?? p.units?.[0];
  const factor = unit?.factor ?? 1;
  const [text, setText] = useState(toInput(p.value / factor));
  const focused = useRef(false);
  useEffect(() => { if (!focused.current) setText(toInput(p.value / factor)); }, [p.value, factor]);
  const commit = () => {
    const v = parseNumber(text) * factor;
    if (Number.isFinite(v) && (p.min === undefined || v >= p.min)) { if (v !== p.value) p.onCommit(v); }
    else setText(toInput(p.value / factor));
  };
  return (
    <div className="row" style={{ gap: 4, width: p.width }}>
      <input
        className="field num grow" value={text} disabled={p.disabled} spellCheck={false} inputMode="decimal"
        onFocus={() => { focused.current = true; }}
        onBlur={() => { focused.current = false; commit(); }}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') { commit(); (e.target as HTMLInputElement).blur(); } if (e.key === 'Escape') { setText(toInput(p.value / factor)); (e.target as HTMLInputElement).blur(); } e.stopPropagation(); }}
      />
      {p.units && p.units.length > 1 ? (
        <select className="field" style={{ width: 62, flex: 'none' }} value={unit?.id} onChange={(e) => p.onUnit?.(e.target.value)} disabled={p.disabled}>
          {p.units.map((u) => <option key={u.id} value={u.id}>{u.label}</option>)}
        </select>
      ) : unit ? <span className="dim" style={{ width: 34, flex: 'none', fontSize: 'var(--fs-sm)' }}>{unit.label}</span> : null}
    </div>
  );
}

/** Inline SVG icons (16×16 viewBox, stroke = currentColor). */
const I = (d: ReactNode) => <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">{d}</svg>;
export const Icons = {
  play: I(<path d="M4.5 3v10l8-5z" fill="currentColor" stroke="none" />),
  pause: I(<><rect x="3.5" y="3" width="3" height="10" rx="0.6" fill="currentColor" stroke="none" /><rect x="9.5" y="3" width="3" height="10" rx="0.6" fill="currentColor" stroke="none" /></>),
  stepF: I(<><path d="M3.5 3.5v9l6-4.5z" fill="currentColor" stroke="none" /><path d="M12 3.5v9" /></>),
  stepB: I(<><path d="M12.5 3.5v9l-6-4.5z" fill="currentColor" stroke="none" /><path d="M4 3.5v9" /></>),
  reverse: I(<path d="M11.5 3v10l-8-5z" fill="currentColor" stroke="none" />),
  reset: I(<><path d="M2.8 8a5.2 5.2 0 1 0 1.6-3.7" /><path d="M2.5 2.5v2.8h2.8" /></>),
  slower: I(<><path d="M8 4L3 8l5 4z" fill="currentColor" stroke="none" /><path d="M13 4L8 8l5 4z" fill="currentColor" stroke="none" /></>),
  faster: I(<><path d="M3 4l5 4-5 4z" fill="currentColor" stroke="none" /><path d="M8 4l5 4-5 4z" fill="currentColor" stroke="none" /></>),
  search: I(<><circle cx="7" cy="7" r="4.2" /><path d="M10.2 10.2L13.5 13.5" /></>),
  close: I(<path d="M4 4l8 8M12 4l-8 8" />),
  plus: I(<path d="M8 3v10M3 8h10" />),
  trash: I(<><path d="M3 4.5h10M6.2 4.5V3h3.6v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5" /></>),
  copy: I(<><rect x="5.5" y="5.5" width="7.5" height="7.5" rx="1.2" /><path d="M3 10.5V4a1 1 0 0 1 1-1h6.5" /></>),
  target: I(<><circle cx="8" cy="8" r="4.5" /><path d="M8 1.5v3M8 11.5v3M1.5 8h3M11.5 8h3" /></>),
  eye: I(<><path d="M1.5 8s2.4-4.5 6.5-4.5S14.5 8 14.5 8s-2.4 4.5-6.5 4.5S1.5 8 1.5 8z" /><circle cx="8" cy="8" r="1.8" /></>),
  settings: I(<><circle cx="8" cy="8" r="2" /><path d="M8 1.8v1.7M8 12.5v1.7M1.8 8h1.7M12.5 8h1.7M3.6 3.6l1.2 1.2M11.2 11.2l1.2 1.2M12.4 3.6l-1.2 1.2M4.8 11.2l-1.2 1.2" /></>),
  atom: I(<><circle cx="8" cy="8" r="1.2" fill="currentColor" stroke="none" /><ellipse cx="8" cy="8" rx="6" ry="2.6" /><ellipse cx="8" cy="8" rx="6" ry="2.6" transform="rotate(60 8 8)" /><ellipse cx="8" cy="8" rx="6" ry="2.6" transform="rotate(120 8 8)" /></>),
  chart: I(<><path d="M2.5 13.5h11" /><path d="M3 11l3-4 2.5 2.5L13 4" /></>),
  layers: I(<><path d="M8 2.5L2 6l6 3.5L14 6z" /><path d="M2.5 9.5L8 12.8l5.5-3.3" /></>),
  flask: I(<><path d="M6.2 2.5h3.6M6.8 2.5v3.8L3.4 12a1 1 0 0 0 .9 1.5h7.4a1 1 0 0 0 .9-1.5L9.2 6.3V2.5" /><path d="M5 10h6" /></>),
  list: I(<path d="M5.5 4h8M5.5 8h8M5.5 12h8M2.5 4h.01M2.5 8h.01M2.5 12h.01" />),
  cursor: I(<path d="M3.5 2.5l8.5 5-3.8 1.1L6.6 13z" />),
  move: I(<><path d="M8 2v12M2 8h12" /><path d="M6.2 3.8L8 2l1.8 1.8M6.2 12.2L8 14l1.8-1.8M3.8 6.2L2 8l1.8 1.8M12.2 6.2L14 8l-1.8 1.8" /></>),
  launch: I(<><path d="M2.5 13.5l4-4" /><path d="M13.5 2.5c-3 0-5.5 1.6-7 4.5l2.5 2.5c2.9-1.5 4.5-4 4.5-7z" /><path d="M6.5 7L4 7.2 2.8 9M9 9.5l-.2 2.5-1.8 1.2" /></>),
  save: I(<><path d="M3 3h8l2 2v8H3z" /><path d="M5.5 3v3.5h4V3M5.5 13V9.5h5V13" /></>),
  folder: I(<path d="M2 4.5V12a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1H8L6.5 3.5H3a1 1 0 0 0-1 1z" />),
  help: I(<><circle cx="8" cy="8" r="6" /><path d="M6.3 6.2a1.8 1.8 0 1 1 2.6 1.6c-.6.3-.9.7-.9 1.4M8 11.3v.01" /></>),
  info: I(<><circle cx="8" cy="8" r="6" /><path d="M8 7.2v3.8M8 5v.01" /></>),
  chevronDown: I(<path d="M4 6l4 4 4-4" />),
  chevronRight: I(<path d="M6 4l4 4-4 4" />),
  chevronLeft: I(<path d="M10 4L6 8l4 4" />),
  warning: I(<><path d="M8 2.5l6 10.5H2z" /><path d="M8 6.5v3M8 11.3v.01" /></>),
  camera: I(<><rect x="2" y="4.5" width="12" height="8.5" rx="1.2" /><circle cx="8" cy="8.7" r="2.3" /><path d="M5.5 4.5l1-1.5h3l1 1.5" /></>),
  download: I(<><path d="M8 2.5v8M4.8 7.5L8 10.7l3.2-3.2" /><path d="M2.8 13.2h10.4" /></>),
  upload: I(<><path d="M8 10.7v-8M4.8 5.7L8 2.5l3.2 3.2" /><path d="M2.8 13.2h10.4" /></>),
  orbit: I(<><circle cx="8" cy="8" r="1.6" fill="currentColor" stroke="none" /><ellipse cx="8" cy="8" rx="6.2" ry="3.4" transform="rotate(-22 8 8)" /></>),
  book: I(<><path d="M8 4.2C6.5 3 4.5 2.8 2.5 3.2v9c2-.4 4-.2 5.5 1 1.5-1.2 3.5-1.4 5.5-1v-9c-2-.4-4-.2-5.5 1z" /><path d="M8 4.2v9" /></>),
  expand: I(<path d="M3 6V3h3M13 6V3h-3M3 10v3h3M13 10v3h-3" />),
};
