/** Post-processing: HDR render target with MSAA, bloom, then tone mapping and sRGB output. */
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import type { Layer, RenderContext } from '../context';
import type { Renderer } from '../Renderer';
import { visualState } from './state';

export class PostLayer implements Layer {
  name = 'post';
  private composer: EffectComposer;
  private bloom: UnrealBloomPass;
  private w = 0; private h = 0; private dpr = 0;

  constructor(private ctx: RenderContext, private renderer: Renderer) {
    const { gl, scene, camera } = ctx;
    const size = gl.getDrawingBufferSize(new THREE.Vector2());
    const samples = gl.capabilities.isWebGL2 ? Math.min(4, gl.capabilities.maxSamples) : 0;
    const target = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples, depthBuffer: true });
    this.composer = new EffectComposer(gl, target);
    this.composer.addPass(new RenderPass(scene, camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(size.x, size.y), 0.55, 0.62, 0.92);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    this.onResize(ctx);
    renderer.renderFn = () => this.composer.render();
  }

  onResize(ctx: RenderContext): void {
    if (ctx.width === this.w && ctx.height === this.h && ctx.dpr === this.dpr) return;
    this.w = ctx.width; this.h = ctx.height; this.dpr = ctx.dpr;
    this.composer.setPixelRatio(ctx.dpr);
    this.composer.setSize(ctx.width, ctx.height);
  }

  update(ctx: RenderContext): void {
    this.onResize(ctx);
    this.bloom.enabled = ctx.app.view.bloom;
    // Ease the bloom off when a star fills the view, otherwise its surface washes out.
    const t = Math.max(0, Math.min(1, (visualState.starDiscPx - 30) / 250));
    this.bloom.strength = 0.55 - 0.38 * t;
  }

  dispose(): void {
    this.renderer.renderFn = null;
    this.composer.dispose();
  }
}
