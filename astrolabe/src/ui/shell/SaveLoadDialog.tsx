import { useRef, useState } from 'react';
import { useStore } from '../../app/store';
import * as runtime from '../../app/runtime';
import { deleteSave, exportToFile, importFromFile, listSaves, loadSave, saveUniverse, type SaveMeta } from '../../app/persistence';
import { fmtDate } from '../../app/units';
import { Button, IconButton, Icons } from '../components/primitives';
import { useUI } from '../uiStore';
import { Modal } from './Modal';

function when(ms: number): string {
  const d = new Date(ms);
  return d.toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function SaveLoadDialog() {
  const universeName = useStore((s) => s.universeName);
  const [name, setName] = useState(universeName || 'My universe');
  const [saves, setSaves] = useState<SaveMeta[]>(() => listSaves());
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const ui = useUI.getState();
  const close = () => ui.set({ dialog: null });

  const save = async () => {
    setBusy(true); setError(null);
    try {
      const u = await runtime.client.getUniverse();
      const meta = saveUniverse(name, u);
      setSaves(listSaves());
      ui.notify(`Saved “${meta.name}”`, { kind: 'ok' });
    } catch (err) { setError(err instanceof Error ? err.message : String(err)); }
    setBusy(false);
  };
  const load = (m: SaveMeta) => {
    const u = loadSave(m.id);
    if (!u) { setError(`“${m.name}” could not be read. The stored data is damaged.`); return; }
    ui.set({ experimentOpen: false });
    runtime.loadUniverse(u);
    close();
    ui.notify(`Loaded “${m.name}”`, { kind: 'ok' });
  };
  const exportFile = async () => {
    setError(null);
    try { exportToFile(await runtime.client.getUniverse(), name); } catch (err) { setError(err instanceof Error ? err.message : String(err)); }
  };
  const importFile = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    try {
      const u = await importFromFile(file);
      runtime.loadUniverse(u);
      close();
      ui.notify(`Loaded “${u.name}” from file`, { kind: 'ok' });
    } catch (err) { setError(err instanceof Error ? err.message : String(err)); }
    if (fileRef.current) fileRef.current.value = '';
  };
  const overwrite = saves.some((m) => m.name === name.trim());

  return (
    <Modal title="Save and load" onClose={close}>
      <div className="panel-title" style={{ marginBottom: 6 }}>Save the current universe</div>
      <div className="row">
        <input className="field grow" value={name} spellCheck={false} aria-label="Save name" onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void save(); e.stopPropagation(); }} />
        <Button variant="primary" onClick={() => { void save(); }} disabled={busy || !name.trim()}>{Icons.save} {overwrite ? 'Overwrite' : 'Save'}</Button>
      </div>
      <div className="hint" style={{ marginTop: 6 }}>Saves every body, test particle and physics setting at the current instant, in this browser only. Use a file to move a universe between browsers or share it.</div>
      <div className="row" style={{ marginTop: 10 }}>
        <Button onClick={() => { void exportFile(); }}>{Icons.download} Export file</Button>
        <Button onClick={() => fileRef.current?.click()}>{Icons.upload} Import file…</Button>
        <input ref={fileRef} type="file" accept=".json,application/json" style={{ display: 'none' }} onChange={(e) => { void importFile(e.target.files?.[0]); }} />
      </div>
      {error && <div className="err" role="alert">{error}</div>}
      <div className="sep" style={{ margin: '16px 0 12px' }} />
      <div className="panel-title" style={{ marginBottom: 8 }}>Saved in this browser</div>
      {saves.length === 0 ? (
        <div className="empty" style={{ padding: '14px 0 4px' }}><strong>No saved universes yet</strong>Build something, name it above and press Save.</div>
      ) : saves.map((m) => (
        <div className="save-row" key={m.id}>
          <div style={{ minWidth: 0 }}>
            <div className="nm">{m.name}</div>
            <div className="meta">{when(m.savedAt)} · {m.bodyCount} bodies{m.particleCount ? ` · ${m.particleCount.toLocaleString('en-US')} particles` : ''} · {fmtDate(m.time, m.epochJD, false)} · {(m.size / 1024).toFixed(0)} kB</div>
          </div>
          <div className="row" style={{ gap: 4 }}>
            <Button small onClick={() => load(m)}>Load</Button>
            <IconButton tip="Delete this save" tipPos="left" onClick={() => { deleteSave(m.id); setSaves(listSaves()); }}>{Icons.trash}</IconButton>
          </div>
        </div>
      ))}
    </Modal>
  );
}
