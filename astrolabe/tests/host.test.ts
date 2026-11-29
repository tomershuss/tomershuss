/**
 * Simulation host (the code that runs inside the Web Worker): pacing, keyframes and rewind, reset,
 * live edits, predictions and event detection. Covers acceptance criteria W2–W4.
 */
import { describe, expect, it } from 'vitest';
import { SimHost } from '../src/sim/SimHost';
import type { Frame, FromHost, Prediction, Structure } from '../src/sim/protocol';
import { buildSolarSystem } from '../src/data/solarSystem';
import { scenarioById } from '../src/data/scenarios';
import { AU, DAY, G_SI, M_EARTH, M_SUN, YEAR } from '../src/physics/constants';
import { stateToElements } from '../src/physics/kepler';
import type { UniverseState } from '../src/physics/types';

class Harness {
  frames: Frame[] = [];
  structures: Structure[] = [];
  predictions: Prediction[] = [];
  universes: UniverseState[] = [];
  added: number[] = [];
  host = new SimHost((msg: FromHost) => {
    if (msg.type === 'frame') this.frames.push(msg.frame);
    else if (msg.type === 'structure') this.structures.push(msg.structure);
    else if (msg.type === 'prediction') this.predictions.push(msg.prediction);
    else if (msg.type === 'universe') this.universes.push(msg.universe);
    else if (msg.type === 'bodyAdded') this.added.push(msg.id);
  });
  get last(): Frame { return this.frames[this.frames.length - 1]; }
  get bodies() { return this.structures[this.structures.length - 1].bodies; }
  /** Run the host loop for a number of real milliseconds. */
  async run(ms: number): Promise<void> {
    const end = performance.now() + ms;
    while (performance.now() < end) { this.host.tick(); await new Promise((r) => setTimeout(r, 4)); }
  }
  id(name: string): number { return this.bodies.find((b) => b.name === name)!.id; }
  pos(name: string): [number, number, number] {
    const i = this.bodies.findIndex((b) => b.name === name), f = this.last;
    return [f.pos[i * 3], f.pos[i * 3 + 1], f.pos[i * 3 + 2]];
  }
}

const small = (): UniverseState => buildSolarSystem({ planets: ['Earth', 'Jupiter'], moons: true, dwarfs: false, comets: false, belt: 50, trojans: 0 }).build('host', {}, { view: { rate: 10 * DAY } });

