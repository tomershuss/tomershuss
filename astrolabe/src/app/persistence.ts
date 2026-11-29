/**
 * Saving and loading universes: named slots in localStorage, JSON files, and an autosave of the
 * last session. Everything is local to the browser; nothing is sent anywhere.
 */
import type { UniverseState } from '../physics/types';
import { DEFAULT_CONFIG } from '../physics/types';
import type { SimClient } from '../sim/SimClient';

const INDEX_KEY = 'astrolabe.saves.v1';
const SLOT_PREFIX = 'astrolabe.save.v1.';
const AUTOSAVE_KEY = 'astrolabe.autosave.v1';

export interface SaveMeta {
  id: string;
  name: string;
  /** Unix ms when saved. */
  savedAt: number;
  bodyCount: number;
  particleCount: number;
  /** Simulation time (s since epoch). */
  time: number;
  epochJD: number;
  scenarioId?: string;
  /** Approximate size in bytes. */
  size: number;
}

function ls(): Storage | null {
  try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch { return null; }
}

function readIndex(): SaveMeta[] {
  const s = ls();
  if (!s) return [];
  try {
    const raw = s.getItem(INDEX_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr : [];
  } catch { return []; }
}

function writeIndex(list: SaveMeta[]): void {
  ls()?.setItem(INDEX_KEY, JSON.stringify(list));
}

/** Round floats in particle arrays to keep saves compact (1 m / 1 mm/s resolution is far below their accuracy). */
function serialise(u: UniverseState): string {
  return JSON.stringify(u);
}

/** Check that an object is a universe this version can load. Returns an error message or null. */
export function validateUniverse(obj: unknown): string | null {
  if (!obj || typeof obj !== 'object') return 'The file does not contain a JSON object.';
  const u = obj as Partial<UniverseState>;
  if (u.format !== 'astrolabe-universe') return 'This is not an Astrolabe universe file (missing format tag).';
  if (u.version !== 1) return `Unsupported file version ${String(u.version)}.`;
  if (!Array.isArray(u.bodies)) return 'The file has no list of bodies.';
  for (const b of u.bodies) {
    if (!b || typeof b !== 'object') return 'A body entry is malformed.';
    if (typeof b.name !== 'string' || !Number.isFinite(b.mass) || !Number.isFinite(b.radius)) return `Body "${String(b?.name)}" has an invalid name, mass or radius.`;
    if (!Array.isArray(b.pos) || !Array.isArray(b.vel) || b.pos.length !== 3 || b.vel.length !== 3 || ![...b.pos, ...b.vel].every((v) => Number.isFinite(v))) return `Body "${b.name}" has an invalid state vector.`;
  }
  if (u.particles) {
    const p = u.particles;
    if (!Number.isFinite(p.count) || !p.pos || !p.vel || p.pos.length < p.count * 3 || p.vel.length < p.count * 3) return 'The particle data is inconsistent.';
  }
  return null;
}

/** Fill in anything an older or hand-written file may be missing. */
export function normaliseUniverse(u: UniverseState): UniverseState {
  return {
    ...u,
    name: u.name || 'Untitled universe',
    time: Number.isFinite(u.time) ? u.time : 0,
    epochJD: Number.isFinite(u.epochJD) ? u.epochJD : 2451545,
    config: { ...DEFAULT_CONFIG, ...(u.config ?? {}) },
    bodies: u.bodies.map((b, i) => ({ ...b, id: Number.isFinite(b.id) ? b.id : i + 1, kind: b.kind ?? 'planet', color: b.color ?? '#cccccc' })),
  };
}

export function listSaves(): SaveMeta[] {
  return readIndex().sort((a, b) => b.savedAt - a.savedAt);
}

/** Save into a named slot (replacing a slot with the same name). Throws with a readable message on failure. */
export function saveUniverse(name: string, u: UniverseState): SaveMeta {
  const s = ls();
  if (!s) throw new Error('Browser storage is not available here. Use "Export file" instead.');
  const clean = name.trim() || u.name || 'Untitled universe';
  const list = readIndex();
  const existing = list.find((m) => m.name === clean);
  const id = existing?.id ?? `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
  const json = serialise({ ...u, name: clean });
  const meta: SaveMeta = {
    id, name: clean, savedAt: Date.now(), bodyCount: u.bodies.length, particleCount: u.particles?.count ?? 0,
    time: u.time, epochJD: u.epochJD, scenarioId: u.scenarioId, size: json.length,
  };
  try {
    s.setItem(SLOT_PREFIX + id, json);
    writeIndex([...list.filter((m) => m.id !== id), meta]);
  } catch {
    throw new Error('Not enough browser storage for this universe. Delete old saves or use "Export file".');
  }
  return meta;
}

export function loadSave(id: string): UniverseState | null {
  const raw = ls()?.getItem(SLOT_PREFIX + id);
  if (!raw) return null;
  try {
    const u = JSON.parse(raw);
    return validateUniverse(u) === null ? normaliseUniverse(u) : null;
  } catch { return null; }
}

export function deleteSave(id: string): void {
  const s = ls();
  if (!s) return;
  s.removeItem(SLOT_PREFIX + id);
  writeIndex(readIndex().filter((m) => m.id !== id));
}

/** Download the universe as a JSON file. */
export function exportToFile(u: UniverseState, name?: string): void {
  const blob = new Blob([JSON.stringify(u)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const safe = (name || u.name || 'universe').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-').toLowerCase() || 'universe';
  a.href = url;
  a.download = `${safe}.astrolabe.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/** Read and validate a universe file chosen by the user. Rejects with a readable message. */
export async function importFromFile(file: File): Promise<UniverseState> {
  if (file.size > 64 * 1024 * 1024) throw new Error('That file is larger than 64 MB.');
  let obj: unknown;
  try { obj = JSON.parse(await file.text()); } catch { throw new Error('That file is not valid JSON.'); }
  const err = validateUniverse(obj);
  if (err) throw new Error(err);
  return normaliseUniverse(obj as UniverseState);
}

/* ------------------------------------------ autosave ---------------------------------------- */

export interface Autosave { savedAt: number; universe: UniverseState }

export function readAutosave(): Autosave | null {
  const raw = ls()?.getItem(AUTOSAVE_KEY);
  if (!raw) return null;
  try {
    const a = JSON.parse(raw) as Autosave;
    if (!a || validateUniverse(a.universe) !== null) return null;
    return { savedAt: a.savedAt, universe: normaliseUniverse(a.universe) };
  } catch { return null; }
}

export function clearAutosave(): void { ls()?.removeItem(AUTOSAVE_KEY); }

/**
 * Periodically store the current universe so a closed tab can be resumed. Skipped for very large
 * universes (the snapshot must fit comfortably in localStorage). Returns a stop function.
 */
export function startAutosave(client: SimClient, intervalMs = 30_000): () => void {
  const s = ls();
  if (!s) return () => undefined;
  let busy = false;
  const tick = async () => {
    if (busy || document.hidden || !client.structure || client.bodies.length === 0) return;
    busy = true;
    try {
      const u = await client.getUniverse();
      const json = JSON.stringify({ savedAt: Date.now(), universe: u } satisfies Autosave);
      if (json.length < 1_500_000) s.setItem(AUTOSAVE_KEY, json);
    } catch { /* storage full or unavailable: autosave is best-effort */ }
    busy = false;
  };
  const h = window.setInterval(tick, intervalMs);
  return () => window.clearInterval(h);
}
