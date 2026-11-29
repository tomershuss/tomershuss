/** Global keyboard shortcuts. Ignored while typing in a field. */
import * as runtime from '../../app/runtime';
import { useStore } from '../../app/store';
import { useUI } from '../uiStore';
import { removeWithUndo, stepRate, toggleReverse, toggleView } from './actions';

function typing(e: KeyboardEvent): boolean {
  const t = e.target as HTMLElement | null;
  if (!t) return false;
  const tag = t.tagName;
  return tag === 'INPUT' && (t as HTMLInputElement).type !== 'range' && (t as HTMLInputElement).type !== 'checkbox' || tag === 'TEXTAREA' || tag === 'SELECT' || t.isContentEditable;
}

export function installShortcuts(): () => void {
  const onKey = (e: KeyboardEvent) => {
    const ui = useUI.getState();
    const st = useStore.getState();
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 'k') { e.preventDefault(); ui.set({ searchOpen: !ui.searchOpen }); return; }
    if (e.key === 'Escape') {
      if (ui.dismiss()) { e.preventDefault(); return; }
      if (typing(e)) return;
      if (st.tool !== 'select') { st.set({ tool: 'select' }); return; }
      if (st.selectedId !== null) st.set({ selectedId: null });
      return;
    }
    if (typing(e) || mod || e.altKey || ui.searchOpen || ui.dialog) return;
    // A control focused with the keyboard keeps Space/Enter for itself.
    const tag = (e.target as HTMLElement | null)?.tagName;
    if ((e.key === ' ' || e.key === 'Enter') && (tag === 'BUTTON' || tag === 'A' || tag === 'SUMMARY')) return;
    switch (e.key) {
      case ' ': e.preventDefault(); runtime.togglePause(); break;
      case ',': case '<': stepRate(-1); break;
      case '.': case '>': stepRate(1); break;
      case '/': e.preventDefault(); ui.set({ searchOpen: true }); break;
      case '?': ui.openDialog('help', 'shortcuts'); break;
      case '1': st.set({ tool: 'select' }); break;
      case '2': st.set({ tool: 'move' }); break;
      case '3': st.set({ tool: 'launch' }); break;
      case 'f': case 'F': if (st.selectedId !== null) runtime.focusBody(st.selectedId, true); break;
      case 'r': case 'R': toggleReverse(); break;
      case 't': case 'T': toggleView('trails'); break;
      case 'o': case 'O': toggleView('orbits'); break;
      case 'l': case 'L': toggleView('labels'); break;
      case 'g': case 'G': toggleView('grid'); break;
      case 'c': case 'C': ui.toggleCharts(); break;
      case 'i': case 'I': {
        const visible = ui.inspectorMode === 'open' || (ui.inspectorMode === 'auto' && st.selectedId !== null);
        ui.set({ inspectorMode: visible ? 'closed' : 'open' });
        break;
      }
      case 'Delete': case 'Backspace': if (st.selectedId !== null) { e.preventDefault(); void removeWithUndo(st.selectedId); } break;
      default: return;
    }
  };
  // After a mouse click, drop focus from the clicked button so Space goes back to play/pause
  // instead of re-pressing it. Keyboard-initiated clicks (detail === 0) keep their focus.
  const onClick = (e: MouseEvent) => {
    if (e.detail === 0) return;
    const a = document.activeElement as HTMLElement | null;
    if (a && (a.tagName === 'BUTTON' || a.tagName === 'SUMMARY' || (a.tagName === 'INPUT' && ['range', 'checkbox', 'color'].includes((a as HTMLInputElement).type)))) a.blur();
  };
  window.addEventListener('keydown', onKey);
  window.addEventListener('click', onClick);
  return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('click', onClick); };
}
