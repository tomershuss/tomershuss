import { useEffect, useRef, useState } from 'react';
import * as runtime from '../../app/runtime';
import { useStore } from '../../app/store';

/** Full-window WebGL canvas. The renderer sizes itself to this element. */
export function Viewport() {
  const ref = useRef<HTMLCanvasElement>(null);
  const [error, setError] = useState<string | null>(null);
  const tool = useStore((s) => s.tool);
  useEffect(() => {
    if (!ref.current) return;
    try {
      // `?disable=visuals,overlays` switches off groups of render layers (diagnostics, slow GPUs, UI tests).
      const disable = (new URLSearchParams(location.search).get('disable') ?? '').split(',').filter((d): d is 'visuals' | 'overlays' => d === 'visuals' || d === 'overlays');
      runtime.attachRenderer(ref.current, disable.length ? { disable } : undefined);
    } catch (err) {
      console.error(err);
      setError(err instanceof Error ? err.message : String(err));
    }
    return () => runtime.detachRenderer();
  }, []);
  return (
    <div className={`viewport tool-${tool}`} data-tour="viewport">
      <canvas ref={ref} tabIndex={-1} aria-label="3D view of the simulation" />
      {error && (
        <div className="viewport-error">
          <div>
            <h2>The 3D view could not start</h2>
            <p>Astrolabe needs WebGL 2. Check that hardware acceleration is enabled in your browser, then reload. The physics engine is still running, and the panels remain usable.</p>
            <p className="dim num">{error}</p>
          </div>
        </div>
      )}
    </div>
  );
}
