/**
 * Guided tour: coach marks anchored to real interface elements. Most steps wait for the user to
 * actually do the thing (orbit the camera, select a body, change speed, …) and then move on.
 * Non-modal: the whole interface stays usable, and every step can be skipped.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import * as runtime from '../../app/runtime';
import { useStore } from '../../app/store';
import { useUI } from '../uiStore';
import { Button } from '../components/primitives';

const DONE_KEY = 'astrolabe.tour.done.v1';

interface Baseline { rate: number; bodies: number; loads: number; az: number; el: number; dist: number; rotated: boolean; zoomed: boolean }

interface Step {
  title: string;
  body: string;
  /** What the user is asked to do; the step completes when `done` returns true. */
  task?: string;
  /** `data-tour` name of the element to point at; several candidates are tried in order. */
  anchor?: string[];
  setup?: () => void;
  done?: (b: Baseline) => boolean;
}

let freshLoads = 0;
runtime.client.onStructure.on((s) => { if (s.fresh) freshLoads++; });

const STEPS: Step[] = [
  {
    title: 'A gravity laboratory',
    body: 'Every body here pulls on every other one, and their motion is integrated live — nothing follows a stored orbit. This two-minute tour shows the controls by having you use them.',
  },
  {
    title: 'Look around',
    body: 'The camera orbits whatever it is focused on. Zoom is logarithmic, so the same gesture takes you from a planet’s surface to interstellar distances.',
    task: 'Drag to orbit, then scroll to zoom',
    done: (b) => b.rotated && b.zoomed,
  },
  {
    title: 'Pick a body',
    body: 'The object browser lists everything, grouped by what it orbits. Click selects; double-click flies the camera there.',
    task: 'Select Earth (or any body) in the list or the view',
    anchor: ['objects', 'rail-objects'],
    setup: () => useUI.getState().showLeft('objects'),
    done: () => {
      const st = useStore.getState();
      if (st.selectedId === null) return false;
      const earth = st.bodies.find((q) => q.name === 'Earth');
      return earth ? st.selectedId === earth.id : true;
    },
  },
  {
    title: 'Read the instruments',
    body: 'The inspector shows mass, orbit, forces and energy for the selection. A marker beside each number says whether it is simulated, derived from the simulated state, or a model estimate. The Edit tab changes any property while the simulation runs.',
    anchor: ['inspector'],
    setup: () => { if (useUI.getState().inspectorMode === 'closed') useUI.getState().set({ inspectorMode: 'auto' }); },
  },
  {
    title: 'Control time',
    body: 'Speed is simulated time per real second. If you ask for more than your device can compute, the time bar reports the speed achieved — the step size is never stretched to keep up.',
    task: 'Change the speed with the slider or the , and . keys',
    anchor: ['speed'],
    done: (b) => Math.abs(Math.log(useStore.getState().rate / b.rate)) > 0.05,
  },
  {
    title: 'Run an experiment',
    body: 'The library holds prepared what-ifs: remove the Sun, add a second Moon, send a rogue star through. Each one explains the science and states where the model stops being trustworthy.',
    task: 'Load any experiment',
    anchor: ['scenarios', 'tab-scenarios', 'rail-scenarios'],
    setup: () => useUI.getState().showLeft('scenarios'),
    done: (b) => freshLoads > b.loads,
  },
  {
    title: 'Throw something in',
    body: 'With the Launch tool, press where the new body should start, drag to set its velocity and release. The dashed line is an N-body prediction of where it will go. The Add tab chooses what you launch.',
    task: 'Choose Launch, then drag on the view',
    anchor: ['tools'],
    done: (b) => useStore.getState().bodies.length > b.bodies,
  },
  {
    title: 'Measure it',
    body: 'Charts plot energy and angular-momentum conservation, orbital elements and the distance between two bodies as the simulation runs. A flat energy line is the integrator doing its job.',
    task: 'Open the charts',
    anchor: ['charts'],
    setup: () => useStore.getState().set({ tool: 'select' }),
    done: () => useUI.getState().chartsOpen,
  },
  {
    title: 'The laboratory is yours',
    body: 'Physics settings (atom icon) change the gravitational constant, the force law, relativity and the integrator. Save keeps universes in this browser or as files. Help (?) lists every shortcut and documents the methods and their limits.',
  },
];

function baseline(): Baseline {
  const cam = runtime.getRenderer()?.getCamera();
  return {
    rate: useStore.getState().rate, bodies: useStore.getState().bodies.length, loads: freshLoads,
    az: cam?.azimuth ?? 0, el: cam?.elevation ?? 0, dist: cam?.distance ?? 1, rotated: false, zoomed: false,
  };
}

function findAnchor(names: string[] | undefined): DOMRect | null {
  if (!names) return null;
  for (const n of names) {
    const el = document.querySelector(`[data-tour="${n}"]`);
    if (el) { const r = el.getBoundingClientRect(); if (r.width > 0 && r.height > 0) return r; }
  }
  return null;
}

