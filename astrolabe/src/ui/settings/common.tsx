/** Layout helpers shared by the Physics and View settings panels. */
import type { ReactNode } from 'react';

/** Label on the left, control on the right. */
export function SetRow(p: { label: ReactNode; tip?: string; children: ReactNode; wide?: boolean }) {
  return (
    <div className={`set-row${p.wide ? ' wide' : ''}`}>
      <span className="set-label" title={p.tip}>{p.label}</span>
      <span className="set-ctl">{p.children}</span>
    </div>
  );
}

/** A slider with its current value printed beside it. */
export function SliderRow(p: { label: ReactNode; tip?: string; value: string; children: ReactNode }) {
  return (
    <div className="slider-row">
      <div className="row between">
        <span className="set-label" title={p.tip}>{p.label}</span>
        <span className="num set-value">{p.value}</span>
      </div>
      {p.children}
    </div>
  );
}

export function Hint(p: { children: ReactNode; tone?: 'warn' | 'model' }) {
  return <div className={`set-hint${p.tone ? ` ${p.tone}` : ''}`}>{p.children}</div>;
}
