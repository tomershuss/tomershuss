import { useStore, type MassUnit, type Tool } from '../../app/store';
import { useUI } from '../uiStore';
import { IconButton, Icons, Segmented } from '../components/primitives';
import { MASS_UNITS } from '../../app/units';
import { downloadScreenshot } from './actions';

const TOOLS: { id: Tool; label: string; icon: React.ReactNode; tip: string }[] = [
  { id: 'select', label: 'Select', icon: Icons.cursor, tip: 'Select and orbit the camera (1)' },
  { id: 'move', label: 'Move', icon: Icons.move, tip: 'Drag a body to a new position (2)' },
  { id: 'launch', label: 'Launch', icon: Icons.launch, tip: 'Click and drag to launch a new body (3)' },
];

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

export function Brand() {
  return (
    <div className="brand" aria-label="Astrolabe">
      <svg viewBox="0 0 32 32" aria-hidden="true">
        <circle cx="16" cy="16" r="13" fill="none" stroke="rgba(255,255,255,0.22)" strokeWidth="1" />
        <ellipse cx="16" cy="16" rx="13" ry="5.4" fill="none" stroke="#6cc7ff" strokeWidth="1.3" transform="rotate(-28 16 16)" />
        <circle cx="16" cy="16" r="4.2" fill="#ffb454" />
        <circle cx="26.6" cy="9.6" r="1.7" fill="#e6eaf0" />
      </svg>
      <span className="word">Astrolabe</span>
    </div>
  );
}

export function TopBar() {
  const name = useStore((s) => s.universeName);
  const tool = useStore((s) => s.tool);
  const units = useStore((s) => s.units);
  const setUnits = useStore((s) => s.setUnits);
  const set = useStore((s) => s.set);
  const popover = useUI((s) => s.popover);
  const chartsOpen = useUI((s) => s.chartsOpen);
  const inspectorMode = useUI((s) => s.inspectorMode);
  const hasSelection = useStore((s) => s.selectedId !== null);
  const ui = useUI.getState();
  const inspectorVisible = inspectorMode === 'open' || (inspectorMode === 'auto' && hasSelection);

  return (
    <header className="topbar">
      <Brand />
      <span className="vsep" style={{ height: 18, alignSelf: 'center' }} />
      <button type="button" className="universe-name" onClick={() => ui.showLeft('scenarios')} data-tip="Open the scenario library" data-tip-pos="below" data-tour="universe">
        <span>{name || 'Loading…'}</span>{Icons.chevronDown}
      </button>
      <span className="spacer" />
      <button type="button" className="search-trigger" onClick={() => ui.set({ searchOpen: true })} data-tour="search" aria-label="Search bodies and scenarios">
        {Icons.search}<span className="grow">Search bodies and scenarios</span><span className="kbd">{isMac ? '⌘K' : 'Ctrl K'}</span>
      </button>
      <span className="spacer" />
      <div className="tool-switch" role="radiogroup" aria-label="Pointer tool" data-tour="tools">
        {TOOLS.map((t) => (
          <button key={t.id} type="button" role="radio" aria-checked={tool === t.id} className={tool === t.id ? 'on' : ''} onClick={() => set({ tool: t.id })} data-tip={t.tip} data-tip-pos="below">
            {t.icon}<span className="lbl">{t.label}</span>
          </button>
        ))}
      </div>
      <span className="vsep" style={{ height: 18, alignSelf: 'center' }} />
      <IconButton tip="View and camera settings" tipPos="below" active={popover === 'view'} onClick={() => ui.togglePopover('view')}>{Icons.eye}</IconButton>
      <IconButton tip="Physics settings" tipPos="below" active={popover === 'physics'} onClick={() => ui.togglePopover('physics')}>{Icons.atom}</IconButton>
      <span data-tour="charts"><IconButton tip="Charts (C)" tipPos="below" active={chartsOpen} onClick={() => ui.toggleCharts()}>{Icons.chart}</IconButton></span>
      <IconButton tip="Inspector (I)" tipPos="below" active={inspectorVisible} onClick={() => ui.set({ inspectorMode: inspectorVisible ? 'closed' : 'open' })}>{Icons.info}</IconButton>
      <span className="vsep" style={{ height: 18, alignSelf: 'center' }} />
      <IconButton tip="Save or load a universe" tipPos="below" onClick={() => ui.openDialog('save')}>{Icons.folder}</IconButton>
      <IconButton tip="Save a picture of the view" tipPos="below" onClick={downloadScreenshot}>{Icons.camera}</IconButton>
      <IconButton tip="Help, shortcuts and physics notes (?)" tipPos="below" onClick={() => ui.openDialog('help')}>{Icons.help}</IconButton>
      <span className="vsep" style={{ height: 18, alignSelf: 'center' }} />
      <div className="row" style={{ gap: 4 }} data-tour="units">
        <Segmented
          value={units.system}
          options={[{ value: 'astro', label: 'AU', tip: 'Astronomical units: AU, km/s, days, years' }, { value: 'si', label: 'SI', tip: 'SI units: metres, kilograms, seconds' }]}
          onChange={(system) => setUnits({ system })}
        />
        <select
          className="field mass-unit" aria-label="Mass unit" title="Mass unit" value={units.system === 'si' ? 'kg' : units.mass} disabled={units.system === 'si'}
          onChange={(e) => setUnits({ mass: e.target.value as MassUnit })}
        >
          {MASS_UNITS.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
        </select>
      </div>
    </header>
  );
}