export function markTourDone(): void { try { localStorage.setItem(DONE_KEY, '1'); } catch { /* private mode */ } }
function tourDone(): boolean { try { return localStorage.getItem(DONE_KEY) === '1'; } catch { return true; } }

export function Tutorial() {
  const step = useUI((s) => s.tutorialStep);
  const ready = useStore((s) => s.ready);
  const [rect, setRect] = useState<DOMRect | null>(null);
  const [complete, setComplete] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: 0, top: 0 });
  const base = useRef<Baseline>(baseline());
  const card = useRef<HTMLDivElement>(null);

  // First visit: start automatically (not under automation, and never if ?tour=0).
  useEffect(() => {
    if (!ready) return;
    const q = new URLSearchParams(location.search).get('tour');
    const auto = q === '1' || (q !== '0' && !tourDone() && !navigator.webdriver);
    if (!auto) return;
    const h = window.setTimeout(() => { if (useUI.getState().tutorialStep === null) useUI.getState().set({ tutorialStep: 0 }); }, 1400);
    return () => window.clearTimeout(h);
  }, [ready]);

  // Entering a step: run its setup and record the baseline its task is measured against.
  useEffect(() => {
    if (step === null) return;
    const s = STEPS[step];
    if (!s) { useUI.getState().set({ tutorialStep: null }); return; }
    setComplete(false);
    s.setup?.();
    base.current = baseline();
    let advance = 0;
    const poll = window.setInterval(() => {
      setRect(findAnchor(s.anchor));
      const cam = runtime.getRenderer()?.getCamera();
      const b = base.current;
      if (cam) {
        if (Math.abs(cam.azimuth - b.az) + Math.abs(cam.elevation - b.el) > 0.2) b.rotated = true;
        if (Math.abs(Math.log(cam.distance / b.dist)) > 0.15) b.zoomed = true;
      }
      if (s.done && !advance && s.done(b)) {
        setComplete(true);
        advance = window.setTimeout(() => { if (useUI.getState().tutorialStep === step) useUI.getState().set({ tutorialStep: step + 1 }); }, 1100);
      }
    }, 200);
    setRect(findAnchor(s.anchor));
    return () => { window.clearInterval(poll); window.clearTimeout(advance); };
  }, [step]);

  // Place the card next to its anchor, or in a quiet corner when there is none.
  useLayoutEffect(() => {
    if (step === null) return;
    const el = card.current;
    const w = el?.offsetWidth ?? 310, h = el?.offsetHeight ?? 180;
    const vw = window.innerWidth, vh = window.innerHeight, m = 14;
    let left: number, top: number;
    if (!rect) {
      const first = step === 0 || step === STEPS.length - 1;
      left = first ? (vw - w) / 2 : vw - w - 24;
      top = first ? vh * 0.3 : vh - h - 110;
    } else if (rect.right + m + w < vw && rect.height > 60) { left = rect.right + m; top = rect.top; }
    else if (rect.left - m - w > 0 && rect.height > 60) { left = rect.left - m - w; top = rect.top; }
    else if (rect.bottom + m + h < vh) { left = rect.left + rect.width / 2 - w / 2; top = rect.bottom + m; }
    else { left = rect.left + rect.width / 2 - w / 2; top = rect.top - m - h; }
    setPos({ left: Math.max(12, Math.min(vw - w - 12, left)), top: Math.max(56, Math.min(vh - h - 12, top)) });
  }, [rect, step, complete]);

  if (step === null || !STEPS[step]) return null;
  const s = STEPS[step];
  const last = step === STEPS.length - 1;
  const end = () => { markTourDone(); useUI.getState().set({ tutorialStep: null }); };
  const next = () => { if (last) end(); else useUI.getState().set({ tutorialStep: step + 1 }); };
  return (
    <>
      {rect && <div className="coach-ring" style={{ left: rect.left - 4, top: rect.top - 4, width: rect.width + 8, height: rect.height + 8 }} />}
      <div className="coach" ref={card} style={pos} role="dialog" aria-label="Guided tour">
        <div className="step">{step === 0 ? 'Welcome' : `Step ${step} of ${STEPS.length - 1}`}</div>
        <h3>{s.title}</h3>
        <p>{s.body}</p>
        {s.task && <div className={`task${complete ? ' done' : ''}`}><span className="tick" />{s.task}</div>}
        <div className="foot">
          <span className="dots">{STEPS.map((_, i) => <i key={i} className={i <= step ? 'on' : ''} />)}</span>
          {!last && <Button small variant="ghost" onClick={end}>{step === 0 ? 'Skip tour' : 'End tour'}</Button>}
          {step > 0 && !last && <Button small variant="ghost" onClick={() => useUI.getState().set({ tutorialStep: step - 1 })}>Back</Button>}
          <Button small variant={s.task && !complete ? undefined : 'primary'} onClick={next}>{last ? 'Finish' : step === 0 ? 'Start' : s.task && !complete ? 'Skip step' : 'Next'}</Button>
        </div>
      </div>
    </>
  );
}
