/**
 * Visual layers: everything that makes bodies look like bodies (surfaces, stars, atmospheres,
 * rings, shadows, sky, post-processing).
 */
import type { Layer, RenderContext } from '../context';
import type { Renderer } from '../Renderer';
import { SkyLayer } from './sky';
import { BodiesLayer } from './bodies';
import { PostLayer } from './post';

export function createVisualLayers(ctx: RenderContext, renderer: Renderer): Layer[] {
  const layers: Layer[] = [];
  const add = (name: string, make: () => Layer) => {
    try { layers.push(make()); } catch (err) { console.error(`[visuals] ${name} failed to initialise`, err); renderer.layerErrors.push(`${name}: ${err instanceof Error ? err.message : String(err)}`); }
  };
  add('sky', () => new SkyLayer(ctx));
  add('bodies', () => new BodiesLayer(ctx));
  add('post', () => new PostLayer(ctx, renderer));
  return layers;
}
