/**
 * Visual layers: everything that makes bodies look like bodies (surfaces, stars, atmospheres,
 * rings, shadows, sky, post-processing).
 */
import * as THREE from 'three';
import type { Layer, RenderContext } from '../context';
import type { Renderer } from '../Renderer';
import { SCALE } from '../context';

/** Placeholder: flat-shaded spheres. Replaced by the full visual stack. */
class BasicBodies implements Layer {
  name = 'basic-bodies';
  private meshes: THREE.Mesh[] = [];
  private geo = new THREE.SphereGeometry(1, 32, 16);
  private tmp = new THREE.Vector3();
  constructor(private ctx: RenderContext) {}
  onStructure(ctx: RenderContext): void {
    for (const m of this.meshes) ctx.scene.remove(m);
    this.meshes = ctx.bodies.map((b) => {
      const mesh = new THREE.Mesh(this.geo, new THREE.MeshBasicMaterial({ color: b.color }));
      ctx.scene.add(mesh);
      return mesh;
    });
  }
  update(ctx: RenderContext): void {
    for (let i = 0; i < Math.min(ctx.n, this.meshes.length); i++) {
      const m = this.meshes[i];
      ctx.scenePos(i, this.tmp);
      m.position.copy(this.tmp);
      m.scale.setScalar(ctx.displayRadius[i] * SCALE);
      m.visible = ctx.fade[i] > 0.02;
    }
  }
  dispose(): void { for (const m of this.meshes) this.ctx.scene.remove(m); }
}

export function createVisualLayers(ctx: RenderContext, _renderer: Renderer): Layer[] {
  return [new BasicBodies(ctx)];
}
