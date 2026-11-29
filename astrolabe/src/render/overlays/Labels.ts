/**
 * Body labels (HTML, pooled, decluttered by priority) plus the selection reticle and hover ring.
 */
import type { Layer, RenderContext } from '../context';
import type { Renderer } from '../Renderer';
import { overlayRoot } from './util';

interface LabelEl { el: HTMLDivElement; id: number; text: string; cls: string; on: boolean; x: number; y: number; w: number; opacity: number; seen: number }

const KIND_PRIORITY: Record<string, number> = {
  star: 500, blackhole: 480, planet: 400, dwarf: 300, spacecraft: 260, moon: 240, comet: 220, asteroid: 150, fragment: 40,
};
const MAX_LABELS = 90;

export class LabelsLayer implements Layer {
  name = 'labels';
  private layer: HTMLDivElement;
  private root: HTMLDivElement;
  private labels = new Map<number, LabelEl>();
  private reticle: HTMLDivElement;
  private hover: HTMLDivElement;
  private frame = 0;
  private cand: { i: number; pr: number }[] = [];
  private rects: number[] = [];
  private passive = false;
  private massFloor = 0;

  constructor(private ctx: RenderContext, private renderer: Renderer) {
    this.root = overlayRoot(ctx);
    this.layer = document.createElement('div');
    this.layer.className = 'ov-layer';
    this.root.appendChild(this.layer);
    this.reticle = document.createElement('div');
    this.reticle.className = 'ov-reticle';
    this.hover = document.createElement('div');
    this.hover.className = 'ov-hover';
    this.reticle.style.display = 'none'; this.hover.style.display = 'none';
    this.layer.append(this.hover, this.reticle);
    // Labels sit above the canvas: pass wheel events through so zooming still works over them.
    this.layer.addEventListener('wheel', (e) => {
      e.preventDefault();
      ctx.canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: e.deltaY, deltaX: e.deltaX, deltaMode: e.deltaMode, clientX: e.clientX, clientY: e.clientY, ctrlKey: e.ctrlKey, shiftKey: e.shiftKey, cancelable: true }));
    }, { passive: false });
  }

  private make(id: number): LabelEl {
    const el = document.createElement('div');
    el.className = 'ov-label';
    const L: LabelEl = { el, id, text: '', cls: '', on: false, x: 0, y: 0, w: 40, opacity: 0, seen: 0 };
    const store = this.ctx.store;
    el.addEventListener('click', (e) => { e.stopPropagation(); store.getState().set({ selectedId: L.id }); });
    el.addEventListener('dblclick', (e) => { e.stopPropagation(); store.getState().set({ selectedId: L.id }); this.renderer.focusOn(L.id, { fit: true }); });
    el.addEventListener('pointerenter', () => { if (store.getState().hoverId !== L.id) store.getState().set({ hoverId: L.id }); });
    el.addEventListener('pointerleave', () => { if (store.getState().hoverId === L.id) store.getState().set({ hoverId: null }); });
    this.layer.appendChild(el);
    return L;
  }

  /** In crowded systems only the heaviest minor bodies get labels. */
  onStructure(ctx: RenderContext): void {
    this.massFloor = 0;
    if (ctx.n <= 48) return;
    const masses: number[] = [];
    for (let i = 0; i < ctx.n; i++) { const b = ctx.bodies[i]; if (b.kind !== 'star' && b.kind !== 'blackhole' && b.gen === 0) masses.push(b.mass); }
    masses.sort((a, b) => b - a);
    this.massFloor = masses[Math.min(masses.length - 1, 13)] ?? 0;
  }

  onReset(): void {
    for (const L of this.labels.values()) L.el.remove();
    this.labels.clear();
  }

  update(ctx: RenderContext): void {
    this.frame++;
    const app = ctx.app;
    const passive = app.tool !== 'select';
    if (passive !== this.passive) { this.passive = passive; this.root.classList.toggle('ov-passive', passive); }
    const sel = ctx.indexOf(app.selectedId), hov = ctx.indexOf(app.hoverId), foc = ctx.indexOf(app.focusId);
    const S = ctx.screen;

    this.placeRing(this.reticle, ctx, sel, 7, 11);
    this.placeRing(this.hover, ctx, hov !== sel ? hov : -1, 4, 8);

    // Candidates
    const cand = this.cand;
    let nc = 0;
    if (app.view.labels) {
      for (let i = 0; i < ctx.n; i++) {
        const s4 = i * 4;
        if (S[s4 + 3] < 0) continue;
        const x = S[s4], y = S[s4 + 1];
        if (x < -40 || y < -20 || x > ctx.width + 40 || y > ctx.height + 20) continue;
        const b = ctx.bodies[i];
        const special = i === sel || i === hov;
        if (!special && (ctx.fade[i] < 0.08 || b.gen > 0)) continue;
        if (!special && this.massFloor > 0 && b.mass < this.massFloor && b.kind !== 'star' && b.kind !== 'blackhole' && i !== foc) continue;
        let pr = (KIND_PRIORITY[b.kind] ?? 100) + Math.min(60, Math.max(0, Math.log10(Math.max(b.mass, 1)) * 2));
        if (i === sel) pr += 2000; else if (i === hov) pr += 1500; else if (i === foc) pr += 800;
        const prev = this.labels.get(b.id);
        if (prev?.on) pr += 25; // hysteresis: visible labels keep their place
        let c = cand[nc];
        if (!c) { c = { i, pr }; cand[nc] = c; } else { c.i = i; c.pr = pr; }
        nc++;
      }
    }
    cand.length = nc;
    cand.sort((a, b) => b.pr - a.pr);

    // Greedy placement against already placed rectangles.
    const rects = this.rects;
    rects.length = 0;
    let placed = 0;
    for (let k = 0; k < nc && placed < MAX_LABELS; k++) {
      const i = cand[k].i, s4 = i * 4, b = ctx.bodies[i];
      const special = cand[k].pr >= 1400;
      let L = this.labels.get(b.id);
      const text = b.name;
      const w = L && L.text === text ? L.w : text.length * 6.3 + 12;
      // Clear the selection reticle / hover ring when one is drawn around this body.
      const ringR = i === sel ? Math.max(S[s4 + 2] + 7, 11) : i === hov ? Math.max(S[s4 + 2] + 4, 8) : 0;
      const x = S[s4] + Math.max(S[s4 + 2], 2.5, ringR) + 5, y = S[s4 + 1] - 8;
      const x1 = x + w, y1 = y + 16;
      let ok = true;
      if (!special) {
        for (let r = 0; r < rects.length; r += 4) {
          if (x < rects[r + 2] && x1 > rects[r] && y < rects[r + 3] && y1 > rects[r + 1]) { ok = false; break; }
        }
      }
      if (!ok) continue;
      rects.push(x, y, x1, y1);
      placed++;
      if (!L) { L = this.make(b.id); this.labels.set(b.id, L); }
      L.seen = this.frame;
      const cls = `k-${b.kind}${i === sel ? ' sel' : ''}${i === hov ? ' hover' : ''}`;
      if (L.text !== text) { L.el.textContent = text; L.text = text; L.w = text.length * 6.3 + 12; }
      if (L.cls !== cls || !L.on) { L.el.className = `ov-label on ${cls}`; L.cls = cls; L.on = true; }
      if (Math.abs(L.x - x) > 0.05 || Math.abs(L.y - y) > 0.05) { L.el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`; L.x = x; L.y = y; }
      const op = special ? 1 : Math.min(1, ctx.fade[i] * 1.15);
      if (Math.abs(L.opacity - op) > 0.02) { L.el.style.opacity = op.toFixed(2); L.opacity = op; }
    }
    // Hide the rest; drop elements of bodies that are long gone.
    for (const [id, L] of this.labels) {
      if (L.seen === this.frame) continue;
      if (L.on) { L.el.className = `ov-label ${L.cls}`; L.el.style.opacity = '0'; L.opacity = 0; L.on = false; }
      if (this.frame - L.seen > 600 && ctx.indexOf(id) < 0) { L.el.remove(); this.labels.delete(id); }
    }
  }

  private placeRing(el: HTMLDivElement, ctx: RenderContext, i: number, pad: number, minR: number): void {
    if (i < 0 || ctx.screen[i * 4 + 3] < 0) { if (el.style.display !== 'none') el.style.display = 'none'; return; }
    const s4 = i * 4;
    const x = ctx.screen[s4], y = ctx.screen[s4 + 1];
    const r = Math.max(ctx.screen[s4 + 2] + pad, minR);
    // A ring much larger than the view is just noise (camera sitting next to the body).
    if (r > Math.max(ctx.width, ctx.height) || x < -r || y < -r || x > ctx.width + r || y > ctx.height + r) { if (el.style.display !== 'none') el.style.display = 'none'; return; }
    if (el.style.display === 'none') el.style.display = '';
    el.style.width = el.style.height = `${(2 * r).toFixed(1)}px`;
    el.style.transform = `translate3d(${(x - r).toFixed(1)}px, ${(y - r).toFixed(1)}px, 0)`;
  }

  dispose(): void { this.layer.remove(); this.labels.clear(); }
}