describe('Simulation host', () => {
  it('honours the requested rate and reports it (W2)', async () => {
    const h = new Harness();
    h.host.handle({ type: 'load', universe: small() });
    await h.run(700);
    const f = h.last;
    expect(f.paused).toBe(false);
    expect(f.time).toBeGreaterThan(3 * DAY);
    // Achieved rate within 15 % of the request once running, and not flagged as limited.
    expect(Math.abs(f.achievedRate / (10 * DAY) - 1)).toBeLessThan(0.15);
    expect(f.limited).toBe(false);
    expect(f.n).toBe(h.bodies.length);
    expect(f.particleCount).toBe(50);
  });

  it('reports when the physics cannot keep up instead of lowering accuracy (W2)', async () => {
    const h = new Harness();
    const u = buildSolarSystem({ belt: 0, trojans: 0 }).build('full', {}, { view: { rate: 5000 * YEAR } });
    h.host.handle({ type: 'load', universe: u });
    await h.run(900);
    const f = h.last;
    expect(f.limited).toBe(true);
    expect(Math.abs(f.achievedRate)).toBeLessThan(5000 * YEAR * 0.5);
    // The step was still chosen by the integrator's accuracy criterion (about 70 minutes for Io).
    expect(Math.abs(f.dt)).toBeLessThan(3 * 3600);
    expect(f.diag ?? h.frames.filter((x) => x.diag).pop()!.diag).toBeDefined();
  });

  it('pause, single step and reverse (W3)', async () => {
    const h = new Harness();
    h.host.handle({ type: 'load', universe: small() });
    await h.run(200);
    h.host.handle({ type: 'setPaused', paused: true });
    await h.run(60);
    const t0 = h.last.time;
    await h.run(120);
    expect(h.last.time).toBe(t0);
    h.host.handle({ type: 'step', count: 1, dir: 1 });
    await h.run(60);
    expect(h.last.time).toBeGreaterThan(t0);
    const t1 = h.last.time;
    h.host.handle({ type: 'setRate', rate: -10 * DAY });
    h.host.handle({ type: 'setPaused', paused: false });
    await h.run(300);
    expect(h.last.time).toBeLessThan(t1);
    expect(h.last.achievedRate).toBeLessThan(0);
  });

  it('timeline scrubbing restores an earlier keyframe, including bodies destroyed since (W3)', async () => {
    const h = new Harness();
    h.host.handle({ type: 'load', universe: small() });
    await h.run(300);
    h.host.handle({ type: 'setPaused', paused: true });
    await h.run(40);
    const tKey = h.last.time;
    const moon0 = h.pos('Moon');
    const n0 = h.bodies.length;
    h.host.handle({ type: 'removeBody', id: h.id('Moon') });
    h.host.handle({ type: 'setPaused', paused: false });
    await h.run(300);
    expect(h.bodies.length).toBe(n0 - 1);
    expect(h.last.history!.count).toBeGreaterThan(1);
    h.host.handle({ type: 'setPaused', paused: true });
    h.host.handle({ type: 'restore', time: tKey });
    await h.run(60);
    expect(h.bodies.length).toBe(n0);
    expect(h.last.time).toBe(tKey);
    const moon1 = h.pos('Moon');
    expect(Math.hypot(moon1[0] - moon0[0], moon1[1] - moon0[1], moon1[2] - moon0[2])).toBe(0);
  });

  it('reset returns to the loaded universe (W3)', async () => {
    const h = new Harness();
    h.host.handle({ type: 'load', universe: small() });
    const e0 = small().bodies[1].pos;
    await h.run(340);
    expect(h.last.time).toBeGreaterThan(0);
    h.host.handle({ type: 'reset' });
    h.host.handle({ type: 'setPaused', paused: true });
    await h.run(60);
    expect(h.last.time).toBe(0);
    expect(h.last.pos[3]).toBe(e0[0]);
    expect(h.structures[h.structures.length - 1].fresh || h.structures.some((s) => s.fresh)).toBe(true);
  });

  it('edits take effect immediately: mass, velocity, G (W4)', async () => {
    const h = new Harness();
    h.host.handle({ type: 'load', universe: { ...small(), view: { paused: true } } });
    await h.run(40);
    const ie = h.bodies.findIndex((b) => b.name === 'Earth'), is = h.bodies.findIndex((b) => b.name === 'Sun');
    const accMag = () => { const f = h.last; return Math.hypot(f.acc[ie * 3], f.acc[ie * 3 + 1], f.acc[ie * 3 + 2]); };
    const a0 = accMag();
    const epoch0 = h.last.ledgerEpoch;
    h.host.handle({ type: 'updateBody', id: h.id('Sun'), patch: { mass: 2 * M_SUN } });
    await h.run(40);
    // The Moon contributes a little to Earth's acceleration, so the ratio is close to 2, not exact.
    expect(Math.abs(accMag() / a0 - 2)).toBeLessThan(0.01);
    expect(h.bodies[is].mass).toBe(2 * M_SUN);
    h.host.handle({ type: 'setConfig', patch: { G: 3 * G_SI } });
    await h.run(40);
    expect(Math.abs(accMag() / a0 - 6)).toBeLessThan(0.03);
    expect(h.structures[h.structures.length - 1].config.G).toBe(3 * G_SI);
    // The conservation baseline is told to restart.
    expect(h.last.ledgerEpoch).toBeGreaterThan(epoch0);
  });

  it('adding and removing bodies updates the structure (W4)', async () => {
    const h = new Harness();
    h.host.handle({ type: 'load', universe: { ...small(), view: { paused: true } } });
    await h.run(40);
    const n0 = h.bodies.length;
    h.host.handle({ type: 'addBody', requestId: 1, body: { name: 'Probe', kind: 'spacecraft', mass: 500, radius: 2, color: '#fff', pos: [2 * AU, 0, 0], vel: [0, 2e4, 0] } });
    await h.run(40);
    expect(h.added.length).toBe(1);
    expect(h.bodies.length).toBe(n0 + 1);
    expect(h.bodies.find((b) => b.id === h.added[0])!.name).toBe('Probe');
    h.host.handle({ type: 'removeBody', id: h.added[0] });
    await h.run(40);
    expect(h.bodies.length).toBe(n0);
  });

  it('predicts a trajectory that matches the orbit actually followed', async () => {
    const h = new Harness();
    h.host.handle({ type: 'load', universe: { ...small(), view: { paused: true } } });
    await h.run(40);
    const span = 0.5 * YEAR;
    h.host.handle({ type: 'predict', requestId: 9, bodyId: h.id('Earth'), duration: span, samples: 41, relativeTo: h.id('Sun') });
    const p = h.predictions[0];
    expect(p.count).toBe(41);
    expect(p.collided).toBe(false);
    // Half a year later Earth is on the opposite side of the Sun: compare with a real integration.
    h.host.handle({ type: 'setRate', rate: span / 2 });
    h.host.handle({ type: 'setPaused', paused: false });
    while (h.last.time < span * 0.9) await h.run(20);
    h.host.handle({ type: 'setPaused', paused: true });
    await h.run(40);
    expect(h.last.time).toBeLessThan(span);
    const e = h.pos('Earth'), s = h.pos('Sun');
    const frac = h.last.time / span * 40;
    const k = Math.min(39, Math.floor(frac)), w = frac - k;
    const px = p.points[k * 3] * (1 - w) + p.points[k * 3 + 3] * w, py = p.points[k * 3 + 1] * (1 - w) + p.points[k * 3 + 4] * w;
    // Linear interpolation between samples 4.5 days apart limits the agreement to ~1e-3 AU.
    expect(Math.hypot(e[0] - s[0] - px, e[1] - s[1] - py) / AU).toBeLessThan(2e-3);
  });

  it('predicts the path of a hypothetical launched body and flags an impact', async () => {
    const h = new Harness();
    h.host.handle({ type: 'load', universe: { ...small(), view: { paused: true } } });
    await h.run(40);
    const e = h.pos('Earth');
    const ie = h.bodies.findIndex((b) => b.name === 'Earth');
    const ve = [h.last.vel[ie * 3], h.last.vel[ie * 3 + 1], h.last.vel[ie * 3 + 2]];
    // Dropped from rest 20,000 km above Earth's centre: it must fall and hit.
    h.host.handle({ type: 'predict', requestId: 3, candidate: { name: 'Rock', kind: 'asteroid', mass: 1e6, radius: 10, color: '#fff', pos: [e[0] + 2e7, e[1], e[2]], vel: [ve[0], ve[1], ve[2]] }, duration: 6 * 3600, samples: 60, relativeTo: h.id('Earth') });
    const drop = h.predictions[h.predictions.length - 1];
    expect(drop.collided).toBe(true);
    expect(drop.count).toBeLessThan(60);
    // In a circular orbit at the same height it does not hit, and returns after one period.
    const r = 2e7, vc = Math.sqrt(G_SI * M_EARTH / r);
    const T = 2 * Math.PI * Math.sqrt(r ** 3 / (G_SI * M_EARTH));
    h.host.handle({ type: 'predict', requestId: 4, candidate: { name: 'Sat', kind: 'spacecraft', mass: 1e3, radius: 2, color: '#fff', pos: [e[0] + r, e[1], e[2]], vel: [ve[0], ve[1] + vc, ve[2]] }, duration: T, samples: 81, relativeTo: h.id('Earth') });
    const orb = h.predictions[h.predictions.length - 1];
    expect(orb.collided).toBe(false);
    expect(orb.count).toBe(81);
    const end = [orb.points[240], orb.points[241], orb.points[242]];
    expect(Math.hypot(end[0] - r, end[1], end[2]) / r).toBeLessThan(0.02);
    void stateToElements;
  });

  it('reports ejections: stopping the Sun\'s pull leaves the planets unbound', async () => {
    const h = new Harness();
    const u = scenarioById('sun-vanishes')!.build();
    u.particles = undefined;
    h.host.handle({ type: 'load', universe: u });
    await h.run(100);
    h.host.handle({ type: 'removeBody', id: h.id('Sun') });
    const events: string[] = [];
    const end = performance.now() + 4000;
    while (performance.now() < end && !events.some((m) => /Earth/.test(m))) {
      await h.run(200);
      for (const f of h.frames) for (const ev of f.events ?? []) if (ev.type === 'unbound' || ev.type === 'capture') events.push(ev.message);
      h.frames.length = 1;
    }
    expect(events.length).toBeGreaterThan(0);
  }, 20_000);

  it('serialises the universe for save / load and reproduces the same state when reloaded', async () => {
    const h = new Harness();
    h.host.handle({ type: 'load', universe: small() });
    await h.run(250);
    h.host.handle({ type: 'setPaused', paused: true });
    await h.run(40);
    h.host.handle({ type: 'getUniverse', requestId: 5 });
    const saved = JSON.parse(JSON.stringify(h.universes[0])) as UniverseState;
    expect(saved.format).toBe('astrolabe-universe');
    expect(saved.bodies.length).toBe(h.bodies.length);
    expect(saved.particles!.count).toBe(50);
    const t = h.last.time, earth = h.pos('Earth');
    const h2 = new Harness();
    h2.host.handle({ type: 'load', universe: { ...saved, view: { paused: true } } });
    await h2.run(40);
    expect(h2.last.time).toBe(t);
    expect(h2.pos('Earth')[0]).toBe(earth[0]);
  });
});
