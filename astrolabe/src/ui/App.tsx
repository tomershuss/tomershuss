import { useEffect, useRef } from 'react';
import * as runtime from '../app/runtime';

/** Placeholder shell: full-window canvas. Replaced by the real interface. */
export function App() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (!ref.current) return;
    runtime.attachRenderer(ref.current);
    runtime.loadScenario('solar-system');
    return () => runtime.detachRenderer();
  }, []);
  return (
    <div style={{ position: 'fixed', inset: 0, background: '#000' }}>
      <canvas ref={ref} style={{ display: 'block', width: '100%', height: '100%' }} />
    </div>
  );
}
