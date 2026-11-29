import { useEffect, useRef, type ReactNode } from 'react';
import { IconButton, Icons } from '../components/primitives';

/** Centred dialog with a scrim. Clicking the scrim or pressing Escape closes it. */
export function Modal(p: { title: string; onClose: () => void; children: ReactNode; wide?: boolean; tabs?: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { ref.current?.focus(); }, []);
  return (
    <div className="scrim" onMouseDown={(e) => { if (e.target === e.currentTarget) p.onClose(); }}>
      <div className={`dialog panel${p.wide ? ' wide' : ''}`} role="dialog" aria-modal="true" aria-label={p.title} tabIndex={-1} ref={ref} style={{ outline: 'none' }}>
        <div className="dialog-head">
          <h2>{p.title}</h2>
          <IconButton tip="Close (Esc)" tipPos="left" onClick={p.onClose}>{Icons.close}</IconButton>
        </div>
        {p.tabs}
        <div className="dialog-body">{p.children}</div>
      </div>
    </div>
  );
}
