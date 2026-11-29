import { useEffect, useRef, useState } from 'react';
import { useStore } from '../../app/store';
import * as runtime from '../../app/runtime';
import { DAY } from '../../physics/constants';
import { fmtDate, fmtDuration, fmtElapsed, fmtNum, fmtRate } from '../../app/units';
import { IconButton, Icons, Slider } from '../components/primitives';
import { useUI } from '../uiStore';
import { MAX_RATE, MIN_RATE, SPEED_PRESETS } from './speeds';
import { stepRate, toggleReverse } from './actions';
import { Timeline } from './Timeline';

const INTEGRATOR_NAMES: Record<string, string> = {
  ias15: 'IAS15', leapfrog: 'Leapfrog', yoshida4: 'Yoshida 4', wh: 'Wisdom–Holman', 'ias15 (encounter)': 'IAS15 · encounter',
};
const LIMITED_TIP = 'The requested speed needs more computation than this device can deliver in real time. Astrolabe never lengthens the time step to keep up, so accuracy is unchanged — the simulation simply runs as fast as it can.';

function RateMenu({ rate, onClose }: { rate: number; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const h = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) onClose(); };
    window.addEventListener('mousedown', h, true);
    return () => window.removeEventListener('mousedown', h, true);
  }, [onClose]);
  return (
    <div className="rate-menu panel" ref={ref} role="menu">
      {[...SPEED_PRESETS].reverse().map((p) => (
        <button type="button" key={p.rate} role="menuitem" className={Math.abs(p.rate - rate) < p.rate * 0.02 ? 'on' : ''} onClick={(e) => { e.stopPropagation(); runtime.setRate(p.rate); onClose(); }}>{p.label}</button>
      ))}
    </div>
  );
}

export function TimeBar() {
  const stats = useStore((s) => s.stats);
  const paused = useStore((s) => s.paused);
  const rate = useStore((s) => s.rate);
  const direction = useStore((s) => s.direction);
  const units = useStore((s) => s.units);
  const eventCount = useStore((s) => s.events.length);
  const logOpen = useUI((s) => s.popover === 'log');
  const [menu, setMenu] = useState(false);
  const fine = rate < 2 * DAY;
  const achieved = Math.abs(stats.achievedRate);
  const showLimited = stats.limited && !paused;

  return (
    <footer className="timebar panel" aria-label="Time controls">
      <Timeline />
      <div className="clock" data-tour="clock">
        <span className="date" title="Simulation date (UTC, proleptic Gregorian). Starts at the epoch J2000 unless the scenario says otherwise.">{fmtDate(stats.time, stats.epochJD, fine)}</span>
        <span className="sub">
          <span>T {fmtElapsed(stats.time)}</span>
          {paused ? <span className="state">PAUSED</span> : direction < 0 ? <span className="state">REVERSE</span> : null}
        </span>
      </div>
      <div className="transport" data-tour="transport">
        <IconButton tip="Restart scenario" onClick={() => runtime.resetScenario()}>{Icons.reset}</IconButton>
        <IconButton tip="Step back one integrator step" onClick={() => runtime.stepOnce(-1)}>{Icons.stepB}</IconButton>
        <IconButton tip={direction < 0 ? 'Time runs backwards — click for forwards (R)' : 'Run time backwards (R)'} active={direction < 0} onClick={toggleReverse}>{Icons.reverse}</IconButton>
        <button type="button" className="icon-btn play" onClick={() => runtime.togglePause()} data-tip={paused ? 'Play (Space)' : 'Pause (Space)'} aria-label={paused ? 'Play' : 'Pause'} data-tour="play">
          {paused ? Icons.play : Icons.pause}
        </button>
        <IconButton tip="Step forward one integrator step" onClick={() => runtime.stepOnce(1)}>{Icons.stepF}</IconButton>
        <div className="speed" data-tour="speed">
          <IconButton tip="Slower (,)" onClick={() => stepRate(-1)} disabled={rate <= MIN_RATE}>{Icons.slower}</IconButton>
          <span style={{ position: 'relative' }}>
            <button type="button" className="rate-btn" onClick={() => setMenu((m) => !m)} aria-haspopup="menu" aria-expanded={menu} title="Simulated time per second of real time. Click for presets.">
              <span>{fmtRate(rate)}</span>{Icons.chevronDown}
            </button>
            {menu && <RateMenu rate={rate} onClose={() => setMenu(false)} />}
          </span>
          <Slider value={Math.max(MIN_RATE, Math.min(MAX_RATE, rate))} min={MIN_RATE} max={MAX_RATE} log onChange={(v) => runtime.setRate(v)} />
          <IconButton tip="Faster (.)" onClick={() => stepRate(1)} disabled={rate >= MAX_RATE}>{Icons.faster}</IconButton>
          <span className={`limited${showLimited ? '' : ' hidden'}`} title={LIMITED_TIP} role="status">
            {Icons.warning}{showLimited ? `achieving ${fmtRate(achieved)}` : 'achieving 0.00 years/s'}
          </span>
        </div>
      </div>
      <div className="status" data-tour="status">
        <span className="l" title="Numerical integrator used for the last step">Integrator</span>
        <span className="v w-int">{INTEGRATOR_NAMES[stats.integrator] ?? stats.integrator}</span>
        <span className="l opt2" title="Length of the last integration step">Step</span>
        <span className="v opt2 w-step">{stats.dt !== 0 ? fmtDuration(Math.abs(stats.dt), units.system === 'si' ? units : { ...units, system: 'astro' }, 3) : '—'}</span>
        <span className="l opt" title="Integration steps per second of real time">Steps/s</span>
        <span className="v opt">{paused ? '—' : fmtNum(Math.round(stats.stepsPerSecond), 3)}</span>
        <span className="l opt" title={stats.threaded ? 'Rendering frame rate. Physics runs in a separate worker thread.' : 'Rendering frame rate. Physics is sharing the main thread (no worker available).'}>FPS</span>
        <span className={`v opt w-fps${stats.fps > 0 && stats.fps < 24 ? ' warn' : ''}`}>{stats.fps > 0 ? Math.round(stats.fps) : '—'}</span>
        <span className="l" title="Massive bodies · massless test particles">Bodies</span>
        <span className="v w-bodies">{stats.bodyCount}{stats.particleCount > 0 ? ` · ${stats.particleCount.toLocaleString('en-US')}` : ''}</span>
        <span className="status-btn">
          <IconButton tip="Event log" tipPos="left" active={logOpen} onClick={() => useUI.getState().togglePopover('log')}>{Icons.list}</IconButton>
          {eventCount > 0 && <span className="badge">{eventCount > 99 ? '99+' : eventCount}</span>}
        </span>
      </div>
    </footer>
  );
}
