/**
 * Overlay layers: trails, orbit lines, predicted trajectories, labels, particle clouds, comet
 * tails, vectors, grids and the interactive tools (move, launch).
 */
import './overlays.css';
import type { Layer, RenderContext } from '../context';
import type { Renderer } from '../Renderer';
import { TrailsLayer } from './Trails';
import { OrbitsLayer } from './Orbits';
import { LabelsLayer } from './Labels';
import { ParticlesLayer } from './Particles';
import { CometsLayer } from './Comets';
import { GuidesLayer } from './Guides';
import { EffectsLayer } from './Effects';
import { ToolsLayer } from './Tools';

export function createOverlayLayers(ctx: RenderContext, renderer: Renderer): Layer[] {
  // Each layer is created independently so one failure cannot take the others down.
  const layers: Layer[] = [];
  const add = (name: string, make: () => Layer) => {
    try { layers.push(make()); } catch (err) { console.error(`[render] overlay ${name} failed to start`, err); }
  };
  add('guides', () => new GuidesLayer(ctx));
  add('particles', () => new ParticlesLayer(ctx));
  add('orbits', () => new OrbitsLayer(ctx));
  add('trails', () => new TrailsLayer(ctx));
  add('comets', () => new CometsLayer(ctx));
  add('effects', () => new EffectsLayer(ctx));
  add('labels', () => new LabelsLayer(ctx, renderer));
  // Tools last: pointer events are offered to layers in reverse order.
  add('tools', () => new ToolsLayer(ctx));
  return layers;
}
